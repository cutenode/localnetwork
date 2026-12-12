use super::*;

fn lines(l: Vec<(&'static str, &'static str, String)>) -> Vec<String> {
    l.into_iter().map(|(_, title, text)| format!("{title}: {text}")).collect()
}

/// What the DJ reads before allowing publishing names each thing publishing is then allowed, and
/// says the record types it writes may be deleted too.
#[test]
fn what_publishing_asks_for_names_everything_it_gets() {
    use locallibrary::atmosphere::{PUBLISH_SCOPES, UPLOAD_SCOPE};
    let (records, _) = ASKS.split_once(", to upload").unwrap();
    let writes_and_deletes = records.contains("to write and delete your ");
    for scope in PUBLISH_SCOPES.into_iter().chain([UPLOAD_SCOPE]) {
        let may_delete = scope.starts_with("repo:") && !scope.contains('?');
        let name = match scope.split('?').next().unwrap().rsplit(['.', ':']).next().unwrap() {
            "settings" => "My Settings",
            "lock" => "locks of your libraries",
            "profile" => "profile",
            "set" => "sets",
            "recording" => "recordings",
            "picks" => "Picks",
            "playlist" => "shared playlists",
            "keybinds" => "player keys",
            "requestIndex" => "ask Local Network's directory to read your account again",
            "audio/*" => "to upload recordings",
            other => panic!("{other} isn't named in {ASKS:?}"),
        };
        assert!(ASKS.contains(name), "{name}");
        if scope.starts_with("repo:") {
            assert!(records.contains(name), "{name}");
            assert_eq!(writes_and_deletes, may_delete, "{name}");
        }
    }
}

/// Every section a profile record can hold reads as one line; empty ones are left out, and so are
/// sections older versions wrote.
#[test]
fn a_profile_record_reads_as_a_line_per_section() {
    let record = json!({
        "headline": "Techno warm-ups",
        "sets": { "total": { "atLeast": 50 }, "since": 2019, "medianTracks": 18 },
        "tempo": { "low": 122, "high": 128, "median": 125 },
        "energy": { "high": 50, "mid": 30, "low": 20 },
        "genres": [{ "name": "Techno", "share": 80 }, { "name": "House", "share": 20 }],
        "artists": [{ "name": "Floorplan", "share": 5 }],
        "era": { "medianYear": 2019 },
        "library": { "tracks": { "count": 1200 }, "playlists": {} },
        "players": [{ "model": "CDJ-3000" }, { "model": "DJM-A9" }],
        "style": { "quantize": "off" },
    });
    assert_eq!(
        lines(profile_lines(&record)),
        [
            "Sets: 50+ since 2019, 18 tracks in a typical set",
            "Energy: high 50%, mid 30%, low 20%",
            "Genres: Techno 80%, House 20%",
            "Artists: Floorplan 5%",
            "Era: half released by 2019",
            "Library: 1200 tracks, ? playlists",
            "Players: CDJ-3000, DJM-A9",
        ]
    );
    assert!(profile_lines(&json!({})).is_empty());
}

#[test]
fn a_set_record_reads_as_its_details_and_tracks() {
    let record = json!({
        "title": "Friday",
        "date": "2026-10-03",
        "kind": "club",
        "venue": "Warehouse",
        "location": { "locality": "London", "country": "GB" },
        "playedWith": [{ "name": "DJ Two" }, { "name": "Partner", "did": "did:plc:abc" }],
        "event": "at://did:plc:abc/x.event/1",
        "links": [
            { "uri": "https://www.mixcloud.com/dj/friday/" },
            { "uri": "https://radio.example/archive/friday", "name": "Archive" },
        ],
        "sources": [{ "kind": "history" }, { "kind": "mix" }],
    });
    assert_eq!(
        lines(set_lines(&record)),
        [
            "Title: Friday",
            "Date: 2026-10-03",
            "Kind: club",
            "Venue: Warehouse",
            "Where: London, GB",
            "With: DJ Two, Partner (did:plc:abc)",
            "Event: at://did:plc:abc/x.event/1",
            "Listen: https://www.mixcloud.com/dj/friday/, Archive (https://radio.example/archive/friday)",
            "From: history, mix",
        ]
    );
    assert_eq!(lines(set_lines(&json!({ "date": "2026-10-03", "playedWith": [] }))), ["Date: 2026-10-03"]);

    // Plain text, whether or not the tests run in a terminal.
    console::set_colors_enabled(false);
    let timed = json!({ "startSeconds": 295, "artist": "Floorplan", "trackName": "Never Grow Old", "bpmCentis": 12650, "key": "8A" });
    assert_eq!(set_track(&timed), "4:55  Floorplan - Never Grow Old  126.50 BPM · 8A");
    assert_eq!(set_track(&json!({ "startSeconds": 0, "unidentified": true })), "0:00  ID - ID");
    assert_eq!(set_track(&json!({ "trackName": "Dubplate" })), "Dubplate");
}

