use std::time::{Duration, Instant};

use hegel::generators as gs;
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
    let (steps, drives) =
        (steps.map(|k| (k, Stage::Waiting)).to_vec(), app.drives.iter().map(|d| d.root.clone()).collect());
    app.set_run = Some(SetRun { job: 99, steps, drives, ..Default::default() });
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

/// The kind of each step's row, the drives and players rows none.
fn kind_at(i: usize) -> Option<StepKind> {
    kind(STEPS[i].act)
}

/// A run's steps that haven't run: what a run that ended leaves none of.
fn unfinished(app: &App) -> Vec<(StepKind, Stage)> {
    let steps = app.set_run.as_ref().map_or(&[][..], |r| &r.steps);
    steps.iter().filter(|(_, s)| matches!(s, Stage::Waiting | Stage::Running)).copied().collect()
}

/// Run from any row (or all of them), the drive's check passing or not: the steps that run are the
/// plan's, in its order, each seen as it begins; those the plan has above the row are skipped; and
/// the run halts at the check that failed or at the eject a folder can't do, with that row
/// selected. With no drive marked, or from a Fix row, it says what to do instead.
#[hegel::test(test_cases = 16)]
fn prop_a_run_goes_through_its_plan_and_halts_where_it_stops(tc: hegel::TestCase) {
    let Fixture { _dir, mut app, root } = prepared();
    let row = tc.draw(gs::integers::<usize>().max_value(STEPS.len() - 1));
    let all = tc.draw(gs::booleans());
    if tc.draw(gs::booleans()) {
        app.tonight_marks.insert(root, false);
        press(&mut app, if all { "g" } else { "t" });
        return assert_eq!(last_message(&app), "mark tonight's drives in Prepare's drives step");
    }
    app.prepare.select(Some(row));
    if !all && STEPS[row].group == super::super::Group::Fix {
        press(&mut app, "t");
        return assert_eq!(last_message(&app), "select one of Tonight's steps to run from");
    }
    if tc.draw(gs::booleans()) {
        let device = locallibrary::Device::open_export(&root).unwrap();
        let track = device.library().unwrap().tracks.remove(0);
        std::fs::remove_file(device.path(&locallibrary::paths::key(&track.file_path))).unwrap();
    }
    press(&mut app, if all { "g" } else { "t" });
    settle(&mut app);
    let Some(Modal::Confirm(c)) = &app.modal else { panic!("no confirmation: {}", last_message(&app)) };
    let planned = SetRun::of(1, &*c.plan).unwrap().steps;
    let from = kind_at(row).filter(|_| !all).filter(|f| planned.iter().any(|(k, _)| k == f));
    for &(k, s) in planned.iter().take_while(|(k, _)| from.is_some_and(|f| *k != f)) {
        // A save with work to do still runs, so a sync can't lose history lists.
        assert!(s == Stage::Skipped || (k == StepKind::Pull && s == Stage::Waiting), "{k:?} above {from:?}: {s:?}");
    }
    let plan: Vec<StepKind> = planned.iter().filter(|(_, s)| *s == Stage::Waiting).map(|(k, _)| *k).collect();
    let checked = app.checked.is_some();
    let seen = run(&mut app);
    let fails_check = app.checked.as_ref().is_some_and(|c| c.problems > 0) && !checked;
    let halt = if fails_check { StepKind::Check } else { StepKind::Eject };
    let upto = plan.iter().position(|&k| k == halt).expect("the plan runs where it halts");
    assert_eq!(seen, plan[..=upto], "from row {row} (all: {all})");
    assert_eq!(kind_at(app.prepare.selected().unwrap()), Some(halt), "{}", last_message(&app));
    assert_eq!(unfinished(&app), [], "a run that ended leaves nothing waiting or running");
    match halt {
        StepKind::Check => assert_eq!(stage(&app, StepKind::Eject), Some(Stage::NotRun)),
        _ => assert_eq!(stage(&app, StepKind::Eject), Some(Stage::Failed)),
    }
}

