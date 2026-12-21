use hegel::generators as gs;
use locallibrary::DeviceInfo;
use locallibrary::api::{EditRequest, FleetDrive, FleetStatus};
use locallibrary::error::Reason;
use locallibrary::fleet::DriveLog;
use ratatui::crossterm::event::KeyCode;
use tempfile::TempDir;

use super::super::app::Msg;
use super::super::app::testing::{app_on, demo_drive, demo_drive_in, fleet, key, last_message, press, say_yes, wait};
use super::super::drives::{PackWhat, Report};
use super::super::edits::create;
use super::super::prepare::STEPS;
use super::super::ui::screen;
use super::*;

/// A drive plugged in beside the open one: its name, whether it holds the demo export (else it's
/// an empty folder, which a sync can copy onto), and what the vault says of it.
struct Other {
    name: &'static str,
    export: bool,
    library: Option<&'static str>,
    role: Option<Role>,
    retired: bool,
}

const fn other(name: &'static str, library: Option<&'static str>, role: Option<Role>) -> Other {
    Other { name, export: true, library, role, retired: false }
}

/// The demo drive open in Prepare, in the library Home as its primary, with `others` plugged in
/// beside it, as the drive list and the drives' status have them. Returns the
/// roots, the open drive's first.
fn plugged(others: &[Other]) -> (App, TempDir, Vec<PathBuf>) {
    let (dir, root) = demo_drive();
    let mut app = app_on(&root);
    app.set_view(View::Prepare);
    let info = |r: &Path, name: &str| DeviceInfo { name: Some(name.into()), ..Device::open(r).unwrap().info() };
    let mut roots = vec![root.clone()];
    let mut status = vec![FleetDrive { role: Some(Role::Primary), ..fleet(info(&root, "DEMO"), Some("Home")) }];
    for o in others {
        let r = match o.export {
            true => demo_drive_in(dir.path(), o.name),
            false => dir.path().join(o.name),
        };
        std::fs::create_dir_all(&r).unwrap();
        let retired = o.retired.then(loclib_model::timestamp::now);
        let log = Some(DriveLog { retired, ..Default::default() });
        // Where the drive list has it (a folder with no export reads as its real path).
        let drive = info(&r, o.name);
        roots.push(drive.root.clone());
        status.push(FleetDrive { role: o.role, log, ..fleet(drive, o.library) });
    }
    app.drives = status.iter().map(|f| f.status.drive.clone()).collect();
    app.status = Some(Ok(status));
    (app, dir, roots)
}

/// The report a step made, once it's done.
fn report(app: &mut App) -> Report {
    wait(app, |a| a.job.is_none());
    match app.modal.take() {
        Some(Modal::Report(r)) => r,
        _ => panic!("no report: {}", last_message(app)),
    }
}

/// Run the Prepare step `label`.
fn run(app: &mut App, label: &str) {
    app.prepare.select(STEPS.iter().position(|s| s.label == label));
    press(app, "\n");
}

