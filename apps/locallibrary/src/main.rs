// `locallibrary`: keep rekordbox USB drives in sync, backed up, merged and configured. (A plain
// comment, as src/unit.rs includes this file, and an inner doc comment can't be included.)

// First, for their macros: `json_output!` and `say!`.
#[macro_use]
mod cli_schema;
#[macro_use]
mod output;

mod account_cmd;
mod analysis_cmd;
mod autostart;
mod browser;
mod bug_cmd;
mod check_cmd;
mod collection_cmd;
mod completion;
mod cues_cmd;
mod diff_cmd;
mod doctor_cmd;
mod drive_cmd;
mod each_drive;
mod edit_cmd;
mod export_cmd;
mod export_group_cmd;
mod help;
mod hints;
mod jobs_cmd;
#[cfg(target_os = "macos")]
mod launchd;
mod mix_cmd;
mod pager;
#[cfg(feature = "account")]
mod personal_space_cmd;
mod players_cmd;
mod plays_cmd;
mod plugin_cmd;
mod plugins;
mod profile_cmd;
#[cfg(feature = "account")]
mod publish_cmd;
mod relocate_cmd;
mod render;
mod restore_cmd;
mod rpc;
mod scheduler;
mod sets_cmd;
mod tags_cmd;
#[cfg(feature = "tui")]
mod tui;
mod upgrade_cmd;
mod vault_cmd;
mod watch_cmd;
mod whole_cmd;

use indexmap::IndexMap;
#[cfg(feature = "tui")]
use std::io::IsTerminal;
use std::io::Write;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;

use anyhow::{Context, Result, bail};
use clap::{Args, FromArgMatches, Parser, Subcommand, ValueEnum};
use locallibrary::Vault;
use locallibrary::api::{self, Direction, TrackSelector};
use locallibrary::format::Filesystem;
use locallibrary::merge::{MatchMode, MergeOptions, PlaylistMode};
use locallibrary::progress::{CancelToken, Ctx};

use crate::output::{Outcome, Output};

json_output! {
    "status" => api::FleetStatus,
    "tracks" => each_drive::Reads<api::TracksPage>,
    "sync" => output::Envelope<locallibrary::op::Planned<api::SyncPreview, api::SyncRequest>, api::SyncResult>
        | output::Envelope<
            locallibrary::op::Planned<api::SyncManyPreview, api::SyncManyRequest>,
            Vec<api::TargetResult>,
        >
        | output::Envelope<
            Vec<locallibrary::op::Planned<api::SyncManyPreview, api::SyncManyRequest>>,
            Vec<api::TargetResult>,
        >,
    "merge" => output::Envelope<
        locallibrary::op::Planned<locallibrary::merge::MergePlan, MergeOptions>,
        locallibrary::merge::MergeReport,
    >,
    "convert" => output::Envelope<
        locallibrary::op::Planned<locallibrary::convert::ConvertPlan, locallibrary::convert::ConvertOptions>,
        locallibrary::convert::ConvertReport,
    >,
    "vault" => api::VaultInfo,
    "vault info" => api::VaultInfo,
    "vault gc" => output::Envelope<
        locallibrary::op::Planned<locallibrary::vault::GcReport>,
        locallibrary::vault::GcReport,
    >,
    "vault verify" => output::Checked<locallibrary::vault::VerifyReport>,
    "settings" => locallibrary::settings::SettingsProfile | each_drive::Reads<api::DriveSettingsView>,
    "settings schema" => Vec<locallibrary::settings::SettingDef>,
    "settings base" => locallibrary::settings::SettingsProfile,
    "settings set" => output::Envelope<output::OneStep, locallibrary::settings::SettingsProfile>,
    "settings unset" => output::Envelope<output::OneStep, locallibrary::settings::SettingsProfile>,
    "settings show" => each_drive::Reads<api::DriveSettingsView>,
    "settings apply" => output::Envelope<
        locallibrary::op::Planned<api::SettingsApplyPlan, bool>,
        Vec<api::DriveSettingsResult>,
    >,
    "settings export" => locallibrary::settings::transfer::SettingsExport
        | output::Envelope<(), SettingsWritten>,
    "art" => each_drive::Reads<Vec<locallibrary::model::TrackRef>>,
    "art missing" => each_drive::Reads<Vec<locallibrary::model::TrackRef>>,
    "art set" => edit_cmd::Edited,
    "art auto" => output::Envelope<
        locallibrary::op::Planned<locallibrary::artwork::AutoArtworkPlan>,
        locallibrary::artwork::ArtworkReport,
    >
        | output::Envelope<
            Vec<locallibrary::op::Planned<locallibrary::artwork::AutoArtworkPlan>>,
            Vec<each_drive::DriveWritten<locallibrary::artwork::ArtworkReport>>,
        >,
    "art fetch" => edit_cmd::Edited,
    "art embed" => output::Envelope<locallibrary::op::Planned<api::EmbedPlan>, locallibrary::artwork::EmbedReport>,
    "art export" => output::Envelope<(), Written<PathBuf>>,
    "rpc" => output::Envelope<(), Written<Vec<PathBuf>>>,
}

// From a file or a drive, and with an account from what's published.
#[cfg(feature = "account")]
json_output! {
    "settings import" => output::Envelope<
        locallibrary::op::Planned<api::ImportSettingsFilePlan>,
        locallibrary::settings::transfer::SettingsExport,
    >
        | output::Envelope<locallibrary::op::Planned<api::ImportSettingsPlan>, locallibrary::settings::SettingsProfile>
        | output::Envelope<locallibrary::op::Planned<api::SettingsImportPlan>, locallibrary::settings::SettingsProfile>,
}

#[cfg(not(feature = "account"))]
json_output! {
    "settings import" => output::Envelope<
        locallibrary::op::Planned<api::ImportSettingsFilePlan>,
        locallibrary::settings::transfer::SettingsExport,
    >
        | output::Envelope<locallibrary::op::Planned<api::ImportSettingsPlan>, locallibrary::settings::SettingsProfile>,
}

#[cfg(feature = "tui")]
json_output! {
    "tui" => cli_schema::NoDocument,
}

/// What a command that writes files prints as its report: the file or folder written (or the
/// files).
#[derive(serde::Serialize, schemars::JsonSchema)]
#[schemars(inline)]
struct Written<T> {
    written: T,
}

/// The help of a `<DRIVE>` argument of a command about one particular drive (its name, role,
/// undo copies, file system...): an export's name isn't taken.
pub const DRIVE_HELP: &str = "The drive: its mount path, name or id prefix";

/// The help of a `<DRIVE>` argument that takes an export: its name means its lead clone, and a
/// change to it is copied onto the export's other drives plugged in.
pub const EXPORT_OR_DRIVE_HELP: &str = "An export's name, or a drive's mount path, name or id prefix";

/// The help of a `[DRIVE]` argument of a read that can be left out: the command then reads each
/// mounted export once, from its lead clone, and each mounted rekordbox drive of no export.
pub const DEFAULT_EXPORT_OR_DRIVE_HELP: &str = "An export's name, or a drive's mount path, name or id prefix \
[default: each export plugged in, and each rekordbox drive of none]";

/// The help of a `[DRIVE]` argument that can be left out, of a read of what each drive keeps for
/// itself: the command then reads every mounted rekordbox drive.
pub const DEFAULT_DRIVE_HELP: &str = "The drive: its mount path, name or id prefix [default: every mounted \
rekordbox drive]";

/// The help of a `[DRIVE]` argument that can be left out for one drive (see
/// [`jobs_cmd::drive_or_default`]).
pub const ONE_DRIVE_HELP: &str = "The drive: its mount path, name or id prefix [default: the only mounted \
rekordbox drive, or the newest drive of the one export plugged in]";

/// [`ONE_DRIVE_HELP`] for an argument that also takes an export's name (so completion offers them).
pub const ONE_LIBRARY_HELP: &str = "An export's name, or a drive's mount path, name or id prefix [default: the \
only mounted rekordbox drive, or the newest drive of the one export plugged in]";

/// Where the global flags show in every command's help.
const GLOBAL: &str = "Global options";

/// What `locallibrary` on its own does, for the help: opens the player, when it's built in.
#[cfg(feature = "tui")]
macro_rules! on_its_own {
    () => {
        " `locallibrary` on its own opens the interactive player."
    };
}
#[cfg(not(feature = "tui"))]
macro_rules! on_its_own {
    () => {
        ""
    };
}

/// The help after the commands: common tasks and what a drive is. (A macro, for `concat!`.)
macro_rules! after_help {
    () => {
        concat!(
            "Common tasks:
  locallibrary setup                      first run: start your library from your drives
  locallibrary status                     your exports and their drives at a glance
  locallibrary refresh                    after a rekordbox export: put back what it replaced
  locallibrary prep                       the night before a set: save, sync, check, eject
  locallibrary sync                       bring each export's drives up to date from its newest
  locallibrary sync --from REKORDBOX SD   copy one drive onto another
  locallibrary pull                       save the mounted drives in the vault
  locallibrary undo Home                  take back the last change to an export

Each drive holds a copy of an export. Most commands that take a drive take an export's name (Home) \
too: its newest drive plugged in, and a change to it is copied onto the others. A drive is a mount \
path (/Volumes/USB), a name (REKORDBOX) or an id prefix.",
            on_its_own!(),
            " `locallibrary help COMMAND` (or COMMAND --help) says more."
        )
    };
}

const AFTER_HELP: &str = after_help!();

const AFTER_LONG_HELP: &str = concat!(
    after_help!(),
    "

Exit status: 0 done (or nothing to do, or a dry run), 1 error (or a personal-space sync left in \
conflict), 2 usage, 3 not applied (declined, or no \
terminal to ask on and no --yes), 4 problems found (doctor, check, verify, fsck, vault verify, plugin try), 5 some of \
several failed (drives, files), 130 cancelled (Ctrl-C). With --json, results that plan or check say which \
as \"outcome\" (a clean check: nothing_to_do), and errors as {\"error\": {kind, reason, fields, actions, message}, \
\"outcome\"}. Every document has \"schema\"; a list is under \"result\". A read given no drive prints \
{drive, root, result, error} for each one mounted, even one. Every command that writes prints {schema, plan, \
report, applied, outcome}."
);

#[derive(Parser)]
// bin_name: usage says `locallibrary` like the hints and completions do, not argv[0]'s
// `locallibrary.exe` on Windows.
#[command(name = "locallibrary", bin_name = "locallibrary", version = VERSION, about = "Snapshot, sync, compare, merge and configure rekordbox USB drives", long_about = None)]
#[command(after_help = AFTER_HELP, after_long_help = AFTER_LONG_HELP)]
pub struct Cli {
    /// Vault location [default: $LOCALLIBRARY_VAULT or the platform data directory]
    // $LOCALLIBRARY_VAULT is read in main, not through clap's `env`, which puts `--vault` in every
    // usage line as if it were required.
    #[arg(long, global = true, value_name = "DIR", help_heading = GLOBAL)]
    vault: Option<PathBuf>,
    /// Machine-readable JSON output (never prompts)
    #[arg(long, global = true, help_heading = GLOBAL)]
    json: bool,
    /// Don't ask for confirmation
    #[arg(short, long, global = true, help_heading = GLOBAL)]
    yes: bool,
    /// No progress bars and no hints (warnings and results still print)
    #[arg(short, long, global = true, help_heading = GLOBAL)]
    quiet: bool,
    /// Write to an archive or retired drive (any command that writes to a drive)
    #[arg(long, global = true, help_heading = GLOBAL)]
    overwrite_archive: bool,
    /// When to colour the output (NO_COLOR also turns it off). Before the command: `track set
    /// --color` is a track's colour
    #[arg(long, alias = "colour", value_enum, value_name = "WHEN", default_value_t = output::ColorWhen::Auto, help_heading = GLOBAL)]
    color: output::ColorWhen,
    /// Plain ASCII symbols (v x * -> ...) instead of ✓ ✗ ★ →; the default when the locale isn't UTF-8
    #[arg(long, global = true, help_heading = GLOBAL)]
    ascii: bool,
    /// Print long lists straight to the terminal instead of through a pager ($PAGER, else less)
    #[arg(long, global = true, help_heading = GLOBAL)]
    no_pager: bool,
    /// Run a plugin locallibrary doesn't ship, for this run only: its manifest and the program to
    /// run it with, without arguments (`;` between them on Windows; an account plugin has none). A
    /// program path is from the folder you run locallibrary in. It runs as you, unsandboxed
    /// (repeatable)
    #[arg(long, global = true, env = plugins::DEV_PLUGINS, value_name = "MANIFEST:PROGRAM", help_heading = GLOBAL)]
    // Read before the command line is parsed (see `plugins::dev_loaded`): it's built from the
    // plugins.
    #[allow(dead_code)]
    dev_plugin: Vec<std::ffi::OsString>,
    /// Without one, opens the interactive player (`locallibrary tui`) in a terminal.
    #[command(subcommand)]
    command: Option<Command>,
}

