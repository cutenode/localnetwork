//! `locallibrary doctor`: a drive's health report, and removing orphaned files.

use std::process::ExitCode;

use anyhow::Result;
use clap::{Args, ValueEnum};
use console::style;
use locallibrary::api;
use locallibrary::command_line::locallibrary;
use locallibrary::doctor::{
    BrokenTrack, DoctorOptions, DoctorReport, DuplicateGroup, DuplicateReason, OrphanPlan, Problem, Section,
};
use locallibrary::format::Verdict;
use locallibrary::paths::FileClass;
use locallibrary::printable::printable;
use locallibrary::progress::Ctx;
use locallibrary::sound::{AnalysisReport, KeyOutcome, LoudnessProblem, Plausible, TempoFinding, TempoRelation};

use crate::each_drive::{self, Reads};
use crate::output::{self, Outcome, Output, bytes, cap, dim, heading, heading_styled, ok, warn};
use crate::plugins;

#[derive(Args)]
#[command(after_long_help = "Examples:
  locallibrary doctor
  locallibrary doctor Home --only duplicates,unfiled --hash-audio
  locallibrary doctor Home --only duplicates --by-sound   also a FLAC and an MP3 of one recording
  locallibrary doctor Home --only analysis   tempos and keys to recheck, tracks too loud or clipped
  locallibrary doctor Home --fix-orphans --dry-run    what deleting the orphaned files would remove
  locallibrary doctor Home --fix-tempo --dry-run    which beat grids would be doubled or halved
  locallibrary doctor USB --fix-analysis    analysis where an XDJ-RX3 looks for it")]
pub struct DoctorArgs {
    #[arg(help = crate::DEFAULT_EXPORT_OR_DRIVE_HELP)]
    drive: Option<String>,
    /// Also find duplicates by audio content (reads the audio files whose size matches another's)
    #[arg(long)]
    hash_audio: bool,
    /// Also find the same recording in other files and encodings by its sound (decodes every
    /// track the first time; the vault keeps the fingerprints)
    #[arg(long)]
    by_sound: bool,
    /// Also open every audio file and decode its end, to find files cut short by an interrupted
    /// copy (reads a little of every file: slow on a big drive)
    #[arg(long)]
    audio: bool,
    /// Also analyse every track's audio for its tempo, key and loudness (with the sound plugin, or
    /// the analyzer chosen for each), and list stored tempos and keys the analysis disagrees with
    /// and tracks too loud, clipped or far from the library's level (decodes every track the first
    /// time; the vault keeps the results)
    #[arg(long)]
    analyze: bool,
    /// Only these sections (repeatable, or comma-separated)
    #[arg(long, value_enum, value_delimiter = ',')]
    only: Vec<SectionArg>,
    /// Delete audio, analysis and artwork files no track in either database uses (kept in an undo copy first;
    /// given no drive, on the only mounted one or the newest of the one export plugged in)
    #[arg(long)]
    fix_orphans: bool,
    /// Double the beat grid and BPM of each track the analysis hears at twice its stored tempo,
    /// and halve them where it hears half (runs the analysis first, as --analyze does; keeps an
    /// undo copy first, so `locallibrary undo` takes it back)
    #[arg(long, conflicts_with = "fix_orphans")]
    fix_tempo: bool,
    /// Move each track's analysis files to rekordbox's folder for its audio file, where players
    /// that read only export.pdb (an XDJ-RX3) look, and point both databases at them there. Only
    /// the drive changes: no collection is needed, and history players wrote stays (keeps an
    /// undo copy first, so `locallibrary undo` takes it back)
    #[arg(long, conflicts_with_all = ["fix_orphans", "fix_tempo"])]
    fix_analysis: bool,
    /// With --fix-orphans, --fix-tempo or --fix-analysis: show what would change, change nothing
    #[arg(long)]
    dry_run: bool,
    /// List every duplicate group, missing file and orphan (not just the first of each)
    #[arg(long)]
    all: bool,
}

#[derive(Clone, Copy, ValueEnum)]
enum SectionArg {
    /// The same recording more than once
    Duplicates,
    /// Missing audio, analysis or artwork, and audio of the wrong size
    Missing,
    /// Files nothing references
    Orphans,
    /// Tracks in no playlist
    Unfiled,
    /// export.pdb and OneLibrary disagreeing
    Drift,
    /// Files of 4 GB or more (too big for FAT32)
    LargeFiles,
    /// How players get on with the drive's file system
    Compatibility,
    /// What plugins' checks find
    Checks,
    /// Audio files cut short or that don't decode (only when named, or with --audio)
    Audio,
    /// Tempos, keys and levels by an analysis of the audio (only when named, or with --analyze)
    Analysis,
}

