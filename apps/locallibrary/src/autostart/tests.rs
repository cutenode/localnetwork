use super::*;

fn args(a: &[&str]) -> Vec<String> {
    a.iter().map(|s| s.to_string()).collect()
}

#[test]
fn plist_runs_watch_and_escapes_paths() {
    let p = plist(
        "local.locallibrary.watch.0123abcd",
        &args(&["/Users/r&b/.cargo/bin/locallibrary"]),
        &args(&["--vault", "/Volumes/<NAS>", "watch", "--pull"]),
        Path::new("/Users/r&b/Library/Logs/locallibrary-watch.log"),
    );
    assert!(p.contains("<key>Label</key>\n  <string>local.locallibrary.watch.0123abcd</string>"));
    assert!(p.contains(
        "    <string>/Users/r&amp;b/.cargo/bin/locallibrary</string>\n    <string>--vault</string>\n    \
             <string>/Volumes/&lt;NAS&gt;</string>\n    <string>watch</string>\n    <string>--pull</string>\n  </array>"
    ));
    assert!(p.contains("<key>StandardErrorPath</key>\n  <string>/Users/r&amp;b/Library/Logs/locallibrary-watch.log"));
}

#[test]
fn unit_quotes_each_argument() {
    let u = unit(
        &args(&["/home/dj/.cargo/bin/locallibrary"]),
        &args(&["--vault", "/mnt/100% \"mine\" $HOME", "watch", "--pull"]),
    );
    assert!(u.contains(
        r#"ExecStart="/home/dj/.cargo/bin/locallibrary" "--vault" "/mnt/100%% \"mine\" $$HOME" "watch" "--pull""#
    ));
    assert!(u.contains("WantedBy=default.target"));
}

/// Given where to log (as macOS has it), the agent is launchd's; without, systemd's.
#[test]
fn an_agent_with_a_log_is_launchds_and_without_one_systemds() {
    let (program, watch) = (args(&["/bin/locallibrary"]), args(&["watch"]));
    let log = Path::new("/Users/dj/Library/Logs/locallibrary-watch.log");
    assert_eq!(definition("label", &program, &watch, Some(log)), plist("label", &program, &watch, log));
    assert_eq!(definition("label", &program, &watch, None), unit(&program, &watch));
}

use hegel::TestCase;
use hegel::generators as gs;

/// The text in `s` as XML has it.
fn unescape_xml(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}

/// Any executable and arguments (markup, quotes, `%`, `$`, spaces and all) come back out of the
/// launchd agent's `ProgramArguments` as they went in, one `<string>` each, and nothing of them
/// is left unescaped to be read as markup.
#[hegel::test(test_cases = 200)]
fn prop_plist_arguments_read_back(tc: TestCase) {
    let exe = tc.draw(gs::text().min_size(1).max_size(20));
    let args = tc.draw(gs::vecs(gs::text().max_size(20)).max_size(6));
    let log = tc.draw(gs::text().min_size(1).max_size(20));
    let want: Vec<String> = std::iter::once(exe.clone()).chain(args.clone()).collect();
    // A line break would read as two lines: not something a path or flag holds.
    tc.assume(want.iter().chain([&log]).all(|a| !a.contains('\n') && !a.contains('\r')));
    let p = plist("label", std::slice::from_ref(&exe), &args, Path::new(&log));
    let array = &p[p.find("<array>\n").unwrap() + 8..p.find("  </array>").unwrap()];
    let read: Vec<String> = array
        .lines()
        .map(|l| {
            let inner = l.strip_prefix("    <string>").and_then(|l| l.strip_suffix("</string>"));
            let inner = inner.unwrap_or_else(|| panic!("not one argument: {l:?}\n{p}"));
            assert!(!inner.contains('<') && !inner.contains('>'), "markup in an argument: {l:?}");
            unescape_xml(inner)
        })
        .collect();
    assert_eq!(read, want, "{p}");
    for key in ["StandardOutPath", "StandardErrorPath"] {
        let start = format!("<key>{key}</key>\n  <string>");
        let at = p.find(&start).unwrap_or_else(|| panic!("no {key}: {p}"));
        let value = &p[at + start.len()..];
        let value = &value[..value.find("</string>").unwrap()];
        assert!(!value.contains('<'), "markup in the log's path: {p}");
        assert_eq!(unescape_xml(value), Path::new(&log).display().to_string(), "{p}");
    }
}

