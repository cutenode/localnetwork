//! The Drives view's work: what can be done to a drive from here, each planned in the background
//! and confirmed in the same dialog as an edit (checking, which changes nothing, shows its
//! results in a panel instead): save it in the vault, check it (or tonight's drives: see
//! `tui::tonight`) for the players it's going to, sync tonight's clones from the newest, pack a set
//! onto it, bring back a playlist from a snapshot, replay the edits a rekordbox export went over,
//! undo the last change, eject it. Every one of them is a library `*_plan` (or `check`) call: the
//! player only asks which drive, playlists or snapshot.

use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use locallibrary::api::{
    self, CheckRequest, CollectionExportRequest, CollectionRef, DriveRef, EjectDrives, FleetDrive, PullRequest,
    SetJobRequest, SetPack, StepKind,
};
use locallibrary::check::{CheckOptions, CheckReport, Level as CheckLevel};
use locallibrary::collection_export::{CollectionExportOptions, QueueExport};
use locallibrary::export::{self, Format, Locator, PathStyle};
use locallibrary::local_time;
use locallibrary::pack::PackOptions;
use locallibrary::vault::SnapshotInfo;
use locallibrary::{Ctx, DeviceInfo, Error, Track, Vault, fsutil};
use loclib_plugin::Where;
use rustc_hash::FxHashMap;
use uuid::Uuid;

use super::app::{App, Focus, Level, View, collection_root};
use super::browse::{Category, NodeId};
use super::edits::{Modal, Prompt, PromptFor};
use super::keymap::{self, Act, Over};
use super::palette::{Item, Picker, Then};
use super::tonight::Lane;

/// What happens once a confirmed change has been made: the next step of something that takes
/// two (saving the queue as a playlist, then packing it), or what to remember of it.
#[derive(Debug, Clone)]
pub enum After {
    /// Pack `playlist` from `source` onto `target`.
    Pack { source: PathBuf, target: PathBuf, playlist: String },
    /// A sync copied from the drive at the path: a pack copies from it next.
    Synced(PathBuf),
}

/// What goes onto a drive packed for a set.
#[derive(Debug, Clone)]
pub enum PackWhat {
    /// These playlists and folders, by path.
    Playlists(Vec<String>),
    /// Playlists and folders picked from the source's tree next.
    Pick,
    /// The queue's tracks (from the source), saved there as a playlist first.
    QueuePicks(Vec<String>),
    /// The queue's tracks from rekordbox's collection (their ids there), exported as a playlist
    /// of their own, named first.
    Queue(Vec<u32>),
    /// What the target was exported with last time, from rekordbox's collection.
    Again,
    /// What the drive at the path was packed with last time, as its `pack.json` says, from
    /// whichever drive this pack copies from.
    Last(PathBuf, PackOptions),
}

/// How the last check went: the drives it checked, what it found, whether it knew the player
/// models to check against (without them it only warns), and when.
#[derive(Debug, Clone)]
pub struct Checked {
    pub drives: Vec<PathBuf>,
    pub problems: usize,
    pub warnings: usize,
    pub players: bool,
    /// A drive it checked was written to since, so what it found may no longer hold.
    pub changed: bool,
    pub at: DateTime<Utc>,
}

/// A panel of results (a check's), scrolled with the arrows and closed with any other key.
pub struct Report {
    pub title: String,
    pub lines: Vec<(Tone, String)>,
    pub scroll: u16,
}

/// How a line of a [`Report`] reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tone {
    Heading,
    Ok,
    Warning,
    Problem,
    Text,
    Faint,
    /// A table's headings, and its rows: cut at the panel's edge rather than wrapped, so the
    /// columns stay aligned.
    Columns,
    Row,
}

/// The lines of a check's report: how it went, the player models and `lanes` (what the player
/// says of the drives tonight that aren't clones), then each drive's items, problems and warnings
/// first (a plugin's naming its fix), then the tracks the players won't load.
pub fn check_lines(r: &CheckReport, lanes: &[String]) -> Vec<(Tone, String)> {
    let mut out = Vec::new();
    let verdict = match (r.problems, r.warnings) {
        (0, 0) => (Tone::Ok, "Ready: no problems, no warnings.".to_string()),
        (0, w) => (Tone::Warning, format!("No problems, {w} warning{}.", if w == 1 { "" } else { "s" })),
        (p, w) => (Tone::Problem, format!("{p} problem{}, {w} warning{}.", s(p), s(w))),
    };
    out.push(verdict);
    for p in &r.players {
        let models = if p.models.is_empty() { "no player models".to_string() } else { p.models.join(", ") };
        let from = match p.from {
            locallibrary::check::PlayersFrom::Given => "",
            locallibrary::check::PlayersFrom::Export => " (remembered for its export)",
            locallibrary::check::PlayersFrom::Default => " (remembered)",
            locallibrary::check::PlayersFrom::None => " remembered (set them with : players)",
        };
        out.push((Tone::Faint, format!("{}: {models}{from}", p.drive)));
    }
    out.extend(lanes.iter().map(|l| (Tone::Faint, l.clone())));
    for drive in &r.drives {
        out.push((Tone::Text, String::new()));
        out.push((Tone::Heading, drive.clone()));
        let mut items: Vec<_> = r.items.iter().filter(|i| &i.drive == drive).collect();
        items.sort_by_key(|i| std::cmp::Reverse(i.level));
        for i in items {
            let tone = match i.level {
                CheckLevel::Info => Tone::Ok,
                CheckLevel::Warning => Tone::Warning,
                CheckLevel::Problem => Tone::Problem,
            };
            out.push((tone, i.message.clone()));
            if i.fix.is_some() {
                out.push((Tone::Faint, "    fix it from the commands (:)".into()));
            }
        }
        for u in r.unloadable.iter().filter(|u| &u.drive == drive) {
            out.push((Tone::Text, format!("{} won't load on the {}:", u.message, u.player)));
            for t in u.tracks.iter().take(5) {
                out.push((Tone::Faint, format!("    {}", t.name)));
            }
            if u.tracks.len() > 5 {
                out.push((Tone::Faint, format!("    and {} more", u.tracks.len() - 5)));
            }
        }
    }
    out
}

