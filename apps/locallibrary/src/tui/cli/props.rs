//! Property tests of the command line's jobs in the player: the lines of the reports they show, the
//! commands they give to copy, and each job run from the palette on the fixture drive. Everything
//! they read or write is in the test's own folder.

use hegel::TestCase;
use hegel::generators as gs;
use locallibrary::check::{CheckItem, Finding};
use locallibrary::device::LibraryDrift;
use locallibrary::doctor::{BrokenTrack, DuplicateGroup, DuplicateReason, DuplicateTrack, LargeFile, OrphanFile};
use locallibrary::format::Compatibility;
use locallibrary::model::TrackRef;
use locallibrary::paths::FileClass;
use locallibrary::plays::TrackPlays;
use locallibrary::space::{DriveFit, Forecast, SpaceCategory, SpaceKind};

use super::super::app::View;
use super::super::app::testing::{app_on, blank, demo_drive_in, last_message, library, press, wait};
use super::super::keymap::Act;
use super::super::palette::commands;
use super::*;

/// How many items a generated list has: none, a few, and around the [`LISTED`] a report shows.
const SIZES: &[usize] = &[0, 1, 2, 24, 25, 26, 40];

/// Drives as people name them, with what a shell would read otherwise: each can be a folder's name
/// on any system.
const DRIVES: &[&str] = &["DEMO", "DJ USB", "Bob's USB", "$HOME `x`", "50% & more!", "日本 USB"];

/// A list's length, or `None` for a section the report didn't run.
#[hegel::test_helper]
fn size(tc: &TestCase) -> Option<usize> {
    tc.draw(gs::optional(gs::sampled_from(SIZES)))
}

/// A track named `name` (a marker the test finds in the lines again).
fn track(id: usize, name: String) -> TrackRef {
    TrackRef { id: id as u32, file_path: format!("/Contents/{name}.mp3"), name }
}

/// The lines exactly as `line`, by tone.
fn has(lines: &[(Tone, String)], tone: Tone, line: &str) -> bool {
    lines.iter().any(|(t, l)| *t == tone && l == line)
}

/// How many lines hold `marker`.
fn holding(lines: &[(Tone, String)], marker: &str) -> usize {
    lines.iter().filter(|(_, l)| l.contains(marker)).count()
}

/// `line`'s words as the shell the commands are written for reads them (PowerShell on Windows).
fn shell_words(line: &str) -> Vec<String> {
    if cfg!(windows) {
        return loclib_format::test_util::powershell_words(line);
    }
    shlex::split(line).unwrap_or_else(|| panic!("{line} doesn't split"))
}

