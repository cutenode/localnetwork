use super::*;

#[test]
fn queries_and_pasted_urls_parse() {
    let q = CallbackQuery::parse("code=abc%2B1&state=st&iss=https%3A%2F%2Fbsky.social");
    assert_eq!(q.code.as_deref(), Some("abc+1"));
    assert_eq!(q.state.as_deref(), Some("st"));
    assert_eq!(q.iss.as_deref(), Some("https://bsky.social"));
    let q = CallbackQuery::from_url(
        "http://127.0.0.1:53111/callback?error=access_denied&error_description=Access+denied&state=s#x",
    )
    .unwrap();
    assert_eq!(q.error_description.as_deref(), Some("Access denied"));
    assert!(q.refusal().unwrap().contains("declined"));
    assert!(CallbackQuery::from_url("http://127.0.0.1/callback").is_err());
    assert!(CallbackQuery::from_url("http://127.0.0.1/callback?foo=bar").is_err());
    // What the server says goes to a terminal: no escape sequences.
    let q = CallbackQuery::parse("error=x%1B&error_description=%1B%5D0%3Bowned%07%0Aline");
    let refusal = q.refusal().unwrap();
    assert!(!refusal.chars().any(char::is_control), "{refusal:?}");
    assert!(refusal.ends_with(" ]0;owned  line"), "{refusal:?}");
    let q = CallbackQuery::parse("error=bad%1B%5B2J");
    assert!(!q.refusal().unwrap().chars().any(char::is_control));
}

