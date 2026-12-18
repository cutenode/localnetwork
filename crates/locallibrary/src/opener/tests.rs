use super::*;

#[test]
fn only_https_addresses_and_files_that_exist_are_opened() {
    let authorize = "https://bsky.social/oauth/authorize?client_id=a&request_uri=b";
    assert_eq!(web_address(authorize).unwrap(), authorize);
    // As parsed: the scheme and host in lower case, a path's other characters escaped.
    assert_eq!(web_address("HTTPS://Bsky.Social").unwrap(), "https://bsky.social/");
    assert_eq!(web_address("https://bsky.app/caf\u{e9}'s").unwrap(), "https://bsky.app/caf%C3%A9's");
    for refused in [
        "http://bsky.social/",
        "file:///etc/passwd",
        "ms-msdt:/id PCWDiagnostic",
        "search-ms:query=x",
        "-a Calculator",
        "https://",
        "https://a.example/ x",
        "https://a.example/\u{1b}]8;;x",
        "https://a.example/\"&calc",
        // Regressions: these began with `https://`, so they went to the browser.
        "https://@",
        "https://me@a.example/",
        "https://me:secret@a.example/",
        "https://:secret@a.example/",
        "https://a.example@localhost/",
        "https://localhost:8080/",
        "https://127.0.0.1/",
        "https://192.168.1.1/admin",
        "https://[::1]/",
        "https://a b/",
        "https://%zz/",
    ] {
        assert!(web_address(refused).is_err(), "{refused}");
        assert!(open_url(refused).is_err(), "{refused}");
    }
    let dir = tempfile::tempdir().unwrap();
    let err = open_file(&dir.path().join("missing.html")).unwrap_err();
    assert_eq!(err.code(), "not_found", "{err}");
    assert!(open_file(dir.path()).is_err(), "a folder isn't a file");
    let password = web_address("https://me:secret@a.example/").unwrap_err().to_string();
    assert!(password.contains("user name or password") && !password.contains("secret"), "{password}");
}

/// Only an `https:` address on the internet, without a user name or password and with nothing in
/// it that could end it early (spaces, control characters, quotes), is handed to the browser, as
/// the URL parser writes it out.
#[hegel::test(test_cases = 300)]
fn prop_only_plain_https_addresses_go_to_the_browser(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let scheme = tc.draw(gs::sampled_from(vec!["https://", "HTTPS://", "http://", "file://", "javascript:", ""]));
    let user = tc.draw(gs::sampled_from(vec!["", "@", "me@", "me:pw@", ":pw@"]));
    let host =
        tc.draw(gs::sampled_from(vec!["bsky.app", "8.8.8.8", "localhost", "127.0.0.1", "10.0.0.1", "[fe80::1]"]));
    let rest = tc.draw(gs::text().max_size(12));
    let url = format!("{scheme}{user}{host}/{rest}");
    let https = scheme.eq_ignore_ascii_case("https://");
    let clean = !url.chars().any(|c| c.is_whitespace() || c.is_control() || c == '"');
    let public = matches!(host, "bsky.app" | "8.8.8.8");
    let given = web_address(&url);
    assert_eq!(given.is_ok(), https && clean && matches!(user, "" | "@") && public, "{url:?}: {given:?}");
    if let Ok(given) = given {
        assert_eq!(given, reqwest::Url::parse(&url).unwrap().as_str(), "{url:?}");
    }
}

