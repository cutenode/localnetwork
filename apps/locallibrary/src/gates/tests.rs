use clap::{Command, CommandFactory};
#[cfg(feature = "account")]
use locallibrary::error::Reason;

use super::*;

/// The command at `path` under `cmd`.
#[cfg(feature = "account")]
fn find<'a>(cmd: &'a Command, path: &[&str]) -> Option<&'a Command> {
    path.iter().try_fold(cmd, |c, name| c.find_subcommand(name))
}

#[cfg(feature = "account")]
fn arg_hidden(cmd: &Command, id: &str) -> bool {
    cmd.get_arguments().find(|a| a.get_id() == id).unwrap_or_else(|| panic!("no {id}")).is_hide_set()
}

/// The command line, with what's behind a flag hidden as `known` has the flags.
fn tree(known: &Known) -> Command {
    let mut cmd = crate::Cli::command();
    hide(&mut cmd, known);
    cmd
}

#[cfg(feature = "account")]
fn everything_on() -> Known {
    Known(keys::ALL.to_vec())
}

/// With every flag off, each command behind one is hidden, and of a command that only reaches for
/// one with some arguments, only those; with every flag on, none of them is.
#[cfg(feature = "account")]
#[test]
fn what_a_flag_holds_back_is_hidden_while_its_off() {
    let (off, on) = (tree(&Known::default()), tree(&everything_on()));
    for held in HELD {
        let at = |cmd| find(cmd, held.path).unwrap_or_else(|| panic!("{:?} isn't a command", held.path));
        let (o, n) = (at(&off), at(&on));
        let args = if let Reach::Args(args) = held.reach { args } else { &[] };
        let whole = !matches!(held.reach, Reach::Args(_) | Reach::Unless(_));
        assert_eq!((o.is_hide_set(), n.is_hide_set()), (whole, false), "{:?}", held.path);
        for id in args {
            assert_eq!((arg_hidden(o, id), arg_hidden(n, id)), (true, false), "{:?} --{id}", held.path);
        }
    }
    let import = find(&off, &["settings", "import"]).unwrap();
    assert!(!arg_hidden(import, "drive"), "a drive or a file imports with publishing off");
}

/// Every command named for publishing (a noun's `publish` and `unpublish`), sharing with managers
/// (`share`) or the personal space, and every argument that reads what an account published, is
/// hidden while every flag is off: one added later can't be listed before its flag is on. What one
/// argument sends to a plugin's destination (`sets publish --to`) stays listed.
#[test]
fn nothing_named_for_a_flagged_feature_is_listed_while_its_flag_is_off() {
    fn walk(cmd: &Command, path: &str, listed: &mut Vec<String>) {
        for sc in cmd.get_subcommands().filter(|s| !s.is_hide_set()) {
            let at = format!("{path} {}", sc.get_name());
            let elsewhere =
                |h: &&Held| matches!(h.reach, Reach::Unless(_)) && at == format!("locallibrary {}", h.path.join(" "));
            if ["publish", "unpublish", "share", "personal-space"].contains(&sc.get_name())
                && !HELD.iter().any(|h| elsewhere(&h))
            {
                listed.push(at.clone());
            }
            let from_account = sc.get_arguments().filter(|a| !a.is_hide_set());
            let from_account = from_account.filter(|a| ["from_handle", "from_account"].contains(&a.get_id().as_str()));
            listed.extend(from_account.map(|a| format!("{at} --{}", a.get_id())));
            walk(sc, &at, listed);
        }
    }
    let mut listed = Vec::new();
    walk(&tree(&Known::default()), "locallibrary", &mut listed);
    assert!(listed.is_empty(), "listed with its flag off (give each a row in HELD): {listed:?}");
}

/// Reaching for something behind a flag that's off is refused, naming the flag, before anything
/// runs; the rest of the same command, taking down, or the flag on, runs.
#[cfg(feature = "account")]
#[test]
fn reaching_for_what_a_flag_holds_back_is_refused_while_its_off() {
    let dir = tempfile::tempdir().unwrap();
    let matches =
        |args: &[&str]| crate::Cli::command().try_get_matches_from([&["locallibrary"][..], args].concat()).unwrap();
    // An answer with nothing on, so nothing asks the website.
    locallibrary::testing::flags_answered(dir.path(), &[]);
    for (args, feature, flag) in [
        (&["settings", "publish"][..], "publishing to an Atmosphere account", keys::ATMOSPHERE_PUBLISHING),
        (&["sets", "publish", "last"], "publishing to an Atmosphere account", keys::ATMOSPHERE_PUBLISHING),
        (&["settings", "import", "--from-account"], "publishing to an Atmosphere account", keys::ATMOSPHERE_PUBLISHING),
        (
            &["sets", "share", "last", "--performer", "at:space/x"],
            "sharing sets with your managers",
            keys::ATMOSPHERE_PERSONAL_SPACE,
        ),
        (&["personal-space", "status"], "your personal space", keys::ATMOSPHERE_PERSONAL_SPACE),
    ] {
        let e = require(&matches(args), dir.path()).expect_err(&format!("{args:?}"));
        assert_eq!(e.to_string(), format!("{feature} isn't available yet"), "{args:?}");
        assert_eq!(
            (e.reason(), e.detail().fields.get("flag").cloned()),
            (Some(Reason::Unavailable), Some(flag.into()))
        );
    }
    // Taking down runs, and so does handing a set to a plugin's destination (whose plan checks).
    for args in [
        &["settings", "import", "A"][..],
        &["settings", "unpublish"],
        &["playlist", "unpublish", "--picks"],
        &["sets", "publish", "last", "--to", "echo:nowhere"],
        &["sets", "list"],
    ] {
        require(&matches(args), dir.path()).unwrap_or_else(|e| panic!("{args:?}: {e}"));
    }
    locallibrary::testing::flags_answered(dir.path(), keys::ALL);
    for args in [&["settings", "publish"][..], &["personal-space", "status"]] {
        require(&matches(args), dir.path()).unwrap_or_else(|e| panic!("{args:?}: {e}"));
    }
}

/// What's listed follows the vault's cache: on once it says so, never asking the website.
#[cfg(feature = "account")]
#[test]
fn known_reads_the_flags_the_cache_has_on() {
    let dir = tempfile::tempdir().unwrap();
    assert!(!Known::read(dir.path()).on(PUBLISHING), "no answer");
    locallibrary::testing::flags_answered(dir.path(), &[keys::ATMOSPHERE_PUBLISHING]);
    let known = Known::read(dir.path());
    assert!(known.on(PUBLISHING) && !known.on(PERSONAL_SPACE));
}

/// What no flag holds back runs in every build, one without the commands a flag holds back too.
#[test]
fn what_no_flag_holds_back_runs_in_every_build() {
    let dir = tempfile::tempdir().unwrap();
    for args in [&["sets", "list"][..], &["settings", "import", "A"]] {
        let matches = crate::Cli::command().try_get_matches_from([&["locallibrary"][..], args].concat()).unwrap();
        assert!(require(&matches, dir.path()).is_ok(), "{args:?}");
    }
}
