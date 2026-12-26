//! `locallibrary mix`: find a drive's tracks in recorded mixes, print the tracklist and write
//! the interactive HTML report; `mix export` writes the report as data, or a mix's tracklist in a
//! format a plugin adds.

use std::path::{Path, PathBuf};
use std::process::ExitCode;

use anyhow::{Context, Result, bail};
use clap::Args;
use locallibrary::mix::index::{Cache, IndexReport, LONGEST_TRACK_SECS};
use locallibrary::mix::prefs::MixPrefs;
use locallibrary::mix::report::{self, Drive, Drives, playable_audio};
use locallibrary::mix::{CoverSource, Identifier, MixReport, MixSource, Options, Play, export};
use locallibrary::profile::ProfilePrefs;
use locallibrary::progress::Ctx;
use locallibrary::vault::TemporaryVault;
use locallibrary::{Vault, api, fsutil};
use loclib_plugin::ExportSource;

use crate::output::{self, Output, clock, dim};

json_output! {
    "mix" => IndexReport | Vec<MixReport>,
    "mix export" => Vec<MixReport>
        | output::Envelope<locallibrary::op::Planned<locallibrary::plugin::PluginExport>, loclib_plugin::Exported>,
}

/// `mix`: identifies recordings and shows them; `mix export` writes them out.
#[derive(Args)]
#[command(
    args_conflicts_with_subcommands = true,
    after_help = "Without a mix, fingerprints the tracks it looks in ahead of time (identifying does it on demand).\n\
Fingerprints are cached in the vault, so each track is only decoded once."
)]
pub struct MixArgs {
    #[command(subcommand)]
    command: Option<MixCommand>,
    /// Recordings: WAV, AIFF, MP3, M4A or FLAC files, or Audacity projects (.aup3, .aup4)
    mixes: Vec<PathBuf>,
    #[command(flatten)]
    identify: Identify,
    /// Write the interactive report here (a folder when there are several mixes)
    #[arg(long, value_name = "PATH")]
    html: Option<PathBuf>,
    /// Open the report in a browser (written to the vault's reports folder without --html)
    #[arg(long)]
    open: bool,
    /// Replace files --html would write that are there already
    #[arg(long)]
    replace: bool,
    /// Audio for the report's player [default: the mix itself, or an export next to a project]
    #[arg(long, value_name = "FILE")]
    audio: Option<PathBuf>,
}

#[derive(clap::Subcommand)]
enum MixCommand {
    /// Write the report as data for other software (Local Network renders it on a DJ profile),
    /// or a mix's tracklist in a format a plugin adds
    Export(MixExportArgs),
}

/// `mix export`.
#[derive(Args)]
struct MixExportArgs {
    /// Recordings: WAV, AIFF, MP3, M4A or FLAC files, or Audacity projects (.aup3, .aup4)
    #[arg(required = true)]
    mixes: Vec<PathBuf>,
    #[command(flatten)]
    identify: Identify,
    /// Where to write: a .json file (a folder when there are several mixes), or a plugin's
    /// format's file or folder
    #[arg(long, short, value_name = "PATH")]
    output: PathBuf,
    /// What to write of a single mix: a format a plugin adds for mixes (the report is kept in
    /// the vault for it) [default: the report as data]
    #[arg(long, value_parser = formats())]
    format: Option<String>,
    /// A plugin's format: an option for it, like key=value (repeatable; `locallibrary plugin
    /// info` shows them)
    #[arg(long = "option", value_name = "KEY=VALUE", requires = "format")]
    options: Vec<String>,
    /// Replace files that are there already
    #[arg(long)]
    replace: bool,
    /// A plugin's format: list what would be written to --output and write none of it; no report
    /// is saved (a vault there already keeps the fingerprints made)
    #[arg(long, requires = "format")]
    dry_run: bool,
}