/// Whatever a lookup of a set's MusicBrainz IDs did, its notes say how many tracks it found IDs
/// for and how many it couldn't look up (their drive not plugged in), each only when there are
/// some, in that order.
#[hegel::test(test_cases = 100)]
fn prop_a_lookup_says_what_it_found_and_what_it_couldnt_reach(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let n = || gs::integers::<usize>().max_value(1200);
    let looked =
        api::SetLookup { asked: tc.draw(n()), found: tc.draw(n()), failed: tc.draw(n()), unmounted: tc.draw(n()) };
    let tracks = |n: usize| format!("{} track{}", crate::output::thousands(n), if n == 1 { "" } else { "s" });
    let mut want = Vec::new();
    if looked.found > 0 {
        want.push(format!("found MusicBrainz IDs for {}", tracks(looked.found)));
    }
    if looked.unmounted > 0 {
        want.push(format!("plug in the drive to look up MusicBrainz IDs for {}", tracks(looked.unmounted)));
    }
    assert_eq!(lookup_notes(&looked), want, "{looked:?}");
}

/// A count in a profile record reads as the number, or a floor as the number and a plus, the
/// number winning when there are both; with neither it's a question mark.
#[hegel::test(test_cases = 100)]
fn prop_a_count_reads_as_its_number_or_floor(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let count = tc.draw(gs::optional(gs::integers::<i64>().min_value(0).max_value(100_000)));
    let at_least = tc.draw(gs::optional(gs::integers::<i64>().min_value(0).max_value(100_000)));
    let mut v = json!({});
    if let Some(n) = count {
        v["count"] = json!(n);
    }
    if let Some(n) = at_least {
        v["atLeast"] = json!(n);
    }
    let want = match (count, at_least) {
        (Some(n), _) => n.to_string(),
        (None, Some(n)) => format!("{n}+"),
        (None, None) => "?".to_string(),
    };
    assert_eq!(super::count(&v), want, "{v}");
}

use crate::{mock_pds, session};

/// What a sign-in that allows publishing asks for.
const PUBLISHING: [&str; 3] = ["atproto", "include:computer.localnetwork.locallibraryPublishing", "blob:audio/*"];
const PICKS: &str = "computer.localnetwork.dj.picks";
const PLAYLIST: &str = "computer.localnetwork.dj.playlist";
const SETTINGS: &str = "computer.localnetwork.locallibrary.settings";

/// Sign the DJ in at their data server, asking for `scopes` and given them as a server gives them.
fn signed_in(root: &Path, pds: &str, scopes: &[&str], info: Value) -> AccountInfo {
    let key = serde_json::to_value(jacquard_oauth::utils::generate_key(&["ES256"]).unwrap()).unwrap();
    session::sign_in_dj(root, pds, scopes, &mock_pds::allowed(scopes), key, info);
    locallibrary::atmosphere::status(root).unwrap().unwrap()
}

/// Signing in again in the browser, which allows publishing.
fn allows(root: &Path, account: &AccountInfo) -> AccountInfo {
    signed_in(root, &account.pds, &PUBLISHING, json!({}))
}

/// Signing in again in the browser, which doesn't allow publishing.
fn doesnt_allow(root: &Path, account: &AccountInfo) -> AccountInfo {
    signed_in(root, &account.pds, &["atproto"], json!({}))
}

/// Signing in again allowing publishing, with My Settings published meanwhile (from another
/// computer, say): there's nothing left to publish.
fn allows_and_publishes(root: &Path, account: &AccountInfo) -> AccountInfo {
    let info = allows(root, account);
    api::settings_publish_plan(root).unwrap().apply(None, &Ctx::silent()).unwrap();
    info
}

/// A store whose DJ is signed in at a pretend data server (that's also Local Network's directory
/// and website, publishing on and its permission set published), with `scopes` and `info`, and My
/// Settings to publish; and someone at a terminal who says yes, and signs in again as `again` does.
fn signed_in_store(scopes: &[&str], info: Value, again: SignsInAgain) -> (mock_pds::MockPds, tempfile::TempDir) {
    let pds = mock_pds::MockPds::start();
    pds.set_flags(&[(locallibrary::flags::keys::ATMOSPHERE_PUBLISHING, true, 0)], &[]);
    locallibrary::testing::publishing_on_this_thread(Some(locallibrary::atmosphere::publishing::Availability::Open));
    locallibrary::testing::directory_on_this_thread(Some(pds.url.clone()));
    let dir = tempfile::tempdir().unwrap();
    signed_in(dir.path(), &pds.url, scopes, info);
    let store = Store::open(dir.path()).unwrap();
    let values = indexmap::IndexMap::from([("quantize".to_string(), "off".to_string())]);
    api::settings_set(&store, &api::SetSettings { values, drive: None }).unwrap();
    SIGNS_IN_AGAIN.set(Some(again));
    (pds, dir)
}

const BROWSER: BrowserArgs = BrowserArgs { no_browser: true, paste: false, timeout: 60 };

fn out(yes: bool) -> Output {
    Output { json: false, quiet: true, yes, pager: false }
}