fn s(n: usize) -> &'static str {
    if n == 1 { "" } else { "s" }
}

/// A row of the Drives view: an export (its clones plugged in follow), the drives of no export
/// (they follow), or a drive (by its place in [`App::drives`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DriveRow {
    Export(Uuid),
    Unlinked,
    Drive(usize),
}

/// A drive remembered to act on later (the drive menu's, the one `u` undoes on): where it was
/// mounted, and its identity when it has one, so a drive mounted there since (two sticks with one
/// volume name mount at the same path) isn't taken for it.
#[derive(Debug, Clone, PartialEq)]
pub struct DriveKey {
    pub root: PathBuf,
    pub id: Option<Uuid>,
}

impl App {
    /// The drive mounted at `root`, to find again later.
    pub(super) fn drive_at(&self, root: PathBuf) -> DriveKey {
        let id = self.drives.iter().find(|d| d.root == root).and_then(|d| d.id);
        DriveKey { root, id }
    }

    /// Where the drive `key` is mounted now: by its identity, wherever that is (for a drive
    /// without one, at the same mount path). `None` once it's gone.
    pub(super) fn mounted(&self, key: &DriveKey) -> Option<PathBuf> {
        let found = self.drives.iter().find(|d| match key.id {
            Some(id) => d.id == Some(id),
            None => d.root == key.root,
        });
        found.map(|d| d.root.clone())
    }

    /// The mounted drive at `root` as the Drives view knows it (role, export, logbook).
    pub(super) fn fleet_drive(&self, root: &Path) -> Option<&FleetDrive> {
        match &self.status {
            Some(Ok(list)) => list.iter().find(|f| f.status.drive.root == root),
            _ => None,
        }
    }

    /// The Drives view's row of an export (or of the drives of none) when that's what's selected.
    pub(super) fn header(&self) -> Option<DriveRow> {
        self.drive_header.filter(|_| self.view == View::Drives)
    }

    /// The export the vault knows the drive `d` as a clone of.
    pub(super) fn export_id(&self, d: &DeviceInfo) -> Option<Uuid> {
        d.export_id.filter(|id| self.export_names.contains_key(id))
    }

    /// The Drives view's rows: each export by name with its drives under it, then the drives of
    /// none (under a row of their own when an export is above them).
    pub(super) fn drive_rows(&self) -> Vec<DriveRow> {
        let mut exports: Vec<Uuid> = self.drives.iter().filter_map(|d| self.export_id(d)).collect();
        exports.sort_by_key(|id| (self.export_names[id].to_lowercase(), *id));
        exports.dedup();
        let drives_of = |id| (0..self.drives.len()).filter(move |&i| self.export_id(&self.drives[i]) == id);
        let mut rows = Vec::new();
        for &id in &exports {
            rows.push(DriveRow::Export(id));
            rows.extend(drives_of(Some(id)).map(DriveRow::Drive));
        }
        let loose: Vec<DriveRow> = drives_of(None).map(DriveRow::Drive).collect();
        if !exports.is_empty() && !loose.is_empty() {
            rows.push(DriveRow::Unlinked);
        }
        rows.extend(loose);
        rows
    }

    /// Where the selection is among `rows`: the export's row selected, else the selected drive's.
    pub(super) fn drive_row(&self, rows: &[DriveRow]) -> Option<usize> {
        let selected = self.drive_header.or(self.drive_state.selected().map(DriveRow::Drive))?;
        rows.iter().position(|r| *r == selected)
    }

    /// Select a row of the Drives view: a drive's is the drive the view's actions work on.
    pub(super) fn select_drive_row(&mut self, row: DriveRow) {
        self.drive_scroll = 0;
        match row {
            DriveRow::Drive(i) => {
                self.drive_header = None;
                self.drive_state.select(Some(i));
            }
            header => self.drive_header = Some(header),
        }
    }

    /// Move the Drives view's selection `delta` rows.
    pub(super) fn move_drive_row(&mut self, delta: isize) {
        let rows = self.drive_rows();
        let Some(last) = rows.len().checked_sub(1) else { return };
        let at = self.drive_row(&rows).unwrap_or(0) as isize;
        self.select_drive_row(rows[(at + delta).clamp(0, last as isize) as usize]);
    }

    /// The export's drives plugged in that have an export: its clones here.
    pub(super) fn clones(&self, id: Uuid) -> Vec<PathBuf> {
        let ours = |d: &&DeviceInfo| d.has_export && self.export_id(d) == Some(id);
        self.drives.iter().filter(ours).map(|d| d.root.clone()).collect()
    }

    /// Show the export `id` in the library view: its lead clone, as commands given the export
    /// find it (see [`api::resolve_drive`]: archive and retired drives aren't among them), found
    /// in the background; the first of its drives when there's none.
    pub(super) fn open_export(&mut self, id: Uuid) {
        let name = self.export_names.get(&id).cloned().unwrap_or_default();
        let Some(first) = self.clones(id).first().cloned() else {
            self.toast(format!("none of {name}'s drives has a rekordbox export"), Level::Info);
            return;
        };
        self.read_from(name, first.clone(), move || {
            api::resolve_drive(&id.to_string()).map_or(first, |d| d.root().to_path_buf())
        });
    }

    /// Enter on an export's row in the Drives view: show the export.
    pub(super) fn activate_header(&mut self) {
        let Some(DriveRow::Export(id)) = self.drive_header else {
            self.toast("select one of these drives", Level::Info);
            return;
        };
        self.set_view(View::Library);
        self.open_export(id);
        self.focus = Focus::Playlists;
    }

