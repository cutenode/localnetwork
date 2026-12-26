//! `library export` and `playlist export`: the whole library, or a playlist or folder of it, as
//! M3U8, CSV or text, or in a format a plugin adds (the interop plugin's for other DJ software:
//! `--format traktor|serato|engine|rekordbox`). A session's are `plays export`'s; a plugin's
//! formats for sessions, sets and mixes are `plays export`'s, `sets export`'s and `mix export`'s,
//! written out the same way ([`plugin_export`]).

use std::path::{Path, PathBuf};
use std::process::ExitCode;

use anyhow::{Result, bail};
use clap::builder::{PossibleValue, PossibleValuesParser};
use clap::{Args, ValueEnum};
use locallibrary::Vault;
use locallibrary::api;
use locallibrary::export::{Format, PathStyle};
use locallibrary::op::Planned;
use locallibrary::plugin::{ExportFile, PluginExport};
use locallibrary::progress::Ctx;
use loclib_plugin::{ExportFrom, ExportSource};

use crate::output::{Outcome, Output, bytes, dim, ok, warn};

json_output! {
    "library export" => crate::output::Envelope<(), api::ExportReport>
        | crate::output::Envelope<Planned<PluginExport>, loclib_plugin::Exported>,
    "playlist export" => crate::output::Envelope<(), api::ExportReport>
        | crate::output::Envelope<Planned<PluginExport>, loclib_plugin::Exported>,
}

/// `library export` (see [`crate::whole_cmd`]).
#[derive(Args)]
#[command(after_long_help = "Examples:
  locallibrary library export -o ~/Desktop/home.m3u8                the only export plugged in
  locallibrary library export Home --split -o ~/Desktop/home        a file per playlist
  locallibrary library export Home --format rekordbox -o Home.xml   rekordbox XML, to import into rekordbox
  locallibrary library export Home --format traktor -o ~/Desktop/for-traktor --dry-run")]
pub struct WholeExportArgs {
    #[arg(help = crate::ONE_LIBRARY_HELP)]
    drive: Option<String>,
    #[command(flatten)]
    to: ExportTo,
}

/// `playlist export`: the drive can be left out before the playlist.
#[derive(Args)]
#[command(
    allow_missing_positional = true,
    after_long_help = "Examples:
  locallibrary playlist export \"Sets/2026/Friday\" -o friday.m3u8    from the only export plugged in
  locallibrary playlist export Home Sets --split -o ~/Desktop/sets  a file per playlist
  locallibrary playlist export Home Sets --format rekordbox -o sets.xml
  locallibrary playlist export Home Warmup Closing --format rekordbox -o sets.xml"
)]
pub struct PlaylistExportArgs {
    #[arg(help = crate::ONE_LIBRARY_HELP)]
    drive: Option<String>,
    /// Playlist or folder (Folder/Name, or a unique name). A plugin's format takes several, after
    /// the drive; a list format writes one
    #[arg(required = true)]
    playlists: Vec<String>,
    #[command(flatten)]
    to: ExportTo,
}

/// Where `library export` and `playlist export` write, and how.
#[derive(Args)]
struct ExportTo {
    /// File format, or a format a plugin adds (Traktor, Serato, Engine DJ and rekordbox XML are the
    /// interop plugin's) [default: from the file name, else m3u8]
    #[arg(long, value_parser = formats())]
    format: Option<String>,
    /// File to write (with --split, or for a plugin's format that writes a folder, the folder to write into)
    #[arg(long, short)]
    output: PathBuf,
    /// How paths to the audio are written
    #[arg(long, value_enum, default_value_t = PathsArg::Relative)]
    paths: PathsArg,
    /// For a folder: one file per playlist (in folders like the playlist tree's) instead of one file
    #[arg(long)]
    split: bool,
    /// Replace files already there
    #[arg(long)]
    replace: bool,
    /// Plugins' formats: list what would be written, and write nothing
    #[arg(long)]
    dry_run: bool,
    /// A plugin's format: an option for it, like key=value (repeatable; `locallibrary plugin
    /// info` shows them)
    #[arg(long = "option", value_name = "KEY=VALUE")]
    options: Vec<String>,
}