impl From<SectionArg> for Section {
    fn from(s: SectionArg) -> Self {
        match s {
            SectionArg::Duplicates => Section::Duplicates,
            SectionArg::Missing => Section::Missing,
            SectionArg::Orphans => Section::Orphans,
            SectionArg::Unfiled => Section::Unfiled,
            SectionArg::Drift => Section::Drift,
            SectionArg::LargeFiles => Section::LargeFiles,
            SectionArg::Compatibility => Section::Compatibility,
            SectionArg::Checks => Section::Checks,
            SectionArg::Audio => Section::Audio,
            SectionArg::Analysis => Section::Analysis,
        }
    }
}

pub fn run(args: DoctorArgs, vault: &Option<std::path::PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    crate::output::show_all(args.all);
    if args.fix_orphans {
        let drive = crate::jobs_cmd::drive_or_default(args.drive, vault, "clean up")?;
        return fix_orphans(drive, args.dry_run, out, ctx);
    }
    if args.fix_tempo {
        let drive = crate::jobs_cmd::drive_or_default(args.drive, vault, "fix tempos on")?;
        return fix_tempo(drive, vault, args.dry_run, out, ctx);
    }
    if args.fix_analysis {
        let drive = crate::jobs_cmd::drive_or_default(args.drive, vault, "move analysis on")?;
        let plan = api::doctor_analysis_plan(&drive, ctx)?;
        return crate::edit_cmd::confirm_and_apply(&drive, plan, args.dry_run, out, ctx);
    }
    let only = args.only.into_iter().map(Into::into).collect();
    let options = DoctorOptions {
        hash_audio: args.hash_audio,
        by_sound: args.by_sound,
        only,
        audio: args.audio,
        analyze: args.analyze,
        ..Default::default()
    };
    // Its analysis keeps what the analyzers work out in the vault.
    let vault = options.wants(Section::Analysis).then(|| crate::open_vault(vault)).transpose()?;
    let reads = each_drive::read(args.drive, |drive| {
        plugins::roles::doctor(&api::DoctorRequest { drive, options: options.clone() }, vault.as_ref(), ctx)
    })?;
    out.page();
    let each = match reads {
        Reads::One(report) => return Ok(out.report(&report, Outcome::checked(report.has_problems()), render)),
        Reads::Each(each) => each,
    };
    let problems = each.iter().filter_map(|r| r.result.as_ref()).any(DoctorReport::has_problems);
    let checked = Reads::Each(each.into_iter().map(|r| r.map(Checked::of)).collect());
    Ok(match checked.emit(out, |c| render(&c.report)) {
        Outcome::Applied if problems => Outcome::Problems,
        outcome => outcome,
    }
    .exit())
}

/// A drive's report with what its check came to, as `--json` prints each of several drives'.
#[derive(serde::Serialize)]
struct Checked {
    #[serde(flatten)]
    report: DoctorReport,
    outcome: &'static str,
}

impl Checked {
    fn of(report: DoctorReport) -> Checked {
        Checked { outcome: Outcome::checked(report.has_problems()).name(), report }
    }
}

fn fix_orphans(drive: String, dry_run: bool, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let req = api::DriveRef { drive };
    let plan = api::doctor_orphans_plan(&req, ctx)?;
    if plan.noop {
        return Ok(out.nothing(&plan, "no orphaned files"));
    }
    if !out.json {
        orphan_plan(&plan);
        crate::output::clones(&plan);
    }
    if let Some(o) = out.decide(dry_run, "Delete them?") {
        return Ok(out.not_applied(&plan, o));
    }
    let report = plan.apply(None, ctx)?;
    Ok(out.applied(&plan, &report, Outcome::Applied, || {
        ok(format!("deleted {} file(s), {}", report.files_deleted, bytes(report.freed_bytes)));
        if let Some(b) = &report.undo_copy {
            crate::output::hint(format!("undo with: {} (undo copy {b})", locallibrary(&["undo", &req.drive])));
        }
    }))
}

fn fix_tempo(
    drive: String,
    vault: &Option<std::path::PathBuf>,
    dry_run: bool,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let vault = crate::open_vault(vault)?;
    let options = DoctorOptions { only: vec![Section::Analysis], analyze: true, ..Default::default() };
    let report = plugins::roles::doctor(&api::DoctorRequest { drive: drive.clone(), options }, Some(&vault), ctx)?;
    let findings = report.analysis.map(|a| a.tempo).unwrap_or_default();
    crate::edit_cmd::confirm_and_apply(&drive, api::doctor_tempo_plan(&drive, &findings, ctx)?, dry_run, out, ctx)
}