/// Each drive plugged in is in one lane, the open one first: the open drive's library's clones are
/// synced, a set drive is packed, and archive, retired, another export's and unknown drives are
/// only checked, saying why. The open drive and its clones go tonight unless the Drives step said
/// otherwise; Check and Eject take every drive going, Sync only the clones going, the primary first.
#[hegel::test(test_cases = 20)]
fn prop_each_drive_goes_in_its_lane(tc: hegel::TestCase) {
    let names = ["A", "B", "C", "D"];
    let n = tc.draw(gs::integers::<usize>().max_value(names.len()));
    let others: Vec<Other> = names[..n]
        .iter()
        .map(|&name| Other {
            name,
            export: tc.draw(gs::booleans()),
            library: tc.draw(gs::sampled_from(&[Some("Home"), Some("Away"), None][..])),
            role: tc.draw(gs::sampled_from(&[None, Some(Role::Backup), Some(Role::Set), Some(Role::Archive)][..])),
            retired: tc.draw(gs::booleans()),
        })
        .collect();
    let (mut app, _dir, roots) = plugged(&others);
    let picked: Vec<Option<bool>> = (0..roots.len()).map(|_| tc.draw(gs::optional(gs::booleans()))).collect();
    for (r, mark) in roots.iter().zip(&picked) {
        if let Some(mark) = mark {
            app.tonight_marks.insert(r.clone(), *mark);
        }
    }

    let tonight = app.tonight(&roots[0]);
    assert_eq!(tonight.iter().map(|t| &t.root).collect::<Vec<_>>(), roots.iter().collect::<Vec<_>>());
    assert_eq!(tonight[0].lane, Lane::Clone, "the open drive is Home's primary");
    for (t, o) in tonight[1..].iter().zip(&others) {
        let why = match (o.role, o.retired, o.library) {
            (Some(Role::Archive), ..) => Some("archive"),
            (_, true, _) => Some("retired"),
            (Some(Role::Set), ..) => None,
            (_, _, None) => Some("not in the vault"),
            (_, _, Some("Away")) => Some("another export"),
            _ => None,
        };
        match why {
            Some(why) => assert_eq!(t.lane, Lane::CheckOnly(why), "{}", o.name),
            None if o.role == Some(Role::Set) => assert_eq!(t.lane, Lane::Set, "{}", o.name),
            None => assert_eq!(t.lane, Lane::Clone, "{}", o.name),
        }
    }
    for (i, t) in tonight.iter().enumerate() {
        assert_eq!(t.marked, picked[i].unwrap_or(i == 0 || t.lane == Lane::Clone), "{}", app.drive_label(&t.root));
    }
    let going: Vec<PathBuf> = tonight.iter().filter(|t| t.marked).map(|t| t.root.clone()).collect();
    assert_eq!(app.group_of(&roots[0]), going);
    let clones = app.marked_clones(&roots[0]);
    let synced: Vec<&PathBuf> = tonight.iter().filter(|t| t.marked && t.lane == Lane::Clone).map(|t| &t.root).collect();
    assert_eq!(clones.len(), synced.len());
    assert!(clones.iter().all(|c| synced.contains(&c)), "{clones:?}");
    if synced.contains(&&roots[0]) {
        assert_eq!(clones[0], roots[0], "the primary first");
    }
    // The lines a check's report gives them: each that isn't a clone, by name and lane.
    let lines = app.lane_lines(&roots[0], &going);
    let said: Vec<String> = (tonight.iter())
        .filter(|t| t.marked && t.lane != Lane::Clone)
        .map(|t| format!("{}: {}", app.drive_label(&t.root), t.lane.said()))
        .collect();
    assert_eq!(lines, said);
}

/// A drive packed for a set (it has a pack record) is only checked: a sync would replace the set.
#[test]
fn a_packed_drive_is_only_checked() {
    let (app, _dir, roots) = plugged(&[other("SET", Some("Home"), None)]);
    assert_eq!(app.tonight(&roots[0])[1].lane, Lane::Clone);
    let state = Device::open(&roots[1]).unwrap().state_dir();
    std::fs::create_dir_all(&state).unwrap();
    let record =
        r#"{"source": null, "source_name": "DEMO", "playlists": [], "history": false, "at": "2026-12-09T20:00:00Z"}"#;
    std::fs::write(state.join("pack.json"), record).unwrap();
    let set = &app.tonight(&roots[0])[1];
    assert_eq!((set.lane, set.marked), (Lane::CheckOnly("packed"), false));
    assert_eq!(set.lane.said(), "packed: checked, never synced");
}