/// systemd's `ExecStart` words, read back: double-quoted, a backslash escaping the next
/// character, `%%` and `$$` for a literal `%` and `$`.
fn exec_words(line: &str) -> Vec<String> {
    let (mut words, mut chars) = (Vec::new(), line.chars().peekable());
    while let Some(c) = chars.next() {
        match c {
            ' ' => {}
            '"' => {
                let mut w = String::new();
                loop {
                    match chars.next().expect("a closing quote") {
                        '"' => break,
                        '\\' => w.push(chars.next().expect("an escaped character")),
                        c @ ('%' | '$') => {
                            assert_eq!(chars.next(), Some(c), "a lone {c} in {line:?}");
                            w.push(c);
                        }
                        c => w.push(c),
                    }
                }
                words.push(w);
            }
            c => panic!("{c:?} outside quotes in {line:?}"),
        }
    }
    words
}

/// Any executable and arguments come back out of the systemd unit's `ExecStart` as they went in:
/// each quoted, with no `%` specifier or `$` variable left for systemd to expand.
#[hegel::test(test_cases = 200)]
fn prop_unit_arguments_read_back(tc: TestCase) {
    let exe = tc.draw(gs::text().min_size(1).max_size(20));
    let args = tc.draw(gs::vecs(gs::text().max_size(20)).max_size(6));
    let want: Vec<String> = std::iter::once(exe.clone()).chain(args.clone()).collect();
    // A line break would end the setting: not something a path or flag holds.
    tc.assume(want.iter().all(|a| !a.contains('\n') && !a.contains('\r')));
    let u = unit(std::slice::from_ref(&exe), &args);
    let line = u.lines().find_map(|l| l.strip_prefix("ExecStart=")).unwrap_or_else(|| panic!("{u}"));
    assert_eq!(exec_words(line), want, "{u}");
}

/// The launchd domain the agent and drive writes' jobs go in is the user running locallibrary's:
/// the owner of what it makes.
#[cfg(unix)]
#[test]
fn uid_is_the_user_running_locallibrary() {
    use std::os::unix::fs::MetadataExt;
    let made = tempfile::NamedTempFile::new().unwrap();
    assert_eq!(made.as_file().metadata().unwrap().uid(), uid());
}

/// Homebrew's executable is named by its `opt` link, which `brew upgrade` points at the new
/// version, rather than its version's folder, which the upgrade removes. Without the link (or
/// outside a version's folder) it's named as it is.
#[test]
fn a_homebrew_executable_is_named_by_the_link_upgrades_keep() {
    let prefix = tempfile::tempdir().unwrap();
    let cellar = prefix.path().join("Cellar/locallibrary/0.1.0/bin/locallibrary");
    let opt = prefix.path().join("opt/locallibrary/bin/locallibrary");
    assert_eq!(lasting(&cellar), cellar, "no link yet");
    std::fs::create_dir_all(opt.parent().unwrap()).unwrap();
    std::fs::write(&opt, b"").unwrap();
    assert_eq!(lasting(&cellar), opt);
    for kept in [prefix.path().join("Cellar/locallibrary"), prefix.path().join("bin/locallibrary")] {
        assert_eq!(lasting(&kept), kept);
    }
}

/// Whatever an executable's path, it's named by Homebrew's link when it's in a version's folder
/// of a Cellar (the innermost) and the link is there, and as it is otherwise.
#[hegel::test(test_cases = 50)]
fn prop_an_executable_is_named_where_upgrades_keep_it(tc: TestCase) {
    let prefix = tempfile::tempdir().unwrap();
    let words = || gs::sampled_from(vec!["bin", "locallibrary", "0.1.0", "Cellar", "opt", "libexec"]);
    let path: Vec<&str> = tc.draw(gs::vecs(words()).min_size(1).max_size(6));
    let under = |words: &[&str]| words.iter().fold(prefix.path().to_path_buf(), |p, w| p.join(w));
    let exe = under(&path);
    let cellar = path.iter().rposition(|w| *w == "Cellar").filter(|i| path.len() > i + 2);
    let opt = cellar.map(|i| under(&path[..i]).join("opt").join(path[i + 1]).join(path[i + 3..].join("/")));
    let linked = tc.draw(gs::booleans());
    if let (Some(opt), true) = (&opt, linked) {
        std::fs::create_dir_all(opt).unwrap();
    }
    let want = match (opt, linked) {
        (Some(opt), true) => opt,
        _ => exe.clone(),
    };
    assert_eq!(lasting(&exe), want, "{path:?}");
}

use crate::scheduler::{Recorded, scheduler_on_this_thread};

/// The OSes an agent can be installed on.
const OSES: [&str; 2] = ["macos", "linux"];

/// Agents put on or taken off from this thread go to a scheduler for `os` recording what it's
/// asked, with its home in `home`. What the one before it was asked, a line each.
fn record(os: &'static str, home: &Path) -> Vec<String> {
    let recorded = scheduler_on_this_thread(Some(Recorded { os, home: home.into(), uid: 501, ..Recorded::default() }));
    recorded.map(|r| r.commands.iter().map(|c| c.join(" ")).collect()).unwrap_or_default()
}

