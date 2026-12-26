use std::path::Path;

use chrono::{TimeZone, Utc};
use hegel::generators as gs;
use locallibrary::api::{JobReport, StepReport};
use locallibrary::check::{CheckReport, DrivePlayers, PlayersFrom};
use locallibrary::{Device, DeviceInfo};
use tempfile::TempDir;

use super::super::super::app::testing::{blank, job, last_message};
use super::super::super::app::{Msg, View};
use super::super::super::edits::Applied;
use super::super::super::ui::screen;
use super::super::{done_lines, room, row_at};
use super::*;

const MODELS: [&str; 3] = ["CDJ-3000X", "XDJ-AZ", "CDJ-2000NXS2"];

/// Prepare with `n` drives plugged in, the first a Windows drive named SD at `E:\`, and the
/// names Prepare gives them.
fn plugged(n: usize) -> (App, TempDir, Vec<PathBuf>, &'static str) {
    let (mut app, dir) = blank(View::Prepare);
    let info = Device::open(dir.path()).unwrap().info();
    let roots: Vec<PathBuf> =
        (0..n).map(|i| if i == 0 { PathBuf::from(r"E:\") } else { dir.path().join(format!("D{i}")) }).collect();
    let name = |i: usize| if i == 0 { "SD".to_string() } else { format!("D{i}") };
    app.drives = (roots.iter().enumerate())
        .map(|(i, r)| DeviceInfo { root: r.clone(), name: Some(name(i)), volume_name: name(i), ..info.clone() })
        .collect();
    let names = ["SD (E:)", "SD (E:) and D1", "SD (E:), D1 and D2"][n - 1];
    (app, dir, roots, names)
}

/// A check of each drive against the models in `models` (an empty list: none set for it).
fn check(models: &[Vec<&str>]) -> CheckReport {
    let players = |m: &Vec<&str>| DrivePlayers {
        drive: "D".into(),
        models: m.iter().map(ToString::to_string).collect(),
        from: if m.is_empty() { PlayersFrom::None } else { PlayersFrom::Given },
        export: None,
    };
    CheckReport {
        drives: Vec::new(),
        items: Vec::new(),
        problems: 0,
        warnings: 0,
        players: models.iter().map(players).collect(),
        unloadable: Vec::new(),
        audio: Vec::new(),
        loudness: Vec::new(),
    }
}

/// A write that isn't a set's run.
fn edited() -> Applied {
    Applied { operation: "edit".into(), report: serde_json::Value::Null, job: None }
}

fn ran(step: StepKind, reports: Vec<serde_json::Value>) -> StepReport {
    StepReport { step, done: Vec::new(), warnings: Vec::new(), reports }
}

/// Whatever a run that went to its end did, its line names its drives as Prepare does, starts
/// "Ready:" only when its check used player models for every drive and its sync wasn't blocked,
/// says "identical" only when the sync ran or the drives matched, "checked for" only the models
/// the check used, and when they were saved and ejected only when they were.
#[hegel::test(test_cases = 100)]
fn prop_the_done_line_says_only_what_the_run_did(tc: hegel::TestCase) {
    let n = tc.draw(gs::integers::<usize>().min_value(1).max_value(3));
    let (app, _dir, roots, names) = plugged(n);
    let stage = |tc: &hegel::TestCase| tc.draw(gs::sampled_from(vec![Stage::Done, Stage::NotRun, Stage::Skipped]));
    let (pull, eject) = (stage(&tc), stage(&tc));
    let synced = tc.draw(gs::sampled_from(vec![Synced::Other, Synced::Matched, Synced::Blocked]));
    // A sync the plan said wouldn't run, for a reason the run tells apart, didn't run.
    let sync = if synced == Synced::Other { stage(&tc) } else { Stage::NotRun };
    let models: Option<Vec<Vec<&str>>> = tc.draw(gs::booleans()).then(|| {
        let some = |tc: &hegel::TestCase| tc.draw(gs::integers::<usize>().max_value(MODELS.len()));
        (0..n).map(|_| MODELS[..some(&tc)].to_vec()).collect()
    });
    // Each drive saved at its own minute (or a report without a snapshot): the line says the last.
    let minutes: Vec<Option<u32>> = (0..tc.draw(gs::integers::<usize>().max_value(3)))
        .map(|_| tc.draw(gs::booleans()).then(|| tc.draw(gs::integers::<u32>().max_value(59))))
        .collect();
    let at = |m: u32| Utc.with_ymd_and_hms(2026, 6, 15, 21, m, 0).unwrap();
    let pull_reports = (minutes.iter())
        .map(|m| m.map_or_else(|| serde_json::json!({}), |m| serde_json::json!({ "snapshot": { "created": at(m) } })))
        .collect();
    let saved_at = minutes.iter().flatten().max().map(|&m| at(m));
    let steps =
        [(StepKind::Pull, pull), (StepKind::Sync, sync), (StepKind::Check, Stage::Done), (StepKind::Eject, eject)];
    let run = SetRun { job: 99, steps: steps.to_vec(), drives: roots.clone(), synced };
    let report = JobReport {
        steps: vec![ran(StepKind::Pull, pull_reports)],
        check: models.as_deref().map(check),
        ..Default::default()
    };
    let now = Utc.with_ymd_and_hms(2026, 6, 15, 22, 5, 0).unwrap();

    let done = of(&app, &run, &report, now);
    assert_eq!(done.drives, roots);
    let said = done.said.as_str();
    let vouched = models.as_ref().is_some_and(|m| m.iter().all(|m| !m.is_empty()));
    let ready = vouched && synced != Synced::Blocked;
    let prefix = if ready { "Ready: " } else { "Done: " };
    assert!(said.starts_with(&format!("{prefix}{names}")), "{said}");
    assert_eq!(said.contains("identical"), sync == Stage::Done || synced == Synced::Matched, "{said}");
    let used: Vec<&str> =
        MODELS.iter().copied().filter(|m| models.iter().flatten().flatten().any(|u| u == m)).collect();
    let checked_for = format!("checked for {}", used.join(", "));
    assert_eq!(said.contains(&checked_for) && !used.is_empty(), vouched, "{said}");
    assert_eq!(said.contains("checked for"), vouched, "{said}");
    assert_eq!(said.contains("player models not set"), models.is_some() && !vouched, "{said}");
    let saved = saved_at.map_or_else(|| "saved".to_string(), |t| format!("saved {}", shown_time(t, "%H:%M")));
    assert_eq!(said.contains(&saved), pull == Stage::Done, "{said}");
    assert_eq!(said.contains(&format!("ejected {}", shown_time(now, "%H:%M"))), eject == Stage::Done, "{said}");
}

const STEPS: [StepKind; 4] = [StepKind::Pull, StepKind::Sync, StepKind::Check, StepKind::Eject];

/// Tonight's steps under way for `roots`.
fn start(app: &mut App, roots: &[PathBuf]) {
    app.job = Some(job(true, false));
    let steps = STEPS.map(|k| (k, Stage::Waiting)).to_vec();
    app.set_run = Some(SetRun { job: 99, steps, drives: roots.to_vec(), ..Default::default() });
}

/// The run's end: every step done with this check, or stopped at eject.
fn end(app: &mut App, roots: &[PathBuf], check: Option<CheckReport>, stopped: bool) {
    let stopped = stopped.then(|| locallibrary::api::StepError {
        step: StepKind::Eject.id().into(),
        kind: "invalid",
        message: "busy".into(),
    });
    let report = JobReport { steps: STEPS.map(|k| ran(k, Vec::new())).to_vec(), check, stopped, ..Default::default() };
    let applied = Applied { operation: "set".into(), report: serde_json::Value::Null, job: Some(report) };
    app.on_applied(99, roots[0].clone(), Ok(Box::new(applied)));
}

/// A write that touched `root`.
fn write_to(app: &mut App, root: &Path) {
    app.job = Some(job(true, false));
    app.job.as_mut().unwrap().touched = vec![root.to_path_buf()];
    app.on_applied(99, root.to_path_buf(), Ok(Box::new(edited())));
}

/// A run that ends with eject says so under the checklist and in the status line, and keeps it
/// while the drives are out and other drives come and go. One of its drives plugged in again
/// takes it away, and the steps then have the line it took back. A write to one of them, a run
/// that halts and the next run's first step each take it away too.
#[test]
fn the_ready_line_stays_until_a_drive_comes_back() {
    let (mut app, dir, roots, _) = plugged(2);
    let other = DeviceInfo { root: dir.path().join("OTHER"), name: Some("OTHER".into()), ..app.drives[1].clone() };
    let plugged_in = app.drives.clone();
    start(&mut app, &roots);
    end(&mut app, &roots, Some(check(&[vec!["CDJ-3000X"], vec!["CDJ-3000X", "XDJ-AZ"]])), false);
    let said = app.done.as_ref().map(|d| d.said.clone()).expect("a Done line");
    assert!(
        said.starts_with("Ready: SD (E:) and D1 · saved · identical · checked for CDJ-3000X, XDJ-AZ · ejected "),
        "{said}"
    );
    assert_eq!(last_message(&app), said);
    assert!(screen(&mut app, 160, 45).contains(&said));
    // Wrapped in a narrow pane, taking the steps' last lines: a click there selects none.
    let s = screen(&mut app, 80, 24);
    assert!(s.contains("Ready: SD (E:) and D1"), "{s}");
    let inner = app.areas.prepare.inner(ratatui::layout::Margin::new(1, 1));
    let last = room(inner.height, &done_lines(&app, inner.width));
    assert!(last < usize::from(inner.height) - 1, "the line takes the steps' last lines");
    assert_eq!(row_at(&app, last), None);

    // The drives out, then another one in.
    app.handle_msg(Msg::Drives(Vec::new()));
    app.handle_msg(Msg::Drives(vec![other.clone()]));
    assert!(app.done.is_some());
    app.handle_msg(Msg::Drives(vec![other, plugged_in[1].clone()]));
    assert!(app.done.is_none());
    screen(&mut app, 80, 24);
    assert!(row_at(&app, last).is_some(), "the steps have their lines back");

    // Without player models, or after a halt.
    start(&mut app, &roots);
    end(&mut app, &roots, Some(check(&[Vec::new(), vec!["XDJ-AZ"]])), false);
    let said = app.done.as_ref().map(|d| d.said.as_str()).unwrap_or_default();
    assert!(said.starts_with("Done: ") && said.contains("player models not set") && !said.contains("checked for"));
    start(&mut app, &roots);
    end(&mut app, &roots, None, true);
    assert!(app.done.is_none(), "a run that halted says where instead");

    // A write elsewhere, then to one of its drives, then the next run's first step.
    start(&mut app, &roots);
    end(&mut app, &roots, None, false);
    write_to(&mut app, &dir.path().join("UNRELATED"));
    assert!(app.done.is_some(), "a write elsewhere leaves it");
    write_to(&mut app, &roots[1]);
    assert!(app.done.is_none());
    start(&mut app, &roots);
    end(&mut app, &roots, None, false);
    start(&mut app, &roots);
    app.handle_msg(Msg::Step { job: 99, step: StepKind::Pull.id() });
    assert!(app.done.is_none());
}

/// Whatever happens after a run, at any size, its line stays drawn under the steps, and no click
/// there selects a step, until one of its drives comes back in, a write touches one, or the next
/// run begins.
#[hegel::test(test_cases = 50)]
fn prop_the_done_line_goes_only_when_what_it_says_may_change(tc: hegel::TestCase) {
    let n = tc.draw(gs::integers::<usize>().min_value(1).max_value(3));
    let (mut app, dir, roots, names) = plugged(n);
    let infos = app.drives.clone();
    let other = DeviceInfo { root: dir.path().join("OTHER"), ..infos[0].clone() };
    start(&mut app, &roots);
    let halts = tc.draw(gs::booleans());
    end(&mut app, &roots, tc.draw(gs::booleans()).then(|| check(&vec![vec!["XDJ-AZ"]; n])), halts);
    let mut shown = !halts;
    // The drives as last listed: the run's, all still in.
    let mut present: Vec<DeviceInfo> = infos.clone();
    app.handle_msg(Msg::Drives(present.clone()));
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(6)) {
        let i = tc.draw(gs::integers::<usize>().max_value(n - 1));
        let listed = |present: &[DeviceInfo], root: &Path| present.iter().any(|d| d.root == root);
        match tc.draw(gs::integers::<u8>().max_value(5)) {
            0 => present.retain(|d| d.root != roots[i]),
            1 => {
                if !listed(&present, &roots[i]) {
                    present.push(infos[i].clone());
                    shown = false;
                }
            }
            2 => {
                if !listed(&present, &other.root) {
                    present.push(other.clone());
                }
            }
            3 => write_to(&mut app, &dir.path().join("UNRELATED")),
            4 => {
                write_to(&mut app, &roots[i]);
                shown = false;
            }
            _ => {
                start(&mut app, &roots);
                app.handle_msg(Msg::Step { job: 99, step: StepKind::Pull.id() });
                shown = false;
            }
        }
        app.handle_msg(Msg::Drives(present.clone()));
        assert_eq!(app.done.is_some(), shown);
    }

    let (w, h) = (
        tc.draw(gs::integers::<u16>().min_value(60).max_value(200)),
        tc.draw(gs::integers::<u16>().min_value(20).max_value(50)),
    );
    let s = screen(&mut app, w, h);
    let inner = app.areas.prepare.inner(ratatui::layout::Margin::new(1, 1));
    let lines = done_lines(&app, inner.width);
    assert_eq!(lines.is_empty(), !shown);
    let first = lines.first().map(|l| l.trim_end().to_string()).unwrap_or_default();
    assert!(s.contains(&first), "{first:?} not drawn:\n{s}");
    if shown {
        assert!(first.contains(names.split(' ').next().unwrap()), "{first}");
    }
    let steps = room(inner.height, &lines);
    for line in steps..usize::from(inner.height) {
        assert_eq!(row_at(&app, line), None, "line {line} is the Done line's");
    }
}
