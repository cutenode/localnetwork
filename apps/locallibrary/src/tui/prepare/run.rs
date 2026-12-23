//! Tonight's steps as one job (`g`, or `t` from the step selected): where each row stands as the
//! job goes, moved on by the message each step sends as it begins, and where it halted once it's
//! done. The plan and the run are the library's (`set_job_plan`); this only shows them.

use std::path::PathBuf;

use locallibrary::api::{JobPlan, JobReport, SYNC_BLOCKED, SYNC_MATCHED, StepKind};
use locallibrary::op::{AnyPlanned, Planned};
use locallibrary::{Error, Vault};
use ratatui::text::Span;

use super::super::app::{App, Level};
use super::super::drives::{Checked, Report, check_lines};
use super::super::edits::{Modal, describe};
use super::super::icons;
use super::super::keymap::Act;
use super::super::theme::{self, faint, text};
use super::super::ui::spinner;
use super::{STEPS, done, state};

/// Where a step of the job stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stage {
    Waiting,
    Running,
    Done,
    /// Above the step it was run from.
    Skipped,
    /// The plan said it wouldn't run, or the job halted before it.
    NotRun,
    Failed,
    /// Stopped while it ran.
    Stopped,
}

/// What the plan said of a sync that doesn't run: the drives match already, or none is newer
/// than all the others.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Synced {
    #[default]
    Other,
    Matched,
    Blocked,
}

/// A run of tonight's steps: the job running them, each step's stage, the drives it checks, and
/// what the plan said of a sync that doesn't run.
#[derive(Default)]
pub struct SetRun {
    pub job: u64,
    pub steps: Vec<(StepKind, Stage)>,
    pub drives: Vec<PathBuf>,
    pub synced: Synced,
}

impl SetRun {
    /// The run `plan` makes as `job`, when it's a set's.
    pub fn of(job: u64, plan: &dyn AnyPlanned) -> Option<SetRun> {
        let p = plan.as_any().downcast_ref::<Planned<JobPlan>>().filter(|p| p.operation == "set")?;
        let stage = |runs: bool, reason: Option<&str>| match (runs, reason) {
            (true, _) => Stage::Waiting,
            (false, Some("skipped")) => Stage::Skipped,
            _ => Stage::NotRun,
        };
        let steps = p.plan.steps.iter().map(|s| (s.step, stage(s.runs, s.reason.as_deref()))).collect();
        let sync = p.plan.steps.iter().find(|s| s.step == StepKind::Sync).and_then(|s| s.reason.as_deref());
        let synced = match sync {
            Some(SYNC_MATCHED) => Synced::Matched,
            Some(SYNC_BLOCKED) => Synced::Blocked,
            _ => Synced::Other,
        };
        let drives = p.plan.targets.iter().map(|t| t.root.clone()).collect();
        Some(SetRun { job, steps, drives, synced })
    }

    /// Whether it ejects the drives once the rest is done.
    pub fn ejects(&self) -> bool {
        self.stage(StepKind::Eject) == Some(Stage::Waiting)
    }

    pub fn running(&self) -> Option<StepKind> {
        self.steps.iter().find(|(_, s)| *s == Stage::Running).map(|(k, _)| *k)
    }

    pub(super) fn stage(&self, kind: StepKind) -> Option<Stage> {
        self.steps.iter().find(|(k, _)| *k == kind).map(|(_, s)| *s)
    }

    fn set(&mut self, kind: StepKind, to: Stage) {
        self.steps.iter_mut().filter(|(k, _)| *k == kind).for_each(|(_, s)| *s = to);
    }

    /// The step `id` began: the one running before it is done.
    fn begin(&mut self, id: &str) {
        for (kind, stage) in &mut self.steps {
            match *stage {
                Stage::Running => *stage = Stage::Done,
                _ if kind.id() == id => *stage = Stage::Running,
                _ => {}
            }
        }
    }

    /// The job ended at the step running (failed, or stopped when asked to), and none after it
    /// runs.
    fn halt(&mut self, at: Stage) -> Option<StepKind> {
        let halted = self.running();
        for (_, stage) in &mut self.steps {
            *stage = match *stage {
                Stage::Running => at,
                Stage::Waiting => Stage::NotRun,
                s => s,
            };
        }
        halted
    }

