//! Shell completion and man pages. `locallibrary completions SHELL` prints a script that has the
//! shell ask `locallibrary` itself on Tab (`COMPLETE=SHELL locallibrary -- ...`, clap_complete's
//! dynamic completion), so drives, playlist paths, My Tags and history lists complete from what's
//! mounted now, and exports, sets and sessions from the vault; `--static` prints a script that
//! completes only commands and flags.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use anyhow::{Context, Result};
use clap::{Arg, Args, Command};
use clap_complete::env::{EnvCompleter, Shells};
use clap_complete::{ArgValueCandidates, CompletionCandidate, Shell};
use locallibrary::api;
use serde::Serialize;

use crate::output::Output;

json_output! {
    "completions" => Script,
    "man" => ManPage | crate::output::Envelope<(), crate::Written<PathBuf>>,
}

/// `completions`.
#[derive(Args)]
#[command(after_long_help = "Install:
  bash        echo 'source <(locallibrary completions bash)' >> ~/.bashrc
  zsh         echo 'source <(locallibrary completions zsh)' >> ~/.zshrc
  fish        locallibrary completions fish > ~/.config/fish/completions/locallibrary.fish
  elvish      echo 'eval (locallibrary completions elvish | slurp)' >> ~/.elvish/rc.elv
  powershell  locallibrary completions powershell | Out-String | Invoke-Expression   (in $PROFILE)

The script calls locallibrary on Tab, so it completes the drives mounted now, their playlists, My
Tags and history lists. Load it from your shell's startup file rather than saving it, so it
matches the locallibrary you have. --static completes commands and flags only, without running
locallibrary.")]
pub struct CompletionsArgs {
    /// bash, zsh, fish, elvish or powershell
    shell: Shell,
    /// A script that completes commands and flags only, without asking locallibrary on Tab
    #[arg(long = "static")]
    fixed: bool,
}

/// `man`.
#[derive(Args)]
pub struct ManArgs {
    /// Write a page for every command into this folder (locallibrary.1, locallibrary-drive.1...)
    /// [default: print the top-level page]
    #[arg(long, short, value_name = "DIR")]
    output: Option<PathBuf>,
}

/// The command line, with what each argument completes to.
pub fn command() -> Command {
    with_candidates(crate::help::command())
}

/// The environment variable a shell asks for completions with (`COMPLETE=bash locallibrary`).
pub const VAR: &str = "COMPLETE";

/// Answer a completion request (`COMPLETE=bash locallibrary -- ...`) and exit; otherwise do
/// nothing. First thing in `main`: nothing may be printed before it.
pub fn complete() {
    clap_complete::CompleteEnv::with_factory(command).var(VAR).bin("locallibrary").complete();
}

/// What `completions` prints with `--json`.
#[derive(Serialize, schemars::JsonSchema)]
struct Script {
    shell: String,
    /// It completes only commands and flags (`--static`).
    #[serde(rename = "static")]
    fixed: bool,
    script: String,
}

/// What `man` with no folder prints with `--json`: the top-level page.
#[derive(Serialize, schemars::JsonSchema)]
struct ManPage {
    page: String,
}

/// The script, or under `--json` the script in a document (`{shell, static, script}`), as every
/// command's result is JSON there.
pub fn completions(args: CompletionsArgs, out: Output) -> Result<ExitCode> {
    let name = args.shell.to_string();
    let mut script = Vec::new();
    if args.fixed {
        let mut cmd = crate::help::command();
        clap_complete::generate(args.shell, &mut cmd, "locallibrary", &mut script);
    } else {
        let shells = Shells::builtins();
        let shell: &dyn EnvCompleter = shells.completer(&name).context("no completion for that shell")?;
        shell.write_registration("COMPLETE", "locallibrary", "locallibrary", &completer(), &mut script)?;
    }
    let script = String::from_utf8(script).context("the script isn't text")?;
    print_text(out, &Script { shell: name, fixed: args.fixed, script }, |s| &s.script)
}

/// `doc`'s `text` as it is, or under `--json`, `doc`.
fn print_text<T: Serialize>(out: Output, doc: &T, text: impl FnOnce(&T) -> &str) -> Result<ExitCode> {
    out.emit(doc, |d| print!("{}", text(d)));
    std::io::stdout().flush()?;
    Ok(ExitCode::SUCCESS)
}

/// The binary the shell runs on Tab: this one, by its full path unless it was found on the PATH.
fn completer() -> String {
    let argv0 = std::env::args().next().unwrap_or_else(|| "locallibrary".into());
    if Path::new(&argv0).components().count() <= 1 {
        return argv0;
    }
    std::env::current_exe().map(|p| p.display().to_string()).unwrap_or(argv0)
}

