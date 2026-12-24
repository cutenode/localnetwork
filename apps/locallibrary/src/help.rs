//! The command line as parsed: the top-level help lists the commands under headings.

use clap::{Command, CommandFactory};

/// The top-level commands under each heading, in order. A command that isn't listed goes under
/// "Other"; one listed that doesn't exist is left out.
const GROUPS: &[(&str, &[&str])] = &[
    ("Everyday", &["setup", "status", "refresh", "prep", "sync", "pull", "check", "eject", "undo", "tui"]),
    ("Drives", &["drive", "provision", "doctor", "watch"]),
    ("Library and vault", &["tracks", "library", "export", "vault", "diff", "collection", "analyze"]),
    (
        "Editing",
        &[
            "playlist", "track", "tags", "cues", "art", "edits", "smart", "merge", "pack", "convert", "clean",
            "settings",
        ],
    ),
    ("Plays and players", &["plays", "sets", "mix", "profile", "players"]),
    ("Other", &["account", "plugin", "bug", "completions", "help"]),
];

/// A usage error's "did you mean", with hidden commands and flags left out. clap suggests every
/// name the command it stopped at has, hidden ones too, so each is checked against that command:
/// `plugin serve` is hidden even though `vault serve` isn't.
pub fn tidy_suggestions(e: clap::Error, cmd: &Command) -> clap::Error {
    use clap::error::{ContextKind, ContextValue};
    let Some(path) = stopped_at(&e, cmd) else { return e };
    let at = path.last().expect("the path starts at the top");
    let shown = |name: &String| {
        at.get_subcommands()
            .any(|s| !s.is_hide_set() && (s.get_name() == name || s.get_visible_aliases().any(|a| a == name)))
    };
    // A flag may be a global one from a command above.
    let hidden_flag = |flag: &str| {
        let long = flag.trim_start_matches('-');
        path.iter().flat_map(|c| c.get_arguments()).any(|a| {
            a.is_hide_set()
                && (a.get_long() == Some(long) || a.get_all_aliases().is_some_and(|all| all.contains(&long)))
        })
    };
    let mut fresh = clap::Error::new(e.kind()).with_cmd(cmd);
    for (kind, value) in e.context() {
        let value = match (kind, value) {
            (ContextKind::SuggestedSubcommand, ContextValue::Strings(names)) => {
                let kept: Vec<String> = names.iter().filter(|n| shown(n)).cloned().collect();
                if kept.is_empty() {
                    continue;
                }
                ContextValue::Strings(kept)
            }
            (ContextKind::SuggestedArg, ContextValue::String(flag)) if hidden_flag(flag) => continue,
            _ => value.clone(),
        };
        fresh.insert(kind, value);
    }
    fresh
}

/// The commands from the top down to the one clap stopped at, read from the usage line it gave
/// (`Usage: locallibrary plugin [OPTIONS] <COMMAND>`): every word after the name, up to the first
/// argument.
fn stopped_at<'a>(e: &clap::Error, cmd: &'a Command) -> Option<Vec<&'a Command>> {
    use clap::error::{ContextKind, ContextValue};
    let Some(ContextValue::StyledStr(usage)) = e.get(ContextKind::Usage) else { return None };
    let usage = usage.to_string();
    let words = usage.lines().next()?.split_whitespace().skip(2);
    let mut path = vec![cmd];
    for word in words.take_while(|w| !w.starts_with(['[', '<', '-'])) {
        path.push(path.last()?.find_subcommand(word)?);
    }
    Some(path)
}

/// A group run with a drive (`drive Main` is `drive info Main`) takes a mistyped subcommand for
/// a drive: when `word` names no drive but looks like one of `group`'s subcommands, say so.
pub fn check_drive_word(group: &str, word: &str) -> anyhow::Result<()> {
    match locallibrary::api::resolve_drive(word) {
        Err(locallibrary::Error::NotFound(_)) => mistyped_subcommand(group, word, "drive"),
        _ => Ok(()),
    }
}

/// `group WORD`, where WORD names no `what` (a drive, a library): when it looks like one of
/// `group`'s subcommands, a usage error saying which.
pub fn mistyped_subcommand(group: &str, word: &str, what: &str) -> anyhow::Result<()> {
    match similar_subcommand(group, word) {
        Some(sc) => Err(crate::jobs_cmd::usage(format!(
            "no {what} or command {word:?}; did you mean `locallibrary {group} {sc}`? (`locallibrary {group} \
             --help` lists them)"
        ))),
        None => Ok(()),
    }
}

/// The subcommand of `group` that `word` is most likely a typo of.
pub fn similar_subcommand(group: &str, word: &str) -> Option<String> {
    let cmd = crate::Cli::command();
    let group = cmd.find_subcommand(group)?;
    let names = group.get_subcommands().filter(|s| !s.is_hide_set()).map(|s| s.get_name());
    locallibrary::query::nearest(word, names).map(str::to_string)
}

