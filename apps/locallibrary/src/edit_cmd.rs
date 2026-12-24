//! `playlist`, `track`, `smart` and `edits`: editing a drive's playlists and tracks in place.

use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::{Result, bail};
use clap::{Args, Subcommand};
use console::style;
use locallibrary::Vault;
use locallibrary::api::{self, DriveRef, EditRequest};
use locallibrary::command_line::locallibrary;
use locallibrary::edit::{Edit, EditOptions, EditPlan, EditReport};
use locallibrary::local_time;
use locallibrary::model::Library;
use locallibrary::model::TrackFields;
use locallibrary::op::Planned;
use locallibrary::progress::Ctx;
use locallibrary::query::TrackSelector;

use crate::output::{self, Outcome, Output, bytes, dim, warn};
use crate::{EXPORT_OR_DRIVE_HELP, SelectArgs, render};

json_output! {
    "playlist" => crate::each_drive::Reads<Vec<locallibrary::Playlist>>,
    "playlist ls" => crate::each_drive::Reads<Vec<locallibrary::Playlist>>,
    "playlist add" => Edited,
    "playlist dedupe" => Edited,
    "playlist delete" => Edited,
    "playlist fill" => Edited,
    "playlist move" => Edited,
    "playlist new" => Edited,
    "playlist order" => Edited,
    "playlist remove" => Edited,
    "playlist rename" => Edited,
    "playlist reorder" => Edited,
    "playlist sort" => Edited,
    "playlist unfiled" => Edited,
    "track" => Vec<ShownTrack<'static>>,
    "track show" => Vec<ShownTrack<'static>>,
    "track set" => Edited,
    "track rm" => Edited,
    "track replace" => Edited,
    "track dedupe" => Edited,
    "track fetch" => Edited,
    "track matches" => Vec<api::HarmonicMatch>,
    "smart" => locallibrary::smart::SmartPlaylists,
    "smart list" => locallibrary::smart::SmartPlaylists,
    "smart add" => output::Envelope<output::OneStep, locallibrary::smart::SmartPlaylists>,
    "smart rm" => output::Envelope<output::OneStep, locallibrary::smart::SmartPlaylists>,
    "smart apply" => output::Envelope<
        Vec<Planned<EditPlan>>,
        Vec<crate::each_drive::DriveWritten<EditReport>>,
    >,
    "edits" => crate::each_drive::Reads<Vec<locallibrary::edit::journal::JournalEntry>>,
    "edits list" => crate::each_drive::Reads<Vec<locallibrary::edit::journal::JournalEntry>>,
    "edits replay" => Edited,
    "edits clear" => output::Envelope<Planned<api::ClearEditsPlan>, api::ClearedEdits>,
    "pack" => output::Envelope<
        Planned<locallibrary::pack::PackPlan, locallibrary::pack::PackOptions>,
        locallibrary::pack::PackReport,
    >,
}

/// What an edit planned and applied with [`confirm_and_apply`] prints with `--json`.
#[cfg(test)]
pub(crate) type Edited = output::Envelope<Planned<EditPlan>, EditReport>;

#[derive(Args)]
pub struct DryRun {
    /// Show the plan without changing anything
    #[arg(long)]
    dry_run: bool,
}

/// `playlist`: with an export or drive and no subcommand, its playlist tree.
#[derive(Args)]
#[command(args_conflicts_with_subcommands = true)]
pub struct PlaylistArgs {
    #[command(subcommand)]
    command: Option<PlaylistCommand>,
    /// An export (or drive) whose playlist tree to show, as `playlist ls` does [default: each
    /// export plugged in, and each rekordbox drive of none]
    #[arg(value_name = "DRIVE")]
    drive: Option<String>,
}

#[derive(Subcommand)]
pub enum PlaylistCommand {
    /// A library's playlist tree: folders, playlists and how many tracks each holds
    #[command(visible_alias = "tree", alias = "list")]
    Ls {
        #[arg(help = crate::DEFAULT_EXPORT_OR_DRIVE_HELP)]
        drive: Option<String>,
    },
    /// Create a playlist (or a folder), creating the folders above it
    #[command(
        after_long_help = "Examples:\n  locallibrary playlist new Home \"Sets/2026/Friday\" --filter \"bpm:122-128 key:8A~\"\n  \
locallibrary playlist new Home Archive --folder",
        allow_missing_positional = true
    )]
    New {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// Path like Sets/2026/Friday
        path: String,
        /// Make a folder rather than a playlist
        #[arg(long)]
        folder: bool,
        /// Fill the new playlist with these tracks
        #[command(flatten)]
        select: SelectArgs,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Share a playlist on your Atmosphere account, where anyone can read it, or publish it as your
    /// Picks. Sharing it again replaces it
    #[cfg(feature = "account")]
    #[command(
        after_long_help = "Examples:\n  locallibrary playlist publish Home \"Sets/Warm-up\"\n  \
locallibrary playlist publish Home Picks --picks",
        allow_missing_positional = true
    )]
    Publish {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// The playlist (path like Folder/Name, or a unique name)
        playlist: String,
        /// Publish its tracks as your Picks, replacing the ones published
        #[arg(long)]
        picks: bool,
        /// Show what would be published without publishing
        #[arg(long)]
        dry_run: bool,
        #[command(flatten)]
        browser: crate::browser::BrowserArgs,
    },
    /// Take down a playlist you shared, or your Picks. A playlist renamed or deleted since, or shared
    /// from another computer, goes by the at:// URI it was published at
    #[cfg(feature = "account")]
    #[command(after_long_help = "Examples:\n  locallibrary playlist unpublish Home \"Sets/Warm-up\"\n  \
