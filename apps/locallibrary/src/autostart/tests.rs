use super::*;

fn args(a: &[&str]) -> Vec<String> {
    a.iter().map(|s| s.to_string()).collect()
}

#[test]
fn plist_runs_watch_and_escapes_paths() {
    let p = plist(
        &args(&["/Users/r&b/.cargo/bin/locallibrary"]),
        &args(&["--vault", "/Volumes/<NAS>", "watch", "--pull"]),
        Path::new("/Users/r&b/Library/Logs/locallibrary-watch.log"),
    );
    assert!(p.contains("<string>local.locallibrary.watch</string>"));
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
    assert_eq!(definition(&program, &watch, Some(log)), plist(&program, &watch, log));
    assert_eq!(definition(&program, &watch, None), unit(&program, &watch));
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
    let p = plist(std::slice::from_ref(&exe), &args, Path::new(&log));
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