/// The command line `locallibrary` parses: [`crate::Cli`] and what plugins add, with the
/// top-level help grouped.
pub fn command() -> Command {
    let mut cmd = tree(crate::plugins::host().ok());
    let topic = exports_and_imports(&cmd);
    // Before the group's own usage, so `help export` opens with the list it's asked for.
    cmd = cmd.mut_subcommand(TOPIC, |c| c.before_long_help(topic));
    // Built first, so the help subcommand clap adds is there to be listed.
    cmd.build();
    let groups = grouped(&cmd);
    let header = cmd.get_styles().get_header();
    let template = format!(
        "{{about-with-newline}}\n{{usage-heading}} {{usage}}\n\n{groups}{header}Options:{header:#}\n{{options}}{{after-help}}"
    );
    cmd.help_template(template)
}

/// This run's command line, read with what it was read with. Only asking for help shows the
/// top-level help, and building every command for that took a sixth of the time of each run. And
/// only a command line naming a plugin's place on it is read with the plugins' (see
/// [`crate::plugins::needed_to_parse`]): one that doesn't read without them is read again with them.
pub fn for_this_run() -> (Command, Result<clap::ArgMatches, clap::Error>) {
    let args: Vec<std::ffi::OsString> = std::env::args_os().collect();
    let read = |mut cmd: Command| {
        let matches = cmd.try_get_matches_from_mut(&args);
        (cmd, matches)
    };
    if help_may_be_asked(args.iter().skip(1).cloned()) {
        return read(command());
    }
    if !crate::plugins::needed_to_parse(&args[1.min(args.len())..]) {
        match read(tree(None)) {
            (cmd, Ok(matches)) => return (cmd, Ok(matches)),
            // Dropping it takes as long as a tenth of building it, for nothing.
            (cmd, Err(_)) => std::mem::forget(cmd),
        }
    }
    read(tree(crate::plugins::host().ok()))
}

/// Whether `args` might show the top-level help: none at all, `help`, or `-h`, `--help` or a short
/// flag cluster with an `h` in it anywhere. Too many is fine: they only take [`command`]'s time.
fn help_may_be_asked(args: impl Iterator<Item = std::ffi::OsString>) -> bool {
    let mut args = args.peekable();
    if args.peek().is_none() {
        return true;
    }
    args.any(|a| {
        let a = a.to_string_lossy();
        a == "help" || a == "--help" || (a.starts_with('-') && !a.starts_with("--") && a.contains('h'))
    })
}

/// The group whose long help lists every `<thing> export` and `<thing> import`: `locallibrary help
/// export`.
pub const TOPIC: &str = "export";

/// The commands that write something out of locallibrary or read it in: every one is a noun's
/// `export` or `import`, never a verb of its own.
pub const IO_VERBS: [&str; 2] = ["export", "import"];

/// Every visible `export` and `import` under a noun, plugins' included, as `locallibrary help
/// TOPIC` lists them. Read from the command tree, so the list can't go stale. The top-level
/// `export` group (the exports in the vault) is a noun of its own, not a writer.
pub fn io_commands(cmd: &Command) -> Vec<(String, String)> {
    fn walk(cmd: &Command, path: &str, found: &mut Vec<(String, String)>) {
        // Not clap's `help`, which names every command again.
        for sc in cmd.get_subcommands().filter(|s| !s.is_hide_set() && s.get_name() != "help") {
            let at = format!("{path} {}", sc.get_name()).trim_start().to_string();
            if !path.is_empty() && IO_VERBS.contains(&sc.get_name()) {
                let about = sc.get_about().map(|a| a.to_string()).unwrap_or_default();
                found.push((at.clone(), about));
            }
            walk(sc, &at, found);
        }
    }
    let mut found = Vec::new();
    walk(cmd, "", &mut found);
    found
}

/// [`TOPIC`]'s long help: each of [`io_commands`] and what it does.
fn exports_and_imports(cmd: &Command) -> String {
    let found = io_commands(cmd);
    let width = found.iter().map(|(path, _)| path.len()).max().unwrap_or(0);
    let lines: Vec<String> =
        found.iter().map(|(path, about)| format!("  locallibrary {path:width$}  {about}")).collect();
    format!("What goes out of locallibrary and comes in: each is a noun's export or import.\n{}", lines.join("\n"))
}

/// Every command and flag, with those of `plugins` (none: they weren't needed, or were refused,
/// and what uses them says why), and the marks of what writes.
fn tree(plugins: Option<&locallibrary::plugin::Plugins>) -> Command {
    // The plugins come first: `library export --format` lists their formats once they're checked.
    let mut cmd = crate::Cli::command();
    if let Some(plugins) = plugins {
        cmd = crate::plugin_cmd::add_to(cmd, plugins);
    }
    // `analyze` is offered only when a plugin has an analyzer.
    let analyzers = plugins.is_some_and(|p| !p.analyzers().is_empty());
    cmd = cmd.mut_subcommand("analyze", |c| c.hide(!analyzers));
    let json = cmd.get_arguments().find(|a| a.get_id() == "json").cloned().expect("--json is global");
    mark_writes(&mut cmd, &json);
    match color_asked() {
        Some(choice) => cmd.color(choice),
        None => cmd,
    }
}