/// The commands installing the agent `name` from `file` asks for.
fn starting(os: &str, name: &str, file: &Path) -> Vec<String> {
    match os {
        "macos" => {
            vec![format!("launchctl bootout gui/501/{name}"), format!("launchctl bootstrap gui/501 {}", file.display())]
        }
        _ => ["daemon-reload".into(), format!("enable {name}"), format!("restart {name}")]
            .map(|c: String| format!("systemctl --user {c}"))
            .into(),
    }
}

/// The commands removing the agent `name` asks for.
fn stopping(os: &str, name: &str) -> Vec<String> {
    match os {
        "macos" => vec![format!("launchctl bootout gui/501/{name}")],
        _ => vec![format!("systemctl --user disable --now {name}"), "systemctl --user daemon-reload".into()],
    }
}

/// What an agent watching `vault` runs.
fn watching(vault: &Path) -> Vec<String> {
    args(&["--vault", &vault.display().to_string(), "watch", "--pull"])
}

/// The agent watching `vault` on `os` in `home`: its name, and its definition's file.
fn agent(os: &'static str, home: &Path, vault: Option<&Path>) -> (String, PathBuf) {
    record(os, home);
    let s = Scheduler::here().unwrap();
    let a = Agent::of(&s, vault).unwrap();
    (a.name, a.file)
}

/// Two vaults each get an agent of their own, named by the vault: installing the second asks
/// nothing of the first's, and uninstalling one leaves the other.
#[test]
fn each_vault_has_an_agent_of_its_own() {
    for os in OSES {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let (a, b) = (dir.path().join("a"), dir.path().join("b"));
        let ((a_name, a_file), (b_name, b_file)) = (agent(os, &home, Some(&a)), agent(os, &home, Some(&b)));
        assert_ne!(a_name, b_name, "{os}");
        for (vault, name) in [(&a, &a_name), (&b, &b_name)] {
            assert!(name.contains(&vault_id(vault)), "{os}: {name}");
        }
        record(os, &home);
        let (written, log) = install(&watching(&a)).unwrap();
        assert_eq!(written, a_file, "{os}");
        let want_log = match os {
            "macos" => home.join(format!("Library/Logs/locallibrary-watch-{}.log", vault_id(&a))).display().to_string(),
            _ => format!("journalctl --user -u {a_name}"),
        };
        assert_eq!(log, want_log, "{os}");
        assert_eq!(record(os, &home), starting(os, &a_name, &a_file), "{os}");
        install(&watching(&b)).unwrap();
        assert_eq!(record(os, &home), starting(os, &b_name, &b_file), "{os}");
        assert!(a_file.exists() && b_file.exists(), "{os}");
        assert!(installed(&Some(a.clone())) && installed(&Some(b.clone())), "{os}");
        record(os, &home);

        assert_eq!(uninstall(&Some(a.clone())).unwrap(), Some(a_file.clone()), "{os}");
        assert_eq!(record(os, &home), stopping(os, &a_name), "{os}");
        assert!(!a_file.exists() && b_file.exists(), "{os}");
        assert!(!installed(&Some(a.clone())) && installed(&Some(b.clone())), "{os}");
        assert_eq!(uninstall(&Some(a.clone())).unwrap(), None, "{os}");
        assert_eq!(record(os, &home), Vec::<String>::new(), "{os}");
        record(os, &home);
        uninstall(&Some(b)).unwrap();

        // Run with no `--vault`, it watches the default vault.
        let (default_name, default_file) = agent(os, &home, Some(&root(&None)));
        assert_eq!(install(&args(&["watch", "--pull"])).unwrap().0, default_file, "{os}");
        assert_eq!(record(os, &home), starting(os, &default_name, &default_file), "{os}");
        assert!(installed(&None), "{os}");
        scheduler_on_this_thread(None);
    }
}