/// The pages, written or printed (under `--json`, what was written, or the page in a document).
pub fn man(args: ManArgs, out: Output) -> Result<ExitCode> {
    // No page for `help` at every level. The command line is built already (its help lists its
    // commands), so clap has added each one: hidden, it gets no page and isn't listed.
    fn no_help(cmd: Command) -> Command {
        cmd.mut_subcommands(|c| match c.get_name() {
            "help" => c.hide(true),
            _ => no_help(c),
        })
    }
    // The command line as it's parsed: with what plugins add, without what its help leaves out.
    let cmd = no_help(crate::help::command());
    match args.output {
        Some(dir) => {
            std::fs::create_dir_all(&dir).with_context(|| format!("making {}", dir.display()))?;
            clap_mangen::generate_to(cmd, &dir).with_context(|| format!("writing to {}", dir.display()))?;
            let written = crate::Written { written: dir };
            Ok(out.done(&written, |w| crate::output::ok(format!("wrote the man pages to {}", w.written.display()))))
        }
        None => {
            let mut page = Vec::new();
            clap_mangen::Man::new(cmd).render(&mut page)?;
            let page = String::from_utf8(page).context("the page isn't text")?;
            print_text(out, &ManPage { page }, |p| &p.page)
        }
    }
}

/// What an argument takes, for completing it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Takes {
    /// A drive, or an export (its lead clone).
    Drive,
    /// One particular drive: an export's name isn't taken (see [`is_drive_only`]).
    OneDrive,
    Playlist,
    Tag,
    HistoryList,
    Export,
    /// A player model (`--players`, `players set`).
    Model,
    /// A step `refresh` can leave out (`--skip`).
    Step,
    /// One of the DJ's sets.
    Set,
    /// A session: a history list players recorded, or an imported log.
    Session,
}

pub(crate) fn takes(a: &Arg) -> Option<Takes> {
    if !a.get_action().takes_values() {
        return None;
    }
    let name = a.get_value_names().and_then(|v| v.first()).map(|s| s.as_str().to_ascii_uppercase());
    match (a.get_id().as_str(), name.as_deref()) {
        (_, Some("PLAYLIST")) | ("playlist" | "playlists", _) => Some(Takes::Playlist),
        (_, Some("DRIVE")) | ("drive" | "drives" | "source" | "target" | "left" | "right" | "like" | "against", _) => {
            Some(if is_drive_only(a) { Takes::OneDrive } else { Takes::Drive })
        }
        (_, Some("SET")) => Some(Takes::Set),
        (_, Some("SESSION")) => Some(Takes::Session),
        ("tag", _) => Some(Takes::Tag),
        ("list" | "history", _) => Some(Takes::HistoryList),
        ("export", _) | (_, Some("EXPORT")) => Some(Takes::Export),
        ("players" | "models", _) => Some(Takes::Model),
        ("skip", _) => Some(Takes::Step),
        _ => None,
    }
}

/// Marks a drive argument about one particular drive whose help isn't one of the helps such
/// arguments share (`#[arg(add = DriveOnly)]`).
#[derive(Clone, Debug)]
pub struct DriveOnly;

impl clap::builder::ArgExt for DriveOnly {}

/// Whether a drive argument is about one particular drive, so an export's name isn't taken: its
/// help is one of those such arguments share, or it's marked [`DriveOnly`].
fn is_drive_only(a: &Arg) -> bool {
    let help = a.get_help().map(ToString::to_string);
    let shared = [crate::DRIVE_HELP, crate::DEFAULT_DRIVE_HELP, crate::ONE_DRIVE_HELP];
    a.get::<DriveOnly>().is_some() || shared.iter().any(|h| help.as_deref() == Some(*h))
}

fn with_candidates(cmd: Command) -> Command {
    cmd.mut_args(|a| match takes(&a) {
        Some(Takes::Drive) => a.add(ArgValueCandidates::new(drives_and_exports)),
        Some(Takes::OneDrive) => a.add(ArgValueCandidates::new(drives)),
        Some(Takes::Playlist) => a.add(ArgValueCandidates::new(playlists)),
        Some(Takes::Tag) => a.add(ArgValueCandidates::new(tags)),
        Some(Takes::HistoryList) => a.add(ArgValueCandidates::new(history_lists)),
        Some(Takes::Export) => a.add(ArgValueCandidates::new(exports)),
        Some(Takes::Model) => a.add(ArgValueCandidates::new(models)),
        Some(Takes::Step) => a.add(ArgValueCandidates::new(steps)),
        Some(Takes::Set) => a.add(ArgValueCandidates::new(sets)),
        Some(Takes::Session) => a.add(ArgValueCandidates::new(sessions)),
        None => a,
    })
    .mut_subcommands(with_candidates)
}

/// The mounted drives, by name and by mount path, and the drives the vault knows by name.
fn drives() -> Vec<CompletionCandidate> {
    let mut out = Vec::new();
    for d in api::drives_mounted() {
        let root = d.root.display().to_string();
        out.push(CompletionCandidate::new(&d.name).help(Some(root.clone().into())));
        out.push(CompletionCandidate::new(&root).help(Some(d.name.clone().into())));
    }
    if let Ok(vault) = locallibrary::Vault::open(vault_root()) {
        for r in vault.drives().map(|d| d.into_values().collect::<Vec<_>>()).unwrap_or_default() {
            if !out.iter().any(|c| c.get_value() == r.name.as_str()) {
                out.push(CompletionCandidate::new(&r.name).help(Some("not mounted".into())));
            }
        }
    }
    out
}