/// Nothing that isn't a plain `https:` address reaches the browser, and nothing but an existing
/// file reaches its app: each is refused before anything is started. (Only refused targets are
/// drawn, so a passing run starts nothing.)
#[hegel::test(test_cases = 100)]
#[hegel::explicit_test_case(scheme = "https://", rest = "a.example/ x".to_string(), kind = 0u8)]
#[hegel::explicit_test_case(scheme = "file://", rest = "etc/passwd".to_string(), kind = 1u8)]
#[hegel::explicit_test_case(scheme = "", rest = "".to_string(), kind = 2u8)]
fn prop_only_addresses_and_files_that_can_be_opened_are_handed_over(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let scheme = tc.draw(gs::sampled_from(vec!["https://", "http://", "file://", "javascript:", "-a ", ""]));
    let rest = tc.draw(gs::text().max_size(10));
    // A missing file, a folder, an empty path.
    let kind = tc.draw(gs::integers::<u8>().max_value(2));
    let url = match scheme {
        // Something that ends it early: refused, whatever comes before.
        "https://" => format!("{scheme}{rest}\"x"),
        _ => format!("{scheme}{rest}"),
    };
    let refused = open_url(&url).unwrap_err();
    assert_eq!(refused.code(), "invalid", "{url:?}");
    assert!(refused.to_string().contains("only https:// addresses"), "{refused}");

    let dir = tempfile::tempdir().unwrap();
    let target = match kind {
        0 => dir.path().join(format!("missing {rest}.html").replace('/', "_").replace('\0', "")),
        1 => dir.path().to_path_buf(),
        _ => std::path::PathBuf::new(),
    };
    let err = open_file(&target).unwrap_err();
    match kind {
        2 => assert!(matches!(err, Error::Io { .. }), "an empty path: {err}"),
        _ => assert_eq!(err.code(), "not_found", "{target:?}: {err}"),
    }
}

#[cfg(unix)]
use loclib_format::test_util::FakeTools;

/// The system's opener gets exactly what was asked as its one argument (an address as parsed, a
/// file by its absolute path, whatever its name), and nothing for a file that isn't there; when
/// the opener fails, the error names it and how it ended.
#[cfg(unix)]
#[hegel::test(test_cases = 20)]
fn prop_the_opener_gets_exactly_what_was_asked(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let mut fake = FakeTools::new();
    let program = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    let name: String = tc.draw(gs::text().alphabet("ab -'\"$é").min_size(1).max_size(10));
    let kind = tc.draw(gs::sampled_from(vec!["address", "file", "missing file"]));
    let target = match kind {
        "address" => format!("https://bsky.app/{}", name.replace([' ', '"'], "_")),
        _ => fake.dir().join(&name).display().to_string(),
    };
    if kind == "file" {
        std::fs::write(&target, "").unwrap();
    }
    // An address goes as parsed, `é` escaped.
    let arg = match kind {
        "address" => reqwest::Url::parse(&target).unwrap().to_string(),
        _ => target.clone(),
    };
    let opens = tc.draw(gs::booleans());
    if opens {
        fake.answer(program, &[&arg], "");
    } else {
        fake.refuse(program, &[&arg], "no application knows how to open it");
    }

    let opened = if kind == "address" { open_url(&target) } else { open_file(Path::new(&target)) };
    let ran = fake.calls();
    if kind == "missing file" {
        assert!(matches!(opened, Err(Error::NotFound(_))) && ran.is_empty(), "{opened:?}");
        return;
    }
    assert_eq!(ran, [loclib_format::Cmd::new(program, &[&arg])]);
    match opened {
        Ok(()) => assert!(opens),
        Err(Error::External { command, message }) => {
            assert!(!opens && command == program && message.contains("exit status: 1"))
        }
        Err(e) => panic!("{e}"),
    }
}

/// With [`NO_OPEN`] set, or [`never_open`] called, nothing is started: an address or a file
/// fails to open, and an address to copy, as if there were no opener or clipboard tool, and the
/// system's are never run.
#[cfg(all(unix, debug_assertions))]
#[test]
fn a_test_opens_nothing() {
    let fake = FakeTools::new();
    let program = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    let file = fake.dir().join("page.html");
    std::fs::write(&file, "").unwrap();
    let not_run = format!("{program} failed: not run: {NO_OPEN} is set");
    // SAFETY: nextest gives each test a process of its own, and no other thread of it reads the
    // environment while the test runs.
    unsafe { std::env::set_var(NO_OPEN, "1") };
    let by_env = [open_url("https://accounts.google.com/o/oauth2/v2/auth"), open_file(&file)];
    let copied_by_env = copy_url("https://bsky.app/");
    unsafe { std::env::remove_var(NO_OPEN) };
    never_open();
    let by_call = [open_url("https://accounts.google.com/o/oauth2/v2/auth"), open_file(&file)];
    for copied in [copied_by_env, copy_url("https://bsky.app/")] {
        assert!(copied.is_err_and(|e| e.to_string().ends_with(&format!("not run: {NO_OPEN} is set"))));
    }
    for opened in by_env.iter().chain(&by_call) {
        assert_eq!(opened.as_ref().map_err(ToString::to_string), Err(not_run.clone()));
    }
    assert!(fake.calls().is_empty(), "a tool was run: {:?}", fake.calls());
}

