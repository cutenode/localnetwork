use super::*;

#[test]
fn every_visible_command_has_a_heading_and_old_names_are_gone() {
    let cmd = command();
    let help = cmd.clone().render_help().to_string();
    for heading in ["Everyday:", "Drives:", "Library and vault:", "Editing:", "Plays and players:", "Other:"] {
        assert!(help.contains(heading), "{heading} missing:\n{help}");
    }
    for c in cmd.get_subcommands().filter(|s| !s.is_hide_set()) {
        assert!(help.contains(&format!("  {}", c.get_name())), "{} isn't listed:\n{help}", c.get_name());
    }
    for old in [
        "drives",
        "info",
        "adopt",
        "log",
        "backups",
        "restore",
        "history",
        "stats",
        "disks",
        "fsck",
        "verify",
        "space",
        "tidy",
        "recordings",
        "firmware",
        "playlists",
        "mirror",
        "compare",
        "push",
        "format",
        "xml",
    ] {
        assert!(cmd.find_subcommand(old).is_none(), "{old} is still a command");
    }
    let rpc = cmd.find_subcommand("rpc").expect("rpc");
    assert!(rpc.is_hide_set() && !help.contains("\n  rpc "), "rpc is listed:\n{help}");
    assert!(help.contains("Common tasks:"));
    assert!(help.contains("Options:") && help.contains("--json"));
}

#[test]
fn a_mistyped_subcommand_is_recognised() {
    assert_eq!(similar_subcommand("drive", "lst").as_deref(), Some("ls"));
    assert_eq!(similar_subcommand("playlist", "mov").as_deref(), Some("move"));
    assert_eq!(similar_subcommand("plays", "stat").as_deref(), Some("stats"));
    assert_eq!(similar_subcommand("drive", "Main"), None);
    assert_eq!(similar_subcommand("drive", "Club drive"), None);
    assert_eq!(similar_subcommand("export", "lgo").as_deref(), Some("log"));
}

/// `--json` says to add `--yes` on a command that asks before it writes (`profile reset`),
/// and not on one that doesn't ask (`account login`).
#[test]
fn json_help_says_yes_where_a_command_asks() {
    let cmd = command();
    let json_help = |path: &[&str]| {
        let sc = path.iter().fold(&cmd, |c, name| c.find_subcommand(name).unwrap_or_else(|| panic!("{name}")));
        let json = sc.get_arguments().find(|a| a.get_id() == "json").expect("--json");
        json.get_help().map(|h| h.to_string()).unwrap_or_default()
    };
    assert!(json_help(&["profile", "reset"]).contains("add --yes"));
    #[cfg(feature = "account")]
    assert!(!json_help(&["account", "login"]).contains("--yes"));
}

#[test]
fn wrapping_keeps_words_whole() {
    assert_eq!(wrap("one two three four", 9), ["one two", "three", "four"]);
    assert!(wrap("", 10).is_empty());
}

/// Every word, in order, on lines no wider than `width` (a word longer than that on a line of
/// its own), and no line that the next one's first word would have fitted on.
#[hegel::test(test_cases = 300)]
fn prop_wrapped_lines_fit_and_keep_every_word(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let text: String = tc.draw(gs::text().alphabet("ab cdé日 \n\t").max_size(80));
    let width = tc.draw(gs::integers::<usize>().min_value(1).max_value(20));
    let lines = wrap(&text, width);
    let words: Vec<&str> = text.split_whitespace().collect();
    let rewrapped: Vec<&str> = lines.iter().flat_map(|l| l.split(' ')).collect();
    assert_eq!(rewrapped, words, "{lines:?}");
    for (i, line) in lines.iter().enumerate() {
        let one_word = !line.contains(' ');
        assert!(line.chars().count() <= width || one_word, "{line:?} is wider than {width}");
        if let Some(next) = lines.get(i + 1) {
            let first = next.split(' ').next().unwrap();
            assert!(line.chars().count() + 1 + first.chars().count() > width, "{first:?} fits on {line:?}");
        }
    }
}

