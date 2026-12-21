//! Tonight's drives: the ones Prepare's steps act on. Each drive plugged in (the rekordbox drives
//! found, and those the vault knows) goes in a lane, from what the vault says of it: the open
//! drive's library's clones are synced, a set drive is packed, and the rest are only checked, each
//! saying why. The Drives step's picker marks which go tonight, the open drive and its clones to
//! begin with: Check and Eject take every drive marked, and Sync the clones marked. Which drives
//! are which comes from the drives' status, so a step asked for before that's read waits for it.

use std::path::{Path, PathBuf};
use std::time::Instant;

use locallibrary::api::{self, SyncManyRequest};
use locallibrary::fleet::Role;
use locallibrary::op::AnyPlanned;
use locallibrary::{Device, Error, pack};

use super::app::{App, Level, View};
use super::edits::{Confirm, Modal};
use super::keymap::Act;
use super::palette::{Item, Picker, Then};

/// What a drive does tonight.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lane {
    /// One of the open drive's library's clones: synced, checked and ejected.
    Clone,
    /// The drive a set is packed onto: checked and ejected, never synced.
    Set,
    /// Checked and ejected, never synced, for this reason (archive, retired, packed...).
    CheckOnly(&'static str),
}

impl Lane {
    /// What the picker and a check's report say of a drive in it.
    pub fn said(self) -> String {
        match self {
            Lane::Clone => "clone: synced".into(),
            Lane::Set => "set drive: packed, never synced".into(),
            Lane::CheckOnly(why) => format!("{why}: checked, never synced"),
        }
    }
}

/// A drive plugged in, its lane tonight, and whether it's marked to go.
#[derive(Debug, Clone, PartialEq)]
pub struct Tonight {
    pub root: PathBuf,
    pub lane: Lane,
    pub marked: bool,
}

/// A step asked for before the drives' status was read: done once it is, as if from `view`.
pub struct Held {
    pub act: Act,
    pub root: PathBuf,
    pub view: View,
}

/// Where Sync stands between being asked for and its confirm.
#[derive(Default)]
pub enum Syncing {
    #[default]
    Idle,
    /// Being planned, as this job, asked for in `view`.
    Planning { job: u64, view: View },
    /// Planned once the view had changed: asked about when Sync is run again.
    Ready(Box<Confirm>),
    /// Planning failed (say, it can't tell which drive is newest): the message says why.
    Failed,
}

impl App {
    /// Each drive plugged in, in its lane for a set from the drive at `root` (that one first),
    /// marked as the Drives step left it: to begin with, that drive and its library's clones.
    pub fn tonight(&self, root: &Path) -> Vec<Tonight> {
        let mut roots = vec![root.to_path_buf()];
        let mounted = self.drives.iter().map(|d| &d.root);
        let known = self.status.iter().flatten().flatten().map(|f| &f.status.drive.root);
        for r in mounted.chain(known) {
            if !roots.contains(r) {
                roots.push(r.clone());
            }
        }
        let library = self.fleet_drive(root).and_then(|f| f.status.export.clone());
        roots
            .into_iter()
            .map(|r| {
                let lane = self.lane(&r, library.as_deref());
                let first = lane == Lane::Clone || r == root;
                let marked = self.tonight_marks.get(&r).copied().unwrap_or(first);
                Tonight { root: r, lane, marked }
            })
            .collect()
    }

    /// The lane of the drive at `root` in a set of `library`'s drives, from what the vault says of
    /// it (nothing before the drives' status is read).
    fn lane(&self, root: &Path, library: Option<&str>) -> Lane {
        let Some(f) = self.fleet_drive(root) else { return Lane::CheckOnly("not in the vault") };
        let packed = || Device::open(root).is_ok_and(|d| pack::record(&d).is_ok_and(|r| r.is_some()));
        match f.role {
            Some(Role::Archive) => Lane::CheckOnly("archive"),
            _ if f.log.as_ref().is_some_and(|l| l.retired.is_some()) => Lane::CheckOnly("retired"),
            Some(Role::Set) => Lane::Set,
            _ if f.status.export.is_none() => Lane::CheckOnly("not in the vault"),
            _ if f.status.export.as_deref() != library => Lane::CheckOnly("another export"),
            _ if packed() => Lane::CheckOnly("packed"),
            _ => Lane::Clone,
        }
    }