/// The agent installed under the one name every vault shared before is this vault's when it
/// watches it: it counts as installed, and installing or uninstalling takes it out. One watching
/// another vault is left as it is, asked nothing.
#[test]
fn the_shared_agent_goes_only_with_the_vault_it_watches() {
    for os in OSES {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let (a, b) = (dir.path().join("a"), dir.path().join("b"));
        let (shared_name, shared_file) = agent(os, &home, None);
        let (a_name, a_file) = agent(os, &home, Some(&a));
        let (b_name, b_file) = agent(os, &home, Some(&b));
        let log = (os == "macos").then(|| home.join("Library/Logs/locallibrary-watch.log"));
        let watch_a = args(&["--vault", &a.display().to_string(), "watch", "--pull"]);
        let shared = definition(&shared_name, &args(&["/bin/locallibrary"]), &watch_a, log.as_deref());
        std::fs::create_dir_all(shared_file.parent().unwrap()).unwrap();
        std::fs::write(&shared_file, &shared).unwrap();
        record(os, &home);

        assert!(installed(&Some(a.clone())) && !installed(&Some(b.clone())), "{os}");
        install(&watching(&b)).unwrap();
        assert_eq!(record(os, &home), starting(os, &b_name, &b_file), "{os}");
        assert_eq!(std::fs::read_to_string(&shared_file).unwrap(), shared, "{os}");
        assert_eq!(uninstall(&Some(b)).unwrap(), Some(b_file), "{os}");
        record(os, &home);

        install(&watching(&a)).unwrap();
        let want = [stopping(os, &shared_name), starting(os, &a_name, &a_file)].concat();
        assert_eq!(record(os, &home), want, "{os}");
        assert!(!shared_file.exists() && a_file.exists(), "{os}");

        // Uninstalled with only the shared one there, that one goes.
        std::fs::remove_file(&a_file).unwrap();
        std::fs::write(&shared_file, &shared).unwrap();
        record(os, &home);
        assert_eq!(uninstall(&Some(a.clone())).unwrap(), Some(shared_file.clone()), "{os}");
        assert_eq!(record(os, &home), stopping(os, &shared_name), "{os}");
        assert!(!shared_file.exists(), "{os}");
        scheduler_on_this_thread(None);
    }
}

/// While `$LOCALLIBRARY_VOLUMES` hides this machine's drives, no agent is put on the scheduler:
/// nothing is written or asked.
#[test]
fn no_agent_is_installed_while_drives_are_hidden() {
    for os in OSES {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        record(os, &home);
        locallibrary::testing::volumes_on_this_thread(Some(vec![dir.path().join("volumes")]));
        let e = install(&watching(&dir.path().join("vault"))).unwrap_err().to_string();
        locallibrary::testing::volumes_on_this_thread(None);
        assert!(e.contains("LOCALLIBRARY_VOLUMES is set"), "{os}: {e}");
        assert_eq!(record(os, &home), Vec::<String>::new(), "{os}");
        assert!(!home.exists(), "{os}");
        scheduler_on_this_thread(None);
    }
}

/// An agent can be installed only where launchd or systemd runs it.
#[test]
fn only_macos_and_linux_have_agents() {
    let dir = tempfile::tempdir().unwrap();
    for os in ["macos", "linux", "windows", "freebsd"] {
        record(os, dir.path());
        let s = Scheduler::here().unwrap();
        assert_eq!(Agent::of(&s, None).is_some(), OSES.contains(&os), "{os}");
    }
    record("windows", dir.path());
    assert!(!supported());
    let e = install(&watching(&dir.path().join("vault"))).unwrap_err().to_string();
    assert!(e.contains("on Windows, make a Task Scheduler task"), "{e}");
    record("linux", dir.path());
    assert!(supported());
    scheduler_on_this_thread(None);
}

/// A vault's short name is the same each time and differs between vaults.
#[hegel::test(test_cases = 100)]
fn prop_each_vault_has_its_own_short_name(tc: TestCase) {
    let (a, b) = (tc.draw(gs::text().min_size(1)), tc.draw(gs::text().min_size(1)));
    let (a_id, b_id) = (vault_id(Path::new(&a)), vault_id(Path::new(&b)));
    assert_eq!(a_id, vault_id(Path::new(&a)));
    assert!(a_id.len() == 8 && a_id.chars().all(|c| c.is_ascii_hexdigit()), "{a_id}");
    assert_eq!(a_id == b_id, a == b, "{a:?} {b:?}");
}

/// A definition `watch --install` wrote, launchd's or systemd's, watches exactly the vault it
/// names after `--vault`, whatever the paths hold; one naming none watches the default vault.
#[hegel::test(test_cases = 200)]
fn prop_a_definition_watches_the_vault_it_names(tc: TestCase) {
    let launchd = tc.draw(gs::booleans());
    let path = || gs::text().min_size(1).max_size(12);
    let (named, other) = (tc.draw(path()), tc.draw(path()));
    tc.assume([&named, &other].iter().all(|p| !p.contains('\n') && !p.contains('\r')));
    let log = launchd.then(|| Path::new("/logs/watch.log"));
    let text = |a: &[String]| definition("label", &args(&["/bin/locallibrary"]), a, log);
    let given = text(&args(&["--vault", &named, "watch", "--pull", "--sync-group"]));
    assert!(watches(&given, Path::new(&named), launchd), "{given}");
    assert_eq!(watches(&given, Path::new(&other), launchd), named == other, "{other:?} in {given}");
    let default = text(&args(&["watch", "--pull"]));
    assert!(watches(&default, &root(&None), launchd), "{default}");
    assert!(!watches(&default, Path::new(&other), launchd) || Path::new(&other) == root(&None), "{default}");
}
