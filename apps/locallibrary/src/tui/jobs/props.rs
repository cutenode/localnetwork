//! Property tests of the job list (`&`): what it lists for any mix of work under way, what the
//! status line and quitting say of it, and what a cancel from it does to each kind.

use hegel::TestCase;
use hegel::generators as gs;

use super::super::app::testing::{app_with, job, last_message, library, press};
use super::super::ui::screen;
use super::*;

/// Work a case sets under way, in the order the list shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Running {
    Plan,
    Write,
    /// A write asked to stop that hasn't yet.
    WriteStopping,
    /// A write past the point where it can stop.
    WriteCommitted,
    Profile,
    ReadingDrive,
    ReadingStatus,
}

impl Running {
    /// What can be done about it, as the list should say.
    fn stop(self) -> Stop {
        match self {
            Running::Plan | Running::Write | Running::Profile => Stop::Can,
            Running::WriteStopping => Stop::Stopping,
            Running::WriteCommitted => Stop::TooLate,
            Running::ReadingDrive | Running::ReadingStatus => Stop::Finishes,
        }
    }
}

const JOBS: [Running; 4] = [Running::Plan, Running::Write, Running::WriteStopping, Running::WriteCommitted];

/// Each row's label and what can be done about it.
fn listed(app: &App) -> Vec<(String, Stop)> {
    rows(app).into_iter().map(|r| (r.label, r.stop)).collect()
}

/// Any mix of a job, a profile build and reads under way: the list has a row for each, in order,
/// offering a cancel only where one stops; the status line names the first and quitting asks
/// about them all. A cancel stops what it can (a write only once it's safe to), and on a row that
/// can't stop it says why and changes nothing.
#[hegel::test(test_cases = 100)]
fn prop_the_job_list_offers_a_cancel_only_where_one_stops(tc: TestCase) {
    let (mut app, _dir) = app_with(library());
    let mut running = Vec::new();
    if let Some(j) = tc.draw(gs::optional(gs::sampled_from(&JOBS[..]))) {
        let writing = j != Running::Plan;
        app.job = Some(job(writing, j == Running::WriteCommitted));
        if j == Running::WriteStopping {
            app.job.as_ref().unwrap().cancel.cancel();
        }
        running.push(j);
    }
    for (kind, on) in [(Running::Profile, tc.draw(gs::booleans())), (Running::ReadingDrive, tc.draw(gs::booleans()))] {
        if on {
            running.push(kind);
        }
    }
    app.profile.loading = running.contains(&Running::Profile);
    app.loading = running.contains(&Running::ReadingDrive).then(|| "Reading DNA…".to_string());
    app.status_loading = tc.draw(gs::booleans());
    if app.status_loading {
        running.push(Running::ReadingStatus);
    }

    let before = listed(&app);
    assert_eq!(
        before.iter().map(|(_, s)| *s).collect::<Vec<_>>(),
        running.iter().map(|r| r.stop()).collect::<Vec<_>>()
    );
    let s = screen(&mut app, 120, 40);
    for (at, (label, _)) in before.iter().enumerate() {
        assert_eq!(s.contains(label.as_str()), at == 0, "the status line names {label:?} only first: {s}");
    }

    app.perform(Act::Quit, None);
    match (&app.modal, before.len()) {
        (None, 0) => {
            assert!(app.quit, "with nothing under way it quits at once");
            app.quit = false;
        }
        (Some(Modal::Ask(q, _)), 1) => assert!(q.starts_with(&format!("{} is under way", before[0].0)), "{q}"),
        (Some(Modal::Ask(q, _)), n) => assert!(q.starts_with(&format!("{n} jobs are under way")), "{q}"),
        _ => panic!("quitting with {} under way asked nothing", before.len()),
    }
    app.modal = None;

    press(&mut app, "&");
    let s = screen(&mut app, 100, 30);
    assert_eq!(s.contains("Nothing's running."), running.is_empty(), "{s}");
    for (label, stop) in &before {
        let line = s.lines().find(|l| l.contains(label.as_str())).unwrap_or_else(|| panic!("no row for {label}: {s}"));
        assert_eq!(line.contains("enter cancels"), *stop == Stop::Can, "{line}");
    }
    let Some(&kind) = running.get(tc.draw(gs::integers::<usize>().max_value(running.len().saturating_sub(1)))) else {
        return;
    };
    let at = running.iter().position(|r| *r == kind).unwrap();
    press(&mut app, &"j".repeat(at));
    let said = last_message(&app).to_string();
    let label = before[at].0.clone();
    press(&mut app, "\n");
    assert!(matches!(app.modal, Some(Modal::Jobs(_))), "the list stays open");
    match kind {
        Running::Plan => {
            assert!(app.job.is_none());
            assert_eq!(last_message(&app), "cancelled");
        }
        Running::Write => {
            assert!(app.job.as_ref().unwrap().cancel.is_cancelled());
            assert_eq!(listed(&app)[at], (label, Stop::Stopping));
        }
        Running::Profile => {
            assert!(!app.profile.loading);
            assert_eq!(last_message(&app), "stopped");
        }
        _ => {
            let why = match kind {
                Running::WriteStopping => said,
                Running::WriteCommitted => format!("{label}: too late to stop"),
                _ => format!("{label}: it finishes on its own"),
            };
            assert_eq!(last_message(&app), why);
            assert_eq!(listed(&app), before, "nothing changes");
        }
    }
}