/// However a run's steps begin, are asked to stop and end, only the step under way says
/// "running", with each one before it done and the rest as they were; esc asks to stop it but
/// while it ejects; and once it ends nothing waits or runs, it says where it halted, and that
/// row is selected.
#[hegel::test(test_cases = 100)]
fn prop_a_runs_rows_move_on_with_its_steps(tc: hegel::TestCase) {
    const STAGES: [Option<Stage>; 4] = [None, Some(Stage::Waiting), Some(Stage::Skipped), Some(Stage::NotRun)];
    let Fixture { _dir, mut app, root } = prepared();
    let mut steps = Vec::new();
    for kind in [StepKind::Pull, StepKind::Sync, StepKind::Pack, StepKind::Check, StepKind::Eject] {
        steps.extend(tc.draw(gs::sampled_from(STAGES.to_vec())).map(|s| (kind, s)));
    }
    let before = steps.clone();
    let waiting: Vec<StepKind> = steps.iter().filter(|(_, s)| *s == Stage::Waiting).map(|(k, _)| *k).collect();
    app.job = Some(job(true, false));
    app.set_run = Some(SetRun { job: 99, steps, ..Default::default() });
    let begun = tc.draw(gs::integers::<usize>().max_value(waiting.len()));
    for (i, &kind) in waiting[..begun].iter().enumerate() {
        if tc.draw(gs::booleans()) {
            app.handle_msg(Msg::Step { job: 7, step: kind.id() });
        }
        app.handle_msg(Msg::Step { job: 99, step: kind.id() });
        assert_eq!(app.set_run.as_ref().and_then(SetRun::running), Some(kind));
        for &done in &waiting[..i] {
            assert_eq!(stage(&app, done), Some(Stage::Done), "{done:?} before {kind:?}");
        }
        for &(k, s) in before.iter().filter(|(_, s)| *s != Stage::Waiting) {
            assert_eq!(stage(&app, k), Some(s), "{k:?} isn't the run's");
        }
        if tc.draw(gs::booleans()) {
            let s = fresh_screen(&mut app);
            assert_eq!(s.lines().filter(|l| l.contains("running")).count(), 1, "{s}");
        }
        if tc.draw(gs::booleans()) {
            // Mid-write, as a step's progress says.
            app.job.as_mut().unwrap().committed |= tc.draw(gs::booleans());
            let asked_before = app.job.as_ref().unwrap().cancel.is_cancelled();
            press(&mut app, "\u{1b}");
            let ejecting = kind == StepKind::Eject;
            assert_eq!(app.modal.is_some(), !ejecting, "{kind:?}");
            if !ejecting {
                press(&mut app, "y");
            }
            let asked = app.job.as_ref().unwrap().cancel.is_cancelled();
            assert_eq!(asked, asked_before || !ejecting, "{kind:?}");
            assert!(!app.quit);
        }
    }
    let running = app.set_run.as_ref().and_then(SetRun::running);
    let message = "the drive went away".to_string();
    let (result, halted, said): (Result<Box<Applied>, locallibrary::Error>, _, _) =
        match tc.draw(gs::integers::<u8>().max_value(2)) {
            0 => {
                let ran = tc.draw(gs::integers::<usize>().max_value(begun));
                let stopped = running.filter(|_| tc.draw(gs::booleans()));
                let problems = tc.draw(gs::booleans());
                let steps = waiting[..ran]
                    .iter()
                    .map(|&step| locallibrary::api::StepReport {
                        step,
                        done: Vec::new(),
                        warnings: Vec::new(),
                        reports: Vec::new(),
                    })
                    .collect();
                let stopped_at = stopped.map(|k| locallibrary::api::StepError {
                    step: k.id().into(),
                    kind: "invalid",
                    message: message.clone(),
                });
                let report = locallibrary::api::JobReport { steps, stopped: stopped_at, problems, check: None };
                // It halts where it stopped, or at a step running that the report doesn't name, or at a
                // check that found problems.
                let unnamed = running.filter(|k| !waiting[..ran].contains(k));
                let halted = stopped.or(unnamed).or(problems.then_some(StepKind::Check));
                let said = match (stopped, halted) {
                    (Some(k), _) => Some(format!("stopped at {}: {message}", k.id())),
                    (None, None) => Some("Done: ".to_string()),
                    _ => None,
                };
                let applied = Applied { operation: "set".into(), report: serde_json::Value::Null, job: Some(report) };
                (Ok(Box::new(applied)), halted, said)
            }
            1 => {
                let at = running.map_or("the set", StepKind::id);
                (
                    Err(locallibrary::Error::Cancelled),
                    running,
                    Some(format!("stopped at {at}: the steps before it stay done")),
                )
            }
            _ => {
                let at = running.map_or("the set", StepKind::id);
                (Err(locallibrary::Error::Invalid(message.clone())), running, Some(format!("stopped at {at}: ")))
            }
        };
    // A run asked to stop that ended on its own anyway says the stop came too late.
    let too_late = result.is_ok() && app.job.as_ref().unwrap().cancel.is_cancelled();
    let said = said.map(|s| if too_late { format!("too late to stop: {s}") } else { s });
    app.on_applied(99, root, result);
    assert_eq!(unfinished(&app), [], "a run that ended leaves nothing waiting or running");
    for &(k, s) in before.iter().filter(|(_, s)| *s != Stage::Waiting) {
        assert_eq!(stage(&app, k), Some(s), "{k:?} isn't the run's");
    }
    for &k in &waiting[begun..] {
        assert_eq!(stage(&app, k), Some(Stage::NotRun), "{k:?} never began");
    }
    if let Some(said) = said {
        assert!(last_message(&app).starts_with(&said), "{} isn't {said}", last_message(&app));
    }
    if let Some(halted) = halted {
        assert_eq!(kind_at(app.prepare.selected().unwrap()), Some(halted));
    }
    // Each row the run had says how it ended (a check that ran shows its own state).
    let s = fresh_screen(&mut app);
    let words = [
        (Stage::Failed, "failed"),
        (Stage::Stopped, "stopped"),
        (Stage::Skipped, "skipped"),
        (Stage::NotRun, "not run"),
    ];
    for (k, stage) in app.set_run.as_ref().unwrap().steps.clone() {
        let word = words.iter().find(|(s, _)| *s == stage).map_or("done", |(_, w)| w);
        let ran_check = k == StepKind::Check && stage == Stage::Done;
        assert!(ran_check || s.contains(word), "{k:?} {stage:?}:\n{s}");
    }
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
    assert!(last_message(&app).starts_with("Done: DEMO · ejected "), "{}", last_message(&app));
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
    assert_eq!(last_message(&app), "Done: DEMO");
    // A step running that the report doesn't name halted there.
    running(&mut app, StepKind::Sync);
    ended(&mut app, report(locallibrary::api::JobReport::default()));
    assert_eq!((last_message(&app), stage(&app, StepKind::Sync)), ("Done: DEMO", Some(Stage::Failed)));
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