/// The issue's own: with two of the library's drives plugged in, Check reports both and Eject
/// ejects both. An unsaved drive and an archive marked in the Drives step are checked too, each
/// saying its lane, and ejected with the rest, the open one last.
#[test]
fn check_and_eject_take_every_drive_marked() {
    let others =
        [other("SD", Some("Home"), None), other("ARCH", Some("Home"), Some(Role::Archive)), other("NEW", None, None)];
    let (mut app, _dir, _roots) = plugged(&others);
    let s = screen(&mut app, 160, 45);
    assert!(s.lines().any(|l| l.contains("drives") && l.contains("DEMO, SD")), "{s}");
    run(&mut app, "check");
    assert_eq!(app.job.as_ref().map(|j| j.label.as_str()), Some("Checking DEMO and 1 more"));
    assert_eq!(report(&mut app).title, "Check · DEMO, SD");

    run(&mut app, "drives");
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no picker: {}", last_message(&app)) };
    let listed: Vec<(&str, &str)> = p.items.iter().map(|i| (i.label.as_str(), i.detail.as_str())).collect();
    assert_eq!(
        listed,
        [
            ("DEMO", "clone: synced"),
            ("SD", "clone: synced"),
            ("ARCH", "archive: checked, never synced"),
            ("NEW", "not in the vault: checked, never synced")
        ]
    );
    assert_eq!(p.marks.as_deref(), Some(&[true, true, false, false][..]));
    for name in ["ARCH", "NEW"] {
        press(&mut app, &format!("{name} "));
        for _ in name.chars() {
            key(&mut app, KeyCode::Backspace);
        }
    }
    press(&mut app, "\n");
    assert_eq!(last_message(&app), "tonight: DEMO, SD, ARCH, NEW");
    run(&mut app, "check");
    let r = report(&mut app);
    assert_eq!(r.title, "Check · DEMO, SD, ARCH, NEW");
    let lines: Vec<&str> = r.lines.iter().map(|(_, l)| l.as_str()).collect();
    for lane in ["ARCH: archive: checked, never synced", "NEW: not in the vault: checked, never synced"] {
        assert!(lines.contains(&lane), "{lane}: {lines:#?}");
    }
    assert!(!lines.iter().any(|l| l.starts_with("SD: clone")), "a clone needs no line: {lines:#?}");
    // The drives are folders: the plan stops at the first with nothing to eject, not the open one.
    run(&mut app, "eject");
    wait(&mut app, |a| a.job.is_none());
    assert!(last_message(&app).starts_with("SD isn't the root of a volume"), "{}", last_message(&app));
}

/// With every drive taken off in the Drives step, nothing goes tonight: Check and Eject say so.
#[test]
fn with_no_drive_marked_check_and_eject_say_so() {
    let (mut app, _dir, roots) = plugged(&[other("SD", Some("Home"), None)]);
    app.tonight_picked(roots, &[false, false]);
    assert_eq!(last_message(&app), "no drives tonight: mark one to check it");
    for step in ["check", "eject"] {
        app.toast = None;
        run(&mut app, step);
        assert!(app.job.is_none(), "{step}");
        assert_eq!(last_message(&app), "no drives tonight: mark one in Prepare's drives step", "{step}");
    }
}

/// While the drives' status is being read, Check and Eject wait for it, then take every drive
/// going tonight, not only the open one.
#[test]
fn check_and_eject_wait_while_the_status_is_read() {
    for step in ["check", "eject"] {
        let (mut app, _dir, _roots) = plugged(&[other("SD", Some("Home"), None)]);
        let Some(Ok(mounted)) = app.status.take() else { unreachable!() };
        app.status_loading = true;
        run(&mut app, step);
        assert!(app.job.is_none(), "{step}: nothing's run yet");
        assert_eq!(last_message(&app), "reading the drives' status: this goes on once it's read");
        app.handle_msg(Msg::Status(Ok(FleetStatus { mounted, ..Default::default() })));
        match step {
            "check" => assert_eq!(report(&mut app).title, "Check · DEMO, SD"),
            _ => {
                wait(&mut app, |a| a.job.is_none());
                assert!(last_message(&app).starts_with("SD isn't the root of a volume"), "{}", last_message(&app));
            }
        }
    }
}