// Parsed once per run; the size difference between variants doesn't matter.
#[allow(clippy::large_enum_variant)]
#[derive(Subcommand)]
enum Command {
    /// Each export with its drives: where each stands against the export's latest snapshot,
    /// plus settings drift, roles and problems
    Status {
        /// Also exports with no drive plugged in, and drives of no export that aren't (`offline`
        /// in --json's `{mounted, offline, duplicates, exports}` lists every registered drive
        /// that isn't)
        #[arg(long)]
        all: bool,
        /// With --all, retired drives too
        #[arg(long, requires = "all")]
        retired: bool,
    },
    /// Bring drives in sync: the newest one is copied onto the others (--from: that one, onto
    /// another)
    #[command(after_help = SYNC_HELP, after_long_help = SYNC_LONG_HELP)]
    Sync {
        /// Two or more drives, or an export for its mounted drives [default: every mounted export];
        /// with --from, the drive to copy onto
        #[arg(value_name = "DRIVE")]
        drives: Vec<String>,
        /// Copy this drive onto the drive given, overwriting its export, whichever is newer
        #[arg(long, value_name = "DRIVE", conflicts_with_all = ["export", "allow_guess"])]
        from: Option<String>,
        /// The export whose drive group to sync (with no drives given) [default: every mounted
        /// export]
        #[arg(long, short)]
        export: Option<String>,
        #[command(flatten)]
        opts: SyncFlags,
        /// Accept a low-confidence verdict about which drive is newer
        #[arg(long)]
        allow_guess: bool,
    },
    /// Snapshot a drive into the vault (with an export, or no drive: every mounted drive of one
    /// export)
    #[command(after_long_help = "Examples:\n  locallibrary pull    # every mounted drive of the export\n  \
locallibrary pull Home    # the export Home's mounted drives\n  \
locallibrary pull REKORDBOX -m \"after Friday's export\" --label \"before NYE\"\n  \
locallibrary pull /Volumes/NEW --export Home    # into an existing export")]
    Pull {
        /// The drive: its mount path, name or id prefix, or an export's name for its mounted drives
        /// [default: the mounted drives of one export, the newest export first, then drives back
        /// from a set beside it]
        drive: Option<String>,
        /// Export to pull into [default: the drive's, else a new one named after the drive]
        #[arg(long, short)]
        export: Option<String>,
        /// Start a new export if none has the --export name (otherwise you're asked, or it's refused)
        #[arg(long, requires = "export")]
        new_export: bool,
        /// Note for this snapshot
        #[arg(long, short)]
        message: Option<String>,
        /// Name the snapshot, e.g. "before NYE": shown in `export log`, usable as its id, and kept by
        /// `vault prune`
        #[arg(long)]
        label: Option<String>,
        /// Record the drive's state even if it isn't a descendant of the export's latest snapshot
        #[arg(long)]
        force: bool,
    },
    /// Before a set: same export on every drive, nothing missing, history saved, readable by the players
    Check(check_cmd::CheckArgs),
    /// rekordbox just exported to a drive: put back what the export replaced, then save it
    #[command(after_help = jobs_cmd::REFRESH_HELP)]
    Refresh(jobs_cmd::RefreshArgs),
    /// The night before a set: save the drives, sync them, check them for the players, eject them
    #[command(after_help = jobs_cmd::PREP_HELP)]
    Prep(jobs_cmd::PrepArgs),
    /// First run: start your library from your drives, import My Settings, remember your players
    #[command(after_help = jobs_cmd::SETUP_HELP)]
    Setup(jobs_cmd::SetupArgs),
    /// Take back the last change locallibrary made to an export or drive (again: the one before
    /// it), or go back to before any change it kept
    #[command(after_help = UNDO_HELP, after_long_help = UNDO_LONG_HELP)]
    Undo {
        /// A change's id from --list, or as much of it as no other shares (back to before it,
        /// taking back the changes since), or an export's name or a drive's mount path, name or id
        /// prefix (its last change) [default: the only mounted drive with something to undo]
        #[arg(value_name = "ID|DRIVE")]
        drive: Option<String>,
        /// With an ID: the drive it's on, when it isn't found by itself or another holds it too (a
        /// copy of the drive)
        #[arg(long = "drive", value_name = "DRIVE", requires = "drive", conflicts_with = "list", add = completion::DriveOnly)]
        on: Option<String>,
        /// Every change kept, newest first, each with its id: the mounted drives' (or this one's),
        /// and art embedded on this computer
        #[arg(long)]
        list: bool,
        /// Put it back even if the drive changed since, an undo copy made since is gone, or the undo copy
        /// references audio that is no longer on the drive
        #[arg(long)]
        force: bool,
        /// Show what would be put back without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Health report: duplicates, missing and orphaned files, unfiled tracks, database drift, files too big for FAT32
    Doctor(doctor_cmd::DoctorArgs),
    /// List, search, filter and sort an export's tracks
    #[command(after_help = FILTER_HELP, after_long_help = TRACKS_LONG_HELP)]
    Tracks(TracksArgs),
    /// Show an export's playlist tree, or edit its playlists and folders: create, rename, move,
    /// delete, add and remove tracks, sort
    #[command(after_help = FILTER_HELP)]
    Playlist(edit_cmd::PlaylistArgs),
    /// Show tracks, change their details (rating, colour, genre...), delete them, replace duplicates,
    /// find their missing files
    #[command(after_help = FILTER_HELP)]
    Track(edit_cmd::TrackArgs),
    /// Interactive player: browse drives and playlists, play tracks with their rekordbox waveforms
    #[cfg(feature = "tui")]
    Tui {
        /// Export or drive to open [default: the first mounted rekordbox drive]
        drive: Option<String>,
    },
    #[command(flatten)]
    DriveManagement(drive_cmd::TopCommand),
    /// The exports in the vault: list them, their snapshot history, write one to a drive, prune it
    #[command(name = "export")]
    ExportGroup(export_group_cmd::ExportGroupArgs),
    /// Your whole library written out (M3U8, CSV, other DJ software's formats) and another
    /// program's file read in
    #[command(name = "library")]
    Whole(whole_cmd::WholeArgs),
    /// What players recorded: sessions (history lists), play counts, writing a session out,
    /// importing one from Beat Link Trigger
    Plays(plays_cmd::PlaysArgs),
    /// The sets you played: declare them from sessions and recordings, edit them, write their
    /// tracklists out, make playlists of them, publish them
    #[command(alias = "set")]
    Sets(sets_cmd::SetsArgs),
    /// Playlist entries added, removed and moved between two drives or snapshots (--summary:
    /// which drive is newer, and why)
    Diff(diff_cmd::DiffArgs),
    /// My Tags (Track Filter, Related Tracks): list them, tag tracks, rename or delete tags
    Tags(tags_cmd::TagsArgs),
    /// A track's hot cues, memory cues and loops: list, set, rename, recolour, delete, copy
    Cues(cues_cmd::CuesArgs),
    /// Cover art on drives and in audio files
    Art(ArtArgs),
    /// The edits made to an export, to make them again after rekordbox exports over them
    Edits(edit_cmd::EditsArgs),
    /// Rule-based playlists: kept in the vault, written to drives as ordinary playlists
    #[command(after_help = FILTER_HELP)]
    Smart(edit_cmd::SmartArgs),
    /// Player/mixer "My Settings": one profile for every drive, with per-drive overrides
    Settings(SettingsArgs),
    /// Merge another export's tracks, analysis, artwork and playlists into an export
    #[command(
        after_long_help = "Examples:\n  locallibrary merge \"Friend's USB\" Home --folder Sam --only \"Sets/Saturday\"\n  \
locallibrary merge BACKUP REKORDBOX --playlists by-name --dry-run"
    )]
    Merge {
        /// The export or drive to take tracks and playlists from
        source: String,
        /// The export or drive to add them to
        target: String,
        /// How to bring playlists across
        #[arg(long, value_enum, default_value_t = PlaylistArg::Folder)]
        playlists: PlaylistArg,
        /// Folder name for --playlists folder [default: source drive's name]
        #[arg(long)]
        folder: Option<String>,
        /// Only merge these source playlists (and their tracks). Repeatable.
        #[arg(long = "only", value_name = "PLAYLIST")]
        only: Vec<String>,
        /// Treat tracks as duplicates by path+size only (default also matches artist/title/duration)
        #[arg(long)]
        match_path_only: bool,
        /// Also bring the source's history playlists (what players recorded) across
        #[arg(long)]
        history: bool,
        /// Show the plan without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Put only some playlists of an export (and the tracks they use) on another drive, e.g. for a set
    #[command(
        after_long_help = "Examples:\n  locallibrary pack Home /Volumes/TONIGHT --playlist \"Sets/2026/Friday\" --playlist Classics\n  \
locallibrary pack Home /Volumes/TONIGHT    # later: the same playlists, copying only what changed\n  \
locallibrary pack Home /Volumes/TONIGHT --playlist Friday --transcode --players CDJ-2000NXS  # AIFF copies of the FLACs"
    )]
    Pack {
        /// The export or drive to take the playlists from
        source: String,
        /// The drive to write them to
        target: String,
        /// Playlist or folder to include (repeatable) [default: what the target was packed with last]
        #[arg(long = "playlist", value_name = "PLAYLIST")]
        playlists: Vec<String>,
        /// Also bring the source's history lists
        #[arg(long)]
        history: bool,
        /// Keep files on the target that the packed export doesn't use
        #[arg(long)]
        keep_extra: bool,
        /// Pack lossless tracks the players can't play (a 96 kHz FLAC on a CDJ-2000NXS) as copies they can
        #[arg(long)]
        transcode: bool,
        /// The players the drive is for, comma-separated [default: the ones `locallibrary players set` remembered]
        #[arg(long, value_delimiter = ',', requires = "transcode")]
        players: Vec<String>,
        /// The copies' format [default: aiff, whose tags rekordbox and every player read]
        #[arg(long, value_enum, requires = "transcode")]
        container: Option<ContainerArg>,
        /// Also decode lossy files the players can't play into lossless copies (bigger, no further loss)
        #[arg(long, requires = "transcode")]
        decode_lossy: bool,
        /// Show the plan without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Build OneLibrary (CDJ-3000X, OPUS-QUAD, XDJ-AZ...) from export.pdb, or the reverse
    Convert {
        #[arg(help = ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// Database to build
        #[arg(long, value_enum)]
        to: ConvertArg,
        /// Rebuild it if the drive already has one, dropping what only it has (otherwise it gains
        /// what it lacks)
        #[arg(long)]
        replace: bool,
        /// Show the plan without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Which of a drive's tracks a recorded mix plays, and when; drawn as an interactive HTML report
    Mix(mix_cmd::MixArgs),
    /// What your sets, collection and settings say about how you play, and what a public profile would show
    #[command(after_help = PROFILE_HELP)]
    Profile(profile_cmd::ProfileArgs),
    /// Your accounts: the DJ account (the Atmosphere account you use for Bluesky and other AT Protocol apps) and those plugins use, signed in to and out of
    // Named off "account", which CodeQL's cleartext-logging query reads as sensitive in any name.
    #[command(name = "account")]
    Login(account_cmd::AccountArgs),
    /// Report a bug in locallibrary, with this version and system filled in
    #[command(after_help = BUG_HELP)]
    Bug(bug_cmd::BugArgs),
    /// rekordbox's own collection on this computer (master.db), read only: info, tracks, playlists, and what a drive lacks
    Collection(collection_cmd::CollectionArgs),
    /// The player models `check` uses when none are given, and what each model reads
    Players(players_cmd::PlayersArgs),
    /// Your private space on your Atmosphere account, where your sets, settings, history, playlists and prep follow you between computers
    #[cfg(feature = "account")]
    #[command(after_long_help = personal_space_cmd::LONG_HELP)]
    PersonalSpace(personal_space_cmd::PersonalSpaceArgs),
    /// How well rekordbox's keys and tempos, and the analysis doctor runs, match annotated datasets
    Analysis(analysis_cmd::AnalysisArgs),
    /// Run plugins' analyzers on an export's tracks: `track show` shows what they work out
    Analyze(plugin_cmd::AnalyzeArgs),
    /// The plugins locallibrary has: what each may do, what it adds, and their settings
    Plugin(plugin_cmd::PluginArgs),
    /// Inspect and maintain the vault
    Vault {
        #[command(subcommand)]
        command: Option<VaultCommand>,
    },
    /// Save drives into the vault as they're plugged in (history lists rekordbox would delete), and keep their group in sync
    Watch(watch_cmd::WatchArgs),
    /// Shell completion: the script to load in bash, zsh, fish, elvish or PowerShell
    Completions(completion::CompletionsArgs),
    /// Man pages for every command
    #[command(hide = true)]
    Man(completion::ManArgs),
    /// JSON-RPC 2.0 server on stdin/stdout, for GUI front ends
    #[command(hide = true)]
    Rpc {
        /// Requests of each kind (quick reads, and everything else) run at once
        #[arg(long, value_name = "N", env = "LOCALLIBRARY_RPC_WORKERS", default_value_t = rpc::WORKERS)]
        workers: usize,
        /// Write the sidecar's contract (schema.json, and TypeScript types in locallibrary.d.ts)
        /// to DIR instead of serving
        #[arg(long, value_name = "DIR")]
        emit_schema: Option<PathBuf>,
    },
}

impl Command {
    /// The sidecar and the player: they handle their own output (and the player draws the whole
    /// terminal).
    fn owns_output(&self) -> bool {
        match self {
            Command::Rpc { .. } => true,
            Command::Plugin(a) => a.serves(),
            #[cfg(feature = "tui")]
            Command::Tui { .. } => true,
            _ => false,
        }
    }

    /// The commands that can write to a drive. On macOS, from a terminal, they run as a launchd
    /// job, so macOS adds no `._` files to the drive (see `launchd`). The player isn't one: it
    /// draws the terminal itself.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    fn writes_drives(&self) -> bool {
        matches!(
            self,
            Command::Sync { .. }
                | Command::Pull { .. }
                | Command::Refresh(_)
                | Command::Prep(_)
                | Command::Setup(_)
                | Command::Undo { .. }
                | Command::Doctor(_)
                | Command::Playlist(_)
                | Command::Track(_)
                | Command::DriveManagement(_)
                | Command::ExportGroup(_)
                | Command::Whole(_)
                | Command::Tags(_)
                | Command::Cues(_)
                | Command::Art(_)
                | Command::Edits(_)
                | Command::Smart(_)
                | Command::Settings(_)
                | Command::Merge { .. }
                | Command::Pack { .. }
                | Command::Convert { .. }
                | Command::Collection(_)
                | Command::Analyze(_)
                | Command::Watch(_)
        )
    }

    /// The sidecar and a plugin serving: they handle signals themselves.
    fn handles_signals(&self) -> bool {
        match self {
            Command::Rpc { .. } => true,
            Command::Plugin(a) => a.serves(),
            _ => false,
        }
    }
}