/// The visible subcommands of every visible group that has some.
fn groups() -> Vec<(String, Vec<String>)> {
    crate::Cli::command()
        .get_subcommands()
        .filter(|g| !g.is_hide_set())
        .map(|g| {
            let names = g.get_subcommands().filter(|s| !s.is_hide_set()).map(|s| s.get_name().to_string());
            (g.get_name().to_string(), names.collect::<Vec<_>>())
        })
        .filter(|(_, names)| !names.is_empty())
        .collect()
}

/// `word` with one character dropped, doubled, swapped with the next or replaced.
#[hegel::test_helper]
fn typo(tc: &hegel::TestCase, word: &str) -> String {
    use hegel::generators as gs;
    let mut chars: Vec<char> = word.chars().collect();
    let i = tc.draw(gs::integers::<usize>().max_value(chars.len() - 1));
    match tc.draw(gs::integers::<u8>().max_value(3)) {
        0 => drop(chars.remove(i)),
        1 => chars.insert(i, chars[i]),
        2 if i + 1 < chars.len() => chars.swap(i, i + 1),
        _ => chars[i] = tc.draw(gs::sampled_from(&['x', 'q', 'z'][..])),
    }
    chars.into_iter().collect()
}

/// A "did you mean" for a group's subcommand only ever names a visible subcommand of that
/// group; a name typed right is itself, and one typed with a single slip still finds one.
#[hegel::test(test_cases = 200)]
fn prop_suggestions_for_a_subcommand_are_real_subcommands(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (group, names) = &tc.draw(gs::sampled_from(groups()));
    let name = &tc.draw(gs::sampled_from(&names[..]));
    assert_eq!(similar_subcommand(group, name).as_ref(), Some(name), "{group} {name}");
    let slipped = tc.draw(gs::booleans());
    let word = match slipped {
        true => typo(&tc, name),
        false => tc.draw(gs::text().alphabet("abcdefghijklmnopqrstuvwxyz -").max_size(12)),
    };
    let suggested = similar_subcommand(group, &word);
    if let Some(s) = &suggested {
        assert!(names.contains(s), "{group} {word:?}: {s:?} isn't one of {names:?}");
    }
    // One edit away is within the distance `nearest` allows a name of four letters or more.
    if slipped && name.chars().count() >= 4 {
        assert!(suggested.is_some(), "{group} {word:?} (a slip of {name}): no suggestion");
    }
    match mistyped_subcommand(group, &word, "drive") {
        Ok(()) => assert!(suggested.is_none(), "{group} {word:?}"),
        Err(e) => {
            let said = e.to_string();
            let s = suggested.expect("an error names a subcommand");
            assert!(said.contains(&format!("`locallibrary {group} {s}`")), "{said}");
            assert!(crate::jobs_cmd::is_usage(&e), "{said}");
        }
    }
}