#[test]
fn the_listener_waits_for_the_sign_ins_own_redirect() {
    let (listener, redirect) = bind(0).unwrap();
    assert!(redirect.starts_with("http://127.0.0.1:") && redirect.ends_with("/callback"));
    let port = listener.local_addr().unwrap().port();
    let browser = std::thread::spawn(move || {
        let get = |target: &str| {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(s, "GET {target} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
            let mut out = String::new();
            let _ = std::io::Read::read_to_string(&mut s, &mut out);
            out
        };
        let favicon = get("/favicon.ico");
        // Anyone on this computer can find the port: a refusal or a code without the
        // sign-in's state is turned away, and the wait goes on.
        let no_state = get("/callback?error=access_denied&error_description=gotcha");
        let other_state = get("/callback?error=access_denied&state=guess");
        let page = get("/callback?code=c0de&state=st4te&iss=https%3A%2F%2Fpds.example");
        [favicon, no_state, other_state, page]
    });
    let request = wait(&listener, Duration::from_secs(10), &Ctx::silent(), |s| s == "st4te").unwrap();
    assert_eq!(request.query.code.as_deref(), Some("c0de"));
    assert_eq!(request.query.iss.as_deref(), Some("https://pds.example"));
    request.respond(true, "Signed in as @dj.example.com <ok>");
    let [favicon, no_state, other_state, page] = browser.join().unwrap();
    assert!(favicon.starts_with("HTTP/1.1 404"));
    assert!(no_state.starts_with("HTTP/1.1 400") && other_state.starts_with("HTTP/1.1 400"));
    assert!(page.contains("You're signed in to locallibrary"));
    assert!(page.contains("@dj.example.com &lt;ok&gt;"), "messages are escaped");
}

#[test]
fn an_endless_request_is_cut_off() {
    let (listener, _) = bind(0).unwrap();
    let port = listener.local_addr().unwrap().port();
    let (done, finished) = std::sync::mpsc::channel::<()>();
    std::thread::spawn(move || {
        // A request line that never ends, from a connection that stays open.
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let _ = s.write_all(&vec![b'a'; 4 * MAX_REQUEST as usize]);
        let mut real = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(real, "GET /callback?code=c&state=s HTTP/1.1\r\n\r\n").unwrap();
        let _ = finished.recv();
    });
    let started = Instant::now();
    let request = wait(&listener, Duration::from_secs(30), &Ctx::silent(), |s| s == "s").unwrap();
    // Read whole, the endless line would hold the listener until its 5 second read timeout.
    assert!(started.elapsed() < Duration::from_secs(4), "{:?}", started.elapsed());
    assert_eq!(request.query.code.as_deref(), Some("c"));
    drop(done);
}

#[test]
fn waiting_stops_at_the_deadline_or_when_cancelled() {
    let (listener, _) = bind(0).unwrap();
    let err = wait(&listener, Duration::from_millis(150), &Ctx::silent(), |_| true).unwrap_err();
    assert!(err.to_string().contains("no answer"), "{err}");
    let cancel = crate::CancelToken::new();
    cancel.cancel();
    let progress = crate::progress::NoProgress;
    let err = wait(&listener, Duration::from_secs(10), &Ctx::new(&progress, cancel), |_| true).unwrap_err();
    assert!(matches!(err, Error::Cancelled));
    // However long a caller asks for, the wait ends: no overflow working out when.
    let cancel = crate::CancelToken::new();
    cancel.cancel();
    let err = wait(&listener, Duration::MAX, &Ctx::new(&progress, cancel), |_| true).unwrap_err();
    assert!(matches!(err, Error::Cancelled));
}

#[test]
fn waits_are_said_in_seconds_then_whole_minutes() {
    let said = |secs| span(Duration::from_secs(secs));
    assert_eq!(
        [said(1), said(30), said(119), said(120), said(121)],
        ["1 second", "30 seconds", "119 seconds", "2 minutes", "3 minutes"]
    );
}

/// A listener handed over on this thread is listened on at its port, once, in place of binding
/// the port again, which whoever handed it over still holds.
#[test]
fn a_listener_handed_over_is_listened_on_once() {
    let held = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = held.local_addr().unwrap().port();
    crate::testing::listen_on_this_thread(held.try_clone().unwrap());
    let (listener, redirect) = bind(port).unwrap();
    assert_eq!(redirect, format!("http://127.0.0.1:{port}{CALLBACK_PATH}"));
    drop(listener);
    let e = bind(port).unwrap_err().to_string();
    assert!(e.starts_with(&format!("can't listen for the browser on 127.0.0.1:{port}: ")), "{e}");
}

use hegel::TestCase;
use hegel::generators as gs;

/// Someone else knocking on the listener while it waits.
#[derive(Debug, Clone, Copy)]
enum Stranger {
    Favicon,
    Post,
    NoState,
    OtherState,
}

/// What a browser sends for `target`, and the connection to read the answer from.
fn send(port: u16, method: &str, target: &str) -> TcpStream {
    let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
    write!(s, "{method} {target} HTTP/1.1\r\nHost: 127.0.0.1\r\nAccept: text/html\r\n\r\n").unwrap();
    s
}

fn answer_to(mut s: TcpStream) -> String {
    let mut out = String::new();
    let _ = s.read_to_string(&mut out);
    out
}

/// Whatever knocks first, only the redirect carrying the sign-in's state ends the wait, with
/// its query read as it was sent: requests for anything else get a 404 and redirects without
/// the state a 400. The page the browser is shown says how it went, with the message
/// escaped, and is as long as it says. With nobody else coming, the wait ends on time.
#[hegel::test(test_cases = 25)]
fn prop_only_the_sign_ins_own_redirect_ends_the_wait(tc: TestCase) {
    let alnum = || gs::text().alphabet("abcdefghijklmnopqrstuvwxyz0123456789").min_size(1).max_size(12);
    let state = tc.draw(alnum());
    let strangers = tc.draw(
        gs::vecs(gs::sampled_from(vec![Stranger::Favicon, Stranger::Post, Stranger::NoState, Stranger::OtherState]))
            .max_size(4),
    );
    let (code, iss) = (tc.draw(alnum()), tc.draw(gs::sampled_from(vec!["https://pds.example", "https://bsky.social"])));
    let query = format!("code={code}&state={state}&iss={}", iss.replace(':', "%3A").replace('/', "%2F"));

    let (listener, _) = bind(0).unwrap();
    let port = listener.local_addr().unwrap().port();
    // All of them connect before the wait starts, in order: none of them waits for another.
    let knocked: Vec<(Stranger, TcpStream)> = strangers
        .into_iter()
        .map(|s| {
            let other = format!("x{state}");
            let stream = match s {
                Stranger::Favicon => send(port, "GET", "/favicon.ico"),
                Stranger::Post => send(port, "POST", &format!("/callback?{query}")),
                Stranger::NoState => send(port, "GET", &format!("/callback?code={code}")),
                Stranger::OtherState => send(port, "GET", &format!("/callback?code={code}&state={other}")),
            };
            (s, stream)
        })
        .collect();
    let browser = send(port, "GET", &format!("{CALLBACK_PATH}?{query}"));
    let request = wait(&listener, Duration::from_secs(10), &Ctx::silent(), |s| s == state).unwrap();
    assert_eq!(request.query, CallbackQuery::parse(&query));
    assert_eq!(request.query.iss.as_deref(), Some(iss));

    let ok = tc.draw(gs::booleans());
    let message = tc.draw(gs::text().max_size(30));
    request.respond(ok, &message);
    let page = answer_to(browser);
    let (head, body) = page.split_once("\r\n\r\n").unwrap();
    assert!(head.starts_with("HTTP/1.1 200 OK") && head.contains("cache-control: no-vault"), "{head}");
    assert!(head.contains(&format!("content-length: {}\r\n", body.len())), "{head}");
    let heading = if ok { "You're signed in to locallibrary" } else { "locallibrary couldn't sign you in" };
    assert!(body.contains(&format!("<h1>{}</h1>", escape(heading))), "{body}");
    let escaped = message.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;");
    assert!(body.contains(&format!("<p>{escaped}</p>")), "{body}");
    for (s, stream) in knocked {
        let status = match s {
            Stranger::Favicon | Stranger::Post => "HTTP/1.1 404",
            Stranger::NoState | Stranger::OtherState => "HTTP/1.1 400",
        };
        assert!(answer_to(stream).starts_with(status), "{s:?}");
    }

    // Nobody else comes: the wait ends at its deadline, saying how long it was. Once a run it
    // waits a moment for nobody (each time would be a tenth of a second a case).
    static ONCE: std::sync::Once = std::sync::Once::new();
    let mut timeout = Duration::ZERO;
    ONCE.call_once(|| timeout = Duration::from_millis(50));
    let err = wait(&listener, timeout, &Ctx::silent(), |_| true).unwrap_err().to_string();
    assert!(err.contains(&format!("no answer from the browser within {}; sign in again", span(timeout))), "{err}");
}

/// Wait until a connection is in `listener`'s queue: `connect` can return before it gets there
/// (on macOS, now and then).
fn queued(listener: &TcpListener) {
    use mio::{Events, Interest, Poll, Token};
    let mut poll = Poll::new().unwrap();
    let mut queue = mio::net::TcpListener::from_std(listener.try_clone().unwrap());
    poll.registry().register(&mut queue, Token(0), Interest::READABLE).unwrap();
    let mut events = Events::with_capacity(1);
    poll.poll(&mut events, Some(Duration::from_secs(10))).unwrap();
    assert!(!events.is_empty(), "the connection never reached the listener");
}

/// A browser that came back before the deadline is answered even if the wait only gets to run
/// after it (a busy machine, a laptop asleep): the deadline turns nobody away who's already
/// waiting. With nobody waiting, or only someone without the sign-in's state, it ends as usual.
#[hegel::test(test_cases = 25)]
fn prop_a_browser_back_in_time_is_answered_after_the_deadline(tc: TestCase) {
    let state = tc.draw(gs::text().alphabet("abcdefghijklmnopqrstuvwxyz0123456789").min_size(1).max_size(12));
    let waiting = tc.draw(gs::booleans());
    let matches = tc.draw(gs::booleans());
    let sent = if matches { state.clone() } else { format!("x{state}") };
    let query = format!("code=c0de&state={sent}");

    let (listener, _) = bind(0).unwrap();
    let port = listener.local_addr().unwrap().port();
    // Connected and sent in full before the wait starts, with a deadline that has already passed.
    let browser = waiting.then(|| {
        let browser = send(port, "GET", &format!("{CALLBACK_PATH}?{query}"));
        queued(&listener);
        browser
    });
    let waited = wait(&listener, Duration::ZERO, &Ctx::silent(), |s| s == state);
    if waiting && matches {
        assert_eq!(waited.unwrap().query, CallbackQuery::parse(&query));
        return;
    }
    let err = waited.unwrap_err().to_string();
    assert!(err.contains("no answer from the browser within 0 seconds; sign in again"), "{err}");
    // Closed, the listener resets a connection it never took rather than leaving it hanging.
    drop(listener);
    if let Some(browser) = browser {
        let answer = answer_to(browser);
        assert!(answer.starts_with("HTTP/1.1 400"), "{answer:?}");
    }
}

/// What a stranger sends that isn't a request at all.
#[derive(Debug, Clone, Copy)]
enum Garbage {
    /// A request line that isn't UTF-8.
    NotText,
    /// A method and nothing else.
    OneWord,
    /// Nothing: connected, then hung up.
    Nothing,
}

/// Connections that don't send a request (a line that isn't text, a method alone, nothing at all)
/// are let go without an answer, and the wait goes on to the sign-in's own redirect.
#[hegel::test(test_cases = 15)]
fn prop_what_isnt_a_request_is_let_go(tc: TestCase) {
    use std::net::Shutdown;
    let strangers = tc.draw(
        gs::vecs(gs::sampled_from(vec![Garbage::NotText, Garbage::OneWord, Garbage::Nothing])).min_size(1).max_size(3),
    );
    let (listener, _) = bind(0).unwrap();
    let port = listener.local_addr().unwrap().port();
    let knocked: Vec<TcpStream> = strangers
        .iter()
        .map(|g| {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            match g {
                Garbage::NotText => s.write_all(b"GET /callback?\xff\xfe HTTP/1.1\r\n\r\n").unwrap(),
                Garbage::OneWord => s.write_all(b"GET\r\n\r\n").unwrap(),
                Garbage::Nothing => {}
            }
            s.shutdown(Shutdown::Write).unwrap();
            s
        })
        .collect();
    let browser = send(port, "GET", &format!("{CALLBACK_PATH}?code=c&state=st4te"));
    let request = wait(&listener, Duration::from_secs(10), &Ctx::silent(), |s| s == "st4te").unwrap();
    assert_eq!(request.query.code.as_deref(), Some("c"));
    request.respond(true, "ok");
    assert!(answer_to(browser).starts_with("HTTP/1.1 200 OK"));
    for (g, stream) in strangers.iter().zip(knocked) {
        assert_eq!(answer_to(stream), "", "{g:?}");
    }
}