const SYNC_HELP: &str = "With no drives, syncs each mounted export's group, its newest drive onto the others (see `locallibrary \
drive groups`); archive and retired drives are left out. A drive back from a set whose only changes are the \
players' (history lists, cues) is saved in the vault, then updated.";

const SYNC_LONG_HELP: &str =
    "With no drives, syncs each mounted export's group, its newest drive onto the others (see `locallibrary \
drive groups`); archive and retired drives are left out. A drive back from a set whose only changes are the \
players' (history lists, cues) is saved in the vault, then updated.

A synced drive is a byte-for-byte copy, so sync never transcodes. For a drive in a form your players play, \
`locallibrary pack EXPORT DRIVE --playlist FOLDER --transcode` writes copies they play of the lossless tracks \
they can't (a --playlist for each top-level folder and playlist takes every playlist), and packing again keeps \
them current.

Examples:
  locallibrary sync                       every mounted export: its newest drive onto the others
  locallibrary sync Home                  the export Home's mounted drives
  locallibrary sync REKORDBOX BACKUP SD   these drives, whichever is newest
  locallibrary sync --from REKORDBOX SD   REKORDBOX onto SD, whichever is newer";

const UNDO_HELP: &str = "With an undo copy, so they can be undone: playlist, track, My Tag and cue edits, \
merge, clean, convert, artwork, settings, the player name, the contact file, orphan removal and pack. Without an \
undo copy: repairs (`drive verify --repair`, `drive fsck --repair`), `drive tidy`'s deletions, firmware files \
and collected recordings. The plan shows the files and databases that change, how the playlists and tracks change, and \
the recorded edits that come off the journal (so `edits replay` doesn't make them again). A drive that changed \
since (a rekordbox export, a sync, history players recorded) is refused unless --force. `undo --list` lists \
every change kept, art embedded in files on this computer included; `undo ID` goes back to before one.";

const UNDO_LONG_HELP: &str = "With an undo copy, so they can be undone: playlist, track, My Tag and cue edits, \
merge, clean, convert, artwork, settings, the player name, the contact file, orphan removal and pack. Without an \
undo copy: repairs (`drive verify --repair`, `drive fsck --repair`), `drive tidy`'s deletions, firmware files \
and collected recordings. The plan shows the files and databases that change, how the playlists and tracks change, and \
the recorded edits that come off the journal (so `edits replay` doesn't make them again). A drive that changed \
since (a rekordbox export, a sync, history players recorded) is refused unless --force. `undo --list` lists \
every change kept, art embedded in files on this computer included; `undo ID` goes back to before one.

Examples:
  locallibrary undo Home --dry-run                       what taking back the last change would change
  locallibrary undo --list                               every change kept, newest first, with its id
  locallibrary undo 20261004T165600.123Z --dry-run       back to before that change, and what else goes
  locallibrary undo 20261004T165600.123Z --drive /mnt/usb    the same, on that drive";

/// The filter syntax, shown after the help of every command that takes `--filter`; `playlist`,
/// `track` and `smart` show it after the group's help. A macro, so `concat!` can add to it.
macro_rules! filter_help {
    () => {
        "Filters: words match artist, title, album, genre, label, key, comment, remixer, mix name or path; field:value matches one field (\"a:b\" in quotes is text); -term excludes; a|b allows either.
  artist: title: album: genre: label: comment: remixer: mix: path:   text
  key:8A  key:Am  key:8A~ (and keys that mix into it)
  bpm:128  bpm:120-128  bpm:>=124  bpm:~128 (within 6%, half/double time)
  rating:>=4  plays:0  year:1999  bitrate:<320  time:>6:00
  color:aqua|pink  color:none  added:2026-09  added:>=2026-01-01
  playlist:Sets/Friday (or a unique name)  tag:Genre/Deep  is:unfiled|played|unplayed  has:artwork|comment|key"
    };
}

const TRACKS_LONG_HELP: &str = concat!(
    filter_help!(),
    "
  sound.bpm:>120  sound.key:8A   what an analyzer plugin worked out (`locallibrary analyze`); --sort takes them too

Examples:
  locallibrary tracks -s \"daft punk\"
  locallibrary tracks -f \"bpm:120-128 key:8A~ rating:>=4\" --sort key,bpm
  locallibrary tracks Home -p \"Sets/2026/Friday\" -n 20"
);

const PROFILE_HELP: &str = "Built from your sets (`locallibrary sets`; until you declare one, the sessions players
record stand in), each track's rekordbox analysis and tags, and My Settings. The report stays on this computer;
`profile export` is the part a public profile would show: rounded, without paths, list names or dates, and
naming tracks only when you include `signature`. Choose what it shows with include/exclude, pin, hide, alias,
headline and precision.

  locallibrary profile                      your mounted drives and the vault
  locallibrary profile Home --since 2026    one export, sets played this year
  locallibrary profile -s tempo,mixing      just those sections
  locallibrary profile include signature    name your most-played tracks
  locallibrary profile hide \"ID - ID\" --exact
  locallibrary profile export -o profile.json";

const FILTER_HELP: &str = filter_help!();

const BUG_HELP: &str = "Signed in to your Atmosphere account, it shows the report and asks, then posts it from your \
account to Local Network's board on userinput.app, where anyone can read it. Signed out, or if posting doesn't work \
out, it opens GitHub's bug report form instead.";

/// `tracks`.
#[derive(Args)]
struct TracksArgs {
    #[arg(help = DEFAULT_EXPORT_OR_DRIVE_HELP)]
    drive: Option<String>,
    /// Words each track must have in its artist, title, album, genre, label, key, comment, remixer,
    /// mix name or path (free text, as in --filter)
    #[arg(long, short)]
    search: Option<String>,
    /// Only tracks in this playlist, in its order (path like Folder/Name, or a unique name)
    #[arg(long, short)]
    playlist: Option<String>,
    /// Only tracks matching a filter, e.g. "bpm:120-128 key:8A~ rating:>=4" (syntax below)
    #[arg(long, short, allow_hyphen_values = true)]
    filter: Option<String>,
    /// Order, e.g. key,bpm or -rating (title, artist, album, genre, label, key, bpm, rating, color, year, plays, added, time, bitrate, path, or a plugin's field like sound.bpm)
    #[arg(long, allow_hyphen_values = true)]
    sort: Option<String>,
    /// Show at most this many
    #[arg(long, short = 'n')]
    limit: Option<usize>,
    /// The columns, in order: id, name (artist - title), title, artist, album, genre, label, key,
    /// bpm, rating, color, year, plays, added, time, bitrate, path, comment [default:
    /// id,name,bpm,key,time]
    #[arg(long, value_enum, value_delimiter = ',', value_name = "COLUMNS")]
    columns: Vec<render::TrackColumn>,
    /// table: aligned, for reading; tsv or csv: every value whole, with a header row, for other
    /// programs
    #[arg(long, value_enum, default_value_t = render::TableFormat::Table)]
    format: render::TableFormat,
}

#[derive(Args, Clone)]
pub struct SyncFlags {
    /// Compare audio by content hash, not size + modification time (slow, thorough)
    #[arg(long)]
    verify: bool,
    /// Keep files on the target that the source doesn't have (database files excepted)
    #[arg(long)]
    keep_extra: bool,
    /// Delete stale files before copying (when the target is nearly full)
    #[arg(long)]
    delete_first: bool,
    /// Eject the drives afterwards
    #[arg(long)]
    eject: bool,
    /// Show the plan without changing anything
    #[arg(long)]
    dry_run: bool,
}