/// From a session that may not delete, taking down the Picks or a playlist (by its at:// URI)
/// signs in again first, whether or not anything's published there: allowed, nothing's left there;
/// not allowed, it stops saying so, and what was there stays.
#[hegel::test(test_cases = 20)]
fn prop_unpublishing_signs_in_again_to_take_it_down(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (picks, published, allowed) = (tc.draw(gs::booleans()), tc.draw(gs::booleans()), tc.draw(gs::booleans()));
    let (pds, dir) =
        signed_in_store(&["atproto"], json!({}), if allowed { allows as SignsInAgain } else { doesnt_allow });
    let (collection, key) = if picks { (PICKS, "self") } else { (PLAYLIST, "0123456789abcdef") };
    if published {
        pds.put(session::DID, collection, key, json!({ "$type": collection }));
    }
    let req = match picks {
        true => api::PlaylistUnpublishRequest { picks: true, ..Default::default() },
        false => {
            let uri = format!("at://{}/{collection}/{key}", session::DID);
            api::PlaylistUnpublishRequest { playlist: Some(uri), ..Default::default() }
        }
    };
    let done = playlist_unpublish(&Some(dir.path().to_path_buf()), &req, false, BROWSER, out(true), &Ctx::silent());
    let left = pds.record(session::DID, collection, key).is_some();
    let said = format!("picks {picks}, published {published}, allowed {allowed}: {done:?}");
    match allowed {
        true => assert!(done.is_ok() && !left, "{said}"),
        false => {
            let err = done.as_ref().unwrap_err().to_string();
            assert!(err.ends_with("didn't allow taking it down (it wasn't allowed when you signed in)"), "{said}");
            assert_eq!(left, published, "{said}");
        }
    }
}

/// Uploading a set's recording from a session that may not upload signs in again first, and stops
/// saying so when that still doesn't allow it.
#[test]
fn uploading_stops_when_signing_in_again_doesnt_allow_it() {
    use locallibrary::flags::keys::{ATMOSPHERE_PUBLISHING, ATMOSPHERE_RECORDING_UPLOADS};
    let (pds, dir) = signed_in_store(&["atproto"], json!({}), doesnt_allow);
    pds.set_flags(&[(ATMOSPHERE_PUBLISHING, true, 0), (ATMOSPHERE_RECORDING_UPLOADS, true, 0)], &[]);
    let recording = dir.path().join("friday.wav");
    std::fs::write(&recording, loclib_testkit::audio::wav(8000, 16, 2.0)).unwrap();
    let at = "2026-10-03T23:00:00Z";
    let set = json!({
        "id": "3m4n5o6p7q8r9", "title": "Friday", "date": "2026-10-03", "recording": { "path": recording },
        "tracks": [], "created_at": at, "updated_at": at,
    });
    std::fs::write(dir.path().join("sets.json"), json!({ "sets": [set] }).to_string()).unwrap();
    let req = api::SetPublishRequest { set: "Friday".into(), ..Default::default() };
    let store = Some(dir.path().to_path_buf());
    let done = set_upload(&store, &req, None, false, false, BROWSER, out(true), &Ctx::silent());
    let err = done.unwrap_err().to_string();
    assert!(err.ends_with("didn't allow publishing (it wasn't allowed when you signed in)"), "{err}");
}

/// Publishing My Settings from a session that may not publish signs in again first: allowed, they
/// go out; not allowed, it stops saying so; published meanwhile, there's nothing left to do.
#[test]
fn publishing_signs_in_again_to_publish() {
    let cases = [(allows as SignsInAgain, "published"), (doesnt_allow, "refused"), (allows_and_publishes, "unchanged")];
    for (again, ends) in cases {
        let (pds, dir) = signed_in_store(&["atproto"], json!({}), again);
        let done = settings_publish(&Some(dir.path().to_path_buf()), false, BROWSER, out(true), &Ctx::silent());
        let published = pds.record(session::DID, SETTINGS, "self");
        match ends {
            "refused" => {
                let err = done.unwrap_err().to_string();
                assert!(err.ends_with("didn't allow publishing (it wasn't allowed when you signed in)"), "{err}");
                assert!(published.is_none());
            }
            // Written once, by the flow or meanwhile and not again: told to use the server's nonce,
            // a write is asked twice.
            _ => {
                assert!(done.is_ok() && published.is_some(), "{ends}: {done:?}");
                assert_eq!(pds.calls("com.atproto.repo.putRecord").len(), 2, "{ends}");
            }
        }
    }
}

/// In a session's last days, publishing offers to sign in again first, and plans again for the
/// new session: here it then isn't confirmed, so nothing goes out.
#[test]
fn publishing_in_a_sessions_last_days_offers_to_sign_in_again() {
    let soon = (chrono::Utc::now() + chrono::Duration::days(1)).to_rfc3339();
    let (pds, dir) = signed_in_store(&PUBLISHING, json!({ "sign_in_again_by": soon }), allows);
    settings_publish(&Some(dir.path().to_path_buf()), false, BROWSER, out(false), &Ctx::silent()).unwrap();
    let account = locallibrary::atmosphere::status(dir.path()).unwrap().unwrap();
    assert!(!account.due_soon(), "signed in again");
    assert!(pds.record(session::DID, SETTINGS, "self").is_none(), "not confirmed");
}