#[hegel::test_helper]
fn doctor_report(tc: &TestCase) -> DoctorReport {
    let problems = [
        Problem::MissingAudio,
        Problem::UnsafePath,
        Problem::Truncated,
        Problem::MissingAnalysis,
        Problem::MissingArtwork,
        Problem::AnalysisElsewhere,
        Problem::NotAnalysed,
    ];
    let duplicates = size(tc).map(|n| {
        (0..n)
            .map(|g| {
                let copies = tc.draw(gs::integers::<usize>().min_value(1).max_value(3));
                let tracks: Vec<DuplicateTrack> = (0..copies)
                    .map(|t| DuplicateTrack {
                        track: track(t + 1, format!("dup#{g}#{t}#")),
                        playlists: 0,
                        history: 0,
                        cues: 0,
                        play_count: 0,
                        lossless: false,
                        bitrate: 320,
                        sample_rate: 44_100,
                        bit_depth: 16,
                        file_size: 0,
                        date_added: String::new(),
                    })
                    .collect();
                let keep = tracks[tc.draw(gs::integers::<usize>().max_value(copies - 1))].track.id;
                let reasons =
                    vec![tc.draw(gs::sampled_from(&[DuplicateReason::SameFile, DuplicateReason::SameMetadata][..]))];
                DuplicateGroup { reasons, tracks, keep, keep_reason: String::new() }
            })
            .collect()
    });
    let missing = size(tc).map(|n| {
        (0..n)
            .map(|i| BrokenTrack {
                track: track(i, format!("missing#{i}#")),
                problem: tc.draw(gs::sampled_from(&problems[..])),
                path: format!("Contents/{i}.mp3"),
                detail: None,
                database: "device_library",
            })
            .collect()
    });
    let classes = [FileClass::Analysis, FileClass::Artwork, FileClass::Audio];
    let orphans = size(tc).map(|n| {
        let class = tc.draw(gs::sampled_from(&classes[..]));
        (0..n).map(|i| OrphanFile { path: format!("orphan#{i}#"), size: i as u64 * 1000, class }).collect()
    });
    let unfiled = size(tc).map(|n| (0..n).map(|i| track(i, format!("unfiled#{i}#"))).collect());
    let large_files = size(tc)
        .map(|n| (0..n).map(|i| LargeFile { path: format!("large#{i}#"), size: 4 << 30, track: None }).collect());
    let drift = tc.draw(gs::optional(gs::integers::<u8>().max_value(2))).map(|kind| match kind {
        0 => LibraryDrift::default(),
        1 => LibraryDrift { error: Some("drift#error#".into()), ..Default::default() },
        _ => LibraryDrift { only_in_onelibrary: vec![track(1, "drift#1#".into())], ..Default::default() },
    });
    let verdicts = [Verdict::AllPlayers, Verdict::SomePlayers, Verdict::Unknown, Verdict::NoPlayers];
    let compatibility = tc.draw(gs::optional(gs::sampled_from(&verdicts[..]))).map(|verdict| Compatibility {
        verdict,
        summary: "players#".into(),
        unsupported: Vec::new(),
        notes: Vec::new(),
    });
    let levels = [FindingLevel::Info, FindingLevel::Warning, FindingLevel::Problem];
    let checks = tc.draw(gs::optional(gs::integers::<usize>().max_value(3))).map(|n| {
        (0..n)
            .map(|i| CheckItem {
                drive: "DEMO".into(),
                root: PathBuf::new(),
                finding: Finding::new(tc.draw(gs::sampled_from(&levels[..])), "test.check", format!("check#{i}#")),
                fix: None,
            })
            .collect()
    });
    let warnings = (0..tc.draw(gs::integers::<usize>().max_value(2))).map(|i| format!("warning#{i}#")).collect();
    DoctorReport {
        drive: "DEMO".into(),
        root: PathBuf::from("/Volumes").join(tc.draw(gs::sampled_from(DRIVES))),
        tracks: tc.draw(gs::integers::<usize>().max_value(3)),
        duplicates,
        missing,
        orphans,
        unfiled,
        drift,
        large_files,
        audio: None,
        analysis: None,
        compatibility,
        file_system: tc.draw(gs::optional(gs::sampled_from(&["FAT32".to_string()][..]))),
        checks,
        warnings,
    }
}