/// A mistyped command, at any level, is a usage error whose suggestions, once tidied, are only
/// visible subcommands of the command it was typed after, each once. Hidden ones are drawn too:
/// a slip of `plugin serve` is what offered it.
#[hegel::test(test_cases = 200)]
fn prop_suggestions_for_a_command_are_visible(tc: hegel::TestCase) {
    use clap::error::{ContextKind, ContextValue};
    use hegel::generators as gs;
    fn groups(cmd: &Command, path: Vec<String>, out: &mut Vec<Vec<String>>) {
        if cmd.has_subcommands() {
            out.push(path.clone());
        }
        // Not clap's `help`, which names every command again.
        for sc in cmd.get_subcommands().filter(|s| s.get_name() != "help") {
            groups(sc, [path.clone(), vec![sc.get_name().to_string()]].concat(), out);
        }
    }
    // Built once: it's the slow part.
    static COMMAND: std::sync::OnceLock<(Command, Vec<Vec<String>>)> = std::sync::OnceLock::new();
    let (cmd, all) = COMMAND.get_or_init(|| {
        let cmd = command();
        let mut all = Vec::new();
        groups(&cmd, Vec::new(), &mut all);
        (cmd, all)
    });
    let path = tc.draw(gs::sampled_from(&all[..]));
    let group = path.iter().fold(cmd, |c, name| c.find_subcommand(name).expect("drawn from the tree"));
    let names: Vec<String> = group.get_subcommands().map(|s| s.get_name().to_string()).collect();
    let word = typo(&tc, &tc.draw(gs::sampled_from(&names[..])));
    // A slip that spells a command (swapping two letters that are the same) isn't one.
    if group.find_subcommand(&word).is_some() {
        return;
    }
    let args = [vec!["locallibrary".to_string()], path.clone(), vec![word.clone()]].concat();
    let e = match cmd.clone().try_get_matches_from(&args) {
        // A group that takes a drive took the word for one.
        Ok(_) => return,
        Err(e) if e.kind() != clap::error::ErrorKind::InvalidSubcommand => {
            assert!(!path.is_empty(), "{args:?}: {e}");
            return;
        }
        Err(e) => e,
    };
    let at: Vec<&str> = stopped_at(&e, cmd).expect("a usage line").iter().skip(1).map(|c| c.get_name()).collect();
    assert_eq!(at, path, "{args:?}");
    let tidied = tidy_suggestions(e, cmd);
    assert_eq!(tidied.kind(), clap::error::ErrorKind::InvalidSubcommand, "{args:?}");
    if let Some(ContextValue::Strings(kept)) = tidied.get(ContextKind::SuggestedSubcommand) {
        assert!(!kept.is_empty());
        for s in kept {
            let sc = group.get_subcommands().find(|c| c.get_name() == s || c.get_visible_aliases().any(|a| a == s));
            assert!(sc.is_some_and(|c| !c.is_hide_set()), "{args:?}: {s:?} isn't a visible subcommand");
            assert_eq!(kept.iter().filter(|k| *k == s).count(), 1, "{args:?}: {kept:?}");
        }
    }
    assert_eq!(tidied.get(ContextKind::InvalidSubcommand), Some(&ContextValue::String(word.clone())));
}

/// `plugin qemove` is a slip of `remove`, and of the hidden `serve`: only `remove` is offered,
/// though `vault serve` is visible. A slip of the hidden `--key` offers nothing.
#[test]
fn a_hidden_command_or_flag_is_never_suggested() {
    let cmd = command();
    let said = |args: &[&str]| {
        let e = cmd.clone().try_get_matches_from(args).expect_err("a slip");
        tidy_suggestions(e, &cmd).render().to_string()
    };
    let plugin = said(&["locallibrary", "plugin", "qemove"]);
    assert!(plugin.contains("'remove'") && !plugin.contains("serve"), "{plugin}");
    // Close to the hidden one alone: no "did you mean" at all.
    let alone = said(&["locallibrary", "plugin", "serbe"]);
    assert!(alone.contains("'serbe'") && !alone.contains("serve") && !alone.contains("similar"), "{alone}");
    let key = said(&["locallibrary", "collection", "--kez"]);
    assert!(key.contains("'--kez'") && !key.contains("--key"), "{key}");
    // A visible one still is.
    let db = said(&["locallibrary", "collection", "--dbb"]);
    assert!(db.contains("'--db'"), "{db}");
}

/// What might show the top-level help gets the groups it lists; anything else skips building them.
#[test]
fn the_top_level_help_is_built_when_it_may_be_shown() {
    let asks = |args: &[&str]| help_may_be_asked(args.iter().map(Into::into));
    for args in [&[][..], &["--help"], &["-h"], &["help"], &["help", "tracks"], &["-qh"], &["--quiet", "-h"]] {
        assert!(asks(args), "{args:?}");
    }
    for args in [&["tracks"][..], &["drive", "ls"], &["--json", "status"], &["tracks", "--search", "house"]] {
        assert!(!asks(args), "{args:?}");
    }
}