    /// `e` on an export's row: what can be done to all of its clones plugged in.
    fn export_menu(&mut self, id: Uuid) {
        let name = self.export_names.get(&id).cloned().unwrap_or_default();
        let items = [
            (Act::SyncGroup, "sync its clones from the newest"),
            (Act::SetPrep, "check its clones for a set"),
            (Act::Eject, "eject its clones"),
        ];
        let letters = keymap::menu_letters(&items.map(|(a, _)| a));
        let (acts, items): (Vec<Act>, Vec<Item>) =
            items.into_iter().zip(letters).map(|((a, label), letter)| (a, Item::new(label, letter))).unzip();
        self.modal = Some(Modal::Pick(Picker::actions(format!("Export · {name}"), items, Then::Export { id, acts })));
    }

    /// One of an export's actions (see [`Self::export_menu`]), on its clones plugged in.
    pub(super) fn export_act(&mut self, act: Act, id: Uuid) {
        let name = self.export_names.get(&id).cloned().unwrap_or_default();
        let clones = self.clones(id);
        let Some(first) = clones.first().cloned() else {
            self.toast(format!("none of {name}'s drives is plugged in any more"), Level::Info);
            return;
        };
        match act {
            Act::SyncGroup => self.sync_group(first),
            Act::SetPrep => self.check(clones),
            Act::Eject => self.eject(clones),
            _ => self.toast(format!("that's for one drive: select one of {name}'s"), Level::Info),
        }
    }

    /// The drive to act on, or a message saying there's none.
    fn acting_on(&mut self) -> Option<PathBuf> {
        let root = self.action_drive();
        if root.is_none() {
            self.toast("no drive: plug one in, or open one in the library", Level::Info);
        }
        root
    }

    /// One of a drive's actions (see [`Self::drive_menu`]), by a key: on the drive the keys act
    /// on.
    pub(super) fn drive_key(&mut self, act: Act) {
        if let Some(header) = self.header() {
            return match header {
                DriveRow::Export(id) => self.export_act(act, id),
                _ => self.toast("select one of these drives", Level::Info),
            };
        }
        let Some(root) = self.acting_on() else { return };
        self.drive_act(act, root);
    }

    /// One of a drive's actions, on the drive at `root`: Check and Eject in Prepare, and Sync, on
    /// tonight's drives (see `tui::tonight`).
    pub(super) fn drive_act(&mut self, act: Act, root: PathBuf) {
        if self.holds_for_status(act, &root) {
            return;
        }
        match act {
            Act::Pull => self.pull(root),
            Act::Check => self.check(vec![root]),
            Act::SetPrep => self.check(self.group_of(&root)),
            Act::SyncGroup => self.sync_group(root),
            Act::Pack => self.pack(Some(root)),
            Act::RestorePlaylist => self.restore_playlist(root),
            Act::Replay => self.replay(root),
            Act::Undo => self.undo_on(root),
            // Prepare's Eject goes with its Check: every drive going tonight.
            Act::Eject if self.view == View::Prepare => self.eject_tonight(root),
            Act::Eject => self.eject(vec![root]),
            Act::RunAll => self.run_set(root, None),
            Act::RunFrom => match super::prepare::run::from_selected(self) {
                Ok(from) => self.run_set(root, from),
                Err(why) => self.toast(why, Level::Info),
            },
            Act::Plugin(plugin, name) => self.plugin_act(plugin, name, Some(root), None),
            Act::Analyze(plugin, analyzer, over @ (Over::New | Over::All)) => {
                self.analyze(plugin, analyzer, Some(root), None, over)
            }
            Act::ApplyFields(plugin, analyzer) => self.apply_fields(plugin, analyzer, Some(root)),
            Act::Export(plugin, format, from) => self.plugin_export(plugin, format, from, Some(root)),
            Act::Import(plugin, format) => self.plugin_import(plugin, format, Some(root)),
            Act::Source(plugin, source) => self.plugin_source(plugin, source, Some(root)),
            act => self.perform(act, None),
        }
    }

    /// `e` in the Drives view: what can be done to the selected drive (plugins' commands and
    /// operations last). What's chosen is done to that drive (by its identity: see [`DriveKey`]),
    /// even if another is selected by then, or refused once it's been unplugged.
    pub(super) fn drive_menu(&mut self) {
        match self.header() {
            Some(DriveRow::Export(id)) => return self.export_menu(id),
            Some(_) => return self.toast("select one of these drives", Level::Info),
            None => {}
        }
        let Some(root) = self.acting_on() else { return };
        let name = self.drive_label(&root);
        let export = self.drives.iter().find(|d| d.root == root).is_none_or(|d| d.has_export);
        let no_export = (!export).then(|| "no rekordbox export on it".to_string());
        // Prepare's steps, by the same letters. Packing onto it, undoing and ejecting need no export.
        let offered: Vec<Act> = super::prepare::jobs().collect();
        let letters = keymap::menu_letters(&offered);
        // `u` undoes on the drive changed last this run, which may be another.
        let undoes_here = self.undo_drive().as_ref() == Some(&root);
        let items: Vec<(Act, Item)> = (offered.into_iter().zip(letters))
            .map(|(act, letter)| {
                let letter = if act == Act::Undo && !undoes_here { String::new() } else { letter };
                let why = no_export.clone().filter(|_| !matches!(act, Act::Pack | Act::Undo | Act::Eject));
                (act, Item { unavailable: why, ..Item::new(keymap::name(act), letter) })
            })
            .collect();
        let (acts, items): (Vec<Act>, Vec<Item>) =
            items.into_iter().chain(self.plugin_items(Some(&root), &[Where::Drive])).unzip();
        let drive = self.drive_at(root);
        self.modal =
            Some(Modal::Pick(Picker::actions(format!("Drive · {name}"), items, Then::Drive { drive, name, acts })));
    }