/// How `mix` and `mix export` identify recordings.
#[derive(Args)]
struct Identify {
    /// Export or drive to look in [default: every mounted export and rekordbox drive]
    #[arg(long, short)]
    drive: Option<String>,
    /// Also look in rekordbox's collection on this computer, after the drives
    #[arg(long)]
    collection: bool,
    /// The mix's cover, a JPEG, PNG or WebP image, for its report and data [default: the one
    /// embedded in the recording]
    #[arg(long, value_name = "FILE")]
    cover: Option<PathBuf>,
    /// Playback speeds to search, in percent either way
    #[arg(long, value_name = "PERCENT", default_value_t = 16.0)]
    tempo_range: f64,
}

/// `--format`'s values: the formats plugins add for mixes.
fn formats() -> clap::builder::PossibleValuesParser {
    clap::builder::PossibleValuesParser::new(crate::export_cmd::plugin_formats(loclib_plugin::ExportFrom::Mix))
}

pub fn run(args: MixArgs, vault: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    if let Some(MixCommand::Export(a)) = args.command {
        return export(a, vault, out, ctx);
    }
    // `mix` takes recordings, so a typo of `mix export` would be taken for one: say which command it
    // looks like instead.
    if let [first, ..] = args.mixes.as_slice()
        && !first.exists()
    {
        crate::help::mistyped_subcommand("mix", &first.to_string_lossy(), "recording")?;
    }
    if args.audio.is_some() && args.mixes.len() != 1 {
        bail!("--audio goes with a single mix");
    }
    let x = identify(&args.mixes, &args.identify, vault, false, ctx)?;
    if args.mixes.is_empty() {
        out.emit(&x.id.report, |r| {
            index_summary(&looked_in(&x.id), r);
            x.id.sources.iter().filter_map(|s| s.source.skipped()).for_each(output::warn);
        });
        return Ok(ExitCode::SUCCESS);
    }
    let pages: Vec<PathBuf> = match args.html.is_some() || args.open {
        true => x.reports.iter().map(|r| report_path(args.html.as_deref(), x.reports.len(), r, &x.vault)).collect(),
        false => Vec::new(),
    };
    // Every page named with --html is checked before any is written. The vault's own copy of a
    // page (--open alone) is the recording's, replaced each time it's identified.
    if args.html.is_some() {
        fsutil::refuse_to_replace(&pages.iter().map(PathBuf::as_path).collect::<Vec<_>>(), args.replace)?;
    }
    // A page written with --html is made to be shared: it names the recording by its file alone.
    let shared = args.html.is_some();
    write_each(&x, &pages, |r, drive, prefs, path| {
        let audio = args.audio.clone().or_else(|| playable_audio(&r.mix.path));
        Ok(report::page(r, drive, audio.as_deref(), path, prefs, shared).into_bytes())
    })?;
    show(&x, &pages, out);
    if args.open {
        for p in &pages {
            if let Err(e) = locallibrary::opener::open_file(p) {
                output::warn(format!("couldn't open {}: {e}", p.display()));
            }
        }
    }
    Ok(ExitCode::SUCCESS)
}

/// `mix export`: the report as data, or a single mix in a plugin's format.
fn export(a: MixExportArgs, vault: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    if a.format.is_some() && a.mixes.len() != 1 {
        bail!("--format goes with a single mix");
    }
    let x = identify(&a.mixes, &a.identify, vault, a.dry_run, ctx)?;
    let Some(format) = &a.format else {
        let data: Vec<PathBuf> =
            x.reports.iter().map(|r| in_folder(&a.output, x.reports.len(), r, "mix.json")).collect();
        fsutil::refuse_to_replace(&data.iter().map(PathBuf::as_path).collect::<Vec<_>>(), a.replace)?;
        write_each(&x, &data, |r, drive, prefs, _| Ok(serde_json::to_vec(&export::build(r, drive, prefs))?))?;
        show(&x, &data, out);
        return Ok(ExitCode::SUCCESS);
    };
    // With a plugin's format, what it writes is what's answered as JSON.
    if !out.json {
        show(&x, &[], out);
    }
    // The plugin reads the report by its id: a dry run's isn't kept.
    let unsaved = a.dry_run.then(|| report::unsaved(&x.vault, &x.reports[0])).transpose()?;
    let mix = match &unsaved {
        Some(report) => report.id.clone(),
        None => report::save(&x.vault, &x.reports[0])?,
    };
    // The files point at the audio on one drive: the one most of its tracks were found on (the
    // first of those), the rest left out as not on it. When some were found, a drive none was found
    // on has none to give.
    let r = &x.reports[0];
    let plays_on = |i: &usize| (r.plays.iter().filter(|p| p.source == *i).count(), std::cmp::Reverse(*i));
    let on_drives = (0..x.id.sources.len()).filter(|i| {
        matches!(x.id.sources[*i].source, MixSource::Drive { .. }) && (plays_on(i).0 > 0 || r.plays.is_empty())
    });
    let Some(drive) = on_drives.max_by_key(plays_on) else {
        bail!("--format writes a playlist of a drive's files: plug the drive in, or give --drive");
    };
    let drive = x.id.sources[drive].device.root().display().to_string();
    let source = ExportSource { drive, mix: Some(mix), ..ExportSource::default() };
    let written =
        crate::export_cmd::Written { output: &a.output, options: &a.options, dry_run: a.dry_run, replace: a.replace };
    crate::export_cmd::plugin_export(format, source, written, Some(&x.vault), out, ctx)
}

