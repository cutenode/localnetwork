use chrono::{TimeZone, Utc};
use hegel::TestCase;
use hegel::generators as gs;
use locallibrary::api::{DriveStatus, FleetDrive, FleetExport, FleetStatus};
use locallibrary::fleet::{CheckEntry, Duplicate};
use locallibrary::scrub::{FileProblem, RepairSource};
use locallibrary::space::{DriveFit, Forecast, LooseFile, SpaceCategory};
use serde_json::json;
use uuid::Uuid;

use super::*;

/// What the terminal shows of a styled string: the text, without colour codes.
fn plain(s: &str) -> String {
    console::strip_ansi_codes(s).into_owned()
}

/// A mounted drive (an empty folder) that holds no export and has nothing else known of it.
fn mounted(dir: &std::path::Path, name: &str) -> FleetDrive {
    let root = dir.join(name);
    std::fs::create_dir_all(&root).unwrap();
    let info = locallibrary::Device::open(&root).unwrap().info();
    let drive = locallibrary::DeviceInfo { name: Some(name.into()), ..info };
    let status = DriveStatus {
        drive,
        export: None,
        relation: None,
        head: None,
        back_from_set: None,
        settings_drift: 0,
        error: None,
    };
    FleetDrive {
        status,
        role: None,
        read_only: false,
        low_space: false,
        log: None,
        same_identity_as: Vec::new(),
        exported_over_edits: 0,
        copy_of: None,
        behind: None,
    }
}

/// A mounted drive and what's known of it, drawn: write-protected or not, nearly full or not,
/// exported over recorded edits or not, and its last check, if any, failed or not.
#[hegel::test_helper]
fn fleet_drive(tc: &TestCase, dir: &std::path::Path, name: &str) -> FleetDrive {
    let mut d = FleetDrive {
        role: tc.draw(gs::optional(gs::sampled_from(&Role::ALL[..]))),
        read_only: tc.draw(gs::booleans()),
        low_space: tc.draw(gs::booleans()),
        exported_over_edits: tc.draw(gs::integers::<usize>().max_value(3)),
        ..mounted(dir, name)
    };
    if tc.draw(gs::booleans()) {
        let at = Utc.with_ymd_and_hms(2026, 10, 1, 12, 0, 0).unwrap();
        let ok = tc.draw(gs::booleans());
        let last_scrub = Some(CheckEntry { at, ok, summary: "2 damaged".into() });
        d.log = Some(DriveLog { last_scrub, ..DriveLog::default() });
    }
    d
}

/// A drive's notes say each thing worth knowing of it, once and in order: write protection,
/// little space left, an export over recorded edits (with the command that makes them again,
/// naming the drive), and a check that failed (never one that passed). The fleet's listing shows
/// them with every drive, in a library or in none.
#[hegel::test(test_cases = 100)]
fn prop_a_drives_notes_say_what_else_to_know(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let drives: Vec<FleetDrive> = (0..tc.draw(gs::integers::<usize>().min_value(1).max_value(3)))
        .map(|i| fleet_drive(&tc, dir.path(), &format!("D{i}")))
        .collect();
    for d in &drives {
        let name = drive_name(&d.status.drive);
        let notes: Vec<String> = drive_notes(d, &name).iter().map(|n| plain(n)).collect();
        let failed = d.log.as_ref().and_then(|l| l.last_scrub.as_ref()).is_some_and(|c| !c.ok);
        let expected = [
            (d.read_only, "write-protected"),
            (d.low_space, "nearly full"),
            (d.exported_over_edits > 0, "recorded edit(s)"),
            (failed, "last check: 2 damaged"),
        ];
        let wanted: Vec<&str> = expected.iter().filter(|(on, _)| *on).map(|(_, w)| *w).collect();
        assert_eq!(notes.len(), wanted.len(), "{notes:?}");
        for (note, w) in notes.iter().zip(&wanted) {
            assert!(note.contains(w), "{note:?} should say {w:?}");
        }
        if d.exported_over_edits > 0 {
            assert!(
                notes.iter().any(|n| n.contains(&locallibrary::command_line::locallibrary(&["refresh", &name]))),
                "{notes:?}"
            );
        }
    }
    // Some in a library (with or without a snapshot, the same or not), the rest in none.
    let in_library = tc.draw(gs::integers::<usize>().max_value(drives.len()));
    let library = FleetExport {
        id: Uuid::from_u128(1),
        name: "Main".into(),
        head: None,
        mounted: drives[..in_library].iter().map(|d| d.status.drive.root.clone()).collect(),
        offline: Vec::new(),
        identical: tc.draw(gs::sampled_from(&[None, Some(true), Some(false)][..])),
        unsaved: tc.draw(gs::booleans()),
    };
    let duplicates = match tc.draw(gs::booleans()) {
        true => vec![Duplicate {
            id: Uuid::from_u128(2),
            name: "D0".into(),
            roots: vec![drives[0].status.drive.root.clone()],
            original: tc.draw(gs::booleans()).then(|| drives[0].status.drive.root.clone()),
        }],
        false => Vec::new(),
    };
    let status = FleetStatus { mounted: drives, offline: Vec::new(), duplicates, exports: vec![library] };
    fleet_status(&status, &None);
    fleet_status(&FleetStatus::default(), &None);
}