    /// Save the drive in the vault (a snapshot of its export), once the plan is confirmed.
    pub(super) fn pull(&mut self, root: PathBuf) {
        let (drive, vault_root) = (root.display().to_string(), self.vault_root.clone());
        self.plan(root, move |ctx| {
            let req = PullRequest { drive, ..Default::default() };
            Ok(Box::new(api::pull_plan(&vault_root, &req, ctx)?))
        });
    }

    /// Eject the drives (playback from them stops first), once the plan is confirmed.
    pub(super) fn eject(&mut self, roots: Vec<PathBuf>) {
        let Some(first) = roots.first().cloned() else {
            return self.toast("no drives tonight: mark one in Prepare's drives step", Level::Info);
        };
        let drives = roots.iter().map(|r| r.display().to_string()).collect();
        let vault_root = self.vault_root.clone();
        self.plan(first, move |_| Ok(Box::new(api::drive_eject_plan(Some(&vault_root), &EjectDrives { drives })?)));
    }

    /// Tonight's drives ready for a set in one job, from the step `from` on (none: all of them):
    /// the clones marked saved and synced, a set drive marked packed again with what it was packed
    /// with last time, and every drive marked checked and ejected.
    pub(super) fn run_set(&mut self, root: PathBuf, from: Option<StepKind>) {
        let clones = self.marked_clones(&root);
        if clones.is_empty() {
            return self.toast("mark tonight's drives in Prepare's drives step", Level::Info);
        }
        let (mut pack, mut check_only) = (None, Vec::new());
        for t in self.tonight(&root).into_iter().filter(|t| t.marked && t.lane != Lane::Clone) {
            match (t.lane == Lane::Set && pack.is_none()).then(|| last_pack(t.root.clone())).flatten() {
                Some((target, options)) => pack = Some(SetPack { target: target.display().to_string(), options }),
                None => check_only.push(t.root.display().to_string()),
            }
        }
        let drives = clones.iter().map(|d| d.display().to_string()).collect();
        self.plan_set(root, SetJobRequest { drives, check_only, pack, ..Default::default() }, from);
    }

    /// Check the drives (several: tonight's, as for an set) against the player models remembered
    /// for them, in the background; the results show in an panel, with the lane of each drive
    /// that isn't an clone. One unplugged by the time the check starts is said and left out.
    pub(super) fn check(&mut self, drives: Vec<PathBuf>) {
        let Some(first) = drives.first() else {
            return self.toast("no drives tonight: mark one in Prepare's drives step", Level::Info);
        };
        let name = self.drive_label(first);
        let label = match drives.len() {
            1 => format!("Checking {name}"),
            n => format!("Checking {name} and {} more", n - 1),
        };
        let vault_root = self.vault_root.clone();
        let mut lanes = self.lane_lines(first, &drives);
        let names: Vec<String> = drives.iter().map(|d| self.drive_label(d)).collect();
        self.task(label, move |ctx| {
            let (here, gone): (Vec<_>, Vec<_>) = drives.into_iter().zip(names).partition(|(d, _)| d.exists());
            lanes.extend(gone.into_iter().map(|(_, name)| format!("{name}: unplugged, not checked")));
            let (drives, _): (Vec<PathBuf>, Vec<String>) = here.into_iter().unzip();
            if drives.is_empty() {
                return Err(Error::NotFound("the drives to check were unplugged".into()));
            }
            let vault = Vault::open(&vault_root).ok();
            let specs = drives.iter().map(|d| d.display().to_string()).collect();
            let req = CheckRequest { drives: specs, options: CheckOptions::default() };
            let report = api::check(vault.as_ref(), &req, ctx)?;
            let lines = check_lines(&report, &lanes);
            let fixes = super::plugins::checks::fixes(&drives, &report);
            let title = if report.drives.len() == 1 {
                format!("Check · {}", report.drives[0])
            } else {
                format!("Check · {}", report.drives.join(", "))
            };
            let players = report.players.iter().all(|p| !p.models.is_empty());
            let (problems, warnings) = (report.problems, report.warnings);
            let checked =
                Checked { drives, problems, warnings, players, changed: false, at: loclib_model::timestamp::now() };
            Ok(Box::new(move |app: &mut App| {
                app.fixes = fixes;
                app.checked = Some(checked);
                app.prepare_states.forget();
                app.modal = Some(Modal::Report(Report { title, lines, scroll: 0 }));
            }))
        });
    }

    /// Replay the edits recorded on the drive (after rekordbox exported over them), once the
    /// plan is confirmed.
    pub(super) fn replay(&mut self, root: PathBuf) {
        let drive = root.display().to_string();
        self.plan(root, move |ctx| Ok(Box::new(api::edits_replay_plan(&DriveRef { drive }, ctx)?)));
    }

    // -----------------------------------------------------------------------------------------
    // Packing a set onto a drive
    // -----------------------------------------------------------------------------------------

