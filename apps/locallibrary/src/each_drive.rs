//! The commands that, given no drive, take what's mounted: a read of a library reads each mounted
//! export once (from its lead clone), a read of something each drive keeps for itself reads each
//! drive, and a write plans each export on its lead clone (reaching the others), asks once and
//! writes each.

use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::{Result, bail};
use console::style;
use locallibrary::Vault;
use locallibrary::api;
use locallibrary::op::{Operation, Planned};
use locallibrary::progress::Ctx;
use schemars::JsonSchema;
use serde::Serialize;

use crate::output::{self, JsonError, Outcome, Output, dim};

/// What a read found: on the drive it was given, or on each mounted rekordbox drive (when it was
/// given none, even if only one is mounted, so `--json` prints the same shape whatever is plugged
/// in).
// Described as `--json` prints it (see [`Reads::emit`]).
#[derive(JsonSchema)]
#[serde(untagged)]
#[schemars(inline)]
pub enum Reads<T> {
    One(T),
    Each(Vec<DriveRead<T>>),
}

/// One drive's part of a read of every mounted drive: what was read, or why it couldn't be (as
/// `--json` prints any error, see [`output::error_json`]).
#[derive(Serialize, JsonSchema)]
#[schemars(inline)]
pub struct DriveRead<T> {
    pub drive: String,
    pub root: PathBuf,
    pub result: Option<T>,
    pub error: Option<JsonError>,
}

/// One drive's part of a write to several (see [`apply_each`]): its report, or why it failed.
#[derive(Serialize, JsonSchema)]
#[schemars(inline)]
pub struct DriveWritten<R> {
    pub drive: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report: Option<R>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<JsonError>,
}

/// Read `drive` (an export or an drive), or else each mounted export once, from its lead clone,
/// and each mounted rekordbox drive of no export. An export that can't be read doesn't stop the
/// others: it's said on stderr, before any pager starts. When none could be read, the first one's
/// error is the read's, as it is reading an drive by name.
pub fn read<T>(drive: Option<String>, read: impl Fn(String) -> locallibrary::Result<T>) -> Result<Reads<T>> {
    read_from(drive, api::library_reads, read)
}

/// [`read`] of what each drive keeps for itself (its undo copies, space, My Settings, history lists):
/// given no drive, every mounted rekordbox drive, clones included.
pub fn read_each_drive<T>(drive: Option<String>, read: impl Fn(String) -> locallibrary::Result<T>) -> Result<Reads<T>> {
    read_from(drive, api::drive_candidates, read)
}

fn read_from<T>(
    drive: Option<String>,
    candidates: fn(Option<&Vault>) -> Vec<api::DriveCandidate>,
    read: impl Fn(String) -> locallibrary::Result<T>,
) -> Result<Reads<T>> {
    let mounted = match drive {
        Some(drive) => return Ok(Reads::One(read(drive)?)),
        None => candidates(None),
    };
    if mounted.is_empty() {
        // None mounted is a usage error, as `drive_or_default` makes it.
        let none =
            locallibrary::Error::NotFound("a mounted rekordbox drive (plug one in, or give its mount path)".into());
        return Err(crate::jobs_cmd::usage_of(none));
    }
    let mut results = Vec::new();
    for d in mounted {
        match read(d.root.display().to_string()) {
            Err(locallibrary::Error::Cancelled) => return Err(locallibrary::Error::Cancelled.into()),
            r => results.push((d, r)),
        }
    }
    if results.iter().all(|(_, r)| r.is_err())
        && let (_, Err(e)) = results.swap_remove(0)
    {
        return Err(e.into());
    }
    let reads = results
        .into_iter()
        .map(|(d, r)| {
            let (result, error) = match r {
                Ok(r) => (Some(r), None),
                Err(e) => {
                    output::diag(format!("{} left out: {e}", d.name));
                    (None, Some(output::library_error_json(&e)))
                }
            };
            DriveRead { drive: d.name, root: d.root, result, error }
        })
        .collect();
    Ok(Reads::Each(reads))
}

impl<T> DriveRead<T> {
    /// Its result made into `f`'s.
    pub fn map<U>(self, f: impl FnOnce(T) -> U) -> DriveRead<U> {
        DriveRead { drive: self.drive, root: self.root, result: self.result.map(f), error: self.error }
    }
}