/// A drive marked but unplugged by the time the check starts is said in the report and left out.
#[test]
fn a_drive_unplugged_before_its_check_is_said_and_skipped() {
    let (mut app, _dir, roots) = plugged(&[other("SD", Some("Home"), None)]);
    std::fs::remove_dir_all(&roots[1]).unwrap();
    run(&mut app, "check");
    let r = report(&mut app);
    assert_eq!(r.title, "Check · DEMO");
    assert!(r.lines.iter().any(|(_, l)| l == "SD: unplugged, not checked"), "{:#?}", r.lines);
    // All of them gone: nothing's checked, and that's said.
    std::fs::remove_dir_all(&roots[0]).unwrap();
    run(&mut app, "check");
    wait(&mut app, |a| a.job.is_none());
    assert!(last_message(&app).contains("the drives to check were unplugged"), "{}", last_message(&app));
}

/// The plan a sync made, in its confirm: what it asks, and the drives it writes.
fn sync_confirm(app: &App) -> (String, Vec<String>) {
    let Some(Modal::Confirm(c)) = &app.modal else { panic!("no confirm: {}", last_message(app)) };
    let written = c.plan.drives().iter().filter(|t| t.writes).map(|t| t.name.clone()).collect();
    (super::super::edits::wording(&*c.plan, &c.drive).ask, written)
}

/// Sync plans over the clones marked, not every drive of the library: with a third left out in the
/// Drives step, it copies onto the one other marked, and the confirm names it. An archive is never
/// among them.
#[test]
fn sync_plans_over_the_marked_clones() {
    let blank = |name| Other { export: false, ..other(name, Some("Home"), None) };
    let others = [blank("B"), blank("C"), other("ARCH", Some("Home"), Some(Role::Archive))];
    let (mut app, _dir, roots) = plugged(&others);
    app.tonight_marks.insert(roots[2].clone(), false);
    app.tonight_marks.insert(roots[3].clone(), true);
    run(&mut app, "sync");
    wait(&mut app, |a| a.job.is_none());
    assert_eq!(sync_confirm(&app), ("Sync B from DEMO?".into(), vec!["B".into()]));
    // With only the open drive marked, there's nothing to sync it with.
    app.modal = None;
    app.tonight_marks.insert(roots[1].clone(), false);
    run(&mut app, "sync");
    assert_eq!(last_message(&app), "mark two of Home's drives in Prepare's drives step to sync them");
}

/// A sync asked for before the drives' status is read waits for it, then plans and asks: it never
/// applies on its own. Asked for and then left, its plan waits as "plan ready" on the Sync row
/// until Sync is run again.
#[test]
fn a_sync_before_the_status_is_read_waits_then_asks() {
    let others = [Other { export: false, ..other("B", Some("Home"), None) }];
    for away in [false, true] {
        let (mut app, _dir, roots) = plugged(&others);
        // Not read yet.
        let Some(Ok(mounted)) = app.status.take() else { unreachable!() };
        run(&mut app, "sync");
        assert!(app.job.is_none(), "nothing's planned yet");
        assert_eq!(last_message(&app), "reading the drives' status: this goes on once it's read");
        if away {
            app.set_view(View::Library);
        }
        app.handle_msg(Msg::Status(Ok(FleetStatus { mounted, ..Default::default() })));
        assert_eq!(app.job.as_ref().map(|j| j.label.as_str()), Some("Planning"));
        wait(&mut app, |a| a.job.is_none());
        let blank = || !Device::open(&roots[1]).unwrap().has_export();
        if !away {
            assert_eq!(sync_confirm(&app).1, ["B"]);
            assert!(blank(), "asked, not applied");
            continue;
        }
        assert!(app.modal.is_none() && blank(), "{}", last_message(&app));
        app.set_view(View::Prepare);
        let s = screen(&mut app, 160, 45);
        assert!(s.lines().any(|l| l.contains("sync") && l.contains("plan ready")), "{s}");
        run(&mut app, "sync");
        assert!(app.job.is_none(), "the plan made is asked about");
        assert_eq!(sync_confirm(&app).1, ["B"]);
    }
}