/// `--color WHEN` as given on the command line, for clap's own help and errors (which are
/// written before the command line is parsed into [`crate::Cli`]).
fn color_asked() -> Option<clap::ColorChoice> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let flag = |a: &str| a.strip_prefix("--colour").or_else(|| a.strip_prefix("--color")).map(str::to_string);
    let value = args.iter().enumerate().find_map(|(i, a)| match flag(a).as_deref() {
        Some(v) if v.starts_with('=') => Some(v[1..].to_string()),
        Some("") => args.get(i + 1).cloned(),
        _ => None,
    })?;
    match value.as_str() {
        "always" => Some(clap::ColorChoice::Always),
        "never" => Some(clap::ColorChoice::Never),
        "auto" => Some(clap::ColorChoice::Auto),
        _ => None,
    }
}

/// Commands that ask before they write and have no `--dry-run` to tell them by. (`pull` and
/// `eject` don't ask: a snapshot is only added, and ejecting changes nothing on the drive.
/// Neither does `account login`: signing in is done in the browser.)
const WRITES: &[&str] = &[
    "role", "forget", "retire", "set", "unset", "add", "rm", "rename", "label", "unlabel", "reset", "setup", "delete",
    "bug",
];

/// `--json` on a command that writes says it needs `--yes`; on one that only reads, it doesn't.
/// Before the command is built: a command's own copy of the global flag isn't replaced by the
/// one propagated to it.
fn mark_writes(cmd: &mut Command, json: &clap::Arg) {
    for sc in cmd.get_subcommands_mut() {
        let writes = sc.get_arguments().any(|a| matches!(a.get_id().as_str(), "dry_run" | "erase" | "repair"))
            || (WRITES.contains(&sc.get_name()) && !sc.has_subcommands());
        if writes {
            let help = "Machine-readable JSON output (never prompts: add --yes to apply changes)";
            *sc = std::mem::take(sc).arg(json.clone().help(help));
        }
        mark_writes(sc, json);
    }
}

/// The visible top-level commands, a heading for each group, aligned and wrapped.
fn grouped(cmd: &Command) -> String {
    let visible: Vec<&Command> = cmd.get_subcommands().filter(|s| !s.is_hide_set()).collect();
    let width = visible.iter().map(|s| s.get_name().len()).max().unwrap_or(0);
    let columns = terminal_width();
    let styles = cmd.get_styles();
    let (header, literal) = (styles.get_header(), styles.get_literal());
    let mut placed: Vec<&str> = Vec::new();
    let mut sections: Vec<(&str, Vec<&Command>)> = GROUPS
        .iter()
        .map(|(heading, names)| {
            let commands: Vec<&Command> =
                names.iter().filter_map(|n| visible.iter().copied().find(|s| s.get_name() == *n)).collect();
            placed.extend(names.iter().copied());
            (*heading, commands)
        })
        .collect();
    let others = visible.iter().copied().filter(|s| !placed.contains(&s.get_name()));
    sections.last_mut().expect("Other is last").1.extend(others);
    let mut out = String::new();
    for (heading, commands) in sections.into_iter().filter(|(_, c)| !c.is_empty()) {
        out.push_str(&format!("{header}{heading}:{header:#}\n"));
        for c in commands {
            let about = c.get_about().map(|a| a.to_string()).unwrap_or_default();
            let name = c.get_name();
            let indent = 2 + width + 2;
            let lines = wrap(&about, columns.saturating_sub(indent).max(30));
            for (i, line) in lines.iter().enumerate() {
                if i == 0 {
                    let pad = " ".repeat(width - name.len());
                    out.push_str(&format!("  {literal}{name}{literal:#}{pad}  {line}\n"));
                } else {
                    out.push_str(&format!("{}{line}\n", " ".repeat(indent)));
                }
            }
            if lines.is_empty() {
                out.push_str(&format!("  {literal}{name}{literal:#}\n"));
            }
        }
        out.push('\n');
    }
    out
}

/// Columns to fit the help into: the terminal's, at most 100.
fn terminal_width() -> usize {
    console::Term::stdout().size_checked().map(|(_, w)| w as usize).unwrap_or(100).min(100)
}

/// `text` broken into lines of at most `width` characters, between words.
fn wrap(text: &str, width: usize) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    for word in text.split_whitespace() {
        match lines.last_mut() {
            Some(line) if line.chars().count() + 1 + word.chars().count() <= width => {
                line.push(' ');
                line.push_str(word);
            }
            _ => lines.push(word.to_string()),
        }
    }
    lines
}

#[cfg(test)]
mod tests;