pub(crate) fn class_name(c: FileClass) -> &'static str {
    match c {
        FileClass::Audio => "audio",
        FileClass::Analysis => "analysis",
        FileClass::Artwork => "artwork",
        _ => "file",
    }
}

fn orphan_plan(p: &OrphanPlan) {
    say!("{}: delete {} file(s) no track uses, {}", style(&p.drive).bold(), p.files.len(), bytes(p.bytes));
    for f in p.files.iter().take(20) {
        say!("    - {:<9}{}  {}", class_name(f.class), f.path, dim(bytes(f.size)));
    }
    if p.files.len() > 20 {
        say!("    {}", dim(format!("... and {} more", p.files.len() - 20)));
    }
    crate::output::hint_at("  ", "the drive keeps an undo copy of them first; `locallibrary undo` brings them back");
    for w in &p.warnings {
        warn(w);
    }
}

/// Up to `max` lines, then "... and N more".
fn capped<T>(items: &[T], max: usize, line: impl Fn(&T) -> String) {
    let max = crate::output::cap(max);
    for i in items.iter().take(max) {
        say!("    {}", line(i));
    }
    if items.len() > max {
        say!("    {}", dim(format!("... and {} more", items.len() - max)));
    }
}

pub(crate) fn reason(r: DuplicateReason) -> &'static str {
    match r {
        DuplicateReason::SameFile => "same file",
        DuplicateReason::SameAudio => "same audio",
        DuplicateReason::SameRecording => "same recording, by sound",
        DuplicateReason::SyncManagerCopy => "Sync Manager copy",
        DuplicateReason::SameMetadata => "same artist, title and length",
    }
}

fn duplicates(groups: &[DuplicateGroup], root: &str) {
    if groups.is_empty() {
        ok("no duplicates");
        return;
    }
    heading(&format!("Duplicates ({} group(s))", groups.len()));
    for g in groups.iter().take(cap(25)) {
        let reasons: Vec<&str> = g.reasons.iter().map(|r| reason(*r)).collect();
        say!("  {}  {}", g.tracks[0].track.name, dim(format!("({})", reasons.join(", "))));
        for t in &g.tracks {
            let keep = t.track.id == g.keep;
            let mark = if keep { style("keep").green().to_string() } else { "    ".into() };
            let added = if t.date_added.is_empty() { String::new() } else { format!(", added {}", t.date_added) };
            let audio = match t.lossless {
                true => format!("lossless {} Hz {}-bit", t.sample_rate, t.bit_depth),
                false => format!("{} kbps", t.bitrate),
            };
            let why = if keep { format!("  ({})", g.keep_reason) } else { String::new() };
            say!(
                "    {mark} {:>6}  {audio}, {} cue(s), {} playlist(s), {}{added}, played {}  {}{}",
                format!("#{}", t.track.id),
                t.cues,
                t.playlists,
                bytes(t.file_size),
                t.play_count,
                dim(&t.track.file_path),
                dim(why)
            );
        }
    }
    if groups.len() > cap(25) {
        say!("  {}", dim(format!("... and {} more groups (--all lists them all)", groups.len() - 25)));
    }
    crate::output::hint_at(
        "  ",
        format!("`{}` replaces each with the copy marked keep", locallibrary(&["track", "dedupe", root])),
    );
}

pub(crate) fn problem(p: Problem) -> &'static str {
    match p {
        Problem::MissingAudio => "no audio file",
        Problem::UnsafePath => "unsafe path",
        Problem::Truncated => "cut short",
        Problem::MissingAnalysis => "no analysis",
        Problem::MissingArtwork => "no artwork",
        Problem::AnalysisElsewhere => "analysis elsewhere",
        Problem::NotAnalysed => "not analysed",
        _ => "broken",
    }
}