    /// The drives marked to go tonight, from the drive at `root`: what Check and Eject take.
    pub(super) fn group_of(&self, root: &Path) -> Vec<PathBuf> {
        self.tonight(root).into_iter().filter(|t| t.marked).map(|t| t.root).collect()
    }

    /// The clones marked to go tonight, the library's primary first: what Sync takes.
    pub(super) fn marked_clones(&self, root: &Path) -> Vec<PathBuf> {
        let mut clones: Vec<PathBuf> =
            self.tonight(root).into_iter().filter(|t| t.marked && t.lane == Lane::Clone).map(|t| t.root).collect();
        clones.sort_by_key(|r| self.fleet_drive(r).is_none_or(|f| f.role != Some(Role::Primary)));
        clones
    }

    /// The drive a pack copies from, with the drive at `open` open: the one Sync copied from this
    /// run, while it's plugged in and one of that drive's clones, so a drive that was behind is
    /// never packed from; else that drive.
    pub(super) fn pack_source(&self, open: &Path) -> PathBuf {
        let synced = self.synced_from.as_ref().and_then(|k| self.mounted(k));
        let clone = |s: &PathBuf| self.tonight(open).iter().any(|t| t.root == *s && t.lane == Lane::Clone);
        synced.filter(clone).unwrap_or_else(|| open.to_path_buf())
    }

    /// Whether a pack from `source` can go onto a drive: any but it, and never a clone Sync takes
    /// tonight, which a sync would write over.
    pub(super) fn packs_onto(&self, source: &Path) -> impl Fn(&PathBuf) -> bool + use<> {
        let (synced, source) = (self.marked_clones(source), source.to_path_buf());
        move |r| *r != source && !synced.contains(r)
    }

    /// The drives plugged in that a pack from `source` can go onto.
    pub(super) fn pack_targets(&self, source: &Path) -> Vec<PathBuf> {
        self.drives.iter().map(|d| d.root.clone()).filter(self.packs_onto(source)).collect()
    }

    /// The lines a check's report gives the drives in `drives` that aren't clones: their lanes in a
    /// set from the drive at `first`.
    pub(super) fn lane_lines(&self, first: &Path, drives: &[PathBuf]) -> Vec<String> {
        let lanes = self.tonight(first);
        let line = |t: &Tonight| format!("{}: {}", self.drive_label(&t.root), t.lane.said());
        lanes.iter().filter(|t| t.lane != Lane::Clone && drives.contains(&t.root)).map(line).collect()
    }

    /// The Drives step: every drive plugged in with its lane, those going tonight marked.
    pub(super) fn pick_tonight(&mut self) {
        let Some(root) = self.action_drive() else {
            return self.toast("no drive: plug one in, or open one in the library", Level::Info);
        };
        let lanes = self.tonight(&root);
        let items = lanes.iter().map(|t| Item::new(self.drive_label(&t.root), t.lane.said())).collect();
        let roots = lanes.iter().map(|t| t.root.clone()).collect();
        let mut p = Picker::new("Which drives go tonight?", items, Then::Tonight { roots });
        p.marks = Some(lanes.iter().map(|t| t.marked).collect());
        self.modal = Some(Modal::Pick(p));
    }

    /// The Drives step's answer: the drives at `roots` go tonight where `marked` says.
    pub(super) fn tonight_picked(&mut self, roots: Vec<PathBuf>, marked: &[bool]) {
        let going: Vec<String> =
            roots.iter().zip(marked).filter(|(_, m)| **m).map(|(r, _)| self.drive_label(r)).collect();
        self.tonight_marks.extend(roots.into_iter().zip(marked.iter().copied()));
        self.prepare_states.forget();
        let said = match going.is_empty() {
            true => "no drives tonight: mark one to check it".to_string(),
            false => format!("tonight: {}", going.join(", ")),
        };
        self.toast(said, Level::Info);
    }