/// Every kind of space is named, and no two alike; a space report shows each part of it: the
/// forecast whichever way the library goes, the drives it fits on and those it doesn't.
#[hegel::test(test_cases = 100)]
fn prop_space_reports_name_every_kind(tc: TestCase) {
    let kinds = [
        SpaceKind::Audio,
        SpaceKind::Analysis,
        SpaceKind::Artwork,
        SpaceKind::Databases,
        SpaceKind::Settings,
        SpaceKind::RekordboxOther,
        SpaceKind::LocallibraryUndoCopies,
        SpaceKind::Locallibrary,
        SpaceKind::Recordings,
        SpaceKind::OsClutter,
        SpaceKind::Trash,
        SpaceKind::LooseAudio,
        SpaceKind::Other,
    ];
    let mut names: Vec<&str> = kinds.iter().map(|k| kind_name(*k)).collect();
    names.sort_unstable();
    names.dedup();
    assert_eq!(names.len(), kinds.len());
    let picked: Vec<usize> = tc.draw(gs::subsequences((0..kinds.len()).collect::<Vec<usize>>()));
    let report = SpaceReport {
        drive: "DJ".into(),
        root: "/Volumes/DJ".into(),
        total: tc.draw(gs::booleans()).then_some(1 << 34),
        free: tc.draw(gs::booleans()).then_some(1 << 30),
        cluster_size: 32768,
        categories: picked
            .into_iter()
            .map(|i| SpaceCategory {
                kind: kinds[i],
                files: 3,
                bytes: tc.draw(gs::integers::<u64>().max_value(1 << 32)),
            })
            .collect(),
        loose_audio: (0..tc.draw(gs::integers::<usize>().max_value(7)))
            .map(|i| LooseFile { path: format!("Music/{i}.mp3"), size: 1000 })
            .collect(),
        unreadable: tc.draw(gs::integers::<usize>().max_value(2)),
        forecast: tc.draw(gs::booleans()).then(|| Forecast {
            export: "Main".into(),
            library_bytes: 1 << 30,
            per_month: tc.draw(gs::integers::<i64>().min_value(-(1 << 30)).max_value(1 << 30)),
            snapshots: 4,
            span_days: 60,
            full_around: tc.draw(gs::booleans()).then(|| chrono::NaiveDate::from_ymd_opt(2027, 3, 1).unwrap()),
        }),
        fits: (0..tc.draw(gs::integers::<usize>().max_value(2)))
            .map(|i| DriveFit {
                name: format!("B{i}"),
                capacity: 1 << 33,
                needed: 1 << 32,
                fits: tc.draw(gs::booleans()),
                mounted: false,
            })
            .collect(),
    };
    space_report(&report);
}