/// `root` is where the drive is mounted, which the commands named give: two drives can have one
/// name.
fn missing(list: &[BrokenTrack], root: &str) {
    if list.is_empty() {
        ok("every track's audio, analysis and artwork is there");
        return;
    }
    heading(&format!("Missing or broken ({})", list.len()));
    capped(list, 25, |b| {
        let detail = b.detail.as_ref().map(|d| format!(" ({d})")).unwrap_or_default();
        let db = if b.database == "onelibrary" { " [OneLibrary]" } else { "" };
        format!("{:<14} {}{db}  {}", problem(b.problem), b.track.name, dim(format!("{}{detail}", b.path)))
    });
    if list.iter().any(|b| b.problem == Problem::MissingAudio) {
        crate::output::hint_at(
            "  ",
            format!(
                "`{} --look-in DIR` finds moved files, and copies in DIR",
                locallibrary(&["track", "relocate", root])
            ),
        );
    }
    if list.iter().any(|b| b.problem == Problem::NotAnalysed) {
        crate::output::hint_at(
            "  ",
            "players show no waveform for those until rekordbox analyses them and they're exported again (pull the \
             drive first: an export replaces its history)",
        );
        let collect = locallibrary(&["playlist", "fill", root, "Not analysed", "--filter=-has:analysis"]);
        crate::output::hint_at("  ", format!("`{collect}` collects them in a playlist, to find them on the player"));
    }
    if list.iter().any(|b| b.problem == Problem::AnalysisElsewhere) {
        crate::output::hint_at(
            "  ",
            format!(
                "`{}` moves analysis where rekordbox puts it, which is where an XDJ-RX3 looks",
                locallibrary(&["doctor", root, "--fix-analysis"])
            ),
        );
    }
    if list.iter().any(|b| b.problem == Problem::MissingArtwork) {
        crate::output::hint_at(
            "  ",
            format!("`{}` fills in artwork from the files' tags or cover.jpg", locallibrary(&["art", "auto", root])),
        );
        if plugins::host().is_ok_and(|p| !p.providers(Some(loclib_plugin::ProviderKind::Artwork)).is_empty()) {
            crate::output::hint_at("  ", format!("`{}` finds covers online", locallibrary(&["art", "fetch", root])));
        }
    }
}

pub fn render(r: &DoctorReport) {
    heading_styled(format!("{} {}", printable(&r.drive), dim(printable(&r.root.display().to_string()))));
    say!("  {} tracks", r.tracks);
    // The commands named give the drive by where it's mounted: two drives can have one name.
    let root = r.root.to_string_lossy();
    if let Some(groups) = &r.duplicates {
        duplicates(groups, &root);
    }
    if let Some(list) = &r.missing {
        missing(list, &root);
    }
    if let Some(orphans) = &r.orphans {
        if orphans.is_empty() {
            ok("no orphaned files");
        } else {
            let total: u64 = orphans.iter().map(|o| o.size).sum();
            heading(&format!("Orphaned files ({}, {})", orphans.len(), bytes(total)));
            capped(orphans, 15, |o| format!("{:<9}{}  {}", class_name(o.class), o.path, dim(bytes(o.size))));
            crate::output::hint_at(
                "  ",
                format!("nothing uses them; delete them with: `{}`", locallibrary(&["doctor", &root, "--fix-orphans"])),
            );
        }
    }
    if let Some(unfiled) = &r.unfiled {
        if unfiled.is_empty() {
            ok("every track is in a playlist");
        } else {
            heading(&format!("In no playlist ({})", unfiled.len()));
            capped(unfiled, 10, |t| t.name.clone());
            crate::output::hint_at(
                "  ",
                format!(
                    "`{}` collects them in a playlist, so players can find them",
                    locallibrary(&["playlist", "unfiled", &root])
                ),
            );
        }
    }
    if let Some(drift) = &r.drift {
        match (&drift.error, drift.is_empty()) {
            (Some(e), _) => warn(format!("OneLibrary can't be read: {e}")),
            (None, true) => ok("export.pdb and OneLibrary agree"),
            (None, false) => {
                heading("export.pdb and OneLibrary differ");
                say!(
                    "    {} track(s) only in export.pdb, {} only in OneLibrary, {} with different details, {} playlist(s)",
                    drift.only_in_device_library.len(),
                    drift.only_in_onelibrary.len(),
                    drift.changed_tracks.len(),
                    drift.playlists.len()
                );
                let rebuild = |to: &str| locallibrary(&["convert", "--to", to, "--replace", &root]);
                crate::output::hint_at(
                    "    ",
                    format!(
                        "see `{}`; `{}` rebuilds OneLibrary from export.pdb, or `{}` rebuilds export.pdb from OneLibrary",
                        locallibrary(&["drive", "info", &root]),
                        rebuild("onelibrary"),
                        rebuild("device-library")
                    ),
                );
            }
        }
    }
    if let Some(large) = &r.large_files {
        if large.is_empty() {
            ok("no files of 4 GB or more");
        } else {
            heading(&format!("Files FAT32 can't hold ({})", large.len()));
            capped(large, 10, |f| format!("{}  {}", f.path, dim(bytes(f.size))));
        }
    }
    if let Some(audio) = &r.audio {
        if audio.problems.is_empty() {
            ok(format!("all {} audio file(s) open and decode to the end", audio.checked));
        } else {
            heading(&format!("Audio files with problems ({} of {})", audio.problems.len(), audio.checked));
            capped(&audio.problems, 15, |f| {
                format!("{}  {}", f.track.name, dim(format!("{}  {}", f.problem, f.track.file_path)))
            });
        }
    }
    if let Some(a) = &r.analysis {
        analysis(a, &root);
    }
    if let Some(c) = &r.compatibility {
        let fs = r.file_system.clone().unwrap_or_else(|| "file system".into());
        let line = format!("{fs}: {}", c.summary);
        match c.verdict {
            Verdict::AllPlayers => ok(line),
            Verdict::SomePlayers | Verdict::Unknown => warn(line),
            Verdict::NoPlayers => say!("{} {line}", style("✗").red().bold()),
        }
        for n in &c.notes {
            say!("    {}", dim(n));
        }
    }
    if let Some(checks) = r.checks.as_ref().filter(|c| !c.is_empty()) {
        heading(&format!("Plugins' checks ({})", checks.len()));
        checks.iter().for_each(crate::check_cmd::item);
    }
    for w in &r.warnings {
        output::warn(w);
    }
}