/// A doctor's report shows every section it ran: what it found, or a line saying that part is
/// fine. A list stops at 25 items with an "and N more" counting exactly the rest, each line's tone
/// follows how much its finding matters, and the first line says whether there's anything to fix.
#[hegel::test(test_cases = 100)]
fn prop_a_doctors_report_shows_every_section_it_ran(tc: TestCase) {
    let r = doctor_report(&tc);
    let by_sound = tc.draw(gs::booleans());
    let lines = doctor_lines(&r, by_sound);
    let first = match r.has_problems() {
        true => (Tone::Problem, "Something to look at."),
        false => (Tone::Ok, "Healthy."),
    };
    assert_eq!((lines[0].0, lines[0].1.as_str()), first);

    let sections = [
        (r.duplicates.as_ref().map(Vec::len), "dup#", "no duplicates"),
        (r.missing.as_ref().map(Vec::len), "missing#", "every track's audio, analysis and artwork is there"),
        (r.orphans.as_ref().map(Vec::len), "orphan#", "no orphaned files"),
        (r.unfiled.as_ref().map(Vec::len), "unfiled#", "every track is in a playlist"),
        (r.large_files.as_ref().map(Vec::len), "large#", "no files of 4 GB or more"),
    ];
    let mut more = Vec::new();
    for (n, marker, fine) in sections {
        assert_eq!(has(&lines, Tone::Ok, fine), n == Some(0), "{fine}: {lines:?}");
        let n = n.unwrap_or(0);
        for i in 0..n {
            // A duplicate's group shows its first copy's name, then a line for each copy's file.
            let item = match marker {
                "dup#" => format!("dup#{i}#0# ("),
                _ => format!("{marker}{i}#"),
            };
            assert_eq!(holding(&lines, &item), usize::from(i < LISTED), "{item}: {lines:?}");
        }
        if n > LISTED {
            more.push(format!("    and {} more", n - LISTED));
        }
    }
    let said_more: Vec<&String> = lines.iter().map(|(_, l)| l).filter(|l| l.starts_with("    and ")).collect();
    assert_eq!(said_more, more.iter().collect::<Vec<_>>(), "{lines:?}");

    for g in r.duplicates.iter().flatten().take(LISTED) {
        let at = g.tracks.iter().position(|t| t.track.id == g.keep).unwrap();
        let kept: Vec<&String> = lines.iter().map(|(_, l)| l).filter(|l| l.starts_with("    keep ")).collect();
        assert!(kept.iter().any(|l| l.ends_with(&g.tracks[at].track.file_path)), "{kept:?}");
    }
    let replaced_by_sound =
        format!("    locallibrary track dedupe {} --by-sound replaces them", word(&r.root.display().to_string()));
    let any_duplicates = r.duplicates.as_ref().is_some_and(|g| !g.is_empty());
    assert_eq!(has(&lines, Tone::Faint, &replaced_by_sound), any_duplicates && by_sound);
    let audio_missing = r.missing.iter().flatten().any(|b| b.problem == Problem::MissingAudio);
    assert_eq!(holding(&lines, "find the tracks' missing files"), usize::from(audio_missing));

    if let Some(d) = &r.drift {
        let (tone, line) = match (&d.error, d.is_empty()) {
            (Some(_), _) => (Tone::Warning, "OneLibrary can't be read: drift#error#"),
            (None, true) => (Tone::Ok, "export.pdb and OneLibrary agree"),
            (None, false) => (
                Tone::Warning,
                "export.pdb and OneLibrary differ: 0 track(s) only in export.pdb, 1 only in OneLibrary, 0 changed",
            ),
        };
        assert!(has(&lines, tone, line), "{line}: {lines:?}");
    }
    assert_eq!(holding(&lines, "OneLibrary"), usize::from(r.drift.is_some()));
    if let Some(c) = &r.compatibility {
        let tone = match c.verdict {
            Verdict::AllPlayers => Tone::Ok,
            Verdict::NoPlayers => Tone::Problem,
            _ => Tone::Warning,
        };
        let fs = r.file_system.as_deref().unwrap_or("file system");
        assert!(has(&lines, tone, &format!("{fs}: players#")), "{lines:?}");
    }
    for i in r.checks.iter().flatten() {
        let tone = match i.level {
            FindingLevel::Info => Tone::Ok,
            FindingLevel::Warning => Tone::Warning,
            FindingLevel::Problem => Tone::Problem,
        };
        assert!(has(&lines, tone, &i.message), "{}: {lines:?}", i.message);
    }
    assert!(r.warnings.iter().all(|w| has(&lines, Tone::Warning, w)), "{lines:?}");
}