fn vault_root() -> PathBuf {
    std::env::var_os("LOCALLIBRARY_VAULT").map(PathBuf::from).unwrap_or_else(locallibrary::Vault::default_root)
}

/// The mounted drives the command line names so far, else every mounted drive with an export.
fn drives_in_command_line() -> Vec<String> {
    let words: Vec<String> = std::env::args().skip_while(|a| a != "--").collect();
    let mounted: Vec<_> = api::drives_mounted().into_iter().filter(|d| d.has_export).collect();
    let named: Vec<String> = mounted
        .iter()
        .filter(|d| {
            words.iter().any(|w| {
                w.eq_ignore_ascii_case(&d.name) || locallibrary::device::dunce_canonicalize(Path::new(w)) == d.root
            })
        })
        .map(|d| d.root.display().to_string())
        .collect();
    match named.is_empty() {
        true => mounted.iter().map(|d| d.root.display().to_string()).collect(),
        false => named,
    }
}

/// Playlist and folder paths on the drives the command line names (or every mounted drive).
fn playlists() -> Vec<CompletionCandidate> {
    let mut out = Vec::new();
    for drive in drives_in_command_line() {
        let Ok(view) = api::drive_library(&api::DriveRef { drive }) else { continue };
        let lib = &view.library;
        for p in &lib.playlists {
            let path = lib.playlist_path(p.id);
            let help = if p.is_folder { "folder".to_string() } else { format!("{} tracks", p.track_ids.len()) };
            out.push(CompletionCandidate::new(path).help(Some(help.into())));
        }
    }
    out
}

/// My Tags (Category/Tag) on the drives the command line names (or every mounted drive).
fn tags() -> Vec<CompletionCandidate> {
    let mut out = Vec::new();
    for drive in drives_in_command_line() {
        let Ok(t) = api::tags_list(&api::DriveRef { drive }) else { continue };
        for c in &t.categories {
            out.push(CompletionCandidate::new(&c.name).help(Some("category".into())));
            for tag in &c.tags {
                out.push(CompletionCandidate::new(&tag.path).help(Some(format!("{} tracks", tag.tracks.len()).into())));
            }
        }
    }
    out
}

/// History lists on the drives the command line names (or every mounted drive).
fn history_lists() -> Vec<CompletionCandidate> {
    let mut out = Vec::new();
    for drive in drives_in_command_line() {
        let Ok(h) = api::drive_history(&api::DriveRef { drive }) else { continue };
        for l in &h.lists {
            out.push(CompletionCandidate::new(&l.name).help(Some(format!("{} tracks", l.tracks.len()).into())));
        }
    }
    out
}

/// [`drives`], then the exports in the vault (an export's name means its lead clone).
fn drives_and_exports() -> Vec<CompletionCandidate> {
    let mut out = drives();
    for l in exports() {
        if !out.iter().any(|c| c.get_value() == l.get_value()) {
            out.push(l.help(Some("export".into())));
        }
    }
    out
}

/// The exports in the vault.
fn exports() -> Vec<CompletionCandidate> {
    let Ok(vault) = locallibrary::Vault::open(vault_root()) else { return Vec::new() };
    vault.exports().unwrap_or_default().into_iter().map(|l| CompletionCandidate::new(l.name)).collect()
}

/// The DJ's sets, by id, newest first.
fn sets() -> Vec<CompletionCandidate> {
    let Ok(vault) = locallibrary::Vault::open(vault_root()) else { return Vec::new() };
    let book = locallibrary::sets::SetBook::load(&vault).unwrap_or_default();
    book.sets
        .iter()
        .map(|s| CompletionCandidate::new(&s.id).help(Some(locallibrary::sets::describe(s).into())))
        .collect()
}

/// The sessions on the mounted drives and in the vault, by id, newest first.
fn sessions() -> Vec<CompletionCandidate> {
    let vault = locallibrary::Vault::open(vault_root()).ok();
    let req = api::SessionsRequest::default();
    let Ok(got) = api::sessions(vault.as_ref(), &req, &locallibrary::progress::Ctx::silent()) else {
        return Vec::new();
    };
    got.sessions
        .iter()
        .map(|s| {
            let help = format!("{}, {} tracks, {}", s.name, s.tracks.len(), s.window.label());
            CompletionCandidate::new(s.short_id()).help(Some(help.into()))
        })
        .collect()
}

/// The player models locallibrary knows.
fn models() -> Vec<CompletionCandidate> {
    api::player_models().iter().map(|m| CompletionCandidate::new(m.name)).collect()
}

/// The steps `refresh --skip` leaves out.
fn steps() -> Vec<CompletionCandidate> {
    api::StepKind::ALL
        .into_iter()
        .filter(|s| !matches!(s, api::StepKind::Pack | api::StepKind::Check | api::StepKind::Eject))
        .map(|s| CompletionCandidate::new(s.id()).help(Some(s.title().into())))
        .collect()
}

#[cfg(test)]
mod tests;