    /// Pack a set: from the drive Sync copied from tonight, else the drive open in the library,
    /// the marked playlists, the playlist shown, the queue, playlists picked from its tree or
    /// what a drive was packed with last time, onto another drive (`onto`, when a pack can go
    /// there, or one picked). From rekordbox's collection (open, or what the queue has from it),
    /// they're exported instead.
    pub(super) fn pack(&mut self, onto: Option<PathBuf>) {
        let queued = self.queued_from_collection();
        let Some(l) = self.loaded.as_ref().filter(|l| !l.stale) else {
            if queued.is_empty() {
                return self.toast("open the drive to pack from in the library first", Level::Info);
            }
            let source = collection_root();
            let target = onto.filter(|r| *r != source);
            return self.pack_queue_only(source, target, queued);
        };
        let open = l.root().to_path_buf();
        let source = self.pack_source(&open);
        let from_collection = self.exports_collection(&source);
        let targets = self.pack_targets(&source);
        let target = onto.filter(self.packs_onto(&source));
        let mut choices = Vec::new();
        let mut items = Vec::new();
        if !self.list_marks.is_empty() {
            items.push(Item::new(format!("the marked playlists: {}", self.list_marks.join(", ")), ""));
            choices.push(PackWhat::Playlists(self.list_marks.clone()));
        }
        let shown = match (&l.node, self.focus) {
            (_, Focus::Playlists) => self.playlist_state.selected().and_then(|i| l.tree.get(i)).map(|n| n.id.clone()),
            (id, _) => Some(id.clone()),
        };
        if self.list_marks.is_empty() {
            if let Some(NodeId::Playlist(id)) = shown {
                let path = l.playlist_path(id);
                items.push(Item::new(format!("the playlist {path}"), ""));
                choices.push(PackWhat::Playlists(vec![path]));
            }
            items.push(Item::new("pick playlists…", ""));
            choices.push(PackWhat::Pick);
        }
        let in_queue: Vec<String> =
            (self.queue_picks.items.iter()).filter(|t| t.root == open).map(|t| t.track.file_path.clone()).collect();
        if !in_queue.is_empty() && !from_collection {
            let n = in_queue.len();
            items.push(Item::new(format!("the queue's {n} track{} (saved as a playlist first)", s(n)), "t"));
            choices.push(PackWhat::QueuePicks(in_queue));
        }
        if !queued.is_empty() {
            items.push(Item::new(queue_label(queued.len()), "t"));
            choices.push(PackWhat::Queue(queued));
        }
        if from_collection {
            items.push(Item::new("what the drive was exported with last time", ""));
            choices.push(PackWhat::Again);
        } else {
            // A drive packed before, by what its pack.json says: onto it again, with the same.
            let packed = target.as_ref().map_or(targets, |t| vec![t.clone()]).into_iter().filter_map(last_pack);
            for (root, last) in packed {
                let label = format!("last time's playlists: {}", last.playlists.join(", "));
                items.push(Item::new(label, self.drive_label(&root)));
                choices.push(PackWhat::Last(root, last));
            }
        }
        let title = format!("Pack from {} · what goes on", self.drive_label(&source));
        self.modal = Some(Modal::Pick(Picker::new(title, items, Then::PackWhat { source, target, choices })));
    }

    /// Nothing open to pack from, but the queue has tracks from rekordbox's collection: those are
    /// what's packed.
    fn pack_queue_only(&mut self, source: PathBuf, target: Option<PathBuf>, queued: Vec<u32>) {
        let items = vec![Item::new(queue_label(queued.len()), "t")];
        let choices = vec![PackWhat::Queue(queued)];
        let title = "Pack from rekordbox's collection · what goes on".to_string();
        self.modal = Some(Modal::Pick(Picker::new(title, items, Then::PackWhat { source, target, choices })));
    }

    /// Export the queue's tracks from rekordbox's collection onto a drive picked, as a playlist
    /// added to what's there: the queue can't be saved on the collection itself.
    pub(super) fn export_queue(&mut self) {
        let queued = self.queued_from_collection();
        if queued.is_empty() {
            return self.toast("the queue has nothing from rekordbox's collection", Level::Info);
        }
        self.pack_what(collection_root(), None, PackWhat::Queue(queued));
    }

    /// The ids of the queue's tracks from rekordbox's collection, in order.
    pub(super) fn queued_from_collection(&self) -> Vec<u32> {
        if self.collection_db.is_none() {
            return Vec::new();
        }
        let root = collection_root();
        (self.queue_picks.items.iter()).filter(|t| t.root == root).map(|t| t.track.id).collect()
    }

    /// Whether packing from `source` exports rekordbox's collection, as it's the collection.
    fn exports_collection(&self, source: &Path) -> bool {
        self.collection_db.is_some() && source == collection_root()
    }

    /// What to pack was picked: now the playlists, when they're to be picked, and the drive
    /// (unless it's known).
    pub(super) fn pack_what(&mut self, source: PathBuf, target: Option<PathBuf>, what: PackWhat) {
        if let Some(target) = target.or_else(|| match &what {
            PackWhat::Last(root, _) => Some(root.clone()),
            _ => None,
        }) {
            return self.pack_onto(source, target, what);
        }
        if let PackWhat::Pick = what {
            return self.pick_playlists(source, None);
        }
        // The collection's queue can go onto the drive open, too: it adds to what's there.
        let queue = matches!(what, PackWhat::Queue(_));
        let plugged: Vec<PathBuf> = self.drives.iter().map(|d| d.root.clone()).collect();
        let roots = if queue { plugged.clone() } else { self.pack_targets(&source) };
        if roots.is_empty() {
            let only_clones = plugged.iter().any(|r| *r != source);
            let why = if only_clones { ": tonight's clones are synced, not packed" } else { "" };
            return self.toast(format!("plug in the drive to pack onto{why}"), Level::Info);
        }
        let items = roots
            .iter()
            .map(|r| {
                let role = self.fleet_drive(r).and_then(|f| f.role).map(role_name).unwrap_or_default();
                Item::new(self.drive_label(r), role)
            })
            .collect();
        let title = match queue {
            true => "Add the queue to which drive? (what's on it stays)",
            false => "Pack onto which drive? (what's on it is replaced)",
        }
        .to_string();
        self.modal = Some(Modal::Pick(Picker::new(title, items, Then::PackOnto { source, what, roots })));
    }