/// What identifying found: where it looked, the vault its fingerprints are kept in, and a report
/// for each recording.
struct Identified {
    vault: Vault,
    id: Identifier,
    reports: Vec<MixReport>,
    _temporary: Option<Temporary>,
}

/// The vault of a dry run where there's none: plugins running in it are stopped before it goes,
/// as Windows removes no folder a program is in.
struct Temporary {
    _vault: TemporaryVault,
}

impl Drop for Temporary {
    fn drop(&mut self) {
        if let Ok(plugins) = crate::plugins::host() {
            plugins.shutdown();
        }
    }
}

/// Identifies `mixes` on the drive `a` names, else on every mounted export (with no mixes, only
/// fingerprints their tracks). A `dry_run` makes no vault.
fn identify(
    mixes: &[PathBuf],
    a: &Identify,
    vault: &Option<PathBuf>,
    dry_run: bool,
    ctx: &Ctx<'_>,
) -> Result<Identified> {
    for m in mixes {
        if !m.is_file() {
            not_a_recording(m)?;
            bail!("{} doesn't exist", m.display());
        }
        if !locallibrary::mix::is_mix_file(m) {
            bail!(
                "{} isn't a format mix reads (WAV, AIFF, MP3, M4A, FLAC, or an Audacity .aup3/.aup4 project)",
                m.display()
            );
        }
    }
    if a.cover.is_some() && mixes.len() != 1 {
        bail!("--cover goes with a single mix");
    }
    // Checked before the minutes identifying takes.
    let cover = a.cover.as_deref().map(CoverSource::given).transpose()?;
    let collection = a.collection.then(api::CollectionRef::default);
    let sources =
        api::mix_libraries(a.drive.as_deref(), collection.as_ref()).map_err(|e| match a.drive.as_deref() {
            // `--drive collection` meant rekordbox's.
            Some(d) if d.eq_ignore_ascii_case("collection") && matches!(e, locallibrary::Error::NotFound(_)) => {
                crate::jobs_cmd::usage(format!("{e}. To look in rekordbox's collection: --collection"))
            }
            _ => e.into(),
        })?;
    // Fingerprints are cached in the vault, made here if there's none yet, but for a dry run, whose
    // own goes with it.
    let there = if dry_run { crate::diff_cmd::existing_vault(vault)? } else { Some(crate::open_vault(vault)?) };
    let (vault, temporary) = match there {
        Some(vault) => (vault, None),
        None => {
            let temporary = Vault::temporary()?;
            (temporary.vault.clone(), Some(Temporary { _vault: temporary }))
        }
    };
    let id = Identifier::of(sources, &Cache::in_vault(&vault), &MixPrefs::load(&vault)?, ctx)?;
    let options = Options { tempo_range: a.tempo_range / 100.0 };
    let mut reports = Vec::new();
    for m in mixes {
        let mut r = id.identify(m, &options, ctx).with_context(|| format!("identifying {}", m.display()))?;
        if let Some(c) = &cover {
            r.mix.cover = Some(c.clone());
        }
        reports.push(r);
    }
    Ok(Identified { vault, id, reports, _temporary: temporary })
}