/// With no opener on the system, opening an address or a file fails naming the opener and why it
/// couldn't be started.
#[cfg(unix)]
#[hegel::test(test_cases = 10)]
fn prop_a_missing_opener_is_named(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let fake = FakeTools::new();
    let program = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    let name: String = tc.draw(gs::text().alphabet("abc").min_size(1).max_size(8));
    let file = fake.dir().join(&name);
    std::fs::write(&file, "").unwrap();
    let opened = match tc.draw(gs::booleans()) {
        true => open_url(&format!("https://bsky.app/{name}")),
        false => open_file(&file),
    };
    // ENOENT, as the system says it.
    let not_found = std::io::Error::from_raw_os_error(2).to_string();
    match opened {
        Err(Error::External { command, message }) => assert_eq!((command.as_str(), message), (program, not_found)),
        other => panic!("{other:?}"),
    }
}

/// The link is piped into the system's clipboard program, which has to take it all and succeed;
/// one that fails is an error naming it. Only `https:` addresses are copied.
#[cfg(unix)]
#[test]
fn a_link_is_piped_to_the_clipboard_program() {
    let mut fake = FakeTools::new();
    // SAFETY: as above.
    unsafe { std::env::remove_var("WAYLAND_DISPLAY") };
    let (program, args): (&str, &[&str]) =
        if cfg!(target_os = "macos") { ("pbcopy", &[]) } else { ("xclip", &["-selection", "clipboard"]) };
    let url = "https://bsky.social/oauth/authorize?a=1";
    fake.answer(program, args, "");
    copy_url(url).unwrap();
    let ran = fake.calls();
    assert_eq!((ran[0].program.as_str(), ran[0].input.as_deref()), (program, Some(format!("{url}\n").as_str())));
    assert!(copy_url("http://bsky.social/").is_err(), "only https:// addresses");
    assert_eq!(fake.calls().len(), 1, "nothing run for a refused address");

    let mut fake = FakeTools::new();
    fake.refuse(program, args, "no display");
    let e = copy_url(url).unwrap_err().to_string();
    assert!(e.contains(program) && e.contains("exit status: 1"), "{e}");

    // On Linux under Wayland, its own clipboard program.
    if !cfg!(target_os = "macos") {
        let mut fake = FakeTools::new();
        fake.answer("wl-copy", &[], "");
        // SAFETY: as above.
        unsafe { std::env::set_var("WAYLAND_DISPLAY", "wayland-0") };
        let copied = copy_url(url);
        unsafe { std::env::remove_var("WAYLAND_DISPLAY") };
        copied.unwrap();
        assert_eq!(fake.calls()[0].program, "wl-copy");
    }
}

/// Piping, as the clipboard programs are run on every system (`clip` on Windows): the program
/// gets the text and has to succeed (`sort`, which every system has, here), and one that isn't
/// there is an error naming it.
#[test]
fn text_is_piped_to_a_program_that_takes_it() {
    use std::process::Command;
    pipe(Command::new("sort"), "https://bsky.social/oauth/authorize?a=1").unwrap();
    let e = pipe(Command::new("no-such-clipboard-program"), "https://bsky.social/").unwrap_err();
    assert!(e.to_string().contains("no-such-clipboard-program"), "{e}");
}