/// One spelling on the command line: every flag is `--color`, with `--colour` a hidden alias.
#[test]
fn every_colour_flag_is_spelled_color_with_colour_hidden() {
    fn walk(cmd: &Command, path: &str, flags: &mut Vec<String>) {
        for a in cmd.get_arguments() {
            let Some(long) = a.get_long() else { continue };
            let visible: Vec<&str> = a.get_visible_aliases().unwrap_or_default();
            assert!(!long.contains("colour") && !visible.iter().any(|v| v.contains("colour")), "{path} --{long}");
            if long.contains("color") {
                let hidden = a.get_all_aliases().unwrap_or_default();
                assert!(hidden.contains(&long.replace("color", "colour").as_str()), "{path} --{long} has no --colour");
                flags.push(format!("{path} --{long}"));
            }
        }
        for sc in cmd.get_subcommands() {
            walk(sc, &format!("{path} {}", sc.get_name()), flags);
        }
    }
    let mut flags = Vec::new();
    walk(&command(), "locallibrary", &mut flags);
    for expected in ["locallibrary --color", "locallibrary cues set --color", "locallibrary track set --color"] {
        assert!(flags.iter().any(|f| f == expected), "{expected} missing from {flags:?}");
    }
}

/// The export group's own children (what a drive holds, stored): a noun, so it's the one top-level
/// `export` there may be.
const EXPORT_GROUP: [&str; 5] = ["ls", "rename", "log", "push", "prune"];

/// Every export and import there is: [`TOPIC`] lists each, and none may go missing unnoticed.
/// `playlist import` and `tracklist import` are plugins'.
const EXPORTS_AND_IMPORTS: [&str; 14] = [
    "library export",
    "library import",
    "playlist export",
    "playlist import",
    "plays export",
    "plays import",
    "sets export",
    "settings export",
    "settings import",
    "collection export",
    "art export",
    "mix export",
    "profile export",
    "tracklist import",
];

/// Every `export` and `import` is a noun's (`playlist export`): never a verb at the top level, by
/// name or alias, nor a group of its own, and the export group takes nothing to write with. And
/// [`TOPIC`]'s help opens with each one, plugins' included, and not with the export group.
#[test]
fn every_export_and_import_is_a_nouns_and_listed_in_the_topic() {
    fn walk(cmd: &Command, path: &str, top: bool) {
        for sc in cmd.get_subcommands().filter(|s| s.get_name() != "help") {
            let at = format!("{path} {}", sc.get_name());
            let children: Vec<&str> = sc.get_subcommands().map(|s| s.get_name()).filter(|n| *n != "help").collect();
            match (IO_VERBS.contains(&sc.get_name()), top) {
                (true, true) if sc.get_name() == "export" && sc.has_subcommands() => {
                    assert_eq!(children, EXPORT_GROUP, "the export group holds only what a drive holds");
                    let own = sc.get_arguments().filter(|a| !a.is_global_set() && a.get_id() != "help");
                    let own: Vec<&str> = own.map(|a| a.get_id().as_str()).collect();
                    assert_eq!(own, ["export"], "the export group takes nothing to write with");
                }
                (true, true) => {
                    panic!("`{at}` is a verb at the top level: make it a noun's (`library {}`)", sc.get_name())
                }
                (true, false) => assert!(children.is_empty(), "`{at}` has subcommands of its own: {children:?}"),
                (false, _) => {}
            }
            if top && let Some(alias) = sc.get_all_aliases().find(|a| IO_VERBS.contains(a)) {
                panic!("`{at}` is spelled `{alias}` at the top level: make it a noun's");
            }
            walk(sc, &at, false);
        }
    }
    let cmd = command();
    walk(&cmd, "locallibrary", true);
    let listed = io_commands(&cmd);
    let mut paths: Vec<&str> = listed.iter().map(|(p, _)| p.as_str()).collect();
    paths.sort();
    let mut expected = EXPORTS_AND_IMPORTS;
    expected.sort();
    assert_eq!(paths, expected, "add a new one to EXPORTS_AND_IMPORTS");
    let topic = cmd.find_subcommand(TOPIC).expect("the topic's group").clone().render_long_help().to_string();
    assert!(topic.starts_with("What goes out of locallibrary"), "the topic comes first:\n{topic}");
    let list = &topic[..topic.find("Usage:").expect("the group's usage")];
    for path in paths {
        assert!(list.contains(&format!("locallibrary {path} ")), "`{path}` missing from the topic:\n{topic}");
    }
}