/// Writes each of `paths`, one for each report, with what `content` makes of the report.
fn write_each(
    x: &Identified,
    paths: &[PathBuf],
    content: impl Fn(&MixReport, &Drives<'_>, &ProfilePrefs, &Path) -> Result<Vec<u8>>,
) -> Result<()> {
    let prefs = ProfilePrefs::load(&x.vault)?;
    let shown = crate::plugins::shown_fields(Some(x.vault.clone()));
    let drives: Vec<_> = x.id.drives().into_iter().map(|d| d.map(|d| Drive { fields: Some(&shown), ..d })).collect();
    for (r, path) in x.reports.iter().zip(paths) {
        fsutil::write_atomic(path, &content(r, &drives, &prefs, path)?)?;
    }
    Ok(())
}

/// Each report's tracklist, what came from the cache, and the files `written` (as JSON, the
/// reports).
fn show(x: &Identified, written: &[PathBuf], out: Output) {
    out.emit(&x.reports, |reports| {
        for (i, r) in reports.iter().enumerate() {
            if i > 0 {
                say!();
            }
            tracklist(r);
        }
        if reports.first().is_some_and(|r| r.library.fingerprinted > 0) {
            let fingerprinted = reports[0].library.fingerprinted;
            say!("{}", dim(format!("fingerprinted {fingerprinted} new track(s) on {}", looked_in(&x.id))));
        }
        let heard = x.id.cache.heard.load(std::sync::atomic::Ordering::Relaxed);
        let kept: Vec<String> = [
            x.id.cache.index.then(|| "the library's index".to_string()),
            (heard > 0).then(|| format!("{heard} recording(s) heard before")),
        ]
        .into_iter()
        .flatten()
        .collect();
        if !kept.is_empty() {
            say!("{}", dim(format!("from the cache: {}", kept.join(", "))));
        }
        for p in written {
            let what = if p.extension().is_some_and(|e| e == "json") { "data" } else { "report" };
            output::ok(format!("{what}: {}", p.display()));
        }
    });
}

/// `Campfire (CAMPFIRE), KEYCHAIN`: where the tracks were looked for.
fn looked_in(id: &Identifier) -> String {
    id.sources.iter().map(|s| s.source.label()).collect::<Vec<_>>().join(", ")
}

/// Refuses a recording that's missing when it names an export or a drive instead: it was meant
/// for `--drive`.
fn not_a_recording(m: &Path) -> Result<()> {
    let word = m.to_string_lossy();
    if m.exists() || api::resolve_known_drive(&word).is_err() {
        return Ok(());
    }
    let flag = locallibrary::command_line::word(&word);
    Err(crate::jobs_cmd::usage(format!("{word} isn't a recording. To look only in it: --drive {flag}")))
}

fn index_summary(drive: &str, r: &IndexReport) {
    output::ok(format!("{drive}: {} of {} tracks fingerprinted ({} new)", r.indexed, r.tracks, r.fingerprinted));
    if !r.missing.is_empty() {
        output::warn(format!("{} track(s) have no audio file on the drive", r.missing.len()));
    }
    if !r.long.is_empty() {
        let minutes = LONGEST_TRACK_SECS / 60;
        say!(
            "{}",
            dim(format!("{} track(s) over {minutes} minutes left out: recorded sets, not tracks", r.long.len()))
        );
    }
    for f in r.failed.iter().take(5) {
        output::warn(format!("couldn't read {}: {}", f.track.name, f.error));
    }
}

fn truncate(s: &str, n: usize) -> String {
    crate::output::fit(s, n).trim_end().to_string()
}

fn tracklist(r: &MixReport) {
    let mut head = format!("{}", console::style(&r.mix.title).bold());
    if let Some(a) = &r.mix.artist {
        head.push_str(&format!(" by {a}"));
    }
    say!("{head}");
    let mut facts = vec![clock(r.mix.duration_secs), r.tracks_from()];
    facts.push(format!("{:.0}% identified", r.coverage * 100.0));
    if let Some(rec) = &r.mix.recorder {
        facts.push(format!("recorded on {rec}"));
    }
    say!("{}", dim(facts.join(" · ")));
    for skipped in r.sources.iter().filter_map(|s| s.skipped()) {
        say!("{}", dim(skipped));
    }
    say!();

    enum Row<'a> {
        Play(usize, &'a Play),
        Gap(f64, f64),
    }
    let mut rows: Vec<(f64, Row)> = r.plays.iter().enumerate().map(|(i, p)| (p.start, Row::Play(i, p))).collect();
    rows.extend(r.unidentified.iter().map(|g| (g.start, Row::Gap(g.start, g.end))));
    rows.sort_by(|a, b| a.0.total_cmp(&b.0));
    for (_, row) in rows {
        match row {
            Row::Play(i, p) => {
                let key = match (&p.key, &p.played_key) {
                    (Some(k), Some(played)) if k != played => format!("{k}→{played}"),
                    (_, Some(played)) => played.clone(),
                    _ => p.track.key.clone(),
                };
                let bpm = p.played_bpm.map(|b| format!("{b:.1}")).unwrap_or_default();
                let speed = format!("{:+.1}%", (p.tempo - 1.0) * 100.0);
                let lock = match p.key_lock {
                    Some(true) => "key lock",
                    Some(false) => "pitched",
                    None => "",
                };
                say!(
                    "{:>3}  {:>8}  {:<48}  {:<7}  {:>6}  {:>6}  {:<8}  {}",
                    i + 1,
                    clock(p.start),
                    truncate(&p.track.display_name(), 48),
                    key,
                    bpm,
                    speed,
                    lock,
                    dim(played(p))
                );
                let mut seen = rustc_hash::FxHashSet::default();
                for a in p.alternates.iter().filter(|a| seen.insert(a.name.clone())) {
                    let note = if a.name == p.track.display_name() {
                        format!("duplicate file: {}", a.file_path)
                    } else if a.same_audio {
                        format!("same audio as {}", a.name)
                    } else {
                        format!("shares material with {}", a.name)
                    };
                    say!("{:>15}{}", "", dim(note));
                }
            }
            Row::Gap(s, e) => {
                say!("{:>3}  {:>8}  {}", dim("?"), clock(s), dim(format!("not in the library ({})", clock(e - s))));
            }
        }
    }
}

/// The dimmed end of a play's row: the stretch of the track played, the speeds a ridden pitch
/// fader went between (as the HTML report gives them), and that the match is tentative when it is
/// (as the HTML report and the TUI say).
fn played(p: &Play) -> String {
    let mut parts =
        vec![format!("{}–{} of {}", clock(p.track_start), clock(p.track_end), clock(p.track.duration_secs as f64))];
    if p.speed_range.is_some() {
        parts.push(format!("ridden {}", p.speed()));
    }
    if p.is_tentative() {
        parts.push(format!("tentative ({:.0}%)", p.confidence * 100.0));
    }
    parts.join(" · ")
}

/// Where a report goes: `--html` as given (a directory when there are several mixes), or the
/// vault's reports folder for `--open` on its own.
fn report_path(html: Option<&Path>, count: usize, r: &MixReport, vault: &Vault) -> PathBuf {
    match html {
        Some(p) => in_folder(p, count, r, "html"),
        None => report::report_file(vault, r, "html"),
    }
}

/// `target` as given, or `<id>.<ext>` inside it (see [`report::id`]) when it's a folder (one there,
/// or one to make, named with a separator at the end) or there are several mixes.
fn in_folder(target: &Path, count: usize, r: &MixReport, ext: &str) -> PathBuf {
    if target.is_dir() || count > 1 || target.as_os_str().to_string_lossy().ends_with(std::path::is_separator) {
        target.join(format!("{}.{ext}", report::id(r)))
    } else {
        target.to_path_buf()
    }
}

#[cfg(test)]
mod tests;
