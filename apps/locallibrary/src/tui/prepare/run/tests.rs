use std::time::{Duration, Instant};

use locallibrary::api::StepKind;

use super::super::super::app::testing::*;
use super::super::super::app::{App, Msg};
use super::super::super::edits::{Applied, Modal};
use super::super::super::screens::{Fixture, fixture};
use super::super::super::theme;
use super::super::super::ui::screen;
use super::super::STEPS;
use super::*;

/// The fixture drive in Prepare, its export named as the vault has it.
fn in_prepare() -> Fixture {
    let mut f = fixture();
    press(&mut f.app, "2");
    let export = f.app.drives[0].export_id.unwrap();
    f.app.export_names.insert(export, "Demo".into());
    f
}

/// [`in_prepare`], its player models asked about already.
fn prepared() -> Fixture {
    let mut f = in_prepare();
    let export = f.app.drives[0].export_id.unwrap();
    f.app.players_asked.push(export);
    f
}

fn select(app: &mut App, act: Act) {
    app.prepare.select(STEPS.iter().position(|s| s.act == Some(act)));
}

/// Say yes to the plan, and run the job to its end: the steps in the order they were seen running.
fn run(app: &mut App) -> Vec<StepKind> {
    settle(app);
    press(app, "y");
    let mut seen = Vec::new();
    // Watched message by message: a step that begins and fails at once (eject on Linux, with no
    // disk to find) is gone by the next tick.
    watch(app, |a| a.job.is_none(), &mut |a| {
        let running = a.set_run.as_ref().and_then(SetRun::running);
        if running.is_some() && seen.last() != running.as_ref() {
            seen.extend(running);
        }
    });
    seen
}

/// The screen with Prepare's states worked out again.
fn fresh_screen(app: &mut App) -> String {
    app.prepare_states.forget();
    screen(app, 160, 45)
}

fn stage(app: &App, kind: StepKind) -> Option<Stage> {
    app.set_run.as_ref().and_then(|r| r.stage(kind))
}

/// `g` plans tonight's steps as one job and asks once; each step's row moves on as it begins, and
/// the run ends at eject, which a folder can't do: that row is selected and says it failed.
#[test]
fn run_all_moves_each_step_on_and_halts_at_eject() {
    let Fixture { _dir, mut app, .. } = prepared();
    press(&mut app, "g");
    let (operation, _) = confirming(&mut app);
    assert_eq!(operation, "set");
    let s = screen(&mut app, 160, 45);
    assert!(s.contains("ready for a set") && s.contains("eject"), "{s}");
    let seen = run(&mut app);
    assert_eq!(seen, [StepKind::Check, StepKind::Eject]);
    assert_eq!(stage(&app, StepKind::Eject), Some(Stage::Failed));
    assert_eq!(stage(&app, StepKind::Sync), Some(Stage::NotRun));
    assert!(last_message(&app).starts_with("stopped at eject: "), "{}", last_message(&app));
    assert_eq!(STEPS[app.prepare.selected().unwrap()].act, Some(Act::Eject));
    let s = screen(&mut app, 160, 45);
    assert!(s.contains("failed") && s.contains("not run"), "{s}");
}

/// A check that finds problems stops the run before eject, with the check's report open and its
/// row selected.
#[test]
fn a_failing_check_stops_before_eject() {
    let Fixture { _dir, mut app, root } = prepared();
    let device = locallibrary::Device::open_export(&root).unwrap();
    let track = device.library().unwrap().tracks.remove(0);
    std::fs::remove_file(device.path(&locallibrary::paths::key(&track.file_path))).unwrap();
    press(&mut app, "g");
    let seen = run(&mut app);
    assert_eq!(seen.last(), Some(&StepKind::Check));
    assert_eq!(stage(&app, StepKind::Eject), Some(Stage::NotRun));
    assert_eq!(last_message(&app), "stopped at check: the drives stay in until it passes");
    assert!(matches!(app.modal, Some(Modal::Report(_))));
    assert_eq!(STEPS[app.prepare.selected().unwrap()].act, Some(Act::SetPrep));
    assert!(app.checked.as_ref().is_some_and(|c| c.problems > 0));
}

/// `t` runs from the step selected: the steps above it say "skipped" and don't run. Off Tonight's
/// steps it says what to select.
#[test]
fn run_from_here_skips_the_steps_above() {
    let Fixture { _dir, mut app, .. } = prepared();
    select(&mut app, Act::SetPrep);
    press(&mut app, "t");
    confirming(&mut app);
    assert_eq!(stage(&app, StepKind::Check), None, "nothing runs before yes");
    let seen = run(&mut app);
    assert_eq!(seen, [StepKind::Check, StepKind::Eject]);
    // Nothing's packed tonight, so pack isn't a step of the job at all.
    assert_eq!(stage(&app, StepKind::Pack), None);
    for above in [StepKind::Pull, StepKind::Sync] {
        assert_eq!(stage(&app, above), Some(Stage::Skipped), "{above:?}");
    }
    let s = fresh_screen(&mut app);
    assert_eq!(s.matches("skipped").count(), 2, "{s}");
    app.toast = None;
    app.prepare.select(STEPS.iter().position(|s| s.group == super::super::Group::Fix));
    press(&mut app, "t");
    assert_eq!(last_message(&app), "select one of Tonight's steps to run from");
}