    /// What the job's report says: each step that ran is done, and it halted at the step it
    /// stopped at, or at a check that found problems (shown as the check's own state).
    fn finish(&mut self, report: &JobReport) -> Option<StepKind> {
        for s in &report.steps {
            self.set(s.step, Stage::Done);
        }
        let stopped = report.stopped.as_ref().and_then(|e| StepKind::parse(&e.step).ok());
        if let Some(step) = stopped {
            self.set(step, Stage::Running);
        }
        let halted = self.halt(Stage::Failed);
        halted.or(report.problems.then_some(StepKind::Check))
    }
}

/// The job step a row of Prepare runs, for Tonight's steps that are one.
pub fn kind(act: Option<Act>) -> Option<StepKind> {
    match act? {
        Act::Pull => Some(StepKind::Pull),
        Act::SyncGroup => Some(StepKind::Sync),
        Act::Pack => Some(StepKind::Pack),
        Act::SetPrep => Some(StepKind::Check),
        Act::Eject => Some(StepKind::Eject),
        _ => None,
    }
}

/// What a row says while a run has it, in words with a mark: none for a check that ran, which
/// says how it went itself.
pub fn state(app: &App, act: Option<Act>) -> Option<Vec<Span<'static>>> {
    let step = kind(act)?;
    let c = theme::current();
    let said = match app.set_run.as_ref()?.stage(step)? {
        Stage::Waiting => vec![Span::styled("waiting", faint())],
        Stage::Running => state::marked(icons::BUSY.get(), "running", c.accent),
        Stage::Done if step == StepKind::Check => return None,
        Stage::Done => state::marked(icons::CHECK.get(), "done", c.good),
        Stage::Skipped => vec![Span::styled("skipped", faint())],
        Stage::NotRun => vec![Span::styled("not run", faint())],
        Stage::Failed => state::marked(icons::CROSS.get(), "failed", c.critical),
        Stage::Stopped => vec![Span::styled("stopped", text())],
    };
    Some(said)
}

/// The running row's state as this frame draws it: the spinner turns, or holds still with
/// reduced motion.
pub fn running(app: &App) -> Span<'static> {
    Span::styled(format!("running {}", spinner(app)), theme::fg(theme::current().accent))
}

/// `t`: the step to run from, the one selected (all of them from the drives or players rows).
pub fn from_selected(app: &App) -> Result<Option<StepKind>, &'static str> {
    let step = app.prepare.selected().and_then(|i| STEPS.get(i));
    match step {
        Some(s) if s.group == super::Group::Tonight => Ok(kind(s.act)),
        _ => Err("select one of Tonight's steps to run from"),
    }
}

impl App {
    /// `g` and `t`: tonight's drives ready for a set in one job, asked about once (see
    /// `drives::run_set`). The first run for an export with no player models picks them
    /// instead, once.
    pub(in crate::tui) fn plan_set(
        &mut self,
        root: PathBuf,
        req: locallibrary::api::SetJobRequest,
        from: Option<StepKind>,
    ) {
        let export = self.drives.iter().find(|d| d.root == root).and_then(|d| self.export_id(d));
        let vault_root = self.vault_root.clone();
        self.task("Planning".into(), move |ctx| {
            locallibrary::op::allow_measuring(true);
            let vault = Vault::open(&vault_root)?;
            let plan = locallibrary::api::set_job_plan(&vault, &req, ctx)?;
            let plan = match from {
                Some(step) => plan.from_step(step),
                None => plan,
            };
            let no_models = export.is_some() && vault.player_models()?.for_export(export).0.is_empty();
            Ok(Box::new(move |app: &mut App| {
                if let Some(id) = export.filter(|id| no_models && !app.players_asked.contains(id)) {
                    app.players_asked.push(id);
                    return app.players();
                }
                app.planned(root, None, Ok(Box::new(plan)));
            }))
        });
    }

