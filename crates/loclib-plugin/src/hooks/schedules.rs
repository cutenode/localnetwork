//! Schedules: one of a plugin's commands, run every so many hours by the computer's own scheduler
//! once the user turns it on (its plugin's setting `schedules.<name>`), so it runs with nothing
//! open. No feature and no method: each run is the command, run once from the command line.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::hooks::commands::Command;
use crate::manifest::{invalid, shown, unique_names};
use crate::{Manifest, ManifestError, Where};

/// The most hours between runs: a schedule runs at least daily, and its command decides whether
/// there's anything to do (a backup every few days looks at how old the last one is). Every
/// scheduler takes every hour from 1 to 24 as it is (Task Scheduler's hourly runs stop at 23).
pub const MAX_HOURS: u32 = 24;

/// `contributes.schedules`: a command of the plugin's own, run every `every_hours`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Schedule {
    /// What it's called among the plugin's schedules: its switch is the setting
    /// `schedules.<name>`.
    pub name: String,
    /// What the user reads beside that switch.
    pub title: String,
    /// One of its commands, about the collection alone (no drive is named), not planned first
    /// (nobody is there to confirm a plan) and requiring no params (none are given).
    pub command: String,
    /// Hours between runs, 1 to 24.
    pub every_hours: u32,
}

impl Schedule {
    /// How often it runs, as people say it (`every hour`, `every 6 hours`).
    pub fn every(&self) -> String {
        match self.every_hours {
            1 => "every hour".into(),
            24 => "every day".into(),
            n => format!("every {n} hours"),
        }
    }
}

/// `contributes.schedules`: names, titles, hours, and a command a schedule can run.
pub(crate) fn validate(m: &Manifest) -> Result<(), ManifestError> {
    let (at, c) = ("contributes.schedules", &m.contributes);
    unique_names(at, "name", c.schedules.iter().map(|x| x.name.as_str()).enumerate())?;
    for (i, x) in c.schedules.iter().enumerate() {
        shown(format!("{at}[{i}].title"), &x.title)?;
        if !(1..=MAX_HOURS).contains(&x.every_hours) {
            return Err(invalid(
                format!("{at}[{i}].every_hours"),
                format!("is 1 to {MAX_HOURS}, not {}", x.every_hours),
            ));
        }
        let command = c.commands.iter().find(|k| k.name == x.command);
        let command = command.ok_or_else(|| {
            invalid(format!("{at}[{i}].command"), format!("{:?} isn't one of its commands", x.command))
        })?;
        if let Some(why) = unrunnable(command) {
            return Err(invalid(format!("{at}[{i}].command"), format!("{:?} {why}", x.command)));
        }
    }
    Ok(())
}

/// Why a schedule can't run `command` with nobody there, if it can't.
fn unrunnable(command: &Command) -> Option<&'static str> {
    if command.offered != [Where::Collection] {
        return Some("isn't about the collection alone (`\"where\": [\"collection\"]`): a schedule names no drive");
    }
    if command.plan {
        return Some("is planned first: nobody is there to confirm a schedule's plan");
    }
    let required = command.params.as_ref().and_then(|p| p["required"].as_array());
    if required.is_some_and(|r| !r.is_empty()) {
        return Some("requires params, which a schedule gives none");
    }
    None
}