/// The first run for an export with no player models picks them instead, once.
#[test]
fn the_first_run_picks_player_models() {
    let Fixture { _dir, mut app, .. } = in_prepare();
    press(&mut app, "g");
    wait(&mut app, |a| a.job.is_none());
    assert!(matches!(&app.modal, Some(Modal::Pick(_))), "picked first: {}", last_message(&app));
    app.modal = None;
    press(&mut app, "g");
    assert_eq!(confirming(&mut app).0, "set");
}

/// With no clone of tonight's marked, there's nothing to save or sync, and `g` says so.
#[test]
fn run_all_needs_a_drive_marked() {
    let Fixture { _dir, mut app, root } = prepared();
    app.tonight_marks.insert(root, false);
    press(&mut app, "g");
    assert_eq!(last_message(&app), "mark tonight's drives in Prepare's drives step");
}

/// A run under way and the step running.
fn running(app: &mut App, step: StepKind) {
    app.job = Some(job(true, false));
    let steps = [StepKind::Sync, StepKind::Check, StepKind::Eject];
    app.set_run = Some(SetRun { job: 99, steps: steps.map(|k| (k, Stage::Waiting)).to_vec(), drives: Vec::new() });
    app.handle_msg(Msg::Step { job: 99, step: step.id() });
}

/// Esc during a run asks to stop it, never quits; a stop asked for mid-write waits for the step
/// to finish. Once it ejects, it's too late to stop.
#[test]
fn esc_during_a_run_offers_to_stop_it() {
    let Fixture { _dir, mut app, .. } = prepared();
    running(&mut app, StepKind::Sync);
    app.job.as_mut().unwrap().committed = true;
    assert_eq!(stage(&app, StepKind::Sync), Some(Stage::Running));
    assert!(!app.too_late_to_stop());
    press(&mut app, "\u{1b}");
    assert!(matches!(&app.modal, Some(Modal::Ask(q, _)) if q.ends_with("is under way: stop it?")));
    press(&mut app, "y");
    let j = app.job.as_ref().unwrap();
    assert!(j.cancel.is_cancelled() && !app.quit);
    assert_eq!(j.detail, "stopping once this step is done…");
    app.handle_msg(Msg::Step { job: 99, step: StepKind::Check.id() });
    assert_eq!(app.job.as_ref().unwrap().detail, "stopping once this step is done…", "a stop keeps saying so");
    assert_eq!((stage(&app, StepKind::Sync), stage(&app, StepKind::Check)), (Some(Stage::Done), Some(Stage::Running)));

    running(&mut app, StepKind::Eject);
    assert!(app.too_late_to_stop());
    press(&mut app, "\u{1b}");
    assert!(app.modal.is_none() && !app.quit && !app.job.as_ref().unwrap().cancel.is_cancelled());
}

/// A step's message for another job moves nothing.
#[test]
fn another_jobs_steps_move_nothing() {
    let Fixture { _dir, mut app, .. } = prepared();
    running(&mut app, StepKind::Sync);
    app.handle_msg(Msg::Step { job: 7, step: StepKind::Check.id() });
    assert_eq!(stage(&app, StepKind::Sync), Some(Stage::Running));
    app.set_run.as_mut().unwrap().job = 7;
    app.handle_msg(Msg::Step { job: 99, step: StepKind::Check.id() });
    assert_eq!(stage(&app, StepKind::Check), Some(Stage::Waiting));
}

/// The running row's spinner turns from frame to frame, and holds still under reduced motion.
#[test]
fn the_running_row_holds_still_under_reduced_motion() {
    let Fixture { _dir, mut app, .. } = prepared();
    running(&mut app, StepKind::Check);
    let frames = |app: &mut App| {
        (0..4)
            .map(|i| {
                app.started = Instant::now() - Duration::from_millis(100 * i);
                let s = screen(app, 160, 45);
                s.lines().find(|l| l.contains("running")).unwrap_or_else(|| panic!("no running row:\n{s}")).to_string()
            })
            .collect::<Vec<_>>()
    };
    let turning = frames(&mut app);
    assert!(turning.windows(2).any(|w| w[0] != w[1]), "{turning:?}");
    theme::set_test_reduced_motion(true);
    let still = frames(&mut app);
    theme::set_test_reduced_motion(false);
    assert!(still.windows(2).all(|w| w[0] == w[1]), "{still:?}");
}