    /// Pack `what` from `source` onto `target`: the queue is saved as a playlist on the source
    /// first (asked for a name), then the pack is planned.
    pub(super) fn pack_onto(&mut self, source: PathBuf, target: PathBuf, what: PackWhat) {
        match what {
            PackWhat::QueuePicks(tracks) => {
                let today = chrono::Local::now().format("%Y-%m-%d");
                let label = format!("Save the queue as (then pack it onto {})", self.drive_label(&target));
                self.modal = Some(Modal::Prompt(Prompt {
                    label,
                    text: format!("Sets/{today}"),
                    purpose: PromptFor::QueuePicksForPack { tracks, target },
                    root: source,
                }));
            }
            PackWhat::Queue(tracks) => {
                let today = chrono::Local::now().format("%Y-%m-%d");
                let label = format!("Name the queue's playlist on {}", self.drive_label(&target));
                self.modal = Some(Modal::Prompt(Prompt {
                    label,
                    text: format!("Sets/{today}"),
                    purpose: PromptFor::QueueForPack { tracks },
                    root: target,
                }));
            }
            PackWhat::Playlists(playlists) => {
                self.plan_pack(source, target, PackOptions { playlists, ..Default::default() })
            }
            PackWhat::Pick => self.pick_playlists(source, Some(target)),
            PackWhat::Again => self.plan_pack(source, target, PackOptions::default()),
            PackWhat::Last(_, options) => self.plan_pack(source, target, options),
        }
    }

    /// Pick the playlists and folders to pack from the tree of the drive open, any number of
    /// them (space marks one; enter with none marked takes the one selected).
    fn pick_playlists(&mut self, source: PathBuf, target: Option<PathBuf>) {
        let tree = self.loaded.as_ref().map(|l| l.playlist_tree()).unwrap_or_default();
        if tree.is_empty() {
            return self.toast(format!("{} has no playlists to pack", self.drive_label(&source)), Level::Info);
        }
        let items = tree.iter().map(|(path, folder)| Item::new(path, if *folder { "folder" } else { "" })).collect();
        let paths: Vec<String> = tree.into_iter().map(|(path, _)| path).collect();
        let title = format!("Pack from {} · which playlists?", self.drive_label(&source));
        let mut p = Picker::new(title, items, Then::PackPlaylists { source, target, paths });
        p.marks = Some(vec![false; p.items.len()]);
        self.modal = Some(Modal::Pick(p));
    }

    /// Plan packing from `source` onto `target` as `options` say (no playlists: the selection it
    /// was packed with from there). From rekordbox's collection, it's exported.
    pub(super) fn plan_pack(&mut self, source: PathBuf, target: PathBuf, options: PackOptions) {
        if self.exports_collection(&source) {
            let options = CollectionExportOptions { playlists: options.playlists, ..Default::default() };
            return self.plan_collection_pack(target, options);
        }
        let req =
            api::PackRequest { source: source.display().to_string(), target: target.display().to_string(), options };
        self.plan(target, move |ctx| Ok(Box::new(api::pack_plan(&req, ctx)?)));
    }

    /// Plan exporting rekordbox's collection onto `target` as `options` say (the queue named
    /// `playlist`, with `queue`): what's on it is replaced, as a pack replaces it.
    pub(super) fn plan_collection_pack(&mut self, target: PathBuf, options: CollectionExportOptions) {
        let Some(db) = self.collection_db.clone() else {
            self.toast("rekordbox's collection isn't on this computer", Level::Info);
            return;
        };
        let req = CollectionExportRequest {
            collection: CollectionRef { db: Some(db), key: None },
            drive: target.display().to_string(),
            options: CollectionExportOptions { replace: true, ..options },
        };
        self.plan(target, move |ctx| Ok(Box::new(api::collection_export_plan(&req, ctx)?)));
    }

    /// Plan adding the queue's tracks from rekordbox's collection (`tracks`, their ids) to
    /// `target` as the playlist `playlist`, as rekordbox's Export playlist does: what the drive
    /// has stays, and tracks it already has aren't copied again.
    pub(super) fn plan_queue_pack(&mut self, target: PathBuf, playlist: String, tracks: Vec<u32>) {
        let Some(db) = self.collection_db.clone() else {
            self.toast("rekordbox's collection isn't on this computer", Level::Info);
            return;
        };
        let queue = QueueExport { playlist, tracks };
        let req = CollectionExportRequest {
            collection: CollectionRef { db: Some(db), key: None },
            drive: target.display().to_string(),
            options: CollectionExportOptions { queue: Some(queue), ..Default::default() },
        };
        self.plan(target, move |ctx| api::collection_queue_plan(&req, ctx));
    }

    // -----------------------------------------------------------------------------------------
    // Bringing back a playlist
    // -----------------------------------------------------------------------------------------

    /// Bring back a playlist or folder onto the drive: lists those the newest snapshots of its
    /// library hold (read in the background), starting on the one selected or shown, then asks
    /// from which snapshot.
    pub(super) fn restore_playlist(&mut self, root: PathBuf) {
        let library = self.drives.iter().find(|d| d.root == root).and_then(|d| d.export_id);
        self.list_held(root, None, move |vault| {
            let lib = api::exports_list(vault)?.into_iter().find(|l| Some(l.id) == library);
            let Some(lib) = lib else {
                return Err(Error::NotFound("the drive's library isn't in the vault: save the drive first".into()));
            };
            let req = api::HistoryRequest { export: lib.name.clone(), limit: Some(SNAPSHOTS_LISTED) };
            Ok((lib.name, api::history(vault, &req)?))
        });
    }

    /// The playlist or folder selected in the export (or shown there) on the drive at `root`.
    fn restore_guess(&self, root: &Path) -> Option<String> {
        let l = self.loaded.as_ref().filter(|l| l.root() == root)?;
        let id = match self.focus {
            Focus::Playlists if self.view == View::Library => {
                self.playlist_state.selected().and_then(|i| l.tree.get(i)).map(|n| n.id.clone())
            }
            _ => Some(l.node.clone()),
        };
        match id {
            Some(NodeId::Playlist(p)) => Some(l.playlist_path(p)),
            _ => None,
        }
    }