impl<T: Serialize> Reads<T> {
    /// Print what was read with `human`, which names the drive: one drive (given, or the only one
    /// mounted) as reading it by name prints it, several one after another (`--json`: a list of
    /// [`DriveRead`] whenever no drive was given).
    pub fn emit(&self, out: Output, human: impl Fn(&T)) -> Outcome {
        self.print(out, false, human)
    }

    /// [`Reads::emit`] for a `human` that doesn't name the drive: of several, each is printed
    /// under its name.
    pub fn emit_headed(&self, out: Output, human: impl Fn(&T)) -> Outcome {
        self.print(out, true, human)
    }

    fn print(&self, out: Output, headed: bool, human: impl Fn(&T)) -> Outcome {
        let reads = match self {
            Reads::One(v) => {
                out.emit(v, human);
                return Outcome::Applied;
            }
            Reads::Each(reads) => reads,
        };
        let several = reads.len() > 1;
        out.emit(reads, |reads| {
            for (i, (r, v)) in reads.iter().filter_map(|r| Some((r, r.result.as_ref()?))).enumerate() {
                if i > 0 {
                    say!();
                }
                if headed && several {
                    say!("{}  {}", style(&r.drive).bold(), dim(r.root.display()));
                }
                human(v);
            }
        });
        self.outcome()
    }

    /// `Partial` when a drive couldn't be read.
    pub fn outcome(&self) -> Outcome {
        match self {
            Reads::Each(reads) if reads.iter().any(|r| r.error.is_some()) => Outcome::Partial,
            _ => Outcome::Applied,
        }
    }
}

/// The drives a write given none goes to: each mounted export's lead clone, which the write
/// reaches the export's other clones from, and each mounted rekordbox drive of no export, but
/// archive and retired ones (a warning names those).
pub fn targets(vault: Option<&Vault>) -> Result<Vec<String>> {
    let (targets, left) = api::unnamed_targets(vault);
    if let Some(w) = api::left_out(&left) {
        output::warn(w);
    }
    if targets.is_empty() {
        bail!("no rekordbox drives mounted");
    }
    Ok(api::exports_once(targets.iter().map(|d| d.root().display().to_string()).collect())?)
}

/// Several drives' plans: each shown with `show`, one question ("`question` on N drive(s)?"), then
/// each drive with something to do written, `done` saying what it did. A drive that fails doesn't
/// stop the others. `--json` prints one document: the plans, and as the report a
/// `{"drive", "report"}` (or `"error"`) for each drive written.
pub fn apply_each<P: Operation + Serialize>(
    plans: Vec<(String, Planned<P, P::Request>)>,
    dry_run: bool,
    question: &str,
    out: Output,
    ctx: &Ctx<'_>,
    show: impl Fn(&str, &Planned<P, P::Request>),
    done: impl Fn(&str, &P::Report),
) -> Result<ExitCode> {
    if !out.json {
        for (drive, p) in &plans {
            show(drive, p);
        }
    }
    let shown: Vec<&Planned<P, P::Request>> = plans.iter().map(|(_, p)| p).collect();
    let pending = shown.iter().filter(|p| !p.noop).count();
    if pending == 0 {
        return Ok(out.not_applied(&shown, Outcome::NothingToDo));
    }
    if let Some(o) = out.decide(dry_run, &format!("{question} on {pending} drive(s)?")) {
        return Ok(out.not_applied(&shown, o));
    }
    let mut reports = Vec::new();
    for (drive, p) in plans.iter().filter(|(_, p)| !p.noop) {
        reports.push((drive, p.apply(None, ctx)));
    }
    let outcome = if reports.iter().any(|(_, r)| r.is_err()) { Outcome::Partial } else { Outcome::Applied };
    let written: Vec<DriveWritten<&P::Report>> = reports
        .iter()
        .map(|(drive, r)| DriveWritten {
            drive: drive.to_string(),
            report: r.as_ref().ok(),
            error: r.as_ref().err().map(output::library_error_json),
        })
        .collect();
    Ok(out.applied(&shown, &written, outcome, || {
        for (drive, r) in &reports {
            match r {
                Ok(r) => done(drive, r),
                Err(e) => output::warn(format!("{drive}: {e}")),
            }
        }
    }))
}