    /// A step of the job under way began: a cancel waits for the next step no longer, and
    /// Prepare's rows move on.
    pub(in crate::tui) fn on_step(&mut self, job: u64, step: &'static str) {
        let Some(j) = self.job.as_mut().filter(|j| j.id == job) else { return };
        // Ejecting can't be stopped part way.
        j.committed = step == StepKind::Eject.id();
        let Some(run) = self.set_run.as_mut().filter(|r| r.job == job) else { return };
        run.begin(step);
        // The last run's Done line says what's true no longer.
        self.done = None;
        if !j.cancel.is_cancelled() {
            j.detail = StepKind::parse(step).map_or_else(|_| step.to_string(), |k| k.title().to_lowercase());
        }
        self.prepare_states.forget();
    }

    /// The job running tonight's steps, past the point a write can stop but not ejecting: a
    /// cancel then stops it once the step under way is done.
    pub(in crate::tui) fn stops_after_step(&self) -> bool {
        let running = self.set_run.as_ref().filter(|r| self.job.as_ref().is_some_and(|j| j.id == r.job));
        running.and_then(SetRun::running).is_some_and(|k| k != StepKind::Eject)
    }

    /// Whether the job under way can't be stopped now.
    pub(in crate::tui) fn too_late_to_stop(&self) -> bool {
        self.job.as_ref().is_some_and(|j| j.committed) && !self.stops_after_step()
    }

    /// The run's report: each row where it got to, the check's results kept (and shown, when it
    /// found problems), and a halt names its step with that row selected.
    pub(in crate::tui) fn set_done(&mut self, report: &JobReport) {
        let Some(run) = self.set_run.as_mut() else { return };
        let halted = run.finish(report);
        let drives = run.drives.clone();
        self.prepare_states.forget();
        self.done = None;
        if let Some(check) = &report.check {
            let players = check.players.iter().all(|p| !p.models.is_empty());
            let (problems, warnings) = (check.problems, check.warnings);
            self.fixes = super::super::plugins::checks::fixes(&drives, check);
            self.checked = Some(Checked {
                drives: drives.clone(),
                problems,
                warnings,
                players,
                changed: false,
                at: loclib_model::timestamp::now(),
            });
        }
        self.refresh_drives();
        self.refresh_status();
        self.history = None;
        // A run that went to its end says what it did, and Prepare keeps saying it.
        let Some(step) = halted else {
            let run = self.set_run.as_ref().expect("the run that ended");
            let done = done::of(self, run, report, loclib_model::timestamp::now());
            self.toast(done.said.clone(), Level::Info);
            self.done = Some(done);
            return;
        };
        self.select_step(step);
        match (&report.stopped, &report.check) {
            (Some(e), _) => self.toast(format!("stopped at {}: {}", step.id(), e.message), Level::Error),
            (None, Some(check)) => {
                let first = drives.first().cloned().unwrap_or_default();
                let lines = check_lines(check, &self.lane_lines(&first, &drives));
                let title = format!("Check · {}", check.drives.join(", "));
                self.toast("stopped at check: the drives stay in until it passes", Level::Error);
                self.modal = Some(Modal::Report(Report { title, lines, scroll: 0 }));
            }
            (None, None) => {}
        }
    }

    /// The run ended without a report: stopped when asked to, or failed.
    pub(in crate::tui) fn set_failed(&mut self, e: &Error, drive: &str) {
        let cancelled = matches!(e, Error::Cancelled);
        let halted = self.set_run.as_mut().and_then(|r| r.halt(if cancelled { Stage::Stopped } else { Stage::Failed }));
        self.prepare_states.forget();
        self.refresh_status();
        let step = halted.map_or("the set", StepKind::id);
        if let Some(halted) = halted {
            self.select_step(halted);
        }
        let said = match cancelled {
            true => format!("stopped at {step}: the steps before it stay done"),
            false => format!("stopped at {step}: {}", describe(e, drive)),
        };
        self.toast(said, if cancelled { Level::Info } else { Level::Error });
    }

    /// Select `step`'s row in Prepare.
    fn select_step(&mut self, step: StepKind) {
        let row = STEPS.iter().position(|s| kind(s.act) == Some(step));
        self.prepare.select(row.or(self.prepare.selected()));
    }
}

#[cfg(test)]
mod tests;