/// A check's report lists each damaged, unreadable and missing file with where a good copy is,
/// up to its cap, says how many more there are, and offers the repair only when there's a good
/// copy to repair from.
#[hegel::test(test_cases = 100)]
fn prop_check_reports_list_each_problem(tc: TestCase) {
    let problem = |tc: &TestCase, i: usize| -> FileProblem {
        let mut p: FileProblem = serde_json::from_value(json!({
            "path": format!("Contents/{i}.mp3"), "class": "audio", "size": 10,
        }))
        .unwrap();
        p.error = tc.draw(gs::booleans()).then(|| "permission denied".into());
        p.repair = match tc.draw(gs::integers::<u8>().max_value(2)) {
            0 => None,
            1 => Some(RepairSource::Vault),
            _ => Some(RepairSource::Drive { name: "Backup".into(), root: "/Volumes/Backup".into() }),
        };
        p
    };
    let list = |tc: &TestCase| -> Vec<FileProblem> {
        (0..tc.draw(gs::integers::<usize>().max_value(25))).map(|i| problem(tc, i)).collect()
    };
    let report = ScrubReport {
        drive: "DJ".into(),
        root: "/Volumes/DJ".into(),
        snapshot: tc.draw(gs::booleans()).then(|| locallibrary::Hash::of(b"state")),
        files: 40,
        bytes: 1 << 20,
        verified: 10,
        unverified: 2,
        damaged: list(&tc),
        unreadable: list(&tc),
        missing: list(&tc),
        tracks: Vec::new(),
        playlists: Vec::new(),
    };
    assert_eq!(report.is_clean(), report.problems().next().is_none());
    scrub_report(&report);
}

/// Erasing a disk goes ahead only when what the plan asks for is typed (the disk's identifier,
/// with no drive to keep a name), in any case and spacing: anything else declines it, and with
/// nothing typed and no terminal to ask on it isn't confirmed, `--yes` or not.
#[hegel::test(test_cases = 50)]
fn prop_an_erase_goes_ahead_only_with_what_the_plan_asks_for(tc: TestCase) {
    let disk = loclib_format::test_util::sample_disk();
    // A plan on Linux asks lsblk what's mounted on the disk: nothing, here.
    #[cfg(all(unix, not(target_os = "macos")))]
    let _lsblk = {
        let mut fake = loclib_format::test_util::FakeTools::new();
        fake.lsblk(Some(&disk.device), &json!({ "blockdevices": [] }));
        fake
    };
    let mut plan = format::plan(disk, &FormatOptions::default(), None, &[], &Ctx::silent()).unwrap();
    plan.keeps_name = None;
    assert_eq!(plan.confirmation(), "disk4");
    // `--json` never prompts, so nothing here waits on stdin.
    let out = Output { json: true, quiet: tc.draw(gs::booleans()), yes: tc.draw(gs::booleans()), pager: false };
    let given = tc.draw(gs::sampled_from(vec![None, Some("disk4"), Some(" DISK4 "), Some("DNA"), Some("disk5")]));
    let expected = match given {
        None => Some(Outcome::NotConfirmed),
        Some(g) if g.trim().eq_ignore_ascii_case("disk4") => None,
        Some(_) => Some(Outcome::Declined),
    };
    assert_eq!(confirm_erase(&out, &plan, given), expected, "{given:?}");
}

