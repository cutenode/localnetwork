//! The Done line: what a run of Tonight's steps that went to its end did, under the checklist
//! until one of its drives is plugged in again or written to, or the next run begins. It starts
//! "Ready:" only when the run's check passed against player models with the sync not blocked,
//! else "Done:", and each part says only what the run did: "identical" when the sync ran or the
//! drives matched already, "checked for" the models the check used.

use std::path::PathBuf;

use chrono::{DateTime, Utc};
use locallibrary::api::{JobReport, StepKind};

use super::super::app::App;
use super::super::ui::shown_time;
use super::run::{SetRun, Stage, Synced};

/// The line, and the drives the run took.
pub struct Done {
    pub drives: Vec<PathBuf>,
    pub said: String,
}

/// What the run, gone to its end as `report` says at `now`, did: its drives by the names
/// Prepare gives them, when they were saved, whether they're identical, the player models the
/// check used, and when they were ejected.
pub fn of(app: &App, run: &SetRun, report: &JobReport, now: DateTime<Utc>) -> Done {
    let ran = |k: StepKind| run.stage(k) == Some(Stage::Done);
    let names: Vec<String> = run.drives.iter().map(|r| app.drive_label(r)).collect();
    let mut parts = vec![in_words(&names)];
    if ran(StepKind::Pull) {
        let pulls = report.steps.iter().filter(|s| s.step == StepKind::Pull).flat_map(|s| &s.reports);
        let at = pulls.filter_map(|r| r["snapshot"]["created"].as_str()?.parse::<DateTime<Utc>>().ok()).max();
        parts.push(at.map_or_else(|| "saved".into(), |t| format!("saved {}", shown_time(t, "%H:%M"))));
    }
    if ran(StepKind::Sync) || run.synced == Synced::Matched {
        parts.push("identical".into());
    }
    let mut models: Vec<&str> = Vec::new();
    let check = report.check.as_ref();
    for m in check.iter().flat_map(|c| &c.players).flat_map(|p| &p.models) {
        if !models.contains(&m.as_str()) {
            models.push(m);
        }
    }
    // Every drive checked against player models: one without any only warns, so says nothing.
    let vouched = check.is_some_and(|c| !models.is_empty() && c.players.iter().all(|p| !p.models.is_empty()));
    match check {
        Some(_) if vouched => parts.push(format!("checked for {}", models.join(", "))),
        Some(_) => parts.push("player models not set".into()),
        None => {}
    }
    if ran(StepKind::Eject) {
        parts.push(format!("ejected {}", shown_time(now, "%H:%M")));
    }
    let ready = vouched && run.synced != Synced::Blocked;
    let said = format!("{}: {}", if ready { "Ready" } else { "Done" }, parts.join(" · "));
    Done { drives: run.drives.clone(), said }
}

/// Names as a sentence lists them: "A", "A and B", "A, B and C".
fn in_words(names: &[String]) -> String {
    match names.split_last() {
        Some((last, rest)) if !rest.is_empty() => format!("{} and {last}", rest.join(", ")),
        _ => names.concat(),
    }
}

#[cfg(test)]
mod tests;