fn tempo_relation(r: TempoRelation) -> &'static str {
    match r {
        TempoRelation::Half => "half",
        TempoRelation::Double => "double",
        TempoRelation::TwoThirds => "2/3",
        TempoRelation::ThreeHalves => "3/2",
        _ => "different",
    }
}

fn key_relation(r: KeyOutcome) -> &'static str {
    match r {
        KeyOutcome::Fifth => "a fifth away",
        KeyOutcome::Relative => "relative",
        KeyOutcome::Parallel => "parallel",
        _ => "unrelated",
    }
}

fn analysis(a: &AnalysisReport, root: &str) {
    let fresh = if a.decoded > 0 { format!(", {} just now", a.decoded) } else { String::new() };
    heading(&format!("Analysis ({} track(s) analysed{fresh})", a.analyzed));
    if a.tempo.is_empty() {
        ok("every stored tempo agrees with the analysis");
    } else {
        say!("  Tempo ({}): stored, then heard", a.tempo.len());
        capped(&a.tempo, 15, |f| {
            let likelier = match f.likelier {
                Some(Plausible::Stored) => ", the library's tempos favour the stored one",
                Some(Plausible::Estimate) => ", the library's tempos favour the analysis",
                None => "",
            };
            format!(
                "{}  {}",
                f.track.name,
                dim(format!("{:.2} vs {:.0} BPM ({}{likelier})", f.stored, f.estimate, tempo_relation(f.relation)))
            )
        });
        let fixable = |f: &&TempoFinding| f.likelier != Some(Plausible::Stored);
        if a.tempo.iter().filter(fixable).any(|f| matches!(f.relation, TempoRelation::Half | TempoRelation::Double)) {
            crate::output::hint_at(
                "    ",
                format!(
                    "`{}` doubles or halves the beat grids of those half or double",
                    locallibrary(&["doctor", root, "--fix-tempo"])
                ),
            );
        }
    }
    if a.key.is_empty() {
        ok("every stored key agrees with the analysis");
    } else {
        say!("  Key ({}): stored, then heard", a.key.len());
        capped(&a.key, 15, |f| {
            format!(
                "{}  {}",
                f.track.name,
                dim(format!("{} vs {} ({})", f.stored, f.estimate, key_relation(f.relation)))
            )
        });
    }
    if a.loudness.is_empty() {
        ok("no track is over 0 dBTP, clipped or far from the library's level");
    } else {
        let median = a.median_lufs.map(|m| format!(", the library's median is {m:.1} LUFS")).unwrap_or_default();
        say!("  Level ({}{median})", a.loudness.len());
        capped(&a.loudness, 15, |f| {
            let lufs = f.integrated_lufs.map_or("silent".into(), |l| format!("{l:.1} LUFS"));
            let problems: Vec<&str> = f
                .problems
                .iter()
                .map(|p| match p {
                    LoudnessProblem::OverZero => "over 0 dBTP",
                    LoudnessProblem::Clipped => "clipped",
                    LoudnessProblem::FarFromMedian => "far from the rest",
                })
                .collect();
            format!(
                "{}  {}",
                f.track.name,
                dim(format!(
                    "{} ({lufs}, {:+.1} dBTP, {} clipped run(s))",
                    problems.join(", "),
                    f.true_peak_dbtp,
                    f.clipped_runs
                ))
            )
        });
    }
    if let Some(f) = a.failed.first() {
        warn(format!("{} track(s) couldn't be analysed (e.g. {}: {})", a.failed.len(), f.track.name, f.error));
    }
}
