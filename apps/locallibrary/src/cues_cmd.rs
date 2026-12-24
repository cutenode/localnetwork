//! `locallibrary cues`: list and edit a track's hot cues, memory cues and loops.

use std::io::{BufRead, IsTerminal, Write};
use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::{Result, bail};
use clap::{Args, Subcommand};
use console::style;
use locallibrary::api::{self, CueOp, EditCues, ListCues, TrackSelector};
use locallibrary::cue_edit::{
    AutoCues, CueInfo, CuePlan, CuePosition, CueRef, CueReport, CueStyle, HotCue, SetCue, TrackCues, UpdateCue, clock,
};
use locallibrary::progress::Ctx;

use crate::SelectArgs;
use crate::output::{Outcome, Output, dim, heading, ok, warn};

json_output! {
    "cues" => Vec<TrackCues>,
    "cues list" => Vec<TrackCues>,
    "cues auto" => Edited,
    "cues color" => Edited,
    "cues copy" => Edited,
    "cues rename" => Edited,
    "cues rm" => Edited,
    "cues set" => Edited,
}

/// What a cue edit prints with `--json`.
#[cfg(test)]
type Edited = crate::output::Envelope<locallibrary::op::Planned<CuePlan>, CueReport>;

#[derive(Args)]
#[command(args_conflicts_with_subcommands = true, subcommand_negates_reqs = true)]
pub struct CuesArgs {
    #[command(subcommand)]
    command: Option<CuesCommand>,
    /// Drive whose track's cues to list (`cues list`)
    drive: Option<String>,
    #[command(flatten)]
    track: TrackArgs,
}