    /// List what the snapshots `read` finds hold (what it's called, and the snapshots, newest
    /// first), read in the background, to bring one back onto the drive at `root`: from the
    /// snapshot `from`, or one picked next.
    fn list_held(
        &mut self,
        root: PathBuf,
        from: Option<String>,
        read: impl FnOnce(&Vault) -> Result<(String, Vec<SnapshotInfo>), Error> + Send + 'static,
    ) {
        let guess = self.restore_guess(&root);
        let vault_root = self.vault_root.clone();
        self.task("Reading the snapshots".into(), move |_| {
            let vault = Vault::open(&vault_root)
                .map_err(|_| Error::NotFound("no vault yet: saving a drive makes one".into()))?;
            let (name, snapshots) = read(&vault)?;
            let mut trees = Vec::new();
            for s in &snapshots {
                // No tracks: only the playlists are listed.
                let req = api::SnapshotContentsRequest { snapshot: s.short_id.clone(), offset: None, limit: Some(0) };
                let lib = api::snapshot_contents(&vault, &req)?.library;
                trees.push(lib.display_order().into_iter().map(|(path, p)| (path, p.is_folder)).collect());
            }
            let held = held(trees);
            Ok(Box::new(move |app: &mut App| {
                if held.is_empty() {
                    return app.toast(format!("nothing to bring back from {name}: no playlists"), Level::Info);
                }
                let items = held
                    .iter()
                    .map(|h| {
                        let when = local_time(snapshots[h.snapshots[0]].created, "%Y-%m-%d %H:%M");
                        Item::new(&h.path, if h.folder { format!("folder · {when}") } else { when.to_string() })
                    })
                    .collect();
                let start = held.iter().position(|h| Some(&h.path) == guess.as_ref());
                let title = format!("Bring back from {name} · which playlist or folder?");
                let then = Then::Restore { root, name, from, snapshots, held };
                let mut p = Picker::new(title, items, then);
                if start.is_some() {
                    p.state.select(start);
                }
                app.modal = Some(Modal::Pick(p));
            }))
        });
    }

    /// `held` was picked to bring back onto the drive at `root`: from the snapshot `from`, or
    /// asks which of `snapshots` that hold it (the newest that has it to begin with).
    pub(super) fn pick_snapshot(
        &mut self,
        root: PathBuf,
        name: &str,
        from: Option<String>,
        snapshots: &[SnapshotInfo],
        held: Held,
    ) {
        if from.is_some() {
            return self.plan_restore(root, held.path, from);
        }
        let mut items = vec![Item::new("the newest snapshot that has it", "")];
        let mut ids = vec![None];
        for s in held.snapshots.iter().map(|&i| &snapshots[i]) {
            let when = local_time(s.created, "%Y-%m-%d %H:%M");
            let label = match s.labels.first().or(s.message.as_ref()) {
                Some(about) => format!("{when}  {about}"),
                None => when.to_string(),
            };
            items.push(Item::new(label, s.short_id.clone()));
            ids.push(Some(s.short_id.clone()));
        }
        let title = format!("Bring back {} from {name}", held.path);
        let then = Then::Snapshot { root, playlist: held.path, snapshots: ids };
        self.modal = Some(Modal::Pick(Picker::new(title, items, then)));
    }

    /// Plan bringing `playlist` back onto the drive at `root` from `snapshot` (the newest that
    /// has it when `None`).
    pub(super) fn plan_restore(&mut self, root: PathBuf, playlist: String, snapshot: Option<String>) {
        let vault_root = self.vault_root.clone();
        let req = api::PlaylistRestoreRequest { drive: root.display().to_string(), playlist, from: snapshot };
        self.plan(root, move |ctx| {
            let vault = Vault::open(&vault_root).ok();
            Ok(Box::new(api::playlist_restore_plan(vault.as_ref(), &req, ctx)?))
        });
    }

    /// Enter in the Snapshots view: list what the selected snapshot holds, to bring a playlist
    /// or folder back from it onto the drive open in the library.
    pub(super) fn restore_from_selected_snapshot(&mut self) {
        let Some(root) = self.loaded.as_ref().map(|l| l.root().to_path_buf()) else {
            self.toast("open the drive to bring a playlist back to in the library first", Level::Info);
            return;
        };
        let Some(Ok(libs)) = &self.history else { return };
        let Some(snap) = libs.iter().flat_map(|(_, s)| s).nth(self.history_state.selected().unwrap_or(0)) else {
            return;
        };
        let snap = snap.clone();
        let name = snap.short_id[..8.min(snap.short_id.len())].to_string();
        self.list_held(root, Some(snap.short_id.clone()), move |_| Ok((name, vec![snap])));
    }
}

/// How many of a library's newest snapshots "bring back a playlist" lists the playlists of: each
/// is read whole, so the list waits on every one. Older ones are listed from the Snapshots view.
const SNAPSHOTS_LISTED: usize = 20;

/// A playlist or folder snapshots hold, to bring back.
#[derive(Debug)]
pub struct Held {
    pub path: String,
    pub folder: bool,
    /// The snapshots holding it, newest first (indexes into those read).
    pub snapshots: Vec<usize>,
}

/// What snapshots hold, from each one's playlists and folders (newest snapshot first, each in
/// tree order): every path once, those the newest snapshot holds first, each in tree order, then
/// those only older ones hold.
pub fn held(trees: Vec<Vec<(String, bool)>>) -> Vec<Held> {
    let mut out: Vec<Held> = Vec::new();
    let mut at: FxHashMap<String, usize> = FxHashMap::default();
    for (snapshot, tree) in trees.into_iter().enumerate() {
        for (path, folder) in tree {
            let i = *at.entry(path.clone()).or_insert_with(|| {
                out.push(Held { path, folder, snapshots: Vec::new() });
                out.len() - 1
            });
            // A path two playlists share in one snapshot lists the snapshot once.
            if out[i].snapshots.last() != Some(&snapshot) {
                out[i].snapshots.push(snapshot);
            }
        }
    }
    out
}