#[derive(Clone, Copy, ValueEnum)]
pub enum FormatArg {
    /// Extended M3U in UTF-8 (#EXTM3U / #EXTINF), for media players and DJ software
    #[value(alias = "m3u")]
    M3u8,
    /// Spreadsheet: title, artist, album, genre, BPM, key, rating, duration, comment, path...
    Csv,
    /// "01. Artist - Title", one per line
    #[value(alias = "text")]
    Txt,
}

impl From<FormatArg> for Format {
    fn from(f: FormatArg) -> Self {
        match f {
            FormatArg::M3u8 => Format::M3u8,
            FormatArg::Csv => Format::Csv,
            FormatArg::Txt => Format::Txt,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum PathsArg {
    /// Relative to the file written (keeps working when the file sits on the drive)
    Relative,
    /// The drive's own path: /Contents/...
    Drive,
    /// Absolute on this computer, through the drive's mount point
    Absolute,
}

impl From<PathsArg> for PathStyle {
    fn from(p: PathsArg) -> Self {
        match p {
            PathsArg::Relative => PathStyle::Relative,
            PathsArg::Drive => PathStyle::Drive,
            PathsArg::Absolute => PathStyle::Absolute,
        }
    }
}

/// `--format`'s values: the list formats, and those plugins add for a drive's export.
pub(crate) fn formats() -> PossibleValuesParser {
    let own = FormatArg::value_variants().iter().filter_map(ValueEnum::to_possible_value);
    PossibleValuesParser::new(own.chain(plugin_formats(ExportFrom::Drive)).collect::<Vec<_>>())
}

/// The formats plugins add for what `source` is, as a `--format` takes them.
pub(crate) fn plugin_formats(source: ExportFrom) -> Vec<PossibleValue> {
    let plugins = crate::plugins::checked().into_iter().flat_map(|p| p.manifests());
    let added = plugins.flat_map(|m| &m.contributes.exporters).filter(|e| e.takes(source));
    added.map(|e| PossibleValue::new(&e.format).help(&e.title)).collect()
}

/// `library export`: the whole of a drive's tracks and playlists.
pub fn whole(args: WholeExportArgs, vault: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let drive = crate::jobs_cmd::drive_or_default(args.drive, vault, "export")?;
    run(drive, Vec::new(), args.to, vault, out, ctx)
}

pub fn playlist(args: PlaylistExportArgs, vault: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let drive = crate::jobs_cmd::drive_or_default(args.drive, vault, "export from")?;
    run(drive, args.playlists, args.to, vault, out, ctx)
}

/// `playlists` of `drive`'s library, or (none) the whole library, written as `to` says.
fn run(
    drive: String,
    mut playlists: Vec<String>,
    to: ExportTo,
    vault: &Option<PathBuf>,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let format = match chosen(to.format.as_deref(), &to.options, to.dry_run)? {
        Chosen::Plugin(f) => return run_plugin(f, drive, playlists, to, vault, out, ctx),
        Chosen::Own(f) => f,
    };
    if playlists.len() > 1 {
        bail!(
            "m3u8, csv and txt write one playlist or folder; give a folder, or a plugin's --format such as rekordbox"
        );
    }
    let playlist = playlists.pop();
    let req = api::ExportPlaylist {
        drive,
        playlist,
        history: None,
        archived: true,
        format,
        output: to.output,
        paths: to.paths.into(),
        split: to.split,
        replace: to.replace,
    };
    let vault = crate::diff_cmd::existing_vault(vault)?;
    let report = api::export_playlist(vault.as_ref(), &req, ctx)?;
    Ok(out.done(&report, |r| {
        if r.files.is_empty() {
            ok("no playlists there; nothing written");
        }
        for f in &r.files {
            ok(format!("wrote {} ({}, {} tracks)", f.path.display(), f.name, f.tracks));
        }
    }))
}

/// What `--format` names: one of locallibrary's own (none: from the file name), or a plugin's.
pub(crate) enum Chosen {
    Own(Option<Format>),
    Plugin(String),
}

/// `--format` as given (one of [`formats`]); `--option` and `--dry-run` go only with a plugin's.
pub(crate) fn chosen(format: Option<&str>, options: &[String], dry_run: bool) -> Result<Chosen> {
    let own = match format.map(|f| (f, FormatArg::from_str(f, true))) {
        Some((f, Err(_))) => return Ok(Chosen::Plugin(f.to_string())),
        Some((_, Ok(f))) => Some(Format::from(f)),
        None => None,
    };
    if !options.is_empty() {
        bail!("--option is for plugins' formats");
    }
    if dry_run {
        bail!("--dry-run is for plugins' formats");
    }
    Ok(Chosen::Own(own))
}

/// A plugin's format, for a drive's export or a playlist of it.
fn run_plugin(
    format: String,
    drive: String,
    playlists: Vec<String>,
    to: ExportTo,
    vault: &Option<PathBuf>,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    if to.split || to.paths != PathsArg::Relative {
        bail!("--split and --paths are for locallibrary's own formats");
    }
    let source = ExportSource { drive, playlists, ..ExportSource::default() };
    let vault = crate::diff_cmd::existing_vault(vault)?;
    let written = Written { output: &to.output, options: &to.options, dry_run: to.dry_run, replace: to.replace };
    plugin_export(&format, source, written, vault.as_ref(), out, ctx)
}

/// Where a plugin's export goes and how: its `-o`, its `--option`s, `--dry-run` and `--replace`.
pub(crate) struct Written<'a> {
    pub output: &'a Path,
    pub options: &'a [String],
    pub dry_run: bool,
    pub replace: bool,
}

/// A plugin's format (`--format`), for what `source` names: the plugin says which files it would
/// write, overwriting any is asked about first (unless `--replace`), then it writes them.
pub(crate) fn plugin_export(
    format: &str,
    source: ExportSource,
    w: Written<'_>,
    vault: Option<&Vault>,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let plugins = crate::plugins::host()?;
    let found = plugins
        .manifests()
        .find_map(|m| Some((m.id.as_str(), m.contributes.exporters.iter().find(|e| e.format == format)?)));
    // `--format` takes only the formats plugins add, so one is found here.
    let Some((plugin, exporter)) = found else { bail!("no plugin exports {format}") };
    let options = crate::plugin_cmd::options("format", exporter.options.as_ref(), w.options)?;
    let output = std::path::absolute(w.output)?;
    let plan = plugins.export_plan(plugin, format, source, &output, options, vault, ctx)?;
    if !out.json {
        render_export(&plan);
    }
    if plan.noop {
        return Ok(out.nothing(&plan, "nothing to write"));
    }
    let stop = match w.dry_run {
        true => Some(Outcome::DryRun),
        false if plan.destructive && !w.replace => out.decide(false, "Overwrite them?"),
        false => None,
    };
    if let Some(o) = stop {
        return Ok(out.not_applied(&plan, o));
    }
    let report = plan.apply(vault, ctx)?;
    Ok(out.applied(&plan, &report, Outcome::Applied, || {
        // Those the plan showed aren't said again.
        for w in report.warnings.iter().filter(|w| !plan.warnings.contains(w)) {
            warn(w);
        }
        ok(format!("wrote {} file(s) to {}", report.files.len(), output.display()))
    }))
}

/// How many of a plugin's export's files are listed before "and N more" (here and in the player).
pub(crate) const FILES_SHOWN: usize = 20;

/// What one of a plugin's export's files holds and its size, as far as the plugin says.
pub(crate) fn about(f: &ExportFile) -> String {
    let about =
        [(!f.file.what.is_empty()).then(|| f.file.what.clone()), (f.file.bytes > 0).then(|| bytes(f.file.bytes))];
    about.into_iter().flatten().collect::<Vec<_>>().join(", ")
}

/// A plugin's export as locallibrary's own were shown: what it writes and what goes in, its first
/// files (what each holds, and those there already), what the format can't hold, then problems
/// with the library.
fn render_export(p: &Planned<PluginExport>) {
    render_written(&p.summary, &p.files, &p.notes, &p.warnings);
}

/// A plan of files a plugin writes (an export's, a planned command's): its `summary`, its first
/// `files` (what each holds, and those there already), its `notes`, then its `warnings`.
pub(crate) fn render_written(summary: &[String], files: &[ExportFile], notes: &[String], warnings: &[String]) {
    crate::output::summary(summary, &[]);
    for f in files.iter().take(FILES_SHOWN) {
        let replaces = if f.exists { " (already there)" } else { "" };
        say!("  {}  {}{replaces}", f.file.path.display(), dim(about(f)));
    }
    if files.len() > FILES_SHOWN {
        say!("  {}", dim(format!("... and {} more", files.len() - FILES_SHOWN)));
    }
    for n in notes {
        say!("  {}", dim(n));
    }
    for w in warnings {
        warn(w);
    }
}