#[derive(Subcommand)]
enum CuesCommand {
    /// A track's cues
    List {
        #[arg(help = crate::ONE_LIBRARY_HELP)]
        drive: Option<String>,
        #[command(flatten)]
        track: TrackArgs,
    },
    /// Add a hot cue or memory cue, or move the hot cue in that slot (it keeps its name and colour)
    #[command(
        after_help = "Examples:\n  locallibrary cues set Home --track 12 --hot B --at 1:02.5 --loop 8 --name Drop --color red\n  \
locallibrary cues set Home --track 12 --memory --beat 129"
    )]
    Set {
        #[arg(help = ONE_EDIT_HELP)]
        drive: Option<String>,
        #[command(flatten)]
        track: TrackArgs,
        #[command(flatten)]
        slot: Slot,
        #[command(flatten)]
        position: Position,
        /// Move --at to the nearest beat of the grid
        #[arg(long)]
        snap: bool,
        /// Make it a loop this many beats long (8, 4, 0.5...)
        #[arg(long = "loop", value_name = "BEATS")]
        loop_beats: Option<f64>,
        /// The cue's name (players show it with the cue)
        #[arg(long)]
        name: Option<String>,
        /// A name (red, orange, yellow, green, aqua, blue, purple, pink...), #rrggbb, or none
        #[arg(long = "color", alias = "colour")]
        colour: Option<String>,
        /// Show the plan without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Rename a cue ("" clears the name)
    Rename {
        #[arg(help = EDIT_HELP)]
        drive: String,
        #[command(flatten)]
        track: TrackArgs,
        #[command(flatten)]
        which: Which,
        name: String,
        /// Show the plan without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Recolour cues: a name (red, aqua, violet...), #rrggbb, or none
    #[command(name = "color", alias = "colour")]
    Colour {
        #[arg(help = EDIT_HELP)]
        drive: String,
        #[command(flatten)]
        track: TrackArgs,
        #[command(flatten)]
        which: Which,
        #[arg(value_name = "COLOR")]
        colour: String,
        /// Show the plan without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Delete cues
    Rm {
        #[arg(help = ONE_EDIT_HELP)]
        drive: Option<String>,
        #[command(flatten)]
        track: TrackArgs,
        #[command(flatten)]
        which: Which,
        /// Show the plan without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Place cues from each track's beat grid and phrases, in a style you pick (asked when not given)
    #[command(
        long_about = "Place cues from each track's beat grid and phrases, in a style you pick (asked when not given).\n\n\
Styles:\n  \
rekordbox     hot cues A-H where each phrase starts, named after it\n  \
intro-chorus  A (green) on the intro, H/G/F (pink) on the first three choruses\n  \
first-cue     a memory cue on the first downbeat only\n\n\
Every style puts a memory cue named 1.1Bars on the first downbeat, as rekordbox does, unless a memory\n\
cue sits within a bar of it already. Hot cues already in a slot the style uses are kept unless --overwrite.\n\
Memory cues are never replaced.\n\n\
Examples:\n  locallibrary cues auto Home --playlist \"New\" --style rekordbox\n  \
locallibrary cues auto Home --track 12",
        after_help = crate::FILTER_HELP
    )]
    Auto {
        #[arg(help = ONE_EDIT_HELP)]
        drive: Option<String>,
        #[command(flatten)]
        select: SelectArgs,
        /// rekordbox, intro-chorus or first-cue (asked when not given)
        #[arg(long, value_parser = |s: &str| s.parse::<CueStyle>())]
        style: Option<CueStyle>,
        /// Replace hot cues already in the slots the style uses
        #[arg(long)]
        overwrite: bool,
        /// Show the plan without changing anything
        #[arg(long)]
        dry_run: bool,
    },
    /// Replace tracks' cues with a copy of another track's (e.g. onto a duplicate)
    Copy {
        #[arg(help = ONE_EDIT_HELP)]
        drive: Option<String>,
        /// Track to copy from
        #[arg(long, value_name = "ID")]
        from: u32,
        /// Track(s) to copy onto
        #[arg(long, value_name = "ID", required = true)]
        to: Vec<u32>,
        /// Show the plan without changing anything
        #[arg(long)]
        dry_run: bool,
    },
}

#[derive(Args, Clone)]
struct TrackArgs {
    /// Track id
    #[arg(long = "track", value_name = "ID")]
    tracks: Vec<u32>,
    /// Track matching "artist - title" or path
    #[arg(long)]
    query: Option<String>,
}

impl TrackArgs {
    /// The track given: none is a usage error naming the flags.
    fn selector(&self) -> Result<TrackSelector> {
        if self.tracks.is_empty() && self.query.is_none() {
            return Err(crate::jobs_cmd::usage("say which track: --track ID or --query"));
        }
        Ok(TrackSelector { ids: self.tracks.clone(), query: self.query.clone(), ..Default::default() })
    }
}

#[derive(Args)]
#[group(required = true, multiple = false)]
struct Slot {
    /// Hot cue A-H
    #[arg(long, value_name = "A-H")]
    hot: Option<HotCue>,
    /// A memory cue
    #[arg(long)]
    memory: bool,
}

#[derive(Args)]
#[group(required = true, multiple = false)]
struct Position {
    /// Time: 62.5, 1:02.5 or 1:02:03.5
    #[arg(long, value_name = "TIME", value_parser = parse_time)]
    at: Option<u32>,
    /// Beat of the track's beat grid, counting from 1
    #[arg(long, value_name = "N")]
    beat: Option<u32>,
}

impl Slot {
    fn get(&self) -> Option<HotCue> {
        if self.memory { None } else { self.hot }
    }
}

impl Position {
    fn get(&self) -> CuePosition {
        match self.at {
            Some(ms) => CuePosition::Ms(ms),
            None => CuePosition::Beat(self.beat.expect("clap requires --at or --beat")),
        }
    }
}

/// Which cues: a hot cue, the memory cue at a position, or all of them.
#[derive(Args)]
#[group(required = true, multiple = false)]
struct Which {
    /// Hot cue A-H
    #[arg(long, value_name = "A-H")]
    hot: Option<HotCue>,
    /// The memory cue at this time (within 0.1 s)
    #[arg(long, value_name = "TIME", value_parser = parse_time)]
    memory_at: Option<u32>,
    /// The memory cue on this beat
    #[arg(long, value_name = "N")]
    memory_beat: Option<u32>,
    /// Every cue
    #[arg(long)]
    all: bool,
}

impl Which {
    fn get(&self) -> CueRef {
        match (self.hot, self.memory_at, self.memory_beat) {
            (Some(h), _, _) => CueRef::Hot(h),
            (_, Some(ms), _) => CueRef::Memory(CuePosition::Ms(ms)),
            (_, _, Some(b)) => CueRef::Memory(CuePosition::Beat(b)),
            _ => {
                debug_assert!(self.all, "clap requires one");
                CueRef::All
            }
        }
    }
}

/// `62.5`, `1:02.5`, `1:02:03.5` -> milliseconds.
fn parse_time(s: &str) -> std::result::Result<u32, String> {
    let bad = || format!("not a time: {s:?} (like 62.5, 1:02.5 or 1:02:03.5)");
    let parts: Vec<&str> = s.trim().split(':').collect();
    if parts.len() > 3 || parts.iter().any(|p| p.is_empty()) {
        return Err(bad());
    }
    let (whole, last) = parts.split_at(parts.len() - 1);
    let secs: f64 = last[0].parse().map_err(|_| bad())?;
    if !secs.is_finite() || secs < 0.0 || (!whole.is_empty() && secs >= 60.0) {
        return Err(bad());
    }
    let mut minutes = 0u64;
    for p in whole {
        let n: u64 = p.parse().map_err(|_| bad())?;
        minutes = minutes * 60 + n;
    }
    let ms = minutes as f64 * 60_000.0 + (secs * 1000.0).round();
    if ms > f64::from(u32::MAX) {
        return Err(bad());
    }
    Ok(ms as u32)
}

pub fn run(args: CuesArgs, vault_path: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let command = match args.command {
        Some(c) => c,
        None => {
            if args.drive.is_none() && args.track.selector().is_err() {
                return Err(crate::jobs_cmd::usage(
                    "give an export or drive and an track: locallibrary cues <export> --track ID",
                ));
            }
            CuesCommand::List { drive: args.drive, track: args.track }
        }
    };
    let pick = |drive| crate::jobs_cmd::drive_or_default(drive, vault_path, "edit cues on");
    let (req, dry_run) = match command {
        CuesCommand::List { drive, track } => {
            let list = api::cues_list(&ListCues { library: pick(drive)?.into(), tracks: track.selector()? })?;
            out.emit(&list, |l| render_list(l));
            return Ok(ExitCode::SUCCESS);
        }
        CuesCommand::Set { drive, track, slot, position, snap, loop_beats, name, colour, dry_run } => {
            let set = SetCue { hot_cue: slot.get(), at: position.get(), snap, loop_beats, name, color: colour };
            (request(pick(drive)?, track.selector()?, CueOp::Set(set)), dry_run)
        }
        CuesCommand::Rename { drive, track, which, name, dry_run } => {
            let update = UpdateCue { cue: which.get(), name: Some(name), color: None };
            (request(drive, track.selector()?, CueOp::Update(update)), dry_run)
        }
        CuesCommand::Colour { drive, track, which, colour, dry_run } => {
            let update = UpdateCue { cue: which.get(), name: None, color: Some(colour) };
            (request(drive, track.selector()?, CueOp::Update(update)), dry_run)
        }
        CuesCommand::Rm { drive, track, which, dry_run } => {
            (request(pick(drive)?, track.selector()?, CueOp::Delete { cue: which.get() }), dry_run)
        }
        CuesCommand::Auto { drive, select, style, overwrite, dry_run } => {
            let style = match style {
                Some(s) => s,
                None => pick_style(out, &mut std::io::stdin().lock())?,
            };
            let auto = AutoCues { style, overwrite };
            (request(pick(drive)?, select.required()?, CueOp::Auto(auto)), dry_run)
        }
        CuesCommand::Copy { drive, from, to, dry_run } => {
            let from = TrackSelector { ids: vec![from], ..Default::default() };
            let tracks = TrackSelector { ids: to, ..Default::default() };
            (request(pick(drive)?, tracks, CueOp::Copy { from }), dry_run)
        }
    };
    let plan = api::cues_plan(&req, ctx)?;
    if plan.noop {
        if !out.json {
            for w in &plan.warnings {
                warn(w);
            }
        }
        return Ok(out.nothing(&plan, "nothing to change"));
    }
    if !out.json {
        render_plan(&plan);
        for also in plan.summary.iter().filter(|l| l.starts_with("also written with it")) {
            warn(also);
        }
        crate::output::clones(&plan);
        // What a plugin's guard says, say.
        crate::output::more_warnings(&plan, &plan.plan.warnings);
    }
    if let Some(o) = out.decide_on(&plan, dry_run, "Write these cues?")? {
        return Ok(out.not_applied(&plan, o));
    }
    let report = plan.apply(None, ctx)?;
    Ok(out.applied(&plan, &report, Outcome::Applied, || render_report(&report, &req.drive)))
}

/// How a command's help says its drive argument takes rekordbox's collection ([`COLLECTION`]), the
/// same wherever it does.
macro_rules! or_collection {
    () => {
        "or `collection` for rekordbox's collection on this computer"
    };
}
pub(crate) use or_collection;

/// The help of an edit's drive argument.
const EDIT_HELP: &str = concat!(
    "An export's name, or a drive's mount path, name or id prefix; ",
    or_collection!(),
    " (written once rekordbox and its agent have quit, over a backup)"
);

/// The help of an edit's drive argument that can be left out.
const ONE_EDIT_HELP: &str = concat!(
    "An export's name, or a drive's mount path, name or id prefix; ",
    or_collection!(),
    " (written once rekordbox and its agent have quit, over a backup) [default: the only mounted rekordbox drive, or \
    the newest drive of the one export plugged in]"
);

/// What the word naming rekordbox's collection on this computer is, where a drive is named.
pub const COLLECTION: &str = "collection";

/// An edit of `drive`'s cues: of rekordbox's collection when it's [`COLLECTION`].
fn request(drive: String, tracks: TrackSelector, edit: CueOp) -> EditCues {
    match drive == COLLECTION {
        true => EditCues { drive: String::new(), collection: Some(Default::default()), tracks, edit },
        false => EditCues { drive, collection: None, tracks, edit },
    }
}

/// Ask which style to place cues in, in a terminal; elsewhere (`--json`, a pipe) say to pass one.
fn pick_style(out: Output, input: &mut impl BufRead) -> Result<CueStyle> {
    let names: Vec<&str> = CueStyle::ALL.iter().map(|s| s.name()).collect();
    if out.json || !std::io::stdin().is_terminal() {
        bail!("pick a style with --style ({})", names.join(", "));
    }
    ask_style(input)
}

fn ask_style(input: &mut impl BufRead) -> Result<CueStyle> {
    eprintln!("{} Which cues?", style("?").cyan().bold());
    for (i, s) in CueStyle::ALL.iter().enumerate() {
        eprintln!("  {}  {:<13} {}", style(i + 1).bold(), s.name(), dim(s.about()));
    }
    eprint!("  [1] ");
    let _ = std::io::stderr().flush();
    let mut line = String::new();
    input.read_line(&mut line)?;
    choice(&line).map_err(|e| anyhow::anyhow!(e))
}

/// A line answering [`ask_style`]: blank for the first, a number, or a style's name.
fn choice(line: &str) -> std::result::Result<CueStyle, String> {
    let line = line.trim();
    if line.is_empty() {
        return Ok(CueStyle::ALL[0]);
    }
    match line.parse::<usize>() {
        Ok(n) => CueStyle::ALL.get(n.wrapping_sub(1)).copied().ok_or_else(|| format!("no style {n}")),
        Err(_) => line.parse(),
    }
}

/// `B  1:02.500  beat 134  loop 8 beats to 1:06.250  "Drop"  #e62828`
fn cue_line(c: &CueInfo) -> String {
    let mut line = match &c.hot_cue {
        Some(h) => format!("{}  {}", style(h).bold(), clock(c.start_ms)),
        None => format!("{}  {}", style("◆").dim(), clock(c.start_ms)),
    };
    if let Some(b) = c.beat {
        line.push_str(&format!("  {}", dim(format!("beat {b}"))));
    }
    if let Some(end) = c.end_ms {
        let length = c.loop_beats.as_ref().map(|n| format!("{n} beat{} ", if n == "1" { "" } else { "s" }));
        line.push_str(&format!("  loop {}to {}", length.unwrap_or_default(), clock(end)));
        if c.active_loop {
            line.push_str(&format!(" {}", dim("(active)")));
        }
    }
    if !c.name.is_empty() {
        line.push_str(&format!("  {:?}", c.name));
    }
    if let Some(color) = &c.color {
        line.push_str(&format!("  {}", dim(color)));
    }
    line
}

fn render_list(list: &[TrackCues]) {
    for t in list {
        heading(&format!("{}  {}", t.track.name, dim(format!("#{}, {:.2} BPM", t.track.id, t.bpm))));
        if t.cues.is_empty() {
            say!("  {}", dim("no cues"));
        }
        for c in &t.cues {
            say!("  {}", cue_line(c));
        }
        if let Some(n) = t.onelibrary_cues.filter(|n| *n != t.cues.len()) {
            warn(format!(
                "exportLibrary.db has {n} cue(s) for this track; editing its cues makes it match the analysis files"
            ));
        }
        for w in &t.warnings {
            warn(w);
        }
    }
}

fn render_plan(p: &CuePlan) {
    say!("{}: change the cues of {} track(s)", style(&p.drive).bold(), p.tracks.len());
    for t in &p.tracks {
        say!("  {}", t.track.name);
        for c in t.before.iter().filter(|c| !t.after.contains(c)) {
            say!("    {} {}", style("-").red().bold(), cue_line(c));
        }
        for c in t.after.iter().filter(|c| !t.before.contains(c)) {
            say!("    {} {}", style("+").green().bold(), cue_line(c));
        }
        match p.collection.is_some() {
            true => say!("    {}", dim("master.db, over a backup")),
            false => {
                let databases = if t.onelibrary { " and exportLibrary.db" } else { "" };
                say!("    {}", dim(format!("{} analysis file(s){databases}", t.files.len())));
            }
        }
    }
    for w in &p.warnings {
        warn(w);
    }
}

fn render_report(r: &CueReport, drive: &str) {
    if let Some(w) = &r.collection {
        match w.written {
            0 => warn(format!(
                "waiting: {} edit(s) of rekordbox's collection are kept in the vault and written once rekordbox and \
                 its agent have quit (from the player's palette, or `locallibrary collection apply`){}",
                w.waiting,
                w.why.as_deref().map(|y| format!("\n  {y}")).unwrap_or_default()
            )),
            n => ok(format!("wrote {n} edit(s) to rekordbox's collection, on {} track(s)", w.tracks)),
        }
        for x in w.held.iter().chain(&w.warnings) {
            warn(x);
        }
        if let Some(b) = &w.backup {
            crate::output::hint(format!("undo with: locallibrary collection undo (backup {})", b.display()));
        }
        return;
    }
    ok(format!("updated the cues of {} track(s) ({} analysis file(s))", r.tracks_changed, r.files_written.len()));
    if let Some(c) = &r.onelibrary {
        say!(
            "  {}",
            dim(format!("exportLibrary.db: {} cue(s) updated, {} added, {} removed", c.updated, c.added, c.removed))
        );
    }
    if let Some(b) = &r.undo_copy {
        crate::output::hint(format!(
            "undo with: {} (undo copy {b})",
            locallibrary::command_line::locallibrary(&["undo", drive])
        ));
    }
}

#[cfg(test)]
mod tests;