/// A command's library or drive can be left out when one drive (or one library's) is plugged in
/// (`jobs_cmd::drive_or_default`). These still need it. `allow_missing_positional` fills it in
/// only when one positional follows, right after it: `playlist rename`, `tags rename` and `track
/// replace` take two, and `cues rename` and `cues color` are written with the cue's flags before
/// the name or colour (`cues rename Home --track 1 --hot A Drop`), where clap would take `Home`
/// for the name. `diff`, `merge` and `pack` take two, `export rename` names the one it renames,
/// and `collection export` the drive or folder it writes to.
const DRIVE_STILL_REQUIRED: [&str; 10] = [
    "collection export",
    "cues color",
    "cues rename",
    "diff",
    "export rename",
    "merge",
    "pack",
    "playlist rename",
    "tags rename",
    "track replace",
];

#[test]
fn a_library_or_drive_can_be_left_out_where_clap_can_tell() {
    use crate::completion::{Takes, takes};
    fn walk(cmd: &Command, path: &str, required: &mut Vec<String>) {
        for sc in cmd.get_subcommands() {
            let at = format!("{path} {}", sc.get_name()).trim_start().to_string();
            // By what it takes, as completion tells (not by its help, which a command may word its own way).
            let library = |a: &&clap::Arg| matches!(takes(a), Some(Takes::Drive | Takes::Export));
            if sc.get_positionals().filter(library).any(|a| a.is_required_set()) {
                required.push(at.clone());
            }
            walk(sc, &at, required);
        }
    }
    let mut required = Vec::new();
    walk(&command(), "", &mut required);
    required.sort();
    assert_eq!(required, DRIVE_STILL_REQUIRED, "make the export or drive an Option resolved by drive_or_default");
}

/// commands.md writes an argument the command line can leave out in brackets, so a bare `<export>`
/// or `<drive>` there is one the command needs.
#[test]
fn commands_md_brackets_every_library_the_command_line_can_leave_out() {
    let docs = include_str!("../../docs/commands.md").replace("\\|", "|");
    let root = command();
    let mut checked = 0;
    for span in docs.split('`').skip(1).step_by(2) {
        for placeholder in [" <export>", " <drive>"] {
            for (at, _) in span.match_indices(placeholder) {
                // `[<export> | <drive>]`: the other half of a bracketed choice, already optional.
                if span[..at].ends_with('|') {
                    continue;
                }
                let before = span[..at].trim_start_matches("locallibrary ");
                // `collection [info|...|diff <export>]`: the command, then the last alternative.
                let words = match before.rfind('|') {
                    Some(bar) => format!("{} {}", &before[..before.find('[').unwrap_or(0)], &before[bar + 1..]),
                    None => before.to_string(),
                };
                let (mut cmd, mut positional) = (&root, 0);
                for word in words.split_whitespace() {
                    match cmd.find_subcommand(word) {
                        Some(sub) => (cmd, positional) = (sub, 0),
                        None => positional += 1,
                    }
                }
                let Some(arg) = cmd.get_positionals().nth(positional) else { continue };
                assert!(
                    arg.is_required_set(),
                    "commands.md: `{span}` can leave out{placeholder}; write it as [{}]",
                    placeholder.trim()
                );
                checked += 1;
            }
        }
    }
    assert!(checked > 0, "no bare <export> or <drive> was checked");
}