    /// Whether `act` on the drive at `root` waits for the drives' status, which says which drives
    /// are tonight's: then it's held, and done once the status is read. Sync can't plan without
    /// it; a check or Prepare's eject waits only while it's being read.
    pub(super) fn holds_for_status(&mut self, act: Act, root: &Path) -> bool {
        let reading = self.status.is_none() && self.status_loading;
        let waits = match act {
            Act::SyncGroup | Act::RunAll | Act::RunFrom => self.status.is_none(),
            Act::SetPrep => reading,
            Act::Eject => reading && self.view == View::Prepare,
            _ => false,
        };
        if waits {
            self.held_step = Some(Held { act, root: root.to_path_buf(), view: self.view });
            self.refresh_status();
            self.toast("reading the drives' status: this goes on once it's read", Level::Info);
        }
        waits
    }

    /// The drives' status is read: the step held for it goes on, its plan asked about where it was
    /// asked for.
    pub(super) fn status_read(&mut self) {
        let Some(Held { act, root, view }) = self.held_step.take() else { return };
        match act {
            Act::Eject => self.eject_tonight(root),
            act => self.drive_act(act, root),
        }
        if let Syncing::Planning { view: asked, .. } = &mut self.syncing {
            *asked = view;
        }
    }

    /// Eject tonight's drives, the open one last, after the drives nothing here is reading.
    pub(super) fn eject_tonight(&mut self, root: PathBuf) {
        let (mut drives, open): (Vec<PathBuf>, Vec<PathBuf>) =
            self.group_of(&root).into_iter().partition(|d| *d != root);
        drives.extend(open);
        self.eject(drives);
    }

    /// Sync the clones marked tonight from the newest of them, once the plan is confirmed. A plan
    /// made after the view changed waits for Sync to be run again.
    pub(super) fn sync_group(&mut self, root: PathBuf) {
        if let Syncing::Ready(c) = std::mem::take(&mut self.syncing) {
            return self.show(Modal::Confirm(*c));
        }
        let name = self.drive_label(&root);
        let Some(library) = self.fleet_drive(&root).and_then(|f| f.status.export.clone()) else {
            return self.toast(format!("{name} isn't in the vault yet: save a snapshot of it first"), Level::Info);
        };
        let plugged = self.tonight(&root).iter().filter(|t| t.lane == Lane::Clone).count();
        if plugged < 2 {
            let msg = format!("{name} is the only drive of {library} plugged in: plug in the others to sync them");
            return self.toast(msg, Level::Info);
        }
        let clones = self.marked_clones(&root);
        let Some(first) = clones.first().cloned().filter(|_| clones.len() > 1) else {
            let msg = format!("mark two of {library}'s drives in Prepare's drives step to sync them");
            return self.toast(msg, Level::Info);
        };
        let req =
            SyncManyRequest { drives: clones.iter().map(|c| c.display().to_string()).collect(), ..Default::default() };
        let busy = self.job.is_some();
        self.plan(first, move |ctx| Ok(Box::new(api::sync_many_plan(&req, ctx)?)));
        // Another job running refuses it, saying so.
        if let Some(job) = self.job.as_ref().filter(|_| !busy) {
            self.syncing = Syncing::Planning { job: job.id, view: self.view };
        }
    }

    /// A plan came back as `job`: Sync's, it's kept for later when the view changed since it was
    /// asked for (returned, as nothing more is done with it), and a failure is Sync's state.
    pub(super) fn sync_planned(
        &mut self,
        job: u64,
        root: &Path,
        result: Result<Box<dyn AnyPlanned>, Error>,
    ) -> Option<Result<Box<dyn AnyPlanned>, Error>> {
        let view = match self.syncing {
            Syncing::Planning { job: syncing, view } if syncing == job => view,
            _ => return Some(result),
        };
        self.syncing = Syncing::Idle;
        match result {
            Ok(plan) if !plan.is_noop() && view != self.view => {
                let drive = self.drive_label(root);
                let c =
                    Confirm { root: root.to_path_buf(), drive, plan, scroll: 0, shown: Instant::now(), after: None };
                self.syncing = Syncing::Ready(Box::new(c));
                self.prepare_states.forget();
                None
            }
            Err(e) if !matches!(e, Error::Cancelled) => {
                self.syncing = Syncing::Failed;
                self.prepare_states.forget();
                Some(Err(e))
            }
            result => Some(result),
        }
    }
}

#[cfg(test)]
mod tests;