/// A space report shows what's used, then a row for each kind of file whose shares of it add up
/// to the whole, then whether the library grows or shrinks and which drives it fits on.
#[hegel::test(test_cases = 100)]
fn prop_a_space_report_shares_out_what_is_used(tc: TestCase) {
    let kinds = [SpaceKind::Audio, SpaceKind::Analysis, SpaceKind::Artwork, SpaceKind::Databases, SpaceKind::Other];
    let n = tc.draw(gs::integers::<usize>().max_value(kinds.len()));
    let categories: Vec<SpaceCategory> = kinds[..n]
        .iter()
        .map(|&kind| SpaceCategory {
            kind,
            files: tc.draw(gs::integers::<usize>().max_value(3)),
            bytes: tc.draw(gs::integers::<u64>().max_value(1 << 40)),
        })
        .collect();
    let (free, total) = (tc.draw(gs::optional(gs::just(1u64 << 30))), tc.draw(gs::optional(gs::just(1u64 << 34))));
    let forecast =
        tc.draw(gs::optional(gs::integers::<i64>().min_value(-(1 << 30)).max_value(1 << 30))).map(|per_month| {
            let full_around = tc.draw(gs::booleans()).then(|| chrono::NaiveDate::from_ymd_opt(2030, 6, 1).unwrap());
            Forecast { library: "Main".into(), library_bytes: 0, per_month, snapshots: 2, span_days: 30, full_around }
        });
    let fits: Vec<DriveFit> = (0..tc.draw(gs::integers::<usize>().max_value(2)))
        .map(|i| DriveFit {
            name: format!("fit#{i}#"),
            capacity: 1 << 34,
            needed: 1 << 33,
            fits: tc.draw(gs::booleans()),
            mounted: false,
        })
        .collect();
    let r = SpaceReport {
        drive: "DEMO".into(),
        root: PathBuf::from("/Volumes/DEMO"),
        total,
        free,
        cluster_size: 4096,
        categories,
        loose_audio: Vec::new(),
        unreadable: 0,
        forecast,
        fits,
    };
    let lines = space_lines(&r);

    let used: u64 = r.categories.iter().map(|c| c.bytes).sum();
    assert_eq!(lines[0], (Tone::Heading, format!("{} used", bytes(used))));
    assert_eq!(holding(&lines, " free of "), usize::from(free.is_some() && total.is_some()));
    let rows: Vec<&String> = lines.iter().filter(|(t, _)| *t == Tone::Row).map(|(_, l)| l).collect();
    assert_eq!(rows.len(), r.categories.len(), "{lines:?}");
    let shares: Vec<f64> =
        rows.iter().map(|l| l.split('%').next().unwrap().rsplit(' ').next().unwrap().parse().unwrap()).collect();
    for (row, c) in rows.iter().zip(&r.categories) {
        assert!(row.ends_with(&plural(c.files, "file")), "{row}");
    }
    let whole: f64 = shares.iter().sum();
    match used {
        0 => assert!(shares.iter().all(|s| *s == 0.0), "{shares:?}"),
        // Each share is rounded to a tenth.
        _ => assert!((whole - 100.0).abs() <= 0.05 * shares.len() as f64 + 1e-9, "{shares:?}"),
    }
    if let Some(f) = &r.forecast {
        let way = if f.per_month >= 0 { "Main grows about " } else { "Main shrinks about " };
        assert_eq!(lines.iter().filter(|(_, l)| l.starts_with(way)).count(), 1, "{lines:?}");
        assert_eq!(holding(&lines, "; full around June 2030"), usize::from(f.full_around.is_some()));
    }
    for d in &r.fits {
        let (tone, said) = match d.fits {
            true => (Tone::Faint, format!("fits on {} (", d.name)),
            false => (Tone::Warning, format!("no longer fits on {} (", d.name)),
        };
        assert!(lines.iter().any(|(t, l)| *t == tone && l.starts_with(&said)), "{said}: {lines:?}");
    }
}