impl App {
    // -----------------------------------------------------------------------------------------
    // Files on this computer
    // -----------------------------------------------------------------------------------------

    /// Write the list shown (a playlist or folder, a set, a session, or every track) to a file as
    /// M3U8, CSV or text: asks where first.
    pub(super) fn export_list(&mut self) {
        let Some(l) = &self.loaded else {
            self.toast("open a drive first", Level::Info);
            return;
        };
        let (list, name) = match &l.node {
            NodeId::All => (ExportOf::Everything, l.device.name()),
            NodeId::Playlist(id) => (ExportOf::Playlist(l.playlist_path(*id)), l.playlist_path(*id)),
            NodeId::Group(Category::History, _) => {
                let name = l.node_title(&l.node).rsplit(" › ").next().unwrap_or_default().to_string();
                (ExportOf::History(name.clone()), name)
            }
            NodeId::Group(Category::Sets, key) => {
                let set = l.grouped(Category::Sets, key);
                let name = set.map_or_else(|| key.clone(), |g| g.label.clone());
                let tracks =
                    set.map_or(Vec::new(), |g| g.tracks.iter().map(|&i| l.library.tracks[i].clone()).collect());
                (ExportOf::Set(name.clone(), tracks), name)
            }
            _ => {
                self.toast("export writes a playlist, a set, a session or all tracks: open one first", Level::Info);
                return;
            }
        };
        let file = name.replace('/', " - ");
        self.modal = Some(Modal::Prompt(Prompt {
            label: "Export to (.m3u8, .csv or .txt)".into(),
            text: format!("~/Music/{file}.m3u8"),
            purpose: PromptFor::ExportList { list },
            root: l.root().to_path_buf(),
        }));
    }

    /// Write the file asked for, in the background; one that's there already is replaced only
    /// once that's asked about, as `--replace` does on the command line.
    pub(super) fn write_export(&mut self, root: PathBuf, to: &str, list: ExportOf) {
        let output = super::mix::typed_path(to);
        if output.as_os_str().is_empty() {
            self.toast("say where: a file name", Level::Info);
            return;
        }
        if output.starts_with(&root) {
            self.toast("not onto the drive: somewhere on this computer", Level::Info);
            return;
        }
        if output.exists() {
            let q = format!("{} is there already. Replace it?", output.display());
            self.modal = Some(Modal::Ask(q, Box::new(move |app: &mut App| app.export_to(root, output, list, true))));
            return;
        }
        self.export_to(root, output, list, false);
    }

    fn export_to(&mut self, root: PathBuf, output: PathBuf, list: ExportOf, replace: bool) {
        let shown = output.display().to_string();
        let vault_root = self.vault_root.clone();
        self.task("Exporting".into(), move |ctx| {
            if let Some(dir) = output.parent() {
                std::fs::create_dir_all(dir).map_err(|source| Error::Io { path: dir.to_path_buf(), source })?;
            }
            let vault = Vault::open(&vault_root).ok();
            let n = write_list(vault.as_ref(), &root, list, output, replace, ctx)?;
            let msg = format!("wrote {shown}: {n} track{}", s(n));
            Ok(Box::new(move |app: &mut App| app.toast(msg, Level::Info)))
        });
    }
}

/// Write `list` from the drive at `root` to `output` (a set as a playlist would be); returns how
/// many tracks it holds.
fn write_list(
    vault: Option<&Vault>,
    root: &Path,
    list: ExportOf,
    output: PathBuf,
    replace: bool,
    ctx: &Ctx<'_>,
) -> Result<usize, Error> {
    let (playlist, history) = match list {
        ExportOf::Everything => (None, None),
        ExportOf::Playlist(p) => (Some(p), None),
        ExportOf::History(h) => (None, Some(h)),
        // Not a list on the drive: its tracks are written as a playlist's are.
        ExportOf::Set(name, tracks) => {
            fsutil::refuse_to_replace(&[&output], replace)?;
            let format = Format::from_path(&output).unwrap_or_default();
            let locator = Locator::new(PathStyle::default(), root, &output);
            let text = export::render(format, &name, &tracks.iter().collect::<Vec<&Track>>(), &locator);
            fsutil::write_atomic(&output, text.as_bytes())?;
            return Ok(tracks.len());
        }
    };
    let req = api::ExportPlaylist {
        drive: root.display().to_string(),
        playlist,
        history,
        archived: false,
        format: None,
        output,
        paths: Default::default(),
        split: false,
        replace,
    };
    Ok(api::export_playlist(vault, &req, ctx)?.files.iter().map(|f| f.tracks).sum())
}

/// What a list export writes.
#[derive(Debug, Clone)]
pub enum ExportOf {
    Everything,
    Playlist(String),
    History(String),
    /// A set: its name, and its tracks on the drive in the order played.
    Set(String, Vec<Track>),
}

/// A role as the player says it.
pub fn role_name(r: locallibrary::fleet::Role) -> String {
    r.name().to_string()
}

#[cfg(test)]
mod tests;

/// The pack menu's line for the queue's `n` tracks from rekordbox's collection.
fn queue_label(n: usize) -> String {
    format!("the queue's {n} track{} from rekordbox's collection (added as a playlist)", s(n))
}

/// What the drive at `root` was packed with last time, as its `pack.json` says, as the options
/// that pack it the same again from any drive.
fn last_pack(root: PathBuf) -> Option<(PathBuf, PackOptions)> {
    let r = locallibrary::pack::record(&locallibrary::Device::open(&root).ok()?).ok().flatten()?;
    let options =
        PackOptions { playlists: r.playlists, history: r.history, transcode: r.transcode, ..Default::default() };
    Some((root, options))
}