locallibrary playlist unpublish at://did:plc:abc123/computer.localnetwork.dj.playlist/3f2a9c1d0b7e4a65\n  \
locallibrary playlist unpublish --picks")]
    Unpublish {
        /// The export or drive the playlist is in, or the at:// URI it was published at
        #[arg(value_name = "DRIVE", required_unless_present = "picks")]
        drive: Option<String>,
        /// The playlist (path like Folder/Name, or a unique name)
        playlist: Option<String>,
        /// Take down your Picks
        #[arg(long, conflicts_with_all = ["drive", "playlist"])]
        picks: bool,
        /// Show what would be taken down without taking it down
        #[arg(long)]
        dry_run: bool,
        #[command(flatten)]
        browser: crate::browser::BrowserArgs,
    },
    /// Rename a playlist or folder
    Rename {
        #[arg(help = EXPORT_OR_DRIVE_HELP)]
        drive: String,
        /// The playlist or folder (path like Folder/Name, or a unique name)
        playlist: String,
        /// Its new name
        name: String,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Move a playlist or folder into another folder, or among its siblings (`reorder` moves
    /// the tracks in a playlist)
    #[command(allow_missing_positional = true)]
    Move {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// The playlist or folder (path like Folder/Name, or a unique name)
        playlist: String,
        /// Folder to move into [default: where it is]
        #[arg(long, conflicts_with = "top")]
        into: Option<String>,
        /// Move to the top level
        #[arg(long)]
        top: bool,
        /// Position among the folder's contents, from 1 [default: last]
        #[arg(long)]
        position: Option<usize>,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Delete a playlist, or a folder and everything in it (the tracks stay in the library)
    #[command(allow_missing_positional = true)]
    Delete {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// The playlist or folder (path like Folder/Name, or a unique name)
        playlist: String,
        /// Also delete the tracks nothing else uses, with their files (e.g. a guest's merged playlist)
        #[arg(long)]
        with_tracks: bool,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Add tracks to a playlist
    #[command(
        after_long_help = "Examples:\n  locallibrary playlist add Home \"Sets/2026/Friday\" --query \"floorplan\" --position 1\n  \
locallibrary playlist add Home Peak --filter \"bpm:126-130 rating:>=4\" --sort -rating",
        allow_missing_positional = true
    )]
    Add {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// The playlist (path like Folder/Name, or a unique name)
        #[arg(id = "target", value_name = "PLAYLIST")]
        playlist: String,
        #[command(flatten)]
        select: SelectArgs,
        /// Insert at this position, from 1 [default: the end]
        #[arg(long)]
        position: Option<usize>,
        /// Order the added tracks, e.g. key,bpm or -rating
        #[arg(long, allow_hyphen_values = true)]
        sort: Option<String>,
        /// Add tracks the playlist already has again
        #[arg(long)]
        allow_repeats: bool,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Remove tracks from a playlist, by track or by position
    #[command(allow_missing_positional = true)]
    Remove {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// The playlist (path like Folder/Name, or a unique name)
        #[arg(id = "target", value_name = "PLAYLIST")]
        playlist: String,
        #[command(flatten)]
        select: SelectArgs,
        /// Positions to remove, from 1 (comma-separated)
        #[arg(long = "at", value_delimiter = ',', value_name = "POSITIONS")]
        positions: Vec<usize>,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Move tracks within a playlist, by position
    #[command(
        after_long_help = "Example:\n  locallibrary playlist reorder Home Friday --at 7,8 --to 1    # tracks 7 and 8 open the playlist",
        allow_missing_positional = true
    )]
    Reorder {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// The playlist (path like Folder/Name, or a unique name)
        playlist: String,
        /// Positions to move, from 1 (comma-separated; they keep their order)
        #[arg(long = "at", value_delimiter = ',', value_name = "POSITIONS", required = true)]
        positions: Vec<usize>,
        /// Where the first of them lands
        #[arg(long)]
        to: usize,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Sort a playlist, e.g. --sort key,bpm or --sort -rating
    #[command(allow_missing_positional = true)]
    Sort {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// The playlist (path like Folder/Name, or a unique name)
        playlist: String,
        /// e.g. key,bpm or -rating (a leading - sorts highest first)
        #[arg(long = "sort", value_name = "KEYS", allow_hyphen_values = true)]
        by: String,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Drop repeated entries from a playlist
    #[command(allow_missing_positional = true)]
    Dedupe {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// The playlist (path like Folder/Name, or a unique name)
        playlist: String,
        /// Also other copies of the same recording (same artist, title and duration)
        #[arg(long)]
        recordings: bool,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Order a playlist for mixing: compatible keys, close tempos, energy that builds (keys the
    /// analysis `doctor --analyze` cached questions count less)
    #[command(allow_missing_positional = true)]
    Order {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// The playlist (path like Folder/Name, or a unique name)
        playlist: String,
        /// Start with this track id [default: the calmest, slowest track]
        #[arg(long)]
        start: Option<u32>,
        /// Write the order to a new playlist instead of reordering this one
        #[arg(long)]
        into: Option<String>,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Make a playlist hold the tracks matching a filter (created if needed)
    #[command(allow_missing_positional = true)]
    Fill {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// The playlist's path, like Folder/Name, letter case included (made there if missing)
        playlist: String,
        /// e.g. "bpm:120-128 key:8A~ rating:>=4"
        #[arg(long, allow_hyphen_values = true)]
        filter: String,
        /// Order, e.g. key,bpm or -rating [default: the drive's order]
        #[arg(long, allow_hyphen_values = true)]
        sort: Option<String>,
        /// At most this many tracks (the first, in --sort's order)
        #[arg(long)]
        limit: Option<usize>,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Collect the tracks that are in no playlist into one, so players can find them
    Unfiled {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// The playlist's path, letter case included (made there if missing)
        #[arg(long, default_value = "Unfiled")]
        name: String,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Write a playlist or folder as M3U8, CSV or text, or in a plugin's format (other DJ
    /// software's, rekordbox XML)
    Export(crate::export_cmd::PlaylistExportArgs),
}

/// `track`: with an export or drive and no subcommand, the chosen tracks' details.
#[derive(Args)]
#[command(args_conflicts_with_subcommands = true)]
pub struct TrackArgs {
    #[command(subcommand)]
    command: Option<TrackCommand>,
    /// An export (or drive) whose tracks to show, as `track show` does
    #[arg(value_name = "DRIVE")]
    drive: Option<String>,
    #[command(flatten)]
    select: SelectArgs,
}

// Parsed once per run; the size difference between variants doesn't matter.
#[allow(clippy::large_enum_variant)]
#[derive(Subcommand)]
pub enum TrackCommand {
    /// Change track details: rating, colour, genre, title, artist...
    #[command(
        after_long_help = "Examples:\n  locallibrary track set Home --filter \"bpm:>=128 genre:techno\" --rating 5 --color red\n  \
locallibrary track set Home --track 12 --title \"One More Time\" --artist \"Daft Punk\""
    )]
    Set {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        #[command(flatten)]
        select: SelectArgs,
        #[command(flatten)]
        fields: FieldArgs,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Delete tracks with their playlist entries, and their files unless another track uses them
    Rm {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        #[command(flatten)]
        select: SelectArgs,
        /// Leave the audio, analysis and artwork files on the drive
        #[arg(long)]
        keep_files: bool,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Replace one copy of a recording with another everywhere, then delete it
    Replace {
        #[arg(help = EXPORT_OR_DRIVE_HELP)]
        drive: String,
        /// Track id of the copy to replace
        duplicate: u32,
        /// Track id of the copy to keep
        keep: u32,
        /// Keep the replaced copy in the library
        #[arg(long)]
        keep_duplicate: bool,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Replace duplicate copies with the one `doctor` suggests keeping (best audio, then most cues
    /// and playlists), carrying cues onto it when it has none
    Dedupe {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// Also find copies by audio content (hashes audio files that share a size)
        #[arg(long)]
        hash_audio: bool,
        /// Also find the same recording in other files and encodings by its sound (decodes every
        /// track the first time; the vault keeps the fingerprints)
        #[arg(long)]
        by_sound: bool,
        /// Also tracks that only share artist, title and length (they may be different edits)
        #[arg(long)]
        metadata: bool,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Find the audio of tracks whose file is missing: on the drive (moved or renamed) and in the
    /// folders given, by file name. A track changes only when exactly one file fits it
    #[command(after_long_help = "Examples:\n  locallibrary track relocate Home\n  \
locallibrary track relocate Home --look-in ~/Music --dry-run")]
    Relocate {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// Also look in this folder and everything below it (repeatable); files found there are
        /// copied to where their track expects them
        #[arg(long = "look-in", value_name = "DIR")]
        folders: Vec<std::path::PathBuf>,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Point MP3 and AAC tracks at lossless files of their recording (found by their sound in the
    /// folders given): copied beside the old file, with cues and beat grid moved to match
    #[command(after_long_help = "Examples:\n  locallibrary track upgrade Home --from ~/Music/Lossless --dry-run\n  \
locallibrary track upgrade Home --from ~/Music/Lossless --remove-old")]
    Upgrade {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// A folder of lossless files (FLAC, WAV, AIFF, Apple Lossless) to look in, with everything
        /// below it (repeatable)
        #[arg(long = "from", value_name = "DIR", required = true)]
        folders: Vec<std::path::PathBuf>,
        /// Delete the lossy files the tracks used (kept in an undo copy first, so undo brings them back)
        #[arg(long)]
        remove_old: bool,
        /// The players the drive is for, comma-separated: a lossless file one of them can't play
        /// isn't used [default: the ones `locallibrary players set` remembered]
        #[arg(long, value_delimiter = ',')]
        players: Vec<String>,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Everything about tracks: details, playlists and history lists holding them, My Tags, other
    /// copies, a missing audio file, and what their analysis holds
    Show {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        #[command(flatten)]
        select: SelectArgs,
    },
    /// Find tracks' details (title, artist, album, year, genre, label, ISRC) with the plugins'
    /// providers (online), choose, and fill them in
    #[command(after_help = "Without --replace, only tracks missing one of those are looked up, and only what \
they're missing is filled in. You pick each candidate (or give it with --choose), unless \
`locallibrary plugin providers --auto-pick` sets a score a candidate alone at or above is chosen with.")]
    Fetch(crate::plugin_cmd::FetchArgs),
    /// Tracks that mix into a track: compatible key, close tempo
    #[command(allow_missing_positional = true)]
    Matches {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// The track's id
        track: u32,
        /// Show at most this many
        #[arg(long, short = 'n', default_value_t = 20)]
        limit: usize,
    },
}

#[derive(Args)]
pub struct FieldArgs {
    /// 0-5 stars
    #[arg(long)]
    rating: Option<u8>,
    /// pink, red, orange, yellow, green, aqua, blue, purple or none
    #[arg(long, alias = "colour")]
    color: Option<String>,
    /// New title
    #[arg(long)]
    title: Option<String>,
    /// New artist
    #[arg(long)]
    artist: Option<String>,
    /// New album name (--album selects tracks by album)
    #[arg(long = "album-name", id = "album_name", value_name = "ALBUM")]
    album: Option<String>,
    /// New genre
    #[arg(long)]
    genre: Option<String>,
    /// New record label
    #[arg(long)]
    label: Option<String>,
    /// Musical key in any notation (8A, Am, 1m)
    #[arg(long)]
    key: Option<String>,
    /// New remixer
    #[arg(long)]
    remixer: Option<String>,
    /// New comment
    #[arg(long)]
    comment: Option<String>,
    /// Mix name, e.g. "Extended Mix"
    #[arg(long)]
    mix: Option<String>,
    /// Release year
    #[arg(long)]
    year: Option<u16>,
    /// Play count
    #[arg(long)]
    play_count: Option<u16>,
    /// New album artist (kept with the album, so the track needs one)
    #[arg(long)]
    album_artist: Option<String>,
    /// Tempo, 1-999.99 (the beat grid stays as it is)
    #[arg(long)]
    bpm: Option<f64>,
    /// ISRC, e.g. GBDUW0000059 (empty clears it)
    #[arg(long)]
    isrc: Option<String>,
    /// Release date, YYYY-MM-DD (empty clears it)
    #[arg(long)]
    release_date: Option<String>,
}

impl FieldArgs {
    fn fields(&self) -> TrackFields {
        TrackFields {
            rating: self.rating,
            color: self.color.clone(),
            title: self.title.clone(),
            artist: self.artist.clone(),
            album: self.album.clone(),
            genre: self.genre.clone(),
            label: self.label.clone(),
            key: self.key.clone(),
            remixer: self.remixer.clone(),
            comment: self.comment.clone(),
            mix_name: self.mix.clone(),
            year: self.year,
            play_count: self.play_count,
            album_artist: self.album_artist.clone(),
            bpm: self.bpm,
            isrc: self.isrc.clone(),
            release_date: self.release_date.clone(),
            ..Default::default()
        }
    }
}

/// `smart`: with no subcommand, the rule-based playlists in the vault.
#[derive(Args)]
pub struct SmartArgs {
    #[command(subcommand)]
    command: Option<SmartCommand>,
}

#[derive(Subcommand)]
pub enum SmartCommand {
    /// The rule-based playlists in the vault
    List,
    /// Add (or replace) a rule-based playlist
    Add {
        /// Where it goes on drives, e.g. "Smart/Peak time"
        path: String,
        /// e.g. "bpm:>=126 rating:>=4 -genre:house"
        #[arg(long, allow_hyphen_values = true)]
        filter: String,
        /// Order, e.g. key,bpm or -rating [default: each drive's order]
        #[arg(long, allow_hyphen_values = true)]
        sort: Option<String>,
        /// At most this many tracks (the first, in --sort's order)
        #[arg(long)]
        limit: Option<usize>,
        /// Only for this export, or this drive's export (repeatable) [default: every drive]
        #[arg(long = "drive")]
        drives: Vec<String>,
    },
    /// Remove a rule-based playlist from the vault (drives keep their copies)
    Rm {
        /// The rule's path, e.g. "Smart/Peak time"
        path: String,
    },
    /// Write the rule-based playlists to drives, filled from each drive's export
    Apply {
        /// Exports or drives [default: each export plugged in, and each rekordbox drive of none,
        /// but archive and retired ones and those no rule is for]
        drives: Vec<String>,
        #[command(flatten)]
        dry: DryRun,
    },
}

/// `edits`: with a drive and no subcommand, the edits recorded on it.
#[derive(Args)]
#[command(args_conflicts_with_subcommands = true)]
pub struct EditsArgs {
    #[command(subcommand)]
    command: Option<EditsCommand>,
    /// An export (or drive) whose recorded edits to list, as `edits list` does [default: each
    /// export plugged in, and each rekordbox drive of none]
    #[arg(value_name = "DRIVE")]
    drive: Option<String>,
}

#[derive(Subcommand)]
pub enum EditsCommand {
    /// The edits recorded on an export's drives
    List {
        #[arg(help = crate::DEFAULT_EXPORT_OR_DRIVE_HELP)]
        drive: Option<String>,
    },
    /// Make the recorded edits again, e.g. after rekordbox exported to the drive
    Replay {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        #[command(flatten)]
        dry: DryRun,
    },
    /// Forget the recorded edits
    Clear {
        #[arg(help = crate::DRIVE_HELP)]
        drive: String,
        #[command(flatten)]
        dry: DryRun,
    },
}

/// Plan, show, confirm and apply edits on a drive.
pub fn run_edits(drive: String, edits: Vec<Edit>, dry_run: bool, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let req = EditRequest { drive, edits, options: EditOptions::default() };
    confirm_and_apply(&req.drive, api::edit_plan(&req, ctx)?, dry_run, out, ctx)
}

/// Show a planned edit, ask, and apply exactly the plan shown.
pub(crate) fn confirm_and_apply(
    drive: &str,
    planned: Planned<EditPlan>,
    dry_run: bool,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    if planned.noop {
        if !out.json {
            for w in &planned.warnings {
                warn(w);
            }
        }
        return Ok(out.nothing(&planned, "nothing to change"));
    }
    if !out.json {
        render_plan(&planned);
        output::clones(&planned);
        // What the plan says besides the edit's own (a set's tracks not on the drive, say).
        output::more_warnings(&planned, &planned.plan.warnings);
    }
    if let Some(o) = out.decide_on(&planned, dry_run, "Make these changes?")? {
        return Ok(out.not_applied(&planned, o));
    }
    let report = planned.apply(None, ctx)?;
    Ok(out.applied(&planned, &report, Outcome::Applied, || render_report(&report, drive)))
}
pub(crate) fn render_plan(p: &EditPlan) {
    say!("{}: {}", style(&p.drive).bold(), p.databases.join(" and "));
    for c in &p.changes {
        say!("  - {c}");
    }
    for path in &p.playlists_created {
        say!("    {} {path}", style("+").green());
    }
    for path in &p.playlists_deleted {
        say!("    {} {path}", style("-").red());
    }
    for c in &p.playlists_changed {
        let what = if c.reordered {
            "reordered".to_string()
        } else {
            let mut parts = Vec::new();
            if c.added > 0 {
                parts.push(format!("+{}", c.added));
            }
            if c.removed > 0 {
                parts.push(format!("-{}", c.removed));
            }
            if parts.is_empty() { "entries changed".into() } else { parts.join(" ") }
        };
        say!("    {} {} {}", style("~").yellow(), c.path, dim(format!("{what}, {} -> {} entries", c.before, c.after)));
    }
    if p.tracks_changed > 0 {
        say!("    {} {} track(s) changed", style("~").yellow(), p.tracks_changed);
    }
    if !p.tracks_removed.is_empty() {
        say!(
            "    {} {} track(s) removed{}",
            style("-").red(),
            p.tracks_removed.len(),
            if p.files.is_empty() { String::new() } else { format!(", {} file(s), {}", p.files.len(), bytes(p.bytes)) }
        );
        for t in p.tracks_removed.iter().take(10) {
            say!("        {}", dim(&t.name));
        }
        if p.tracks_removed.len() > 10 {
            say!("        {}", dim(format!("and {} more", p.tracks_removed.len() - 10)));
        }
    }
    if p.history_removed > 0 {
        say!("    {} {} history list(s) removed", style("-").red(), p.history_removed);
    }
    for w in &p.warnings {
        warn(w);
    }
}

pub(crate) fn render_report(r: &EditReport, drive: &str) {
    if r.changes == 0 {
        output::ok(format!("{drive} has these edits already: nothing written"));
        return;
    }
    // Cue and artwork edits can write only analysis files and images.
    let to = match r.databases.is_empty() {
        true => String::new(),
        false => format!(" to {}", r.databases.join(" and ")),
    };
    output::ok(format!(
        "{} change(s) written{to}{}",
        r.changes,
        if r.files_deleted > 0 {
            format!("; {} file(s) deleted, {} freed", r.files_deleted, bytes(r.freed_bytes))
        } else {
            String::new()
        }
    ));
    crate::output::hint(format!(
        "Undo with `{}`. rekordbox's next export replaces these changes; `{}` makes them again.",
        locallibrary(&["undo", drive]),
        locallibrary(&["edits", "replay", drive])
    ));
}

/// A drive's playlist tree (`playlist ls`).
pub fn tree(drive: Option<String>, out: Output) -> Result<ExitCode> {
    let reads = crate::each_drive::read(drive, |drive| Ok(api::drive_library(&DriveRef { drive })?.library.playlists))?;
    out.page();
    let outcome = reads.emit_headed(out, |playlists| {
        render::playlist_tree(&Library { playlists: playlists.clone(), ..Default::default() })
    });
    Ok(outcome.exit())
}

pub fn playlist(args: PlaylistArgs, vault: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let command = match (args.command, args.drive) {
        (Some(c), _) => c,
        (None, Some(drive)) => {
            crate::help::check_drive_word("playlist", &drive)?;
            PlaylistCommand::Ls { drive: Some(drive) }
        }
        (None, None) => PlaylistCommand::Ls { drive: None },
    };
    let (drive, edits, dry) = match command {
        PlaylistCommand::Ls { drive } => return tree(drive, out),
        PlaylistCommand::Export(a) => return crate::export_cmd::playlist(a, vault, out, ctx),
        #[cfg(feature = "account")]
        PlaylistCommand::Publish { drive, playlist, picks, dry_run, browser } => {
            let drive = crate::jobs_cmd::drive_or_default(drive, vault, "publish from")?;
            let req = api::PlaylistPublishRequest { library: drive.into(), playlist, picks };
            return crate::publish_cmd::playlist_publish(vault, &req, dry_run, browser, out, ctx);
        }
        #[cfg(feature = "account")]
        PlaylistCommand::Unpublish { drive, playlist, picks, dry_run, browser } => {
            // An at:// URI alone names the playlist: it stands where the drive would.
            let (drive, playlist) = match (drive, playlist) {
                (Some(uri), None) if uri.starts_with("at://") => (None, Some(uri)),
                named => named,
            };
            let req = api::PlaylistUnpublishRequest { drive, playlist, picks };
            return crate::publish_cmd::playlist_unpublish(vault, &req, dry_run, browser, out, ctx);
        }
        PlaylistCommand::New { drive, path, folder, select, dry } => {
            let mut edits = vec![Edit::CreatePlaylist { path: path.clone(), folder }];
            if !select.selector().is_empty() {
                if folder {
                    bail!("a folder holds playlists, not tracks");
                }
                edits.push(Edit::AddTracks {
                    playlist: path,
                    tracks: select.selector(),
                    position: None,
                    sort: None,
                    allow_repeats: false,
                });
            }
            (drive, edits, dry)
        }
        PlaylistCommand::Rename { drive, playlist, name, dry } => {
            (Some(drive), vec![Edit::RenamePlaylist { playlist, name }], dry)
        }
        PlaylistCommand::Move { drive, playlist, into, top, position, dry } => {
            // Reordering in place reads the drive first, so it's chosen here.
            let drive = crate::jobs_cmd::drive_or_default(drive, vault, "edit")?;
            let into = if top {
                Some(String::new())
            } else {
                match into {
                    Some(f) => Some(f),
                    // Reordering in place: the current parent folder.
                    None => {
                        let lib = api::resolve_drive(&drive)?.library()?;
                        let p =
                            lib.find_playlist(&playlist).ok_or_else(|| anyhow::anyhow!("no playlist {playlist:?}"))?;
                        Some(p.parent_id.map(|id| lib.playlist_path(id)).unwrap_or_default())
                    }
                }
            };
            (Some(drive), vec![Edit::MovePlaylist { playlist, into, position }], dry)
        }
        PlaylistCommand::Delete { drive, playlist, with_tracks, dry } => {
            (drive, vec![Edit::DeletePlaylist { playlist, with_tracks }], dry)
        }
        PlaylistCommand::Add { drive, playlist, select, position, sort, allow_repeats, dry } => {
            let tracks = select.required()?;
            (drive, vec![Edit::AddTracks { playlist, tracks, position, sort, allow_repeats }], dry)
        }
        PlaylistCommand::Remove { drive, playlist, select, positions, dry } => {
            let tracks = (!select.selector().is_empty()).then(|| select.selector());
            if tracks.is_none() && positions.is_empty() {
                return Err(crate::jobs_cmd::usage(
                    "say which tracks to remove (--track, --query, --filter...) or which positions (--at 3,4)",
                ));
            }
            (drive, vec![Edit::RemoveTracks { playlist, tracks, positions }], dry)
        }
        PlaylistCommand::Reorder { drive, playlist, positions, to, dry } => {
            (drive, vec![Edit::MoveTracks { playlist, positions, to }], dry)
        }
        PlaylistCommand::Sort { drive, playlist, by, dry } => (drive, vec![Edit::SortPlaylist { playlist, by }], dry),
        PlaylistCommand::Dedupe { drive, playlist, recordings, dry } => {
            (drive, vec![Edit::Dedupe { playlist, recordings }], dry)
        }
        PlaylistCommand::Order { drive, playlist, start, into, dry } => {
            let start = start.map(|id| TrackSelector { ids: vec![id], ..Default::default() });
            (drive, vec![Edit::PlanSet { playlist, start, into }], dry)
        }
        PlaylistCommand::Fill { drive, playlist, filter, sort, limit, dry } => {
            let tracks = TrackSelector { filter: Some(filter), ..Default::default() };
            (drive, vec![Edit::SetTracks { playlist, tracks, sort, limit, create: true }], dry)
        }
        PlaylistCommand::Unfiled { drive, name, dry } => {
            let tracks = TrackSelector { filter: Some("is:unfiled".into()), ..Default::default() };
            (
                drive,
                vec![Edit::SetTracks {
                    playlist: name,
                    tracks,
                    sort: Some("artist,title".into()),
                    limit: None,
                    create: true,
                }],
                dry,
            )
        }
    };
    run_edits(crate::jobs_cmd::drive_or_default(drive, vault, "edit")?, edits, dry.dry_run, out, ctx)
}

/// A track as `track show` prints it: its details, and what analyzer plugins worked out for it
/// and its plugins' panels, when there are any.
#[derive(serde::Serialize, schemars::JsonSchema)]
struct ShownTrack<'a> {
    #[serde(flatten)]
    details: &'a api::TrackDetails,
    /// What each plugin's analyzers worked out for it, by plugin and analyzer.
    #[serde(skip_serializing_if = "Option::is_none")]
    fields: Option<&'a locallibrary::fields::PluginsFields>,
    /// What each plugin's panel shows about it.
    #[serde(skip_serializing_if = "Option::is_none")]
    panels: Option<&'a Vec<crate::plugin_cmd::Rendered>>,
}

pub fn track(args: TrackArgs, vault_path: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let command = match (args.command, args.drive) {
        (Some(c), _) => c,
        (None, Some(drive)) => {
            crate::help::check_drive_word("track", &drive)?;
            TrackCommand::Show { drive: Some(drive), select: args.select }
        }
        (None, None) => TrackCommand::Show { drive: None, select: args.select },
    };
    let pick = |drive| crate::jobs_cmd::drive_or_default(drive, vault_path, "edit");
    let (drive, edits, dry) = match command {
        TrackCommand::Set { drive, select, fields, dry } => {
            let tracks = select.required()?;
            (drive, vec![Edit::EditTracks { tracks, fields: fields.fields() }], dry)
        }
        TrackCommand::Rm { drive, select, keep_files, dry } => {
            (drive, vec![Edit::DeleteTracks { tracks: select.required()?, keep_files }], dry)
        }
        TrackCommand::Replace { drive, duplicate, keep, keep_duplicate, dry } => {
            let one = |id| TrackSelector { ids: vec![id], ..Default::default() };
            (Some(drive), vec![Edit::ReplaceTrack { duplicate: one(duplicate), keep: one(keep), keep_duplicate }], dry)
        }
        TrackCommand::Dedupe { drive, hash_audio, by_sound, metadata, dry } => {
            let drive = pick(drive)?;
            let req = api::DedupeRequest { drive: drive.clone(), hash_audio, by_sound, metadata };
            return confirm_and_apply(&drive, api::dedupe_plan(&req, ctx)?, dry.dry_run, out, ctx);
        }
        TrackCommand::Relocate { drive, folders, dry } => {
            return crate::relocate_cmd::run(pick(drive)?, folders, dry.dry_run, out, ctx);
        }
        TrackCommand::Upgrade { drive, folders, remove_old, players, dry } => {
            let options = locallibrary::upgrade::UpgradeOptions { folders, remove_old, players };
            return crate::upgrade_cmd::run(pick(drive)?, options, dry.dry_run, out, ctx);
        }
        TrackCommand::Show { drive, select } => {
            // Which tracks first: a bare `track` asks for them before for a drive.
            let tracks = select.required()?;
            let drive = pick(drive)?;
            let req = api::TrackDetailsRequest { library: drive.clone().into(), tracks };
            let list = api::track_details(&req)?;
            // What analyzer plugins worked out for them, and their panels, with each one's details.
            let ids: Vec<u32> = list.iter().map(|d| d.track.id).collect();
            let fields = crate::plugin_cmd::fields(&drive, ids.clone(), vault_path)?;
            let panels = crate::plugin_cmd::panels(&drive, &ids, vault_path, ctx)?;
            let shown: Vec<ShownTrack<'_>> = list
                .iter()
                .map(|d| ShownTrack { details: d, fields: fields.get(&d.track.id), panels: panels.get(&d.track.id) })
                .collect();
            let names = crate::plugin_cmd::view::names_on(Some(&drive));
            out.emit_paged(&shown, |_| {
                for (i, d) in list.iter().enumerate() {
                    if i > 0 {
                        say!();
                    }
                    crate::render::track_details(d);
                    if let Some(f) = fields.get(&d.track.id) {
                        crate::plugin_cmd::show_fields(f);
                    }
                    if let Some(p) = panels.get(&d.track.id) {
                        crate::plugin_cmd::show_panels(p, &names);
                    }
                }
            });
            return Ok(ExitCode::SUCCESS);
        }
        TrackCommand::Fetch(f) => {
            return crate::plugin_cmd::fetch(loclib_plugin::ProviderKind::Metadata, f, vault_path, out, ctx);
        }
        TrackCommand::Matches { drive, track, limit } => {
            let list = api::harmonic_matches(&api::MatchesRequest {
                library: pick(drive)?.into(),
                track,
                limit: Some(limit),
            })?;
            out.emit(&list, |l| {
                if l.is_empty() {
                    say!("no tracks on the drive mix into that one (its key may be unknown)");
                }
                for m in l {
                    say!(
                        "{:>6}  {}  {:>6.2}  {:<4} {}",
                        format!("#{}", m.track.id),
                        output::fit(&m.track.display_name(), 48),
                        m.track.bpm,
                        m.key,
                        dim(format!("{}, {:.1}%", m.relation, m.tempo_gap * 100.0))
                    );
                }
            });
            return Ok(ExitCode::SUCCESS);
        }
    };
    run_edits(pick(drive)?, edits, dry.dry_run, out, ctx)
}

pub fn smart(args: SmartArgs, vault_path: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let show = |all: &locallibrary::smart::SmartPlaylists| {
        if all.playlists.is_empty() {
            say!("no smart playlists (add one with `locallibrary smart add PATH --filter ...`)");
        }
        for p in &all.playlists {
            let mut extra = Vec::new();
            if let Some(s) = &p.sort {
                extra.push(format!("sorted by {s}"));
            }
            if let Some(n) = p.limit {
                extra.push(format!("at most {n}"));
            }
            if !p.drives.is_empty() {
                extra.push("some exports only".to_string());
            }
            say!("{}  {}  {}", style(&p.path).bold(), p.filter, dim(extra.join(", ")));
        }
    };
    match args.command.unwrap_or(SmartCommand::List) {
        SmartCommand::List => out.emit(&crate::diff_cmd::read_or_empty(vault_path, api::smart_list)?, show),
        SmartCommand::Add { path, filter, sort, limit, drives } => {
            let rule = locallibrary::smart::SmartPlaylist {
                path: path.clone(),
                filter: filter.clone(),
                sort: sort.clone(),
                limit,
                drives: Vec::new(),
            };
            rule.validate(&crate::plugins::host().map(|p| p.fields()).unwrap_or_default())?;
            let change = match crate::diff_cmd::read_or_empty(vault_path, api::smart_list)?.get(&path) {
                Some(old) => format!("replace the rule for {path:?} ({}) with {filter:?}", old.filter),
                None => format!("add a rule for {path:?}: {filter:?}"),
            };
            let req = api::SetSmartPlaylist { path, filter, sort, limit, drives };
            return out.one_step(
                &change,
                "Save it?",
                || Ok(api::smart_set(&crate::open_vault(vault_path)?, &req)?),
                |a| {
                    show(a);
                    crate::output::hint("Run `locallibrary smart apply` to write them to your drives.");
                },
            );
        }
        SmartCommand::Rm { path } => {
            let vault = &crate::diff_cmd::vault_to_read(vault_path)?;
            let rule = api::smart_list(vault)?.remove(&path)?;
            let change = format!("remove the rule for {:?} (drives keep their playlists)", rule.path);
            let req = api::RemoveSmartPlaylist { path };
            return out.one_step(&change, "Remove it?", || Ok(api::smart_remove(vault, &req)?), show);
        }
        SmartCommand::Apply { drives, dry } => {
            let vault = &crate::diff_cmd::vault_to_read(vault_path)?;
            let named = !drives.is_empty();
            let targets = match named {
                false => crate::each_drive::targets(Some(vault))?,
                true => api::exports_once(drives)?,
            };
            return smart_apply(vault, targets, named, dry.dry_run, out, ctx);
        }
    }
    Ok(ExitCode::SUCCESS)
}

/// `smart apply`: every drive's plan shown, one question, then each drive written. Given no drive
/// (`named` false), a drive no rule is for (one of another export) is left out: only when no
/// rule is for any of them is that an error.
fn smart_apply(
    vault: &Vault,
    drives: Vec<String>,
    named: bool,
    dry_run: bool,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let mut plans = Vec::new();
    let mut none_apply = None;
    for drive in drives {
        match api::smart_apply_plan(vault, &DriveRef { drive: drive.clone() }, ctx) {
            Ok(p) => plans.push((drive, p)),
            Err(e @ locallibrary::Error::NotFound(_)) if !named => none_apply = Some(e),
            Err(e) => return Err(e.into()),
        }
    }
    if let (true, Some(e)) = (plans.is_empty(), none_apply) {
        let add = serde_json::json!({ "path": null, "filter": null });
        return Err(e.action(locallibrary::error::Action::call("smart.set", add, "Add one")).into());
    }
    let show = |drive: &str, p: &Planned<EditPlan>| match p.noop {
        true => {
            for w in &p.warnings {
                warn(w);
            }
            output::ok(format!("{drive}: nothing to change"));
        }
        false => {
            render_plan(p);
            output::clones(p);
        }
    };
    crate::each_drive::apply_each(plans, dry_run, "Make these changes", out, ctx, show, |drive, r| {
        render_report(r, drive)
    })
}

pub fn edits(args: EditsArgs, vault_path: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let command = match (args.command, args.drive) {
        (Some(c), _) => c,
        (None, Some(drive)) => {
            crate::help::check_drive_word("edits", &drive)?;
            EditsCommand::List { drive: Some(drive) }
        }
        (None, None) => EditsCommand::List { drive: None },
    };
    match command {
        EditsCommand::List { drive } => {
            let reads = crate::each_drive::read(drive, |drive| api::edits_list(&DriveRef { drive }))?;
            out.page();
            let outcome = reads.emit_headed(out, |l| {
                if l.is_empty() {
                    say!("no edits recorded on this drive");
                }
                for e in l {
                    say!("{}", style(local_time(e.at, "%Y-%m-%d %H:%M")).bold());
                    for c in &e.changes {
                        say!("  - {c}");
                    }
                }
            });
            Ok(outcome.exit())
        }
        EditsCommand::Replay { drive, dry } => {
            let drive = crate::jobs_cmd::drive_or_default(drive, vault_path, "replay edits on")?;
            let req = DriveRef { drive: drive.clone() };
            confirm_and_apply(&drive, api::edits_replay_plan(&req, ctx)?, dry.dry_run, out, ctx)
        }
        EditsCommand::Clear { drive, dry } => {
            let plan = api::edits_clear_plan(&api::ClearEdits { drive: drive.clone(), before: None })?;
            if plan.noop {
                return Ok(out.nothing(&plan, "no edits recorded on this drive"));
            }
            if !out.json {
                output::summary(&plan.summary, &plan.warnings);
            }
            if let Some(o) = out.decide(dry.dry_run, &format!("Forget the edits recorded on {drive}?")) {
                return Ok(out.not_applied(&plan, o));
            }
            let r = plan.apply(None, ctx)?;
            Ok(out
                .applied(&plan, &r, Outcome::Applied, || output::ok(format!("forgot {} recorded edit(s)", r.removed))))
        }
    }
}

/// `pack`: a drive for a set, holding only chosen playlists of another drive.
pub fn pack(
    req: api::PackRequest,
    dry_run: bool,
    vault: &Option<PathBuf>,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    locallibrary::op::allow_measuring(out.will_decide(dry_run));
    let plan = api::pack_plan(&req, ctx)?;
    if !out.json {
        say!(
            "{} -> {}: {} ({} track(s), {})",
            style(&plan.source).bold(),
            style(&plan.target).bold(),
            plan.playlists.join(", "),
            plan.tracks,
            bytes(plan.library_bytes)
        );
        say!(
            "  copy {} file(s), {}; remove {} file(s), {}; {} unchanged",
            plan.copies.len(),
            bytes(plan.copy_bytes),
            plan.deletes.len(),
            bytes(plan.delete_bytes),
            plan.unchanged
        );
        if let Some(t) = &plan.transcode {
            let current = plan.transcodes.iter().filter(|t| t.current).count();
            say!(
                "  for {}: {} copy(ies) to make ({}), {current} current",
                t.players.join(", "),
                plan.transcodes.len() - current,
                bytes(plan.transcode_bytes)
            );
            for t in plan.transcodes.iter().filter(|t| !t.current) {
                say!("    {}: {} ({})", t.track.name, t.recipe, dim(&t.why));
            }
            for u in &plan.unplayable {
                say!("    {}: stays as it is ({})", u.track.name, dim(&u.why));
            }
        }
        for w in &plan.warnings {
            warn(w);
        }
    }
    let question = if plan.replaces_export {
        format!("Replace the export on {} with this?", plan.target)
    } else {
        format!("Update {}?", plan.target)
    };
    if let Some(o) = out.decide(dry_run, &question) {
        return Ok(out.not_applied(&plan, o));
    }
    let report = plan.apply(crate::open_vault(vault).ok().as_ref(), ctx)?;
    Ok(out.applied(&plan, &report, Outcome::Applied, || {
        if let Some(s) = &report.saved {
            output::ok(format!("saved snapshot {} ({})", s.short_id, s.message.as_deref().unwrap_or("")));
        }
        output::ok(format!(
            "packed {}: {} file(s) copied ({}), {} copy(ies) made for the players, {} removed",
            plan.target,
            report.copied,
            bytes(report.copied_bytes),
            report.transcoded,
            report.deleted
        ));
        crate::output::hint(format!("Run the same command without --playlist to update {} later.", plan.target));
        if let Some(b) = &report.undo_copy {
            crate::output::hint(format!("undo with: {} (undo copy {b})", locallibrary(&["undo", &req.target])));
        }
    }))
}