/// A sync that can't tell which drive is newest fails, and the Sync row says so rather than
/// passing it by.
#[test]
fn a_sync_that_cant_order_the_drives_fails() {
    let (mut app, _dir, roots) = plugged(&[other("SD", Some("Home"), None)]);
    run(&mut app, "sync");
    let job = app.job.as_ref().map(|j| j.id).expect("planning");
    let why = "can't tell with confidence whether DEMO or SD is newer";
    let result = Err(Error::Conflict(why.into()).because(Reason::Uncertain));
    app.handle_msg(Msg::Planned { job, root: roots[0].clone(), result });
    assert_eq!(last_message(&app), why);
    let s = screen(&mut app, 160, 45);
    let sync = s.lines().find(|l| l.contains(" sync ")).unwrap_or_default();
    assert!(sync.contains("failed"), "{s}");
}

/// A drive's name reads the same on every system: a Windows drive named SD at `E:\` is `SD (E:)`,
/// one with no name of its own `E:`, and a drive mounted at a folder its name.
#[test]
fn a_drive_is_named_by_its_letter_on_windows() {
    let (mut app, _dir, _) = plugged(&[]);
    let drive = |root: &str, name: Option<&str>| DeviceInfo {
        root: PathBuf::from(root),
        name: name.map(Into::into),
        volume_name: root.into(),
        ..app.drives[0].clone()
    };
    app.drives = vec![drive(r"E:\", Some("SD")), drive(r"F:\", None), drive("/Volumes/SD", Some("SD"))];
    assert_eq!(app.drive_label(Path::new(r"E:\")), "SD (E:)");
    assert_eq!(app.drive_label(Path::new(r"F:\")), "F:");
    assert_eq!(app.drive_label(Path::new("G:")), "G:");
    assert_eq!(app.drive_label(Path::new("/Volumes/SD")), "SD");
}

/// With nothing marked, Pack starts with picking playlists from the drive's tree, any number of
/// them, then asks for the drive: the set drive or any other, never a clone Sync takes tonight.
/// Packed, the set drive goes tonight, and Pack then offers its last playlists, straight onto it.
#[test]
fn pack_picks_playlists_then_a_drive_out_of_syncs_set() {
    let others = [other("B", Some("Home"), None), Other { export: false, ..other("SD", None, Some(Role::Set)) }];
    let (mut app, _dir, roots) = plugged(&others);
    let tracks: Vec<String> = app.loaded.as_ref().unwrap().library.tracks.iter().map(|t| t.file_path.clone()).collect();
    let edits =
        [create("Sets", true, &[]), create("Sets/Friday", false, &tracks), create("Warmup", false, &tracks[..1])];
    let req = EditRequest { drive: roots[0].display().to_string(), edits: edits.concat(), options: Default::default() };
    api::edit_apply(&req, &locallibrary::Ctx::silent()).unwrap();
    app.load_library(roots[0].clone());
    wait(&mut app, |a| a.loading.is_none());

    run(&mut app, "pack");
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no picker: {}", last_message(&app)) };
    assert_eq!(p.items.iter().map(|i| i.label.as_str()).collect::<Vec<_>>(), ["pick playlists…"]);
    press(&mut app, "\n");
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no tree: {}", last_message(&app)) };
    assert_eq!(p.title, "Pack from DEMO · which playlists?");
    let listed: Vec<(&str, &str)> = p.items.iter().map(|i| (i.label.as_str(), i.detail.as_str())).collect();
    assert_eq!(listed, [("Sets", "folder"), ("Sets/Friday", ""), ("Warmup", "")]);
    // Two of them marked: Friday and Warmup.
    key(&mut app, KeyCode::Down);
    press(&mut app, " ");
    key(&mut app, KeyCode::Down);
    press(&mut app, " \n");
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no drives: {}", last_message(&app)) };
    assert_eq!(p.items.iter().map(|i| i.label.as_str()).collect::<Vec<_>>(), ["SD"], "B is synced tonight");
    press(&mut app, "\n");
    assert!(say_yes(&mut app).starts_with("packed onto SD"), "{}", last_message(&app));
    run(&mut app, "check");
    assert_eq!(report(&mut app).title, "Check · DEMO, B, SD");

    run(&mut app, "pack");
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no picker: {}", last_message(&app)) };
    let listed: Vec<(&str, &str)> = p.items.iter().map(|i| (i.label.as_str(), i.detail.as_str())).collect();
    assert_eq!(listed, [("pick playlists…", ""), ("last time's playlists: Sets/Friday, Warmup", "SD")]);
    key(&mut app, KeyCode::End);
    press(&mut app, "\n");
    wait(&mut app, |a| a.job.is_none());
    let Some(Modal::Confirm(c)) = &app.modal else { panic!("no confirm: {}", last_message(&app)) };
    assert_eq!(c.drive, "SD");

    // Out of Sync's set in the Drives step, a clone can take a pack.
    app.modal = None;
    app.tonight_marks.insert(roots[1].clone(), false);
    app.pack_what(roots[0].clone(), None, PackWhat::Playlists(vec!["Warmup".into()]));
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no drives: {}", last_message(&app)) };
    assert_eq!(p.items.iter().map(|i| i.label.as_str()).collect::<Vec<_>>(), ["B", "SD"]);
}

/// After a sync, Pack copies from the drive Sync copied from, not the drive open in the library,
/// which may have been behind.
#[test]
fn pack_copies_from_the_drive_sync_copied_from() {
    let (mut app, _dir, roots) = plugged(&[Other { export: false, ..other("B", Some("Home"), None) }]);
    run(&mut app, "sync");
    assert!(say_yes(&mut app).starts_with("synced"), "{}", last_message(&app));
    app.load_library(roots[1].clone());
    wait(&mut app, |a| a.loading.is_none());
    assert_eq!(app.loaded.as_ref().map(|l| l.root()), Some(roots[1].as_path()));
    run(&mut app, "pack");
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no picker: {}", last_message(&app)) };
    assert_eq!(p.title, "Pack from DEMO · what goes on");
}

/// A pack can go onto any drive plugged in but the one it's from and the clones Sync takes
/// tonight, whatever their lanes and marks; with none, it says what to plug in.
#[hegel::test(test_cases = 20)]
fn prop_a_pack_goes_onto_any_drive_but_tonights_clones(tc: hegel::TestCase) {
    let names = ["A", "B", "C"];
    let n = tc.draw(gs::integers::<usize>().max_value(names.len()));
    let others: Vec<Other> = names[..n]
        .iter()
        .map(|&name| Other {
            name,
            export: true,
            library: tc.draw(gs::sampled_from(&[Some("Home"), Some("Away"), None][..])),
            role: tc.draw(gs::sampled_from(&[None, Some(Role::Set), Some(Role::Archive)][..])),
            retired: false,
        })
        .collect();
    let (mut app, _dir, roots) = plugged(&others);
    let marks: Vec<Option<bool>> = others.iter().map(|_| tc.draw(gs::optional(gs::booleans()))).collect();
    for (r, mark) in roots[1..].iter().zip(&marks) {
        if let Some(mark) = mark {
            app.tonight_marks.insert(r.clone(), *mark);
        }
    }
    let synced = |o: &Other, mark: Option<bool>| {
        let clone = o.library == Some("Home") && o.role.is_none();
        clone && mark.unwrap_or(true)
    };
    let want: Vec<&str> = others.iter().zip(&marks).filter(|(o, m)| !synced(o, **m)).map(|(o, _)| o.name).collect();
    app.pack_what(roots[0].clone(), None, PackWhat::Playlists(vec!["Sets".into()]));
    if want.is_empty() {
        let why = if n > 0 { ": tonight's clones are synced, not packed" } else { "" };
        return assert_eq!(last_message(&app), format!("plug in the drive to pack onto{why}"));
    }
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no drives: {}", last_message(&app)) };
    assert_eq!(p.title, "Pack onto which drive? (what's on it is replaced)");
    assert_eq!(p.items.iter().map(|i| i.label.as_str()).collect::<Vec<_>>(), want);
}