/// Play counts say how many tracks were and weren't played, list the most played in order, and
/// list those never played up to 25, with an "and N more" counting the rest.
#[hegel::test(test_cases = 100)]
fn prop_play_counts_list_the_played_and_the_never_played(tc: TestCase) {
    let never = tc.draw(gs::sampled_from(SIZES));
    let most = tc.draw(gs::integers::<usize>().max_value(3));
    let s = PlayStats {
        source: "DEMO".into(),
        tracks: never + most,
        history_lists: tc.draw(gs::integers::<usize>().max_value(2)),
        played: most,
        never_played: (0..never).map(|i| track(i, format!("never#{i}#"))).collect(),
        most_played: (0..most)
            .map(|i| TrackPlays { track: track(i, format!("most#{i}#")), play_count: (9 - i) as u16, history_lists: 1 })
            .collect(),
        since: None,
    };
    let lines = stats_lines(&s);
    let summary = format!(
        "{}, {most} played, {never} never played, {}",
        plural(s.tracks, "track"),
        plural(s.history_lists, "history list")
    );
    assert_eq!(lines[0], (Tone::Text, summary));
    assert_eq!(has(&lines, Tone::Heading, "Most played"), most > 0);
    let rows: Vec<&String> = lines.iter().filter(|(t, _)| *t == Tone::Row).map(|(_, l)| l).collect();
    let in_order: Vec<String> = (0..most).map(|i| format!("most#{i}#")).collect();
    assert!(
        rows.iter().zip(&in_order).all(|(row, name)| row.ends_with(name.as_str())) && rows.len() == most,
        "{rows:?}"
    );
    assert_eq!(has(&lines, Tone::Heading, &format!("Never played ({never})")), never > 0);
    for i in 0..never {
        assert_eq!(holding(&lines, &format!("never#{i}#")), usize::from(i < LISTED));
    }
    let more = format!("    and {} more", never.saturating_sub(LISTED));
    assert_eq!(has(&lines, Tone::Faint, &more), never > LISTED, "{lines:?}");
}

/// A command to copy, for any drive name and store folder: the line shown splits back into the
/// command's own words, the drive's path where the command takes the drive, and the store named
/// only when it isn't the one the command line uses by itself. It's titled for what it runs, and
/// what's left to fill in is said.
#[hegel::test(test_cases = 30)]
fn prop_a_command_to_copy_reads_back_as_its_words(tc: TestCase) {
    let copies: Vec<&'static str> = commands(View::Library)
        .into_iter()
        .filter_map(|(act, _)| match act {
            Act::Copy(command) => Some(command),
            _ => None,
        })
        .collect();
    let command = tc.draw(gs::sampled_from(copies));
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join(tc.draw(gs::sampled_from(DRIVES)));
    std::fs::create_dir(&root).unwrap();
    let words = |drive: &str, store: Option<&Path>| {
        let mut out = vec!["locallibrary".to_string()];
        out.extend(store.map(|s| ["--store".to_string(), s.display().to_string()]).into_iter().flatten());
        out.extend(command.split(' ').map(|w| if w == "DRIVE" { drive.to_string() } else { w.to_string() }));
        out
    };

    let mut app = App::with_library(&root, library());
    app.perform(Act::Copy(command), None);
    assert!(app.job.is_none(), "it runs nothing");
    let Some(Modal::Report(r)) = &app.modal else { panic!("no command shown: {}", last_message(&app)) };
    let line = &r.lines.iter().find(|(t, _)| *t == Tone::Row).unwrap().1;
    let store = (app.store_root != Store::default_root()).then_some(app.store_root.as_path());
    let drive = app.action_drive().unwrap().display().to_string();
    assert_eq!(shell_words(line), words(&drive, store), "{line}");
    let to_fill = r.lines.iter().any(|(_, l)| l.contains("<brackets>"));
    assert_eq!(to_fill, command.contains('<'));
    let titled = r.title.strip_prefix("In a terminal · ").unwrap();
    assert!(!titled.is_empty() && command.starts_with(titled), "{}", r.title);

    // The store the command line uses by itself isn't named; with no drive, where it goes is.
    let drive = Path::new("/Volumes").join(tc.draw(gs::sampled_from(&["DJ \"B\" USB", "it's", "a\\b"][..])));
    let line = command_line(command, Some(&drive), &Store::default_root());
    assert_eq!(shell_words(&line), words(&drive.display().to_string(), None), "{line}");
    let line = command_line(command, None, &Store::default_root());
    assert_eq!(line.contains("<drive>"), command.contains("DRIVE"), "{line}");
}

