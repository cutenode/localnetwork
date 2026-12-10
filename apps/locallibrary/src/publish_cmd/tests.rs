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