#[derive(Subcommand)]
enum VaultCommand {
    /// Vault location and size
    Info,
    /// Delete snapshots of no export the vault has, the files no snapshot uses, and caches no
    /// version of locallibrary reads any more
    Gc {
        /// Show what would be deleted without deleting anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Re-hash every stored file
    Verify,
    /// The largest fingerprint index `mix` keeps for a drive between runs (a bigger one is built
    /// again each run): show it, or set it
    IndexLimit {
        /// The limit in MiB (0 keeps none), or `default` (512)
        #[arg(value_name = "MIB", value_parser = vault_cmd::parse_index_limit)]
        limit: Option<vault_cmd::IndexLimit>,
    },
    /// Whether `pull` makes a track rekordbox's collection holds on the vault's volume a
    /// copy-on-write copy of the collection's file, taking no space but no longer a second copy
    /// (off unless turned on): show it, or set it
    CopyOnWrite {
        /// `on` or `off`
        #[arg(value_name = "on|off", value_parser = vault_cmd::parse_switch)]
        on: Option<bool>,
    },
    /// Whether the player saves the cover a track's file embeds into rekordbox's collection when
    /// the collection lists none for it, as rekordbox does (on unless turned off): show it, or set it
    CollectionCovers {
        /// `on` or `off`
        #[arg(value_name = "on|off", value_parser = vault_cmd::parse_switch)]
        on: Option<bool>,
    },
    /// Label a snapshot ("before NYE"): shown in `export log`, usable as its id, kept by `vault prune`
    Label {
        /// Snapshot id (prefix) or another label
        snapshot: String,
        /// The label
        label: String,
    },
    /// Take a label off its snapshot
    Unlabel {
        /// The label
        label: String,
    },
    /// Remove old snapshots, keeping each export's latest, labelled ones, drives' last states
    /// and history lists; then free the files nothing uses
    Prune(export_group_cmd::PruneArgs),
    /// Copy the vault to another folder (a NAS, another disk, a cloud-synced folder) or a
    /// plugin's destination, or bring a copy up to date: only what's new is copied, and `--vault
    /// DIR` reads a folder's copy
    Copy {
        /// The folder to copy the vault to
        #[arg(required_unless_present = "to")]
        dir: Option<PathBuf>,
        /// Copy it to a plugin's destination instead (`plugin info PLUGIN` lists them)
        #[arg(long, value_name = "PLUGIN:DESTINATION", conflicts_with_all = ["dir", "mirror", "verify"])]
        to: Option<String>,
        /// Also remove from the copy what the vault no longer has (pruned or collected snapshots,
        /// and files nothing in the vault uses)
        #[arg(long)]
        mirror: bool,
        /// Re-read the files the copy has already, copying again any that changed
        #[arg(long)]
        verify: bool,
        /// Copy over a copy that was written to since it was last copied to (with --vault), or that
        /// has snapshots the vault doesn't
        #[arg(long)]
        force: bool,
        /// Show what would be copied without copying
        #[arg(long)]
        dry_run: bool,
    },
    /// Where the vault has been copied, when, and whether each copy is up to date
    Copies,
    /// Open a past version of a drive as a folder of read-only links into the vault, nothing
    /// copied: it's there until Ctrl-C, then removed (macOS and Linux)
    Browse {
        /// Snapshot id (prefix) or label
        snapshot: String,
        /// Make it in this new or empty folder [default: a temporary one]
        #[arg(long, value_name = "DIR")]
        to: Option<PathBuf>,
        /// Leave it there until `vault unbrowse` instead of waiting for Ctrl-C
        #[arg(long)]
        keep: bool,
    },
    /// The folders `vault browse` has open, and any broken links in them
    Views,
    /// Remove a folder `vault browse` left open [default: all of them]
    Unbrowse {
        /// The folder
        path: Option<PathBuf>,
    },
    /// Bring back what a copy of the vault at a plugin's destination has that this vault lacks
    /// (after losing a computer, say): nothing this vault has is replaced
    Restore {
        /// The plugin's destination the copy is at
        #[arg(long, value_name = "PLUGIN:DESTINATION")]
        from: String,
        /// Export to bring back, by its name there (repeatable) [default: all of them]
        #[arg(long = "export", value_name = "EXPORT")]
        exports: Vec<String>,
        /// Show what would be brought back without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Let another computer fetch this vault's snapshots: prints a code to give it, and serves
    /// until Ctrl-C
    #[cfg(feature = "peers")]
    Serve {
        /// Stay on the local network (no relays: only a computer that can reach this one directly
        /// can fetch)
        #[arg(long)]
        local: bool,
    },
    /// Fetch the snapshots another computer's vault has that this one lacks (run `vault serve`
    /// there for the code)
    #[cfg(feature = "peers")]
    Fetch {
        /// The code `vault serve` printed
        code: String,
        /// Export to fetch, by its name there (repeatable) [default: all of them]
        #[arg(long = "export", value_name = "EXPORT")]
        exports: Vec<String>,
        /// Stay on the local network (no relays)
        #[arg(long)]
        local: bool,
        /// Show what would be copied without copying
        #[arg(long)]
        dry_run: bool,
    },
}

/// `settings`: with no subcommand, the profile; with a drive, its settings.
#[derive(Args)]
#[command(args_conflicts_with_subcommands = true)]
struct SettingsArgs {
    #[command(subcommand)]
    command: Option<SettingsCommand>,
    /// A drive whose settings to show, as `settings show` does [default: the profile, as
    /// `settings base` shows it]
    #[arg(value_name = "DRIVE", add = completion::DriveOnly)]
    drive: Option<String>,
}

#[derive(Subcommand)]
enum SettingsCommand {
    /// All settings, their values and defaults
    Schema,
    /// The settings profile: the base values for every drive, and per-drive overrides
    Base,
    /// Set values (KEY=VALUE ...), for all drives or as an override for one
    Set {
        /// Settings and their values, like quantize=off (`settings schema` lists them)
        #[arg(required = true, value_name = "KEY=VALUE")]
        values: Vec<String>,
        /// Only for this drive: an override of the profile's value
        #[arg(long, add = completion::DriveOnly)]
        drive: Option<String>,
    },
    /// Remove values from the profile (or a drive's overrides)
    Unset {
        /// The settings to remove, like quantize
        #[arg(required = true, value_name = "KEY")]
        keys: Vec<String>,
        /// Only this drive's overrides
        #[arg(long, add = completion::DriveOnly)]
        drive: Option<String>,
    },
    /// A drive's current settings and how they differ from the profile
    Show {
        #[arg(help = DEFAULT_DRIVE_HELP)]
        drive: Option<String>,
    },
    /// Write the profile to drives
    Apply {
        /// Drives, or exports for each of their mounted drives [default: every mounted rekordbox
        /// drive but archive and retired ones]
        drives: Vec<String>,
        /// Also write settings files the profile doesn't touch (fills blank drives completely)
        #[arg(long)]
        create_missing: bool,
        /// Show what would change without writing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Write everything set here to one file, for a copy or another computer: My Settings, the
    /// players, the profile's preferences and every plugin's settings (key bindings included)
    Export {
        /// The file to write [default: print it]
        #[arg(value_name = "FILE")]
        file: Option<PathBuf>,
        /// Replace the file if it's there already
        #[arg(long, requires = "file")]
        replace: bool,
    },
    /// Set the profile's base from a drive's settings, rekordbox's own (no argument), or the My
    /// Settings an Atmosphere account published (settings the source doesn't have stay); or add
    /// what a file `settings export` wrote has to what's set here
    Import {
        /// The drive to take them from, or a file `settings export` wrote [default: rekordbox's
        /// settings on this computer]
        #[arg(value_name = "DRIVE|FILE")]
        drive: Option<String>,
        /// The My Settings this account published (a handle or DID)
        #[cfg(feature = "account")]
        #[arg(long, value_name = "HANDLE", conflicts_with_all = ["drive", "from_account"])]
        from_handle: Option<String>,
        /// The My Settings your signed-in Atmosphere account published
        #[cfg(feature = "account")]
        #[arg(long, conflicts_with = "drive")]
        from_account: bool,
        /// With a file: where a value differs, take the file's instead of keeping the one here.
        /// With --from-handle or --from-account: replace the whole base with the account's,
        /// unsetting what it didn't publish
        #[arg(long)]
        replace: bool,
        /// Show what would change without importing
        #[arg(long)]
        dry_run: bool,
    },
    /// Publish the profile's base to your Atmosphere account, for any computer to import
    /// (per-drive overrides stay here)
    #[cfg(feature = "account")]
    Publish {
        /// Show what would be published without publishing
        #[arg(long)]
        dry_run: bool,
        #[command(flatten)]
        browser: browser::BrowserArgs,
    },
    /// Take down the My Settings you published
    #[cfg(feature = "account")]
    Unpublish {
        /// Show what would be taken down without taking it down
        #[arg(long)]
        dry_run: bool,
        #[command(flatten)]
        browser: browser::BrowserArgs,
    },
}

/// `art`: with a drive and no subcommand, its tracks without artwork.
#[derive(Args)]
#[command(args_conflicts_with_subcommands = true)]
struct ArtArgs {
    #[command(subcommand)]
    command: Option<ArtCommand>,
    /// A drive whose tracks without artwork to list, as `art missing` does [default: every
    /// mounted rekordbox drive]
    #[arg(value_name = "DRIVE")]
    drive: Option<String>,
}

#[derive(Subcommand)]
enum ArtCommand {
    /// Tracks with no artwork
    Missing {
        #[arg(help = DEFAULT_EXPORT_OR_DRIVE_HELP)]
        drive: Option<String>,
    },
    /// Set artwork for tracks in an export (image file, or an audio file with embedded art)
    #[command(after_help = FILTER_HELP, allow_missing_positional = true)]
    Set {
        #[arg(help = ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// An image, or an audio file whose embedded art to use
        image: PathBuf,
        #[command(flatten)]
        select: SelectArgs,
        /// Show the plan without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Fill in missing artwork from embedded tags or cover.jpg/folder.jpg next to the audio
    Auto {
        /// An export's name, or a drive's mount path, name or id prefix [default: each export
        /// plugged in, and each rekordbox drive of none, but archive and retired ones]
        drive: Option<String>,
        /// Show what would be set without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Embed artwork into audio files in your computer's collection (then "Reload Tag" in rekordbox)
    #[command(after_help = "A copy of each file as it was is kept in the vault first: `art unembed` (or `undo \
ID`) puts them back (the last 5 embeds are kept).")]
    Embed {
        /// The image to embed
        image: PathBuf,
        /// The audio files to embed it in
        #[arg(required = true)]
        files: Vec<PathBuf>,
        /// Show the files that would be rewritten without changing them
        #[arg(long)]
        dry_run: bool,
    },
    /// Put back the files `art embed` changed, as they were (the latest embed, or --from)
    Unembed {
        /// Which embed, by its id or a unique prefix of it (`undo --list` lists them)
        #[arg(long, value_name = "ID")]
        from: Option<String>,
        /// Show what would be put back without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Find cover art for tracks with the plugins' providers (online), choose, and set it
    #[command(after_help = FILTER_HELP, after_long_help = concat!(
        "Without --replace, only tracks without artwork are looked up. You pick each candidate (or give it with \
--choose), unless `locallibrary plugin providers --auto-pick` sets a score a candidate alone at or above is chosen with.\n\n",
        filter_help!()
    ))]
    Fetch(plugin_cmd::FetchArgs),
    /// Write a track's artwork from a drive to a file
    #[command(allow_missing_positional = true)]
    Export {
        #[arg(help = ONE_LIBRARY_HELP)]
        drive: Option<String>,
        /// The track's id
        track: u32,
        /// The file to write
        #[arg(long, short)]
        output: PathBuf,
        /// Replace the file if it's there already
        #[arg(long)]
        replace: bool,
    },
}

#[derive(Args)]
pub struct SelectArgs {
    /// Track id(s)
    #[arg(long = "track", value_name = "ID")]
    tracks: Vec<u32>,
    /// Tracks matching "artist - title" or path
    #[arg(long)]
    query: Option<String>,
    /// Every track in a playlist
    #[arg(long)]
    playlist: Option<String>,
    /// Every track on an album
    #[arg(long)]
    album: Option<String>,
    /// Tracks matching a filter, e.g. "bpm:120-128 key:8A~ rating:>=4" (syntax in `locallibrary tracks --help`)
    #[arg(long, allow_hyphen_values = true)]
    filter: Option<String>,
    /// Tracks by audio file, as the drive's database lists it (/Contents/...)
    #[arg(long = "path", value_name = "PATH")]
    paths: Vec<String>,
    /// Every track of a history list (what a player recorded), by name
    #[arg(long)]
    history: Option<String>,
}

impl SelectArgs {
    fn selector(&self) -> TrackSelector {
        TrackSelector {
            ids: self.tracks.clone(),
            query: self.query.clone(),
            playlist: self.playlist.clone(),
            album: self.album.clone(),
            filter: self.filter.clone(),
            paths: self.paths.clone(),
            history: self.history.clone(),
        }
    }

    /// [`SelectArgs::selector`] of a command that needs some tracks: none given is a usage error
    /// naming the flags.
    fn required(&self) -> anyhow::Result<TrackSelector> {
        let s = self.selector();
        if s.is_empty() {
            return Err(jobs_cmd::usage(
                "say which tracks: --track, --query, --filter, --playlist, --album, --path or --history",
            ));
        }
        Ok(s)
    }
}

#[derive(Clone, Copy, ValueEnum)]
pub enum FsArg {
    /// Every player
    Fat32,
    /// Newer players only (see `locallibrary drive disks`); no 4 GB file limit
    Exfat,
    /// Mac OS Extended, read by most players but not by Windows
    #[value(name = "hfs+", alias = "hfsplus")]
    Hfsplus,
}

impl From<FsArg> for Filesystem {
    fn from(f: FsArg) -> Self {
        match f {
            FsArg::Fat32 => Filesystem::Fat32,
            FsArg::Exfat => Filesystem::Exfat,
            FsArg::Hfsplus => Filesystem::Hfsplus,
        }
    }
}

/// `32K`, `32KB`, `32768`, `1M`.
fn parse_size(s: &str) -> std::result::Result<u32, String> {
    let t = s.trim().to_ascii_uppercase();
    let t = t.trim_end_matches("IB").trim_end_matches('B');
    let (num, mult) = match t.chars().last() {
        Some('K') => (&t[..t.len() - 1], 1024),
        Some('M') => (&t[..t.len() - 1], 1024 * 1024),
        _ => (t, 1),
    };
    num.trim().parse::<u32>().ok().and_then(|n| n.checked_mul(mult)).ok_or_else(|| format!("not a size: {s:?}"))
}

#[derive(Clone, Copy, ValueEnum)]
enum ContainerArg {
    Aiff,
    Wav,
    Flac,
}

impl From<ContainerArg> for locallibrary::pack::Container {
    fn from(c: ContainerArg) -> Self {
        match c {
            ContainerArg::Aiff => Self::Aiff,
            ContainerArg::Wav => Self::Wav,
            ContainerArg::Flac => Self::Flac,
        }
    }
}

#[derive(Clone, Copy, ValueEnum)]
enum ConvertArg {
    /// exportLibrary.db, from export.pdb: for CDJ-3000X, CDJ-1500X, OPUS-QUAD, OMNIS-DUO, XDJ-AZ, XDJ-AN
    Onelibrary,
    /// export.pdb, from exportLibrary.db: for every other player
    DeviceLibrary,
}

#[derive(Clone, Copy, ValueEnum)]
enum PlaylistArg {
    /// Recreate the source's playlists inside one new folder
    Folder,
    /// Merge into playlists with the same name, creating missing ones
    ByName,
    /// Tracks only
    None,
}

fn main() -> ExitCode {
    // A shell asking what to complete (`COMPLETE=bash locallibrary -- ...`) is answered here.
    completion::complete();
    if answered_directly() {
        return ExitCode::SUCCESS;
    }
    if let Err(e) = plugins::dev_loaded() {
        return failed(&anyhow::Error::from(e), json_asked());
    }
    let (cmd, matches) = help::for_this_run();
    let mut matches = match matches {
        Ok(m) => m,
        Err(e) => return usage_error(help::tidy_suggestions(e, &cmd)),
    };
    // Dropping it takes as long as a tenth of building it, for nothing: the process is ending.
    std::mem::forget(cmd);
    let contributed = plugin_cmd::take(&mut matches);
    let mut cli = match Cli::from_arg_matches(&matches) {
        Ok(cli) => cli,
        Err(e) => return usage_error(e),
    };
    cli.vault = cli.vault.or_else(|| std::env::var_os("LOCALLIBRARY_VAULT").map(PathBuf::from));
    let out = Output { json: cli.json, quiet: cli.quiet, yes: cli.yes, pager: !cli.no_pager };
    output::configure(cli.json, cli.quiet, cli.ascii, cli.color);
    // Piped into `head`, stop quietly rather than fail writing (the player and the sidecar
    // handle their own output).
    if contributed.is_some() || !cli.command.as_ref().is_none_or(Command::owns_output) {
        pager::stop_on_closed_stdout();
    }
    locallibrary::op::allow_archive_writes(cli.overwrite_archive);
    locallibrary::onelibrary::keep_keys();
    // A test switch that hides every drive and disk: never let it pass unnoticed (but by a plugin
    // serving, whose host has said so).
    let serving = matches!(&cli.command, Some(Command::Plugin(a)) if a.serves());
    if let Some(dirs) = locallibrary::device::volume_folders().filter(|_| !serving) {
        let dirs: Vec<String> = dirs.iter().map(|d| d.display().to_string()).collect();
        output::diag(format!(
            "LOCALLIBRARY_VOLUMES is set (a test switch): drives are looked for only in {}",
            if dirs.is_empty() { "no folder".into() } else { dirs.join(", ") }
        ));
    }
    if !serving {
        for (m, why) in plugins::left_out() {
            output::diag(format!("the {} plugin is left out: {why}", m.id));
        }
        for m in plugins::dev() {
            let asks_nothing = m.capabilities.is_empty() && m.accounts.is_empty();
            let with = if asks_nothing { "no capabilities" } else { "these capabilities:" };
            output::diag(format!("the {} plugin isn't one locallibrary ships: it runs as you, with {with}", m.id));
            for need in m.capabilities.needs() {
                let apart = if need.capability.agreed_apart() { ", off until you agree to it on its own" } else { "" };
                output::diag(format!("  {} ({}){apart}", need.capability, need.reason));
            }
            // Each with its reason, as `plugin check` shows them.
            for need in &m.accounts {
                output::diag(format!("  {} accounts: {} ({})", need.name, need.scopes.join(", "), need.reason));
            }
            for limit in &m.net {
                output::diag(format!("  at most {} ({})", plugins::rate(limit), limit.reason));
            }
        }
    }
    #[cfg(target_os = "macos")]
    if contributed.is_none()
        && let Some(code) = launchd::run_as_job(cli.command.as_ref().is_some_and(Command::writes_drives))
    {
        return code;
    }
    let code = run(cli, out, contributed);
    // Plugins started for the command stop with it.
    if let Some(plugins) = plugins::checked() {
        plugins.shutdown();
    }
    pager::finish();
    match code {
        Ok(code) => code,
        Err(e) => failed(&e, out.json),
    }
}

/// Says the error a run failed with, on stderr with its hints (`json`: on stdout, as JSON), and
/// answers its exit status.
fn failed(e: &anyhow::Error, json: bool) -> ExitCode {
    let kind = error_kind(e);
    let library = e.chain().find_map(|c| c.downcast_ref::<locallibrary::Error>());
    let message = describe(e);
    if json {
        print_error(kind, library.map(locallibrary::Error::detail).unwrap_or_default(), &message);
    } else {
        eprintln!("{} {message}", console::style("error:").red().bold());
        for hint in library.map(hints::hints).unwrap_or_default() {
            eprintln!("  {} {hint}", console::style("hint:").dim());
        }
    }
    match kind {
        "cancelled" => ExitCode::from(130),
        "usage" => ExitCode::from(2),
        _ => ExitCode::FAILURE,
    }
}

/// Whether `--json` is on the command line, for what's said before it's parsed.
fn json_asked() -> bool {
    std::env::args_os().skip(1).take_while(|a| a != "--").any(|a| a == "--json")
}

/// Answers what needs no command line built, whose every flag and command take most of the time
/// of a run: `--version` alone, and `plugin serve <id>` for a plugin locallibrary ships, which is
/// every plugin's start. And, for the tests, the test plugin served with no arguments (see
/// `plugins::serve_test`).
fn answered_directly() -> bool {
    let args: Option<Vec<String>> = std::env::args_os().skip(1).take(4).map(|a| a.into_string().ok()).collect();
    let args = args.unwrap_or_default();
    match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["--version" | "-V"] => {
            // Quietly when piped into something that's gone, as clap does.
            let _ = std::io::stdout().write_all(version_line().as_bytes());
            true
        }
        ["plugin", "serve", id] => plugins::serve_shipped(id),
        #[cfg(debug_assertions)]
        [] => plugins::serve_test(),
        _ => false,
    }
}

/// The version, with the commit it was built from when that's known (see build.rs).
const VERSION: &str = env!("LOCALLIBRARY_VERSION");

/// What `--version` prints, as clap words it.
fn version_line() -> String {
    format!("locallibrary {VERSION}\n")
}

/// What `--json --version` prints: the version, the commit (`null` when it isn't known), the
/// shapes `--json` prints (`schema`) and the sidecar's `protocol`.
#[derive(serde::Serialize, schemars::JsonSchema)]
struct VersionJson {
    version: &'static str,
    commit: Option<&'static str>,
    protocol: u32,
}

fn version_json() -> serde_json::Value {
    let commit = Some(env!("LOCALLIBRARY_COMMIT")).filter(|c| !c.is_empty());
    let version = VersionJson { version: env!("CARGO_PKG_VERSION"), commit, protocol: rpc::PROTOCOL };
    serde_json::to_value(version).expect("serializable")
}

/// An error under `--json`: `kind` as the sidecar's `error.data.kind`, with what the error is
/// about and what would resolve it, as the sidecar's `error.data`.
fn print_error(kind: &str, detail: locallibrary::error::Detail, message: &str) {
    let error = output::error_json(kind, detail, message);
    let outcome = if kind == "cancelled" { output::FailedOutcome::Cancelled } else { output::FailedOutcome::Error };
    output::print_json(serde_json::to_value(output::Failed { error, outcome }).expect("serializable"));
}

/// A command line that can't be read: clap's message and exit status 2, or under `--json` the
/// error as every other one prints (kind `usage`). Help goes out as it is, and `--version` too
/// but under `--json`.
fn usage_error(e: clap::Error) -> ExitCode {
    if e.kind() == clap::error::ErrorKind::DisplayVersion && json_asked() {
        output::print_json(version_json());
        return ExitCode::SUCCESS;
    }
    if !e.use_stderr() || !json_asked() {
        e.exit();
    }
    print_error("usage", Default::default(), e.render().to_string().trim().trim_start_matches("error: "));
    ExitCode::from(2)
}

/// What kind of error, as the sidecar names them (`not_found`, `conflict`, `stale_plan`...): a
/// export error's own kind (`usage` when it's which drive or export is meant, or text that
/// can't be read), `io` for a file
/// this command read or wrote, else `invalid` (the command line asked for something that can't
/// be done).
fn error_kind(e: &anyhow::Error) -> &'static str {
    if jobs_cmd::is_usage(e) {
        return "usage";
    }
    if let Some(e) = e.chain().find_map(|c| c.downcast_ref::<locallibrary::Error>()) {
        // Which drive, change or export was meant, and text that can't be read (a filter, a sort order),
        // are the command line's to fix.
        use locallibrary::error::Reason;
        let usage = matches!(
            e.reason(),
            Some(Reason::ChooseDrive | Reason::ChooseChange | Reason::ChooseExport | Reason::Syntax)
        );
        return if usage { "usage" } else { e.code() };
    }
    if e.chain().any(|c| c.is::<std::io::Error>()) { "io" } else { "invalid" }
}

/// The error and its causes, skipping causes whose text is already included.
fn describe(e: &anyhow::Error) -> String {
    let mut out = String::new();
    for cause in e.chain() {
        let s = cause.to_string();
        if out.contains(&s) {
            continue;
        }
        if !out.is_empty() {
            out.push_str(": ");
        }
        out.push_str(&s);
    }
    out
}

/// The vault at `--vault` (else the default), made if there's none yet.
fn open_vault(cli_vault: &Option<PathBuf>) -> Result<Vault> {
    open_vault_with(cli_vault, Vault::open_or_init)
}

/// The vault at `--vault` (else the default) as `open` opens it (`Vault::open_or_init`, `open`
/// or `open_existing`), naming the vault when it won't open.
fn open_vault_with<T>(cli_vault: &Option<PathBuf>, open: impl FnOnce(PathBuf) -> locallibrary::Result<T>) -> Result<T> {
    let root = cli_vault.clone().unwrap_or_else(Vault::default_root);
    open(root.clone()).with_context(|| format!("opening vault at {}", root.display()))
}

fn run(cli: Cli, out: Output, contributed: Option<plugin_cmd::Contributed>) -> Result<ExitCode> {
    let cancel = CancelToken::new();
    // The sidecar handles signals itself, for every request it runs.
    if !cli.command.as_ref().is_some_and(Command::handles_signals) {
        let c = cancel.clone();
        // The first Ctrl-C (or SIGTERM) stops at the next safe point; a second exits once no
        // database swap is under way. The player quits on its own, putting the terminal back.
        let mut pressed = false;
        let _ = ctrlc::set_handler(move || {
            #[cfg(feature = "tui")]
            if tui::signal() {
                return;
            }
            if pressed {
                let _swaps = locallibrary::progress::wait_for_critical();
                std::process::exit(130);
            }
            pressed = true;
            eprintln!("\nstopping safely... (Ctrl-C again to force)");
            c.cancel();
        });
    }
    let vault_root = cli.vault.clone().unwrap_or_else(Vault::default_root);
    output::vault_is_copy(locallibrary::offsite::written_copy_warning(&vault_root));
    api::set_vault_root(vault_root);
    // The check before a set, doctor and edit plans run the plugins' checks, and refresh their
    // operations.
    locallibrary::plugin::set_hosted(|| plugins::host().ok());
    let progress = out.progress();
    // A plugin wanting more of an account asks in the terminal: not with `--json` or `--yes`, and
    // never in `watch`, the sidecar or a plugin serving, which run on their own. `--yes` answers a
    // plugin writing a record, as it answers every plan.
    let alone = cli.command.as_ref().is_some_and(|c| c.handles_signals() || matches!(c, Command::Watch(_)));
    let asks_access = plugin_cmd::choose::interactive(out) && !out.yes;
    if (asks_access || out.yes) && !alone {
        let drawing = progress.drawing();
        plugins::ask_to(Some(Arc::new(account_cmd::asking::Terminal { out, drawing, asks_access })));
    }
    let ctx = Ctx::new(&progress, cancel);
    let vault = || open_vault(&cli.vault);

    if let Some(c) = contributed {
        return plugin_cmd::run_contributed(c, &cli.vault, out, &ctx);
    }
    let Some(command) = cli.command else {
        // Bare `locallibrary`: the player in a terminal, the usage everywhere else.
        #[cfg(feature = "tui")]
        if !out.json && std::io::stdout().is_terminal() && std::io::stdin().is_terminal() {
            tui::run(cli.vault.clone().unwrap_or_else(Vault::default_root), None)?;
            return Ok(ExitCode::SUCCESS);
        }
        // Under `--json` it's a usage error like any other, said in JSON on stdout.
        if out.json {
            return Err(jobs_cmd::usage("no command given (`locallibrary --help` lists them)"));
        }
        let _ = help::command().write_help(&mut std::io::stderr());
        return Ok(ExitCode::from(2));
    };
    if !(matches!(command, Command::Setup(_) | Command::Bug(_)) || command.owns_output()) {
        jobs_cmd::suggest_setup(&cli.vault, out);
    }
    match command {
        Command::Status { all, retired } => {
            let vault = diff_cmd::existing_vault(&cli.vault)?;
            let st = api::fleet_status(vault.as_ref(), &api::FleetRequest { all, retired }, &ctx)?;
            out.emit(&st, |s| drive_cmd::fleet_status(s, &cli.vault));
        }
        Command::Tracks(a) => {
            // --search is free text in the filter.
            let filter: Vec<String> = a.search.as_deref().map(search_terms).into_iter().chain(a.filter).collect();
            let filter = (!filter.is_empty()).then(|| filter.join(" "));
            let fields = plugins::installed(diff_cmd::existing_vault(&cli.vault)?);
            let reads = each_drive::read(a.drive, |drive| {
                let (filter, playlist, sort) = (filter.clone(), a.playlist.clone(), a.sort.clone());
                let req = api::TracksQuery { library: drive.into(), filter, playlist, sort, offset: 0, limit: a.limit };
                api::tracks_query_with(api::LibraryCache::none(), &req, Some(fields.source()))
            })?;
            out.page();
            // Every mounted drive's TSV or CSV (even one's) is one listing with a drive column, for the
            // program reading it.
            if let (each_drive::Reads::Each(each), render::TableFormat::Tsv | render::TableFormat::Csv, false) =
                (&reads, a.format, out.json)
            {
                render::drive_tracks(each, &a.columns, a.format);
                return Ok(reads.outcome().exit());
            }
            return Ok(reads.emit_headed(out, |p| render::tracks(p, &a.columns, a.format)).exit());
        }
        Command::Playlist(a) => return edit_cmd::playlist(a, &cli.vault, out, &ctx),
        Command::Track(a) => return edit_cmd::track(a, &cli.vault, out, &ctx),
        Command::Smart(a) => return edit_cmd::smart(a, &cli.vault, out, &ctx),
        Command::Edits(a) => return edit_cmd::edits(a, &cli.vault, out, &ctx),
        Command::Pack {
            source,
            target,
            playlists,
            history,
            keep_extra,
            transcode,
            players,
            container,
            decode_lossy,
            dry_run,
        } => {
            let transcode = transcode.then(|| locallibrary::pack::Transcode {
                players,
                container: container.map(Into::into).unwrap_or_default(),
                decode_lossy,
            });
            let options =
                locallibrary::pack::PackOptions { playlists, history, keep_extra, overwrite_archive: false, transcode };
            return edit_cmd::pack(api::PackRequest { source, target, options }, dry_run, &cli.vault, out, &ctx);
        }
        Command::Sync { drives, from: Some(source), export: _, opts, allow_guess: _ } => {
            let [target] = <[String; 1]>::try_from(drives).map_err(|d| {
                jobs_cmd::usage(format!("--from copies onto one drive: give the drive to copy onto (got {})", d.len()))
            })?;
            return mirror(&cli.vault, source, target, &opts, out, &ctx);
        }
        Command::Sync { mut drives, from: None, export, opts, allow_guess } => {
            // An export's name means its mounted drives.
            let export = match drives.as_slice() {
                [one] if matches!(api::export_clones(one), Ok(Some(_))) => {
                    if export.is_some() {
                        return Err(jobs_cmd::usage(format!("{one} is an export: give it or --export, not both")));
                    }
                    drives.pop()
                }
                _ => export,
            };
            if drives.is_empty() {
                return drive_cmd::sync_set(&cli.vault, export, &opts, allow_guess, out, &ctx);
            }
            if drives.len() == 1 {
                return Err(jobs_cmd::usage(format!(
                    "give two or more drives, or none to sync every mounted export (an export's name syncs its drives; `sync --from {} DRIVE` copies it onto another)",
                    drives[0]
                )));
            }
            if drives.len() == 2 {
                let (right, left) = (drives.pop().unwrap(), drives.pop().unwrap());
                let req = sync_request(left, right, Direction::Auto, &opts, allow_guess);
                return run_sync(&cli.vault, req, opts.dry_run, opts.eject, out, &ctx);
            }
            return run_sync_many(&cli.vault, drives, &opts, allow_guess, out, &ctx);
        }
        Command::Merge { source, target, playlists, folder, only, match_path_only, history, dry_run } => {
            let options = MergeOptions {
                playlists: match playlists {
                    PlaylistArg::Folder => PlaylistMode::Folder,
                    PlaylistArg::ByName => PlaylistMode::ByName,
                    PlaylistArg::None => PlaylistMode::None,
                },
                folder_name: folder,
                only_playlists: only,
                match_mode: if match_path_only { MatchMode::Path } else { MatchMode::Metadata },
                history,
            };
            let req = api::MergeRequest { source, target, options };
            let plan = api::merge_plan(&req, &ctx)?;
            if plan.noop {
                return Ok(out.nothing(&plan, "nothing to merge: the target already has everything"));
            }
            if !out.json {
                render::merge_plan(&plan);
                output::clones(&plan);
            }
            if let Some(o) = out.decide(dry_run, "Merge now?") {
                return Ok(out.not_applied(&plan, o));
            }
            let report = plan.apply(None, &ctx)?;
            return Ok(out.applied(&plan, &report, Outcome::Applied, || render::merge_report(&report, &req.target)));
        }
        Command::Convert { drive, to, replace, dry_run } => {
            let to = match to {
                ConvertArg::Onelibrary => locallibrary::convert::Target::OneLibrary,
                ConvertArg::DeviceLibrary => locallibrary::convert::Target::DeviceLibrary,
            };
            let drive = jobs_cmd::drive_or_default(drive, &cli.vault, "convert")?;
            let req = api::ConvertRequest { drive, options: locallibrary::convert::ConvertOptions { to, replace } };
            let plan = api::convert_plan(&req, &ctx)?;
            if plan.noop {
                return Ok(out.nothing(&plan, "nothing to add: it has everything the other database has"));
            }
            if !out.json {
                render::convert_plan(&plan);
                output::clones(&plan);
            }
            if let Some(o) = out.decide(dry_run, "Convert now?") {
                return Ok(out.not_applied(&plan, o));
            }
            let report = plan.apply(None, &ctx)?;
            return Ok(out.applied(&plan, &report, Outcome::Applied, || render::convert_report(&report, &req.drive)));
        }
        Command::Tags(args) => return tags_cmd::run(args, &cli.vault, out, &ctx),
        Command::Pull { drive, export, new_export, message, label, force } => match drive {
            Some(drive) if !matches!(api::export_clones(&drive), Ok(Some(_))) => {
                let req = api::PullRequest { drive, export, new_export, message, label, force };
                return vault_cmd::pull(&vault()?, req, out, &ctx);
            }
            // None, or an export's name: its mounted drives.
            drive => {
                if new_export || label.is_some() || force {
                    return Err(jobs_cmd::usage("--new-export, --label and --force go with one drive: name it"));
                }
                if let (Some(name), Some(_)) = (&drive, &export) {
                    return Err(jobs_cmd::usage(format!(
                        "--export picks the export a drive is pulled into; {name} is already an export"
                    )));
                }
                return jobs_cmd::pull_group(&vault()?, drive.or(export), message, out, &ctx);
            }
        },
        Command::ExportGroup(a) => return export_group_cmd::run(a, &cli.vault, out, &ctx),
        Command::Whole(a) => return whole_cmd::run(a, &cli.vault, out, &ctx),
        Command::Vault { command } => {
            // Reads about the vault, and changes to what it holds already, never make one.
            let existing = || diff_cmd::vault_to_read(&cli.vault);
            match command.unwrap_or(VaultCommand::Info) {
                VaultCommand::Info => {
                    let vault = existing()?;
                    out.emit(&api::vault_info(&vault)?, render::vault_info);
                    vault_cmd::views_open(&vault)?;
                }
                VaultCommand::Gc { dry_run } => {
                    let vault = existing()?;
                    let plan = api::vault_gc_plan(&vault)?;
                    if plan.noop {
                        return Ok(out.nothing(&plan, "nothing to collect"));
                    }
                    if !out.json {
                        output::summary(&plan.summary, &plan.warnings);
                    }
                    if let Some(o) = out.decide(dry_run, "Delete them?") {
                        return Ok(out.not_applied(&plan, o));
                    }
                    let r = plan.apply(Some(&vault), &ctx)?;
                    return Ok(out.applied(&plan, &r, Outcome::Applied, || {
                        output::ok(format!(
                            "freed {} ({} objects, {} snapshots)",
                            output::bytes(r.freed_bytes),
                            r.removed_objects,
                            r.removed_snapshots
                        ))
                    }));
                }
                VaultCommand::Label { snapshot, label } => {
                    let req = api::LabelRequest { label, snapshot: Some(snapshot), remove: false };
                    return vault_cmd::label(&existing()?, req, out);
                }
                VaultCommand::Unlabel { label } => {
                    return vault_cmd::label(
                        &existing()?,
                        api::LabelRequest { label, snapshot: None, remove: true },
                        out,
                    );
                }
                VaultCommand::Prune(a) => return vault_cmd::prune(&existing()?, a.options(), out, &ctx),
                VaultCommand::Copy { dir, to, mirror, verify, force, dry_run } => {
                    let options = api::CopyOptions { mirror, verify, force, dry_run };
                    return match (to, dir) {
                        (Some(to), _) => vault_cmd::copy_to(&existing()?, &to, options, out, &ctx),
                        (None, dir) => {
                            let path = dir.expect("clap requires DIR without --to");
                            vault_cmd::copy(&existing()?, api::VaultCopyRequest { path, options }, out, &ctx)
                        }
                    };
                }
                VaultCommand::Copies => return vault_cmd::copies(&cli.vault, out),
                VaultCommand::Browse { snapshot, to, keep } => {
                    return vault_cmd::browse(&existing()?, &snapshot, to.as_deref(), keep, out, &ctx);
                }
                VaultCommand::Views => return vault_cmd::views(&cli.vault, out),
                VaultCommand::Unbrowse { path } => return vault_cmd::unbrowse(&existing()?, path, out),
                VaultCommand::IndexLimit { limit } => return vault_cmd::index_limit(&cli.vault, limit, out),
                VaultCommand::CopyOnWrite { on } => return vault_cmd::copy_on_write(&cli.vault, on, out),
                VaultCommand::CollectionCovers { on } => return vault_cmd::collection_covers(&cli.vault, on, out),
                VaultCommand::Restore { from, exports, dry_run } => {
                    let options = locallibrary::offsite::RestoreOptions { exports, dry_run };
                    return vault_cmd::restore(&vault()?, &from, &options, out, &ctx);
                }
                #[cfg(feature = "peers")]
                VaultCommand::Serve { local } => {
                    return vault_cmd::serve(
                        &existing()?,
                        &locallibrary::peers::ServeOptions { local_only: local },
                        out,
                        &ctx,
                    );
                }
                #[cfg(feature = "peers")]
                VaultCommand::Fetch { code, exports, local, dry_run } => {
                    let options = locallibrary::peers::FetchOptions { exports, local_only: local, dry_run };
                    return vault_cmd::fetch(&vault()?, &code, &options, out, &ctx);
                }
                VaultCommand::Verify => {
                    let r = existing()?.verify(&ctx)?;
                    let bad = !r.corrupt.is_empty() || !r.missing.is_empty() || !r.damaged_snapshots.is_empty();
                    let outcome = Outcome::checked(bad);
                    return Ok(out.report(&r, outcome, |r| {
                        if !bad {
                            output::ok(format!("{} objects verified", r.checked));
                        } else {
                            for c in &r.corrupt {
                                output::warn(format!("corrupt: {c}"));
                            }
                            for m in &r.missing {
                                output::warn(format!("missing: {m}"));
                            }
                            for s in &r.damaged_snapshots {
                                output::warn(format!("damaged snapshot: {}", s.short()));
                            }
                        }
                    }));
                }
            }
        }
        Command::Settings(a) => return settings(a, &cli.vault, out, &ctx),
        Command::Art(a) => return art(a, &cli.vault, out, &ctx),
        Command::Cues(args) => return cues_cmd::run(args, &cli.vault, out, &ctx),
        Command::Undo { drive, list: true, .. } => {
            // One drive's list holds no art, so it needs no vault.
            let vault = drive.is_none().then(|| restore_cmd::readable_vault(&cli.vault)).flatten();
            let list = api::undo_list(vault.as_ref(), &api::UndoListRequest { drive })?;
            out.emit(&list, restore_cmd::undo_list);
        }
        Command::Undo { drive, on, list: false, force, dry_run } => {
            return restore_cmd::undo_given(drive, on, force, dry_run, &cli.vault, out, &ctx);
        }
        Command::Doctor(args) => return doctor_cmd::run(args, &cli.vault, out, &ctx),
        Command::Plays(a) => return plays_cmd::run(a, &cli.vault, out, &ctx),
        Command::Sets(a) => return sets_cmd::run(a, &cli.vault, out, &ctx),
        Command::Login(args) => return account_cmd::run(args, &cli.vault, out, &ctx),
        Command::Profile(args) => return profile_cmd::run(args, &cli.vault, out, &ctx),
        Command::Diff(args) => return diff_cmd::run(args, &cli.vault, out, &ctx),
        Command::Collection(args) => return collection_cmd::run(args, &cli.vault, out, &ctx),
        Command::Check(args) => return check_cmd::run(args, &cli.vault, out, &ctx),
        Command::Players(args) => return players_cmd::run(args, &cli.vault, out, &ctx),
        #[cfg(feature = "account")]
        Command::PersonalSpace(args) => return personal_space_cmd::run(args, &cli.vault, out),
        Command::Analysis(args) => return analysis_cmd::run(args, &cli.vault, out, &ctx),
        Command::Analyze(args) => return plugin_cmd::analyze(args, &cli.vault, out, &ctx),
        Command::Plugin(args) => return plugin_cmd::run(args, &cli.vault, out),
        Command::Mix(args) => return mix_cmd::run(args, &cli.vault, out, &ctx),
        #[cfg(feature = "tui")]
        Command::Tui { drive } => {
            if !std::io::stdout().is_terminal() {
                bail!("the player needs a terminal");
            }
            tui::run(cli.vault.clone().unwrap_or_else(Vault::default_root), drive)?;
        }
        Command::Bug(args) => return bug_cmd::run(args, &cli.vault, out, &ctx),
        Command::Completions(a) => return completion::completions(a, out),
        Command::Man(a) => return completion::man(a, out),
        Command::Rpc { emit_schema: Some(dir), .. } => {
            let written = rpc::emit_schema(&dir).with_context(|| format!("writing to {}", dir.display()))?;
            return Ok(out.done(&Written { written }, |w| {
                for path in &w.written {
                    output::ok(format!("wrote {}", path.display()));
                }
            }));
        }
        Command::Rpc { workers, emit_schema: None } => {
            rpc::serve(cli.vault.clone().unwrap_or_else(Vault::default_root), workers)?;
        }
        Command::Watch(args) => return watch_cmd::run(args, &cli.vault, out, &ctx),
        Command::Refresh(args) => return jobs_cmd::refresh(args, &cli.vault, out, &ctx),
        Command::Prep(args) => return jobs_cmd::prep(args, &cli.vault, out, &ctx),
        Command::Setup(args) => return jobs_cmd::setup(args, &cli.vault, out, &ctx),
        Command::DriveManagement(command) => return drive_cmd::run(command, &cli.vault, out, &ctx),
    }
    Ok(ExitCode::SUCCESS)
}

/// `tracks --search`: its words as free text for the filter (each must match the track's
/// artist, title, album, genre, label, key, comment, remixer, mix name or path).
fn search_terms(search: &str) -> String {
    search
        .split_whitespace()
        .map(|w| w.trim_start_matches('-').replace('"', ""))
        .filter(|w| w.chars().any(char::is_alphanumeric))
        .map(|w| format!("\"{w}\""))
        .collect::<Vec<_>>()
        .join(" ")
}

/// `sync --from SOURCE TARGET`: one drive onto another, whichever is newer.
fn mirror(
    vault: &Option<PathBuf>,
    source: String,
    target: String,
    opts: &SyncFlags,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let req = sync_request(source, target, Direction::LeftToRight, opts, false);
    run_sync(vault, req, opts.dry_run, opts.eject, out, ctx)
}

fn sync_request(
    left: String,
    right: String,
    direction: Direction,
    f: &SyncFlags,
    allow_low_confidence: bool,
) -> api::SyncRequest {
    api::SyncRequest {
        left,
        right,
        direction,
        allow_low_confidence,
        verify: f.verify,
        keep_extra: f.keep_extra,
        delete_first: f.delete_first,
        overwrite_archive: false,
        keep_player_changes: false,
    }
}

fn run_sync(
    vault: &Option<PathBuf>,
    req: api::SyncRequest,
    dry_run: bool,
    eject: bool,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    locallibrary::op::allow_measuring(out.will_decide(dry_run));
    let preview = api::sync_plan(&req, ctx)?;
    let Some(plan) = &preview.plan.plan else {
        return Ok(out.nothing(&preview, "already in sync"));
    };
    if !out.json {
        render::comparison_short(&preview.comparison);
        if let Some(g) = &preview.after_set {
            output::heading(&format!("{} came back from a set", g.back_from_set.drive));
            say!("  players added {}", g.back_from_set.describe());
            say!(
                "  {} has newer changes since snapshot {}; it will be copied over {}",
                g.newer.drive,
                g.common.short_id,
                g.back_from_set.drive
            );
            say!(
                "  {}",
                output::dim(format!(
                    "first, {}'s state is saved in the vault (its history lists and cues stay there), then {} is saved as the newest snapshot",
                    g.back_from_set.drive, g.newer.drive
                ))
            );
        }
        render::sync_plan(plan);
        output::estimate(&preview.estimate);
    }
    if plan.is_noop() {
        return Ok(out.nothing(&preview, "nothing to copy"));
    }
    let target = preview.target.as_ref().map(|p| p.display().to_string()).unwrap_or_default();
    if let Some(o) = out.decide(dry_run, &format!("Update {target}?")) {
        return Ok(out.not_applied(&preview, o));
    }
    // The confirmed plan: the same direction and files, or nothing.
    let source = preview.source.as_ref().unwrap().display().to_string();
    let vault_handle = open_vault(vault).ok();
    let result = preview.apply(vault_handle.as_ref(), ctx)?;
    let code = out.applied(&preview, &result, Outcome::Applied, || {
        for s in &result.saved {
            output::ok(format!("saved snapshot {} ({})", s.short_id, s.message.as_deref().unwrap_or("")));
        }
        if let Some(r) = &result.report {
            render::sync_report(r);
        }
        if let Some(g) = preview.after_set.as_ref().filter(|_| !result.saved.is_empty()) {
            hints::new_sessions(g.back_from_set.history_lists.len());
        }
    });
    if eject {
        drive_cmd::eject_after(vault, vec![source, target], out);
    }
    Ok(code)
}

fn run_sync_many(
    vault_path: &Option<PathBuf>,
    drives: Vec<String>,
    f: &SyncFlags,
    allow_low_confidence: bool,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let req = api::SyncManyRequest {
        drives,
        allow_low_confidence,
        verify: f.verify,
        keep_extra: f.keep_extra,
        delete_first: f.delete_first,
        overwrite_archive: false,
    };
    let preview = api::sync_many_plan(&req, ctx)?;
    many_targets(vec![preview], false, vault_path, f, out, ctx)
}

/// Show, confirm and apply plans that each copy one drive onto several (one for each export, for
/// `sync` with no drives): one question for them all. `left_out`: an export couldn't be planned,
/// so it comes out partial. `--json` prints one plan and its results as they are, several as a
/// list of plans and the list of every target's result.
pub(crate) fn many_targets(
    previews: Vec<locallibrary::op::Planned<api::SyncManyPreview, api::SyncManyRequest>>,
    left_out: bool,
    vault_path: &Option<PathBuf>,
    f: &SyncFlags,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let pending: usize = previews
        .iter()
        .map(|p| p.targets.iter().filter(|t| t.plan.as_ref().is_some_and(|p| !p.is_noop())).count())
        .sum();
    if !out.json {
        for preview in &previews {
            output::heading(&format!("{} is the newest", preview.source_name));
            for t in &preview.targets {
                match &t.plan {
                    Some(p) if !p.is_noop() => render::sync_plan(p),
                    _ => output::ok(format!("{} already matches", t.comparison.right.label)),
                }
            }
        }
    }
    let shown = match previews.as_slice() {
        [one] => serde_json::to_value(one)?,
        all => serde_json::to_value(all)?,
    };
    if pending == 0 {
        return Ok(out.not_applied(&shown, if left_out { Outcome::Partial } else { Outcome::NothingToDo }));
    }
    if let Some(o) = out.decide(f.dry_run, &format!("Update {pending} drive(s)?")) {
        return Ok(out.not_applied(&shown, o));
    }
    let vault = open_vault(vault_path).ok();
    let mut results = Vec::new();
    for preview in &previews {
        results.extend(preview.apply(vault.as_ref(), ctx)?);
    }
    let failed = left_out || results.iter().any(|r| r.error.is_some());
    let outcome = if failed { Outcome::Partial } else { Outcome::Applied };
    let code = out.applied(&shown, &results, outcome, || {
        drive_cmd::target_results(&results);
        // Drives back from a set were saved before they were overwritten.
        let saved = previews
            .iter()
            .flat_map(|p| &p.targets)
            .filter(|t| results.iter().any(|r| r.report.is_some() && Some(&r.target) == t.target.as_ref()));
        hints::new_sessions(
            saved.filter_map(|t| t.after_set.as_ref()).map(|g| g.back_from_set.history_lists.len()).sum(),
        );
    });
    if f.eject {
        let mut all: Vec<String> = previews.iter().map(|p| p.source.display().to_string()).collect();
        all.extend(results.iter().filter(|r| r.error.is_none()).map(|r| r.target.display().to_string()));
        drive_cmd::eject_after(vault_path, all, out);
    }
    Ok(code)
}

/// Which drives a change to the vault's settings profile is for, as its plan and result say.
fn settings_scope(drive: Option<&str>) -> String {
    drive.map_or_else(|| "for all drives".into(), |d| format!("for {d}"))
}

/// What `settings export FILE` prints as its report: the file written, and the settings in it.
#[derive(serde::Serialize, schemars::JsonSchema)]
struct SettingsWritten {
    output: PathBuf,
    settings: locallibrary::settings::transfer::SettingsExport,
}

fn settings(args: SettingsArgs, vault_path: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let command = match (args.command, args.drive) {
        (Some(c), _) => c,
        (None, Some(drive)) => {
            help::check_drive_word("settings", &drive)?;
            SettingsCommand::Show { drive: Some(drive) }
        }
        (None, None) => SettingsCommand::Base,
    };
    match command {
        SettingsCommand::Schema => out.emit_paged(&locallibrary::settings::SCHEMA, |_| render::settings_schema()),
        SettingsCommand::Base => {
            let profile = diff_cmd::read_or_empty(vault_path, Vault::settings_profile)?;
            out.emit(&profile, render::profile);
        }
        SettingsCommand::Set { values, drive } => {
            let mut map = IndexMap::new();
            let mut set = Vec::new();
            for kv in values {
                let Some((k, v)) = kv.split_once('=') else { bail!("expected KEY=VALUE, got {kv:?}") };
                let (def, choice) = locallibrary::settings::validate(k.trim(), v.trim())?;
                set.push(format!("{} = {}", def.key, choice.id));
                map.insert(k.trim().to_string(), v.trim().to_string());
            }
            let scope = settings_scope(drive.as_deref());
            let change = format!("set {} {scope} in the vault's settings profile", set.join(", "));
            let req = api::SetSettings { values: map, drive };
            return out.one_step(
                &change,
                "Set them?",
                || Ok(api::settings_set(&open_vault(vault_path)?, &req)?),
                |_| {
                    for s in &set {
                        output::ok(format!("{s} {}", output::dim(&scope)));
                    }
                    crate::output::hint("Run `locallibrary settings apply` to write the profile to your drives.");
                },
            );
        }
        SettingsCommand::Unset { keys, drive } => {
            let scope = settings_scope(drive.as_deref());
            let change = format!("unset {} {scope} in the vault's settings profile", keys.join(", "));
            let req = api::UnsetSettings { keys, drive };
            return out.one_step(
                &change,
                "Unset them?",
                || Ok(api::settings_unset(&open_vault(vault_path)?, &req)?),
                render::profile,
            );
        }
        SettingsCommand::Show { drive } => {
            let vault = diff_cmd::existing_vault(vault_path)?;
            let reads = each_drive::read_each_drive(drive, |drive| {
                api::settings_show(vault.as_ref(), &api::DriveRef { drive })
            })?;
            return Ok(reads.emit(out, render::drive_settings).exit());
        }
        SettingsCommand::Apply { drives, create_missing, dry_run } => {
            let vault = open_vault(vault_path)?;
            let plan = api::settings_apply_plan(&vault, &api::SettingsApplyRequest { drives, create_missing })?;
            let mut planned: IndexMap<String, locallibrary::settings::ApplyReport> = plan
                .targets
                .iter()
                .map(|d| (d.drive.clone(), locallibrary::settings::ApplyReport { dry_run: true, ..d.changes.clone() }))
                .collect();
            planned.sort_unstable_keys();
            if plan.noop {
                if !out.json {
                    render::settings_apply(&planned);
                }
                return Ok(out.not_applied(&plan, Outcome::NothingToDo));
            }
            if !out.json {
                render::settings_apply(&planned);
            }
            if let Some(o) = out.decide(dry_run, "Write them?") {
                return Ok(out.not_applied(&plan, o));
            }
            let results = plan.apply(Some(&vault), ctx)?;
            let failed = results.iter().any(|r| r.error.is_some());
            let mut reports: IndexMap<String, locallibrary::settings::ApplyReport> =
                results.iter().filter_map(|r| Some((r.drive.clone(), r.report.clone()?))).collect();
            reports.sort_unstable_keys();
            return Ok(out.applied(&plan, &results, if failed { Outcome::Partial } else { Outcome::Applied }, || {
                render::settings_apply(&reports);
                for r in &results {
                    if let Some(e) = &r.error {
                        output::warn(format!("{}: {}", r.drive, e.message));
                    }
                }
            }));
        }
        #[cfg(feature = "account")]
        SettingsCommand::Publish { dry_run, browser } => {
            return publish_cmd::settings_publish(vault_path, dry_run, browser, out, ctx);
        }
        #[cfg(feature = "account")]
        SettingsCommand::Unpublish { dry_run, browser } => {
            return publish_cmd::settings_unpublish(vault_path, dry_run, browser, out, ctx);
        }
        #[cfg(feature = "account")]
        SettingsCommand::Import { from_handle, from_account, replace, dry_run, .. }
            if from_account || from_handle.is_some() =>
        {
            let req = api::ImportPublishedSettings { from: from_handle, replace };
            return publish_cmd::settings_import(vault_path, &req, dry_run, out, ctx);
        }
        SettingsCommand::Export { file, replace } => {
            let doc = diff_cmd::read_or_empty(vault_path, api::settings_export)?;
            let mut text = serde_json::to_string_pretty(&doc)?;
            text.push('\n');
            let Some(path) = file else {
                out.emit(&doc, |_| print!("{text}"));
                return Ok(ExitCode::SUCCESS);
            };
            locallibrary::fsutil::write_output(&path, text.as_bytes(), replace)?;
            return Ok(out.done(&SettingsWritten { output: path, settings: doc }, |w| {
                output::ok(format!("wrote {}", w.output.display()));
            }));
        }
        SettingsCommand::Import { drive: Some(file), replace, dry_run, .. }
            if std::path::Path::new(&file).is_file() =>
        {
            let vault = open_vault(vault_path)?;
            let req = api::ImportSettingsFile { file: locallibrary::fsutil::absolute(file.as_ref()), replace };
            let plan = api::settings_import_file_plan(&vault, &req)?;
            if !out.json {
                output::summary(&plan.summary, &plan.warnings);
                render::settings_file_changes(&plan.plan.changes);
            }
            if plan.noop {
                return Ok(out.nothing(&plan, "everything the file has is set here already"));
            }
            if let Some(o) = out.decide(dry_run, "Import them?") {
                return Ok(out.not_applied(&plan, o));
            }
            let after = plan.apply(Some(&vault), ctx)?;
            let n =
                plan.plan.changes.iter().filter(|c| c.action != locallibrary::settings::transfer::Action::Keep).count();
            return Ok(out.applied(&plan, &after, Outcome::Applied, || {
                output::ok(format!("imported {} from {file}", output::plural(n, "setting")));
            }));
        }
        SettingsCommand::Import { replace: true, .. } => {
            bail!("--replace goes with a file `settings export` wrote, --from-handle or --from-account")
        }
        SettingsCommand::Import { drive, dry_run, .. } => {
            let vault = open_vault(vault_path)?;
            let plan = api::settings_import_plan(&vault, &api::ImportSettings { drive })?;
            if plan.noop {
                return Ok(out.nothing(&plan, "the profile has those values already"));
            }
            if !out.json {
                output::summary(&plan.summary, &plan.warnings);
                for c in &plan.changes {
                    let shown = |v: &Option<String>| v.clone().unwrap_or_else(|| "(not set)".into());
                    say!("    {:<28} {} → {}", c.key, shown(&c.from), shown(&c.to));
                }
            }
            if let Some(o) = out.decide(dry_run, "Import them?") {
                return Ok(out.not_applied(&plan, o));
            }
            let profile = plan.apply(Some(&vault), ctx)?;
            let from = plan.from.clone();
            return Ok(out.applied(&plan, &profile, Outcome::Applied, || {
                output::ok(format!("imported {} from {from}", output::plural(profile.base.len(), "setting")));
            }));
        }
    }
    Ok(ExitCode::SUCCESS)
}

fn art(args: ArtArgs, vault_path: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let command = match (args.command, args.drive) {
        (Some(c), _) => c,
        (None, Some(drive)) => {
            help::check_drive_word("art", &drive)?;
            ArtCommand::Missing { drive: Some(drive) }
        }
        (None, None) => ArtCommand::Missing { drive: None },
    };
    match command {
        ArtCommand::Missing { drive } => {
            let reads = each_drive::read(drive, |drive| api::artwork_missing(&api::DriveRef { drive }))?;
            out.page();
            let outcome = reads.emit_headed(out, |l| {
                for t in l {
                    say!("{:>6}  {}", format!("#{}", t.id), t.name);
                }
                say!("{}", output::dim(format!("{} track(s) without artwork", l.len())));
            });
            Ok(outcome.exit())
        }
        ArtCommand::Set { drive, image, select, dry_run } => {
            let drive = jobs_cmd::drive_or_default(drive, vault_path, "set artwork on")?;
            let req = api::SetArtwork { drive, image, tracks: select.required()? };
            edit_cmd::confirm_and_apply(&req.drive, api::artwork_set_plan(&req, ctx)?, dry_run, out, ctx)
        }
        ArtCommand::Auto { drive, dry_run } => {
            let drives = match drive {
                Some(drive) => vec![drive],
                None => each_drive::targets(diff_cmd::existing_vault(vault_path)?.as_ref())?,
            };
            let mut plans = Vec::new();
            for drive in drives {
                plans.push((drive.clone(), api::artwork_auto_plan(&api::DriveRef { drive })?));
            }
            let show = |p: &locallibrary::op::Planned<locallibrary::artwork::AutoArtworkPlan>| {
                for f in &p.found {
                    say!(
                        "{:>6}  {}  {}",
                        format!("#{}", f.track.id),
                        f.track.name,
                        output::dim(format!("<- {}", f.source))
                    );
                }
                say!("{} found, {} still missing", p.found.len(), p.not_found.len());
                output::clones(p);
            };
            let done = |r: &locallibrary::artwork::ArtworkReport| {
                output::ok(format!("artwork set on {} track(s)", r.tracks_updated))
            };
            if plans.len() > 1 {
                let show = |drive: &str, p: &locallibrary::op::Planned<_>| {
                    output::heading(drive);
                    show(p);
                };
                return each_drive::apply_each(plans, dry_run, "Set the artwork", out, ctx, show, |_, r| done(r));
            }
            let (_, plan) = plans.remove(0);
            if !out.json {
                show(&plan);
            }
            if plan.noop {
                return Ok(out.not_applied(&plan, Outcome::NothingToDo));
            }
            if let Some(o) = out.decide(dry_run, "Apply?") {
                return Ok(out.not_applied(&plan, o));
            }
            let r = plan.apply(None, ctx)?;
            Ok(out.applied(&plan, &r, Outcome::Applied, || done(&r)))
        }
        ArtCommand::Fetch(f) => plugin_cmd::fetch(loclib_plugin::ProviderKind::Artwork, f, vault_path, out, ctx),
        ArtCommand::Embed { image, files, dry_run } => {
            let plan = api::artwork_embed_plan(&api::EmbedArtwork { files, image })?;
            if !out.json {
                output::summary(&plan.summary, &plan.warnings);
                for f in &plan.files {
                    let replaces = if f.replaces_art { "replacing its art" } else { "" };
                    say!("    {} {}", f.path.display(), output::dim(replaces));
                }
            }
            if plan.noop {
                return Ok(out.not_applied(&plan, Outcome::NothingToDo));
            }
            if let Some(o) = out.decide(dry_run, "Rewrite these files?") {
                return Ok(out.not_applied(&plan, o));
            }
            let r = plan.apply(Some(&open_vault(vault_path)?), ctx)?;
            let outcome = if r.failed.is_empty() { Outcome::Applied } else { Outcome::Partial };
            Ok(out.applied(&plan, &r, outcome, || {
                for f in &r.failed {
                    output::warn(format!("{}: {}", f.path, f.error));
                }
                output::ok(format!("embedded into {} file(s)", r.embedded.len()));
                if let Some(b) = &r.undo_copy {
                    crate::output::hint(format!("`locallibrary undo {b}` puts them back"));
                }
            }))
        }
        ArtCommand::Unembed { from, dry_run } => {
            restore_cmd::unembed(api::UnembedRequest { undo_copy: from }, vault_path, dry_run, out, ctx)
        }
        ArtCommand::Export { drive, track, output: path, replace } => {
            let d = api::resolve_drive(&jobs_cmd::drive_or_default(drive, vault_path, "export artwork from")?)?;
            let lib = d.library()?;
            let bytes =
                locallibrary::artwork::read_from_drive(&d, &lib, track)?.context("that track has no artwork")?;
            locallibrary::fsutil::write_output(&path, &bytes, replace)?;
            Ok(out.done(&Written { written: path }, |w| output::ok(format!("wrote {}", w.written.display()))))
        }
    }
}

#[cfg(test)]
mod tests;