/// The command line's jobs, as the palette names them.
const JOBS: [Cli; 8] =
    [Cli::Doctor, Cli::BySound, Cli::Dedupe, Cli::Relocate, Cli::Upgrade, Cli::Refresh, Cli::Space, Cli::PlayStats];

/// Each job from the palette, on the fixture drive under any name: with no drive open it says to
/// open one; the reports end in a panel titled for the drive; the changes are planned (or say why
/// not); relocating and upgrading ask for a folder, and keep asking, saying why, for a path that
/// isn't a folder or, when upgrading, for none.
#[hegel::test(test_cases = 12)]
fn prop_the_command_line_jobs_end_where_they_say(tc: TestCase) {
    let job = tc.draw(gs::sampled_from(&JOBS[..]));
    if tc.draw(gs::booleans()) {
        let (mut app, _dir) = blank(View::Library);
        app.perform(Act::Run(job), None);
        assert_eq!(last_message(&app), "open a drive first");
        assert!(app.job.is_none() && app.modal.is_none());
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let root = demo_drive_in(dir.path(), tc.draw(gs::sampled_from(DRIVES)));
    let mut app = app_on(&root);
    app.perform(Act::Run(job), None);
    let title = match job {
        Cli::Doctor | Cli::BySound => Some("Doctor"),
        Cli::Space => Some("Space"),
        Cli::PlayStats => Some("Plays"),
        _ => None,
    };
    if let Some(title) = title {
        wait(&mut app, |a| a.job.is_none());
        let Some(Modal::Report(r)) = &app.modal else { panic!("{job:?}: no report: {}", last_message(&app)) };
        assert_eq!(r.title, format!("{title} · {}", app.drive_label(&root)));
        return;
    }
    let Some(Modal::Prompt(p)) = &app.modal else {
        assert!(matches!(job, Cli::Dedupe | Cli::Refresh), "{job:?} asked nothing");
        wait(&mut app, |a| a.job.is_none());
        let planned = matches!(app.modal, Some(Modal::Confirm(_)));
        assert!(planned || !last_message(&app).is_empty(), "{job:?}: nothing said");
        return;
    };
    let upgrade = job == Cli::Upgrade;
    assert!(matches!(p.purpose, PromptFor::LookIn { upgrade: u } if u == upgrade), "{job:?}");
    let (lossless, export) = (dir.path().join("lossless"), root.join("PIONEER/rekordbox/export.pdb"));
    std::fs::create_dir(&lossless).unwrap();
    let typed = tc.draw(gs::sampled_from(vec![
        String::new(),
        dir.path().join("no such folder").display().to_string(),
        export.display().to_string(),
        lossless.display().to_string(),
    ]));
    press(&mut app, &format!("{typed}\n"));
    let why = match typed.as_str() {
        "" if upgrade => Some("name the folder the lossless files are in".to_string()),
        t if !t.is_empty() && !Path::new(t).is_dir() => Some(format!("{t} isn't a folder")),
        _ => None,
    };
    match why {
        Some(why) => {
            assert_eq!(last_message(&app), why);
            let still = matches!(&app.modal, Some(Modal::Prompt(p)) if p.text == typed);
            assert!(still, "the prompt stays open with what was typed");
        }
        None => {
            assert!(app.job.is_some(), "{job:?} on {typed:?}: not planned: {}", last_message(&app));
            wait(&mut app, |a| a.job.is_none());
        }
    }
}