/// A drive's state ends with the command that does what it needs, naming it, and the command runs
/// as typed: a blank drive is made a copy of the library, one with what the vault lacks is pulled,
/// a clone behind another is synced with it, one behind the vault is pushed to, and a damaged one
/// is verified and repaired.
#[hegel::test(test_cases = 100)]
fn prop_a_drives_state_ends_with_a_command_that_runs(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let name = tc.draw(gs::sampled_from(&["DNA", "SANDISK USB"][..]));
    let mut d = fleet_drive(&tc, dir.path(), name);
    let s = &mut d.status;
    s.drive.has_export = tc.draw(gs::booleans());
    s.export = tc.draw(gs::booleans()).then(|| "Campfire".to_string());
    let relations =
        [Relation::Identical, Relation::RightNewer, Relation::LeftNewer, Relation::Diverged, Relation::Damaged];
    s.relation = tc.draw(gs::optional(gs::sampled_from(&relations[..])));
    s.back_from_set = tc.draw(gs::optional(gs::integers::<usize>().max_value(3)));
    s.error = tc.draw(gs::weighted_booleans(0.1)).then(|| "bad export".to_string());
    let has_export = s.drive.has_export;
    let (relation, export, error) = (s.relation, s.export.clone(), s.error.clone());
    d.behind = (export.is_some() && tc.draw(gs::booleans())).then(|| "CAMPFIRE".into());
    let like = tc.draw(gs::booleans()).then(|| "CAMPFIRE".to_string());
    d.copy_of = tc.draw(gs::booleans()).then(|| api::CopyOf { export: "Campfire".into(), like: like.clone() });

    let expected: Option<Vec<&str>> = match () {
        _ if error.is_some() => None,
        _ if !has_export => d.copy_of.as_ref().map(|_| match &like {
            Some(l) => vec!["provision", name, "--like", l],
            None => vec!["provision", name, "--export", "Campfire"],
        }),
        _ if d.behind.is_some() => Some(vec!["sync", "--export", "Campfire"]),
        _ => match (relation, &export) {
            (None, None) | (Some(Relation::RightNewer), _) => Some(vec!["pull", name]),
            (Some(Relation::LeftNewer), _) => Some(vec!["export", "push", name]),
            (Some(Relation::Damaged), _) => Some(vec!["drive", "verify", name, "--repair"]),
            _ => None,
        },
    };
    let state = plain(&render::drive_state(&d));
    let Some(expected) = expected else {
        assert!(render::next_command(&d).is_none() && !state.contains("locallibrary"), "{state}");
        return;
    };
    let cmd = render::next_command(&d).unwrap_or_else(|| panic!("no command for {state}"));
    assert!(state.ends_with(&format!(" ({cmd})")), "{state}");
    let words = crate::hints::tests::shell_words(&cmd);
    assert_eq!(words[1..], expected, "{cmd}");
    let parsed = crate::help::command().try_get_matches_from(&words);
    assert!(parsed.is_ok(), "{cmd}: {}", parsed.err().map(|e| e.to_string()).unwrap_or_default());
    if !has_export {
        assert!(state.starts_with("blank ("), "{state}");
    }
}

/// A clone back from a set with no new sessions still says to pull it, one behind the vault says
/// to push to it, and one of another library says so, with nothing to run.
#[test]
fn a_clone_back_from_a_set_behind_the_vault_or_of_another_library_says_so() {
    let dir = tempfile::tempdir().unwrap();
    let mut d = mounted(dir.path(), "DNA");
    d.status.drive.has_export = true;
    d.status.export = Some("Campfire".into());
    for (relation, back_from_set, says) in [
        (Relation::RightNewer, Some(0), "back from a set (locallibrary pull DNA)"),
        (Relation::LeftNewer, None, "behind the vault (locallibrary export push DNA)"),
        (Relation::Unrelated, None, "unrelated"),
    ] {
        (d.status.relation, d.status.back_from_set) = (Some(relation), back_from_set);
        assert_eq!(plain(&render::drive_state(&d)), says);
    }
}

/// A damaged drive's repair names it as it prints: by its name when that holds no control
/// character, whatever else it holds, by its id when it does, and by what of the name prints
/// when it has no id.
#[test]
fn a_damaged_drives_repair_names_it_as_it_prints() {
    let dir = tempfile::tempdir().unwrap();
    let mut d = mounted(dir.path(), "DNA");
    d.status.drive.has_export = true;
    d.status.export = Some("Campfire".into());
    d.status.relation = Some(Relation::Damaged);
    let id = Uuid::from_u128(7);
    for (name, id, word) in [
        ("£5 DNA", Some(id), "£5 DNA".to_string()),
        ("D\x1b[2JNA", Some(id), id.to_string()),
        ("D\x1b[2JNA", None, "DNA".to_string()),
    ] {
        (d.status.drive.name, d.status.drive.id) = (Some(name.into()), id);
        let cmd = render::next_command(&d).unwrap();
        assert_eq!(
            crate::hints::tests::shell_words(&cmd)[1..],
            ["drive", "verify", word.as_str(), "--repair"],
            "{cmd}"
        );
    }
}