/// A set drive marked tonight is packed again with what it was packed with last time, and an
/// archive is only checked: both are in the one plan.
#[test]
fn run_all_packs_the_set_drive_and_checks_the_rest() {
    let Fixture { _dir, mut app, root } = prepared();
    let dir = root.parent().unwrap();
    let mut drive = |name: &str, role| {
        let r = demo_drive_in(dir, name);
        let info = locallibrary::Device::open(&r).unwrap().info();
        app.drives.push(info.clone());
        let f = locallibrary::api::FleetDrive { role: Some(role), ..fleet(info, Some("Demo")) };
        app.status.as_mut().unwrap().as_mut().unwrap().push(f);
        r
    };
    let set = drive("SET", locallibrary::fleet::Role::Set);
    drive("ARCHIVE", locallibrary::fleet::Role::Archive);
    // The set, a playlist on the open drive, as last packed.
    let mut device = locallibrary::Device::open_export(&root).unwrap();
    let first = device.library().unwrap().tracks.remove(0).file_path;
    let set_list = locallibrary::edit::Edit::SetTracks {
        playlist: "Set".into(),
        tracks: locallibrary::query::TrackSelector::paths([first]),
        sort: None,
        limit: None,
        create: true,
    };
    let ctx = locallibrary::Ctx::silent();
    let plan = locallibrary::edit::plan(&device, &[set_list], &Default::default(), &ctx).unwrap();
    locallibrary::edit::apply(&plan, &mut device, &ctx).unwrap();
    let record = serde_json::json!({
        "source": null, "source_name": "DEMO", "playlists": ["Set"], "history": false, "at": "2026-06-15T12:00:00Z"
    });
    let state = locallibrary::Device::open(&set).unwrap().state_dir();
    std::fs::create_dir_all(&state).unwrap();
    std::fs::write(state.join("pack.json"), record.to_string()).unwrap();
    for t in app.tonight(&root) {
        app.tonight_marks.insert(t.root, true);
    }
    press(&mut app, "g");
    confirming(&mut app);
    let Some(Modal::Confirm(c)) = &app.modal else { panic!("no confirmation") };
    let run = SetRun::of(1, &*c.plan).unwrap();
    assert_eq!(run.stage(StepKind::Pack), Some(Stage::Waiting), "{:?}", c.plan.summary());
    let names: Vec<_> = run.drives.iter().filter_map(|d| d.file_name()?.to_str()).collect();
    assert_eq!(names, ["DEMO", "ARCHIVE", "SET"]);
}

/// A run that ends well says so, with what eject did; one stopped when asked keeps the steps
/// before it done, and one that failed says why, each with its row selected.
#[test]
fn a_run_says_how_it_ended() {
    let Fixture { _dir, mut app, root } = prepared();
    let ended =
        |app: &mut App, result: Result<Box<Applied>, locallibrary::Error>| app.on_applied(99, root.clone(), result);
    let report = |r: locallibrary::api::JobReport| -> Result<Box<Applied>, locallibrary::Error> {
        Ok(Box::new(Applied { operation: "set".into(), report: serde_json::Value::Null, job: Some(r) }))
    };
    running(&mut app, StepKind::Eject);
    let eject = locallibrary::api::StepReport {
        step: StepKind::Eject,
        done: vec!["ejected DEMO".into()],
        warnings: Vec::new(),
        reports: Vec::new(),
    };
    ended(&mut app, report(locallibrary::api::JobReport { steps: vec![eject], ..Default::default() }));
    assert_eq!(last_message(&app), "ready for the set: ejected DEMO");
    assert_eq!(stage(&app, StepKind::Eject), Some(Stage::Done));
    assert!(fresh_screen(&mut app).contains("done"));
    running(&mut app, StepKind::Check);
    let check = locallibrary::api::StepReport {
        step: StepKind::Check,
        done: Vec::new(),
        warnings: Vec::new(),
        reports: Vec::new(),
    };
    ended(&mut app, report(locallibrary::api::JobReport { steps: vec![check], ..Default::default() }));
    assert_eq!(last_message(&app), "ready for the set");
    // A step running that the report doesn't name halted there.
    running(&mut app, StepKind::Sync);
    ended(&mut app, report(locallibrary::api::JobReport::default()));
    assert_eq!((last_message(&app), stage(&app, StepKind::Sync)), ("ready for the set", Some(Stage::Failed)));
    assert_eq!(STEPS[app.prepare.selected().unwrap()].act, Some(Act::SyncGroup));

    running(&mut app, StepKind::Check);
    ended(&mut app, Err(locallibrary::Error::Cancelled));
    assert_eq!(last_message(&app), "stopped at check: the steps before it stay done");
    assert_eq!(
        (stage(&app, StepKind::Check), stage(&app, StepKind::Eject)),
        (Some(Stage::Stopped), Some(Stage::NotRun))
    );
    assert_eq!(STEPS[app.prepare.selected().unwrap()].act, Some(Act::SetPrep));
    let s = fresh_screen(&mut app);
    assert!(s.contains("stopped"), "{s}");

    running(&mut app, StepKind::Sync);
    app.set_failed(&locallibrary::Error::Invalid("the drives differ".into()), "DEMO");
    assert!(last_message(&app).starts_with("stopped at sync: "), "{}", last_message(&app));
    assert_eq!(stage(&app, StepKind::Sync), Some(Stage::Failed));
    app.set_run = None;
    app.set_failed(&locallibrary::Error::Cancelled, "DEMO");
    assert_eq!(last_message(&app), "stopped at the set: the steps before it stay done");
}
