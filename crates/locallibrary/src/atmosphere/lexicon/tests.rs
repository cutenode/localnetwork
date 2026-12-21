use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use hegel::Generator;
use hegel::generators as gs;
use serde_json::json;

use super::*;
use crate::settings::{Category, SCHEMA};

/// The documents from other authorities, as the tests read them (`.cargo/config.toml`).
fn network_documents_kept() -> Vec<Value> {
    network::NETWORK.iter().map(|nsid| network::document(nsid).unwrap()).collect()
}

/// Every definition reachable from `v`, checked for what [`check`] understands.
fn walk(nsid: &str, v: &Value, at: &str, problems: &mut Vec<String>) {
    let known = ["record", "object", "ref", "union", "string", "integer", "boolean", "array", "blob", "unknown"];
    let ty = v["type"].as_str().unwrap_or_default();
    if !known.contains(&ty) {
        problems.push(format!("{nsid} {at}: type {ty:?}"));
    }
    match ty {
        "record" => walk(nsid, &v["record"], &format!("{at}.record"), problems),
        "object" => {
            let props = v["properties"].as_object().cloned().unwrap_or_default();
            for r in v["required"].as_array().into_iter().flatten() {
                if !props.contains_key(r.as_str().unwrap_or_default()) {
                    problems.push(format!("{nsid} {at}: required {r} isn't a property"));
                }
            }
            for (k, p) in &props {
                walk(nsid, p, &format!("{at}.{k}"), problems);
            }
        }
        "array" => walk(nsid, &v["items"], &format!("{at}[]"), problems),
        "ref" | "union" => {
            let refs = v["ref"]
                .as_str()
                .into_iter()
                .chain(v["refs"].as_array().into_iter().flatten().map(|r| r.as_str().unwrap_or_default()));
            for r in refs {
                let (doc, name) = target(nsid, r);
                if def(&network_documents_kept(), doc, name).is_none() {
                    problems.push(format!("{nsid} {at}: ref {r} doesn't resolve"));
                }
            }
        }
        "string"
            if v.get("knownValues").is_some_and(|k| !k.as_array().is_some_and(|a| a.iter().all(Value::is_string))) =>
        {
            problems.push(format!("{nsid} {at}: knownValues"));
        }
        "string"
            if v.get("format").is_some_and(|f| {
                let bare = json!({ "type": "string", "format": f });
                check(&network_documents_kept(), nsid, &bare, &json!(""), at, 0)
                    .is_err_and(|e| e.contains("doesn't know the format"))
            }) =>
        {
            problems.push(format!("{nsid} {at}: format {}", v["format"]));
        }
        _ => {}
    }
}

#[test]
fn every_lexicon_parses_and_its_refs_resolve() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../lexicons");
    // The file is where the NSID says, so tools that publish a folder of Lexicons find it.
    let path = |nsid: &str| root.join(nsid.replace('.', "/")).with_extension("json");
    let mut problems = Vec::new();
    for (nsid, text) in DOCUMENTS {
        assert_eq!(std::fs::read_to_string(path(nsid)).unwrap(), text, "{nsid}");
        let doc: Value = serde_json::from_str(text).unwrap();
        assert_eq!(doc["lexicon"], 1, "{nsid}");
        assert_eq!(doc["id"], nsid);
        for (name, d) in doc["defs"].as_object().unwrap() {
            walk(nsid, d, name, &mut problems);
        }
        // Written for people: no long dashes.
        assert!(!text.contains(['\u{2013}', '\u{2014}']), "{nsid}");
    }
    assert!(problems.is_empty(), "{problems:#?}");
    for nsid in COLLECTIONS {
        // locallibrary's own settings, keys and locks, and the DJ records Local Network's tools share.
        let ours = [SETTINGS, KEYBINDS, LOCK].contains(&nsid);
        let group = if ours { "computer.localnetwork.locallibrary." } else { "computer.localnetwork.dj." };
        assert!(nsid.starts_with(group), "{nsid}");
        let main = &document(nsid).unwrap()["defs"]["main"];
        assert_eq!(main["type"], "record", "{nsid}");
        let key = match nsid {
            SET | RECORDING => "tid",
            // Keyed by a hash of the playlist's path, or by the lock's label.
            PLAYLIST | LOCK => "any",
            _ => "literal:self",
        };
        assert_eq!(main["key"], key, "{nsid}");
    }
    // Every file in the folders locallibrary owns is one of the documents. The rest of the
    // repo's `lexicons/` belongs to the other tools.
    fn files(dir: &Path, found: &mut BTreeSet<PathBuf>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let p = entry.unwrap().path();
            if p.is_dir() {
                files(&p, found)
            } else {
                found.insert(p);
            }
        }
    }
    let ours = ["computer/localnetwork/locallibrary", "computer/localnetwork/dj"].map(|d| root.join(d));
    let mut found = BTreeSet::new();
    for dir in &ours {
        files(dir, &mut found);
    }
    let documents = DOCUMENTS.iter().map(|(nsid, _)| path(nsid)).filter(|p| ours.iter().any(|d| p.starts_with(d)));
    assert_eq!(found, documents.collect());
    assert_eq!(
        found.len(),
        15,
        "settings, keybinds, lock, the personal space's five record types, and the DJ profile, set, set draft, recording, picks, playlist and defs"
    );
}

/// The personal space's records are locallibrary's own, keyed as their documents say, and its
/// space type lists exactly them. Its `name` says what its `title` does: the spec renamed `name`
/// to `title`, and HappyView still reads `name`.
#[test]
fn the_personal_space_holds_exactly_its_record_types() {
    for nsid in PERSONAL_SPACE_COLLECTIONS {
        assert!(nsid.starts_with("computer.localnetwork.locallibrary."), "{nsid}");
        let main = &document(nsid).unwrap()["defs"]["main"];
        assert_eq!(main["type"], "record", "{nsid}");
        assert_eq!(main["key"], if nsid == DRAFT { "tid" } else { "any" }, "{nsid}");
    }
    let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../lexicons/computer/localnetwork/space/personal.json");
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
    let space = &doc["defs"]["main"];
    assert_eq!(
        (&doc["id"], &space["type"], &space["key"]),
        (&json!(PERSONAL_SPACE), &json!("space"), &json!("literal:self"))
    );
    assert_eq!(space["collections"], json!(PERSONAL_SPACE_COLLECTIONS));
    assert!(space["title"].is_string());
    assert_eq!(space["name"], space["title"]);
    // Publishing's permission set grants the DJ this space, under their own DID, and nothing else
    // in it.
    let set =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../lexicons/computer/localnetwork/locallibraryPublishing.json");
    let set: Value = serde_json::from_str(&std::fs::read_to_string(set).unwrap()).unwrap();
    let spaces: Vec<&Value> = set["defs"]["main"]["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|p| p["resource"] == "space" && p["spaceType"] == PERSONAL_SPACE)
        .collect();
    assert_eq!(spaces.len(), 1);
    assert_eq!((&spaces[0]["spaceType"], &spaces[0]["skey"]), (&json!(PERSONAL_SPACE), &json!("self")));
    assert_eq!(spaces[0].get("authority"), None, "the DJ's own DID");
    assert_eq!(spaces[0]["collection"], json!(PERSONAL_SPACE_COLLECTIONS));
}

#[test]
fn the_settings_lexicon_lists_every_setting_with_its_choices() {
    let defs = &document(SETTINGS).unwrap()["defs"];
    let mut listed = 0;
    for def in SCHEMA {
        let group = match def.category {
            Category::Player => "player",
            Category::Display => "display",
            Category::Mixer => "mixer",
        };
        let field = crate::publish::camel(def.key);
        let property = &defs[group]["properties"][&field];
        let ids: Vec<&str> = def.choices.iter().map(|c| c.id).collect();
        assert_eq!(property["knownValues"], json!(ids), "{group}.{field}");
        listed += 1;
    }
    let total: usize =
        ["player", "display", "mixer"].iter().map(|g| defs[g]["properties"].as_object().unwrap().len()).sum();
    assert_eq!(total, listed, "the Lexicon lists settings the schema doesn't have");
}

#[test]
fn the_profile_lexicon_lists_every_basis_as_written() {
    use crate::profile::Basis;
    let basis = &document(PROFILE).unwrap()["defs"]["main"]["record"]["properties"]["basis"];
    let written = [Basis::Plays, Basis::History, Basis::Library].map(|b| serde_json::to_value(b).unwrap());
    assert_eq!(basis["knownValues"], json!(written));
}

#[test]
fn records_are_checked_strictly() {
    let ok = json!({
        "$type": SET,
        "date": "2026-10-03",
        "tracks": [{ "trackName": "Glue", "artist": "Bicep", "bpmCentis": 12500, "key": "8A" }, { "unidentified": true }],
        "createdAt": "2026-10-04T09:30:00.000Z",
    });
    validate(SET, &ok).unwrap();
    let broken = |f: &dyn Fn(&mut Value)| {
        let mut v = ok.clone();
        f(&mut v);
        validate(SET, &v).unwrap_err().to_string()
    };
    assert!(broken(&|v| v["$type"] = json!(PROFILE)).contains("$type"));
    assert!(broken(&|v| v.as_object_mut().unwrap().remove("date").map(drop).unwrap()).contains("missing date"));
    assert!(broken(&|v| v["mood"] = json!("dark")).contains("mood isn't in the Lexicon"));
    assert!(broken(&|v| v["tracks"][0]["bpmCentis"] = json!(125.5)).contains("whole number"));
    assert!(broken(&|v| v["tracks"][0]["bpmCentis"] = json!(-1)).contains("outside"));
    assert!(broken(&|v| v["tracks"][1]["unidentified"] = json!("yes")).contains("true or false"));
    assert!(broken(&|v| v["date"] = json!("3 Oct")).contains("bytes long"));
    assert!(broken(&|v| v["createdAt"] = json!("yesterday")).contains("date and time"));
    assert!(broken(&|v| v["title"] = json!("x".repeat(101))).contains("longer than 100"));
    assert!(broken(&|v| v["tracks"] = json!(vec![json!({}); 1001])).contains("1001 entries"));
    assert!(validate("app.example.thing", &ok).is_err());
}

/// The set's lists hold objects, so each entry can gain fields later.
#[test]
fn a_set_lists_objects_it_can_grow() {
    let mut set = json!({
        "$type": SET,
        "date": "2026-10-03",
        "playedWith": [{ "name": "Ayla", "did": "did:plc:ayla" }, { "name": "Sam" }],
        "links": [
            { "uri": "https://www.mixcloud.com/dj/friday-warm-up/", "name": "Mixcloud" },
            { "uri": "https://station.example/archive/2026-10-03" },
        ],
        "sources": [{ "kind": "history" }, { "kind": "mix" }],
        "tracks": [{ "trackName": "Glue", "recordingMbId": "mbid:c1a3e5c0-7b5e-4d51-9d0e-3c8b1f1f8a2b", "key": "8A" }],
        "createdAt": "2026-10-04T09:30:00.000Z",
    });
    validate(SET, &set).unwrap();
    let broken = |f: &dyn Fn(&mut Value)| {
        let mut v = set.clone();
        f(&mut v);
        validate(SET, &v).unwrap_err().to_string()
    };
    // The fields they replace are gone: `with` (a keyword in most languages) and the one `link`.
    assert!(broken(&|v| v["with"] = json!([{ "name": "Ayla" }])).contains("with isn't in the Lexicon"));
    assert!(broken(&|v| v["link"] = json!("https://www.mixcloud.com/dj/")).contains("link isn't in the Lexicon"));
    assert!(broken(&|v| v["sources"] = json!(["history"])).contains("sources[0] should be an object"));
    assert!(broken(&|v| v["links"] = json!(["https://www.mixcloud.com/dj/"])).contains("links[0] should be an object"));
    assert!(broken(&|v| v["links"][1] = json!({ "name": "Archive" })).contains("links[1] is missing uri"));
    assert!(broken(&|v| v["playedWith"][1] = json!({})).contains("playedWith[1] is missing name"));
    // A source this version doesn't know is still a source: known values aren't a closed list.
    set["sources"][1]["kind"] = json!("stream");
    validate(SET, &set).unwrap();
}

/// A b2b with DJs on Local Network names who it was played as by their profiles' at:// URIs.
#[test]
fn a_b2b_set_names_who_it_was_played_as_by_profile() {
    let profile = |did: &str| json!(format!("at://{did}/computer.localnetwork.profile/self"));
    let b2b = json!({
        "$type": SET,
        "date": "2026-10-03",
        "playedAs": [profile("did:plc:ayla"), profile("did:plc:sam")],
        "playedWith": [{ "name": "Kit" }],
        "tracks": [],
        "createdAt": "2026-10-04T09:30:00.000Z",
    });
    validate(SET, &b2b).unwrap();
    let broken = |f: &dyn Fn(&mut Value)| {
        let mut v = b2b.clone();
        f(&mut v);
        validate(SET, &v).unwrap_err().to_string()
    };
    assert!(broken(&|v| v["playedAs"][1] = json!("did:plc:sam")).contains("playedAs[1] isn't an at:// URI"));
    assert!(broken(&|v| v["playedAs"][0] = json!({ "name": "Ayla" })).contains("playedAs[0] should be text"));
    assert!(broken(&|v| v["playedAs"] = profile("did:plc:ayla")).contains("playedAs should be a list"));
    assert!(broken(&|v| v["playedAs"] = json!(vec![profile("did:plc:ayla"); 21])).contains("playedAs has 21 entries"));
}

/// A ref names a definition in this document (`#name`), another document's (`nsid#name`) or
/// another document's `main` (`nsid`), and that definition's own refs resolve in its document.
#[test]
fn refs_to_other_documents_are_checked_there() {
    // The set's location is an open union: an address is checked against the address
    // document, and a kind of location the set's document doesn't list passes as it is.
    let at = |location: Value| json!({ "$type": SET, "date": "2026-10-03", "tracks": [], "createdAt": "2026-10-04T09:30:00.000Z", "location": location });
    let address = |fields: Value| {
        let mut v = json!({ "$type": ADDRESS });
        v.as_object_mut().unwrap().extend(fields.as_object().unwrap().clone());
        v
    };
    validate(SET, &at(address(json!({ "name": "Fabric", "locality": "London", "country": "GB" })))).unwrap();
    validate(SET, &at(json!({ "$type": "community.lexicon.location.geo", "latitude": "51.52", "longitude": "-0.10" })))
        .unwrap();
    let err = |location: Value| validate(SET, &at(location)).unwrap_err().to_string();
    assert!(err(address(json!({ "name": "Fabric" }))).contains("location is missing country"));
    assert!(err(address(json!({ "country": "GB", "zip": "EC1M" }))).contains("location.zip isn't in the Lexicon"));
    assert!(err(address(json!({ "country": "G" }))).contains("location.country is 1 bytes long"));
    assert!(err(json!({ "country": "GB" })).contains("location is missing $type"));
    assert!(err(json!("London")).contains("location should be an object"));

    // From another document, the shared track, whose `#camelotKey` ref resolves in the shared
    // document (the settings have no #camelotKey), and the profile's library, whose counts
    // are the shared document's.
    let track = json!({ "type": "ref", "ref": "computer.localnetwork.dj.defs#track" });
    check(&network_documents_kept(), SETTINGS, &track, &json!({ "trackName": "Glue", "key": "8A" }), "track", 0)
        .unwrap();
    assert!(
        check(&network_documents_kept(), SETTINGS, &track, &json!({ "key": "8A9" }), "track", 0).is_ok(),
        "a key it doesn't know"
    );
    assert!(
        check(&network_documents_kept(), SETTINGS, &track, &json!({ "key": "10AB" }), "track", 0)
            .unwrap_err()
            .contains("track.key is 4 bytes")
    );
    let partner = json!({ "type": "ref", "ref": "computer.localnetwork.dj.defs#partner" });
    check(&network_documents_kept(), PROFILE, &partner, &json!({ "name": "Ayla" }), "playedWith", 0).unwrap();
    assert!(
        check(&network_documents_kept(), PROFILE, &partner, &json!({}), "playedWith", 0)
            .unwrap_err()
            .contains("playedWith is missing name")
    );
    let collection = json!({ "type": "ref", "ref": "computer.localnetwork.dj.profile#library" });
    let counts = json!({ "tracks": { "count": 3500 }, "playlists": { "atLeast": 5 } });
    check(&network_documents_kept(), SET, &collection, &counts, "collection", 0).unwrap();
    let bad = json!({ "tracks": { "count": -1 }, "playlists": {} });
    assert!(
        check(&network_documents_kept(), SET, &collection, &bad, "collection", 0)
            .unwrap_err()
            .contains("collection.tracks.count is -1")
    );
    let nowhere = json!({ "type": "ref", "ref": "community.lexicon.nowhere#place" });
    assert!(
        check(&network_documents_kept(), SET, &nowhere, &json!({}), "x", 0)
            .unwrap_err()
            .contains("unknown ref community.lexicon.nowhere#place")
    );

    // The address is a document records refer to, not a record type to write.
    let address = json!({ "$type": ADDRESS, "country": "GB" });
    assert!(validate(ADDRESS, &address).unwrap_err().to_string().contains("isn't one of locallibrary's record types"));
}

#[test]
fn string_formats_are_checked() {
    let fits = |format: &str, s: &str| {
        check(&network_documents_kept(), SET, &json!({ "type": "string", "format": format }), &json!(s), "x", 0)
    };
    let cases = [
        ("datetime", vec!["2026-10-04T09:30:00.000Z", "2026-10-04T09:30:00+01:00"], vec!["yesterday", "2026-10-04"]),
        (
            "at-uri",
            vec![
                "at://did:plc:ewvi7nxzyoun6zhxrhs64oiz/community.lexicon.calendar.event/3lte3c7x43l2e",
                "at://dj.example.com",
            ],
            vec!["https://example.com/event", "did:plc:abc", "at://", "at://did:plc:abc/not a collection"],
        ),
        (
            "did",
            vec!["did:plc:ewvi7nxzyoun6zhxrhs64oiz", "did:web:dj.example.com"],
            vec!["dj.example.com", "did:plc", "DID:plc:abc", "at://did:plc:abc", "did:plc:abc:", ""],
        ),
        (
            "uri",
            vec!["https://www.mixcloud.com/dj/friday-warm-up/", "at://did:plc:abc/app.bsky.feed.post/3l2k"],
            vec!["mixcloud.com/dj/friday", "https://exa mple.com", ""],
        ),
    ];
    for (format, good, bad) in cases {
        for s in good {
            assert_eq!(fits(format, s), Ok(()), "{format} {s}");
        }
        for s in bad {
            let err = fits(format, s).unwrap_err();
            assert!(err.starts_with("x isn't "), "{format} {s}: {err}");
        }
    }
    assert!(fits("handle", "dj.example.com").unwrap_err().contains("doesn't know the format \"handle\""));
}

/// The parts of Lexicon today's documents don't use are checked as the spec says, ready for
/// a document that does.
#[test]
fn nullable_fields_closed_enums_and_unknowns_are_checked() {
    let object = json!({
        "type": "object",
        "nullable": ["note"],
        "properties": {
            "note": { "type": "string" },
            "mood": { "type": "string", "enum": ["dark", "light"] },
            "extra": { "type": "unknown" },
            "blob": { "type": "blob" },
        },
    });
    let checked = |v: Value| check(&network_documents_kept(), SET, &object, &v, "", 0);
    checked(json!({ "note": null, "mood": "dark", "extra": { "any": 1 } })).unwrap();
    assert_eq!(checked(json!({ "mood": "grey" })).unwrap_err(), "mood can't be \"grey\"");
    assert_eq!(checked(json!({ "extra": 1 })).unwrap_err(), "extra should be an object");
    assert_eq!(checked(json!({ "blob": {} })).unwrap_err(), "blob isn't a blob");
    // Only the fields named nullable may be null.
    assert_eq!(checked(json!({ "mood": null })).unwrap_err(), "mood should be text");

    // A closed union takes only the types it lists, and a local ref's type is `nsid#name`.
    let closed = json!({ "type": "union", "refs": ["#link", ADDRESS], "closed": true });
    let checked = |v: Value| check(&network_documents_kept(), SET, &closed, &v, "place", 0);
    checked(json!({ "$type": format!("{SET}#link"), "uri": "https://station.example/" })).unwrap();
    checked(json!({ "$type": ADDRESS, "country": "GB" })).unwrap();
    assert_eq!(
        checked(json!({ "$type": "#link", "uri": "https://station.example/" })).unwrap_err(),
        "place can't be a #link"
    );
    assert_eq!(checked(json!({ "$type": "app.example.place" })).unwrap_err(), "place can't be a app.example.place");
    assert_eq!(checked(json!({ "$type": format!("{SET}#link") })).unwrap_err(), "place is missing uri");
    let nowhere = json!({ "type": "union", "refs": ["#nowhere"] });
    let err =
        check(&network_documents_kept(), SET, &nowhere, &json!({ "$type": format!("{SET}#nowhere") }), "place", 0)
            .unwrap_err();
    assert_eq!(err, "place: unknown ref #nowhere");
}

/// An optional bound from 0 to `max`.
#[hegel::test_helper]
fn bound(tc: &hegel::TestCase, max: i64) -> Option<i64> {
    tc.draw(gs::optional(gs::integers::<i64>().min_value(0).max_value(max)))
}

/// Text fits a string schema exactly when its length in bytes is within `minLength` and
/// `maxLength`, its length in graphemes within `maxGraphemes` and it's one of `enum` (when
/// there is one), and the first of those it breaks is the one the error names.
#[hegel::test(test_cases = 400)]
fn prop_text_fits_when_its_bytes_graphemes_and_value_do(tc: hegel::TestCase) {
    let words = vec!["dark", "light", "dämmerung", "夜"];
    // Accents, ZWJ and regional indicators, so graphemes of several code points come up often.
    let clusters = gs::text().alphabet("e\u{301}\u{200d}👩🇬🇧").max_size(12);
    let s: String =
        tc.draw(hegel::one_of!(gs::sampled_from(words.clone()).map(String::from), gs::text().max_size(12), clusters));
    let (min, max, graphemes) = (bound(&tc, 12), bound(&tc, 40), bound(&tc, 12));
    let closed = tc.draw(gs::booleans());
    let mut schema = json!({ "type": "string" });
    for (k, v) in [("minLength", min), ("maxLength", max), ("maxGraphemes", graphemes)] {
        if let Some(v) = v {
            schema[k] = v.into();
        }
    }
    if closed {
        schema["enum"] = json!(words);
    }
    let (bytes, count) = (s.len() as i64, s.graphemes(true).count() as i64);
    let bytes_fit = min.is_none_or(|m| bytes >= m) && max.is_none_or(|m| bytes <= m);
    let graphemes_fit = graphemes.is_none_or(|m| count <= m);
    let listed = !closed || words.contains(&s.as_str());
    match check(&network_documents_kept(), SET, &schema, &json!(s), "x", 0) {
        Ok(()) => assert!(bytes_fit && graphemes_fit && listed, "{s:?} passed {schema}"),
        Err(e) if !bytes_fit => assert_eq!(e, format!("x is {bytes} bytes long, outside what the Lexicon allows")),
        Err(e) if !graphemes_fit => assert_eq!(e, format!("x is longer than {} graphemes", graphemes.unwrap())),
        Err(e) => assert_eq!((listed, e), (false, format!("x can't be {s:?}"))),
    }
}

/// `maxGraphemes` counts what a reader sees as one character, so a flag, a family emoji and a
/// letter with a combining accent are one each, though they're 9 code points between them.
#[test]
fn max_graphemes_counts_clusters_not_code_points() {
    let schema = json!({ "type": "string", "maxGraphemes": 3 });
    let checked = |s: &str| check(&network_documents_kept(), SET, &schema, &json!(s), "name", 0);
    let three = "🇬🇧👩\u{200d}👩\u{200d}👧e\u{301}";
    assert_eq!(three.chars().count(), 9);
    checked(three).unwrap();
    assert_eq!(checked(&format!("{three}!")).unwrap_err(), "name is longer than 3 graphemes");
}

/// A number fits an integer schema exactly when it's a whole number (the AT Protocol has no
/// fractions, so `3.0` isn't one) that fits in 64 bits and is within the bounds.
#[hegel::test(test_cases = 400)]
fn prop_integers_are_whole_numbers_within_their_bounds(tc: hegel::TestCase) {
    let v: Value = tc.draw(hegel::one_of!(
        gs::integers::<i64>().min_value(-60).max_value(60).map(Value::from),
        gs::integers::<i64>().map(Value::from),
        gs::integers::<u64>().min_value(i64::MAX as u64 + 1).map(Value::from),
        gs::floats::<f64>().allow_nan(false).allow_infinity(false).map(Value::from),
        gs::text().max_size(3).map(Value::from),
        gs::booleans().map(Value::from),
    ));
    let bound = || gs::optional(gs::integers::<i64>().min_value(-50).max_value(50));
    let (min, max) = (tc.draw(bound()), tc.draw(bound()));
    let mut schema = json!({ "type": "integer" });
    if let Some(m) = min {
        schema["minimum"] = m.into();
    }
    if let Some(m) = max {
        schema["maximum"] = m.into();
    }
    let checked = check(&network_documents_kept(), SET, &schema, &v, "n", 0);
    let Some(i) = (if v.is_f64() { None } else { v.as_i64() }) else {
        assert_eq!(checked, Err(format!("n should be a whole number, not {v}")));
        return;
    };
    let within = min.is_none_or(|m| i >= m) && max.is_none_or(|m| i <= m);
    let outside = Err(format!("n is {i}, outside what the Lexicon allows"));
    assert_eq!(checked, if within { Ok(()) } else { outside }, "{schema}");
}

/// A list fits when its length is within the schema's bounds and every entry fits; when the
/// length is fine, the first entry that doesn't fit is the one named.
#[hegel::test(test_cases = 300)]
fn prop_lists_check_their_length_then_each_entry(tc: hegel::TestCase) {
    let items: Vec<i64> = tc.draw(gs::vecs(gs::integers::<i64>().min_value(-2).max_value(9)).max_size(8));
    let (min, max) = (bound(&tc, 8), bound(&tc, 8));
    let mut schema = json!({ "type": "array", "items": { "type": "integer", "minimum": 0 } });
    if let Some(m) = min {
        schema["minLength"] = m.into();
    }
    if let Some(m) = max {
        schema["maxLength"] = m.into();
    }
    let n = items.len() as i64;
    let length_fits = min.is_none_or(|m| n >= m) && max.is_none_or(|m| n <= m);
    let first_bad = items.iter().position(|i| *i < 0);
    match check(&network_documents_kept(), SET, &schema, &json!(items), "list", 0) {
        Ok(()) => assert!(length_fits && first_bad.is_none()),
        Err(e) if !length_fits => assert_eq!(e, format!("list has {n} entries, outside what the Lexicon allows")),
        Err(e) => {
            let i = first_bad.expect("a list that fits was refused");
            assert_eq!(e, format!("list[{i}] is {}, outside what the Lexicon allows", items[i]));
        }
    }
    assert_eq!(
        check(&network_documents_kept(), SET, &schema, &json!({ "0": 1 }), "list", 0).unwrap_err(),
        "list should be a list"
    );
}

/// An object fits when it has every required field, holds only fields the schema defines,
/// each fitting, and is null only where the schema allows; the first problem is the one named.
#[hegel::test(test_cases = 400)]
fn prop_objects_need_what_is_required_and_hold_nothing_else(tc: hegel::TestCase) {
    let names = vec!["a", "b", "c", "d"];
    let subset = |of: Vec<&'static str>| -> BTreeSet<&'static str> {
        if of.is_empty() {
            BTreeSet::new()
        } else {
            tc.draw(gs::vecs(gs::sampled_from(of)).max_size(4)).into_iter().collect()
        }
    };
    let properties = subset(names.clone());
    let required = subset(properties.iter().copied().collect());
    let nullable = subset(properties.iter().copied().collect());
    let fields: Vec<(&str, Option<String>)> = tc.draw(gs::vecs(gs::tuples!(
        gs::sampled_from(vec!["a", "b", "c", "d", "e"]),
        gs::optional(gs::text().max_size(5))
    )));
    let schema = json!({
        "type": "object",
        "required": required,
        "nullable": nullable,
        "properties": properties.iter().map(|p| (p.to_string(), json!({ "type": "string", "maxLength": 3 }))).collect::<serde_json::Map<_, _>>(),
    });
    let value = Value::Object(fields.into_iter().map(|(k, v)| (k.to_string(), json!(v))).collect());
    let object = value.as_object().unwrap();
    // The problems in the order they're checked: required fields first, then each field.
    let missing = required.iter().find(|r| !object.contains_key(**r)).map(|r| format!("the record is missing {r}"));
    let wrong = object.iter().find_map(|(k, x)| match x.as_str() {
        _ if !properties.contains(k.as_str()) => Some(format!("{k} isn't in the Lexicon")),
        None if nullable.contains(k.as_str()) => None,
        None => Some(format!("{k} should be text")),
        Some(s) if s.len() > 3 => Some(format!("{k} is {} bytes long, outside what the Lexicon allows", s.len())),
        Some(_) => None,
    });
    assert_eq!(
        check(&network_documents_kept(), SET, &schema, &value, "", 0).err(),
        missing.or(wrong),
        "{value} against {schema}"
    );
}

/// A union's value names its type in `$type`: a type the union lists is checked as that type,
/// and one it doesn't list passes when the union is open and is refused when it's closed.
#[hegel::test(test_cases = 200)]
fn prop_unions_check_listed_types_and_pass_others_unless_closed(tc: hegel::TestCase) {
    let link = format!("{SET}#link");
    let closed = tc.draw(gs::booleans());
    let schema = json!({ "type": "union", "refs": ["#link", ADDRESS], "closed": closed });
    let ty: Option<String> = tc.draw(gs::optional(gs::sampled_from(vec![
        link.clone(),
        ADDRESS.to_string(),
        "app.example.place".to_string(),
        "#link".to_string(),
        format!("{SET}#source"),
    ])));
    let fields = tc.draw(gs::sampled_from(vec![
        json!({}),
        json!({ "uri": "https://station.example/" }),
        json!({ "country": "GB" }),
        json!({ "uri": "station dot example" }),
    ]));
    let mut value = fields.clone();
    if let Some(ty) = &ty {
        value["$type"] = json!(ty);
    }
    let has = |k: &str| fields.get(k).is_some();
    let expected = match ty.as_deref() {
        None => Err("place is missing $type".to_string()),
        Some(t) if t == link => match fields.get("uri").and_then(Value::as_str) {
            None => Err("place is missing uri".into()),
            Some(u) if u.contains(' ') => Err(format!("place.uri isn't a URI: {u:?}")),
            Some(_) => Ok(()),
        },
        Some(ADDRESS) if !has("country") => Err("place is missing country".into()),
        Some(ADDRESS) => Ok(()),
        Some(t) if closed => Err(format!("place can't be a {t}")),
        Some(_) => Ok(()),
    };
    assert_eq!(check(&network_documents_kept(), SET, &schema, &value, "place", 0), expected, "{value}");
    assert_eq!(
        check(&network_documents_kept(), SET, &schema, &json!("Fabric"), "place", 0).unwrap_err(),
        "place should be an object"
    );
}

/// A ref names a definition in its own document (`#name`), another document's (`nsid#name`),
/// or another document's main definition (`nsid`); a value checked against a ref to a
/// definition its document doesn't have is refused, naming the ref.
#[hegel::test(test_cases = 200)]
fn prop_refs_name_their_document_and_definition(tc: hegel::TestCase) {
    let nsid = || gs::from_regex("[a-z]{1,6}\\.[a-z]{1,6}\\.[a-z][a-zA-Z]{0,6}").fullmatch(true);
    let (here, there) = (tc.draw(nsid()), tc.draw(nsid()));
    let name: String = tc.draw(gs::from_regex("[a-z][a-zA-Z]{0,8}").fullmatch(true));
    assert_eq!(target(&here, &format!("#{name}")), (here.as_str(), name.as_str()));
    assert_eq!(target(&here, &format!("{there}#{name}")), (there.as_str(), name.as_str()));
    assert_eq!(target(&here, &there), (there.as_str(), "main"));
    assert_eq!(short_name(&there), there.rsplit('.').next().unwrap());
    // A local ref to a definition the set's document doesn't have is refused, naming it.
    let checked = check(
        &network_documents_kept(),
        SET,
        &json!({ "type": "ref", "ref": format!("#{name}") }),
        &json!({}),
        "place",
        0,
    );
    if def(&[], SET, &name).is_none() {
        assert_eq!(checked.unwrap_err(), format!("place: unknown ref #{name}"));
    } else if let Err(e) = checked {
        assert!(!e.contains("unknown ref"), "{name}: {e}");
    }
}

/// A `uri` is a scheme of letters, digits and `_`, a colon, maybe `//`, then text without
/// spaces that doesn't start with `/`: any whitespace in it, a scheme with other characters or
/// no scheme at all, and it isn't one.
#[hegel::test(test_cases = 400)]
fn prop_uris_are_a_scheme_then_text_without_spaces(tc: hegel::TestCase) {
    let scheme: String = tc.draw(gs::from_regex("[A-Za-z0-9_]{1,8}").fullmatch(true));
    let text: String = tc.draw(gs::text().max_size(16));
    let rest: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    let rest = if rest.is_empty() || rest.starts_with('/') { format!("x{rest}") } else { rest };
    let slashes = if tc.draw(gs::booleans()) { "//" } else { "" };
    let uri = format!("{scheme}:{slashes}{rest}");
    assert!(is_uri(&uri), "{uri:?}");
    assert_eq!(
        check(&network_documents_kept(), SET, &json!({ "type": "string", "format": "uri" }), &json!(uri), "x", 0),
        Ok(())
    );

    let space = tc.draw(gs::sampled_from(vec![' ', '\t', '\n', '\u{a0}', '\u{2003}', '\u{3000}']));
    let at = tc.draw(gs::integers::<usize>().max_value(rest.chars().count()));
    let spaced: String = rest.chars().take(at).chain([space]).chain(rest.chars().skip(at)).collect();
    assert!(!is_uri(&format!("{scheme}:{slashes}{spaced}")), "{spaced:?}");
    let odd = tc.draw(gs::sampled_from(vec!['-', '+', '.', 'é', ' ', '/']));
    let at = tc.draw(gs::integers::<usize>().max_value(scheme.len()));
    let (a, b) = scheme.split_at(at);
    assert!(!is_uri(&format!("{a}{odd}{b}:{slashes}{rest}")));
    assert!(!is_uri(&format!(":{slashes}{rest}")) && !is_uri(&format!("{scheme}:///{rest}")));
    assert!(!is_uri(&format!("{scheme}{rest}").replace(':', "")));
}

/// A boolean schema takes exactly `true` and `false`, an `unknown` one exactly objects, and a
/// type or string format the check doesn't know is an error, whatever the value.
#[hegel::test(test_cases = 200)]
fn prop_booleans_unknowns_and_what_the_check_doesnt_know(tc: hegel::TestCase) {
    let v: Value = tc.draw(gs::sampled_from(vec![
        json!(true),
        json!(false),
        json!(0),
        json!("true"),
        Value::Null,
        json!([]),
        json!({}),
        json!({ "a": 1 }),
    ]));
    let boolean = check(&network_documents_kept(), SET, &json!({ "type": "boolean" }), &v, "b", 0);
    assert_eq!(boolean, if v.is_boolean() { Ok(()) } else { Err("b should be true or false".into()) });
    let unknown = check(&network_documents_kept(), SET, &json!({ "type": "unknown" }), &v, "u", 0);
    assert_eq!(unknown, if v.is_object() { Ok(()) } else { Err("u should be an object".into()) });
    let ty = tc.draw(gs::sampled_from(vec!["bytes", "cid-link", "token", "float"]));
    let err = check(&network_documents_kept(), SET, &json!({ "type": ty }), &v, "x", 0).unwrap_err();
    assert_eq!(err, format!("x: the check doesn't know the Lexicon type {ty:?}"));
    let format = tc.draw(gs::sampled_from(vec!["handle", "nsid", "tid", "language", "record-key"]));
    let err = check(
        &network_documents_kept(),
        SET,
        &json!({ "type": "string", "format": format }),
        &json!("dj.example.com"),
        "s",
        0,
    )
    .unwrap_err();
    assert_eq!(err, format!("s: the check doesn't know the format {format:?}"));
}

/// A CID as the AT Protocol writes one (a dag-cbor record's).
const CID: &str = "bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a";

/// A CID is checked as one, and a blob (a file a record links to) for its shape, its media type
/// and its size.
#[test]
fn cids_and_blobs_are_checked() {
    let cid = json!({ "type": "string", "format": "cid" });
    check(&network_documents_kept(), SET, &cid, &json!(CID), "c", 0).unwrap();
    assert_eq!(
        check(&network_documents_kept(), SET, &cid, &json!("bafy-not-one"), "c", 0).unwrap_err(),
        "c isn't a CID: \"bafy-not-one\""
    );

    let schema = json!({ "type": "blob", "accept": ["image/*", "application/json"], "maxSize": 1000 });
    let blob =
        |mime: &str, size: i64| json!({ "$type": "blob", "ref": { "$link": CID }, "mimeType": mime, "size": size });
    check(&network_documents_kept(), SET, &schema, &blob("image/png", 1000), "b", 0).unwrap();
    check(&network_documents_kept(), SET, &schema, &blob("application/json", 1), "b", 0).unwrap();
    check(&network_documents_kept(), SET, &json!({ "type": "blob" }), &blob("video/mp4", 1 << 30), "b", 0).unwrap();
    assert_eq!(
        check(&network_documents_kept(), SET, &schema, &blob("video/mp4", 10), "b", 0).unwrap_err(),
        "b is video/mp4, which the Lexicon doesn't take"
    );
    assert_eq!(
        check(&network_documents_kept(), SET, &schema, &blob("image/png", 1001), "b", 0).unwrap_err(),
        "b is 1001 bytes, more than the Lexicon takes"
    );
    for broken in ["$type", "ref", "mimeType", "size"] {
        let mut b = blob("image/png", 10);
        b.as_object_mut().unwrap().remove(broken);
        assert_eq!(
            check(&network_documents_kept(), SET, &schema, &b, "b", 0).unwrap_err(),
            "b isn't a blob",
            "{broken}"
        );
    }
    let mut b = blob("image/png", 10);
    b["ref"]["$link"] = "bafy-not-one".into();
    assert_eq!(check(&network_documents_kept(), SET, &schema, &b, "b", 0).unwrap_err(), "b isn't a blob");
}

/// A recording's file is a blob the Lexicon takes only when it's one (its `$type`, a CID link, a
/// media type and a size), of a type it accepts, and no bigger than it allows.
#[hegel::test(test_cases = 100)]
fn prop_a_recordings_file_is_a_blob_the_lexicon_takes(tc: hegel::TestCase) {
    // The Lexicon's limit, 300 MiB: the atmosphere plugin aims for it.
    const MAX_BYTES: u64 = 300 * 1024 * 1024;
    let cid = "bafkreibme22gw2h7y2h7tg2fhqotaqjucnbc24deqo72b6mkl2egezxhvy";
    let mime = tc.draw(gs::sampled_from(vec!["audio/mp4", "audio/mpeg", "video/mp4", "image/png", "text/plain", ""]));
    let size = tc.draw(gs::sampled_from(vec![1u64, 1000, MAX_BYTES, MAX_BYTES + 1]));
    let mut blob = serde_json::json!({ "$type": "blob", "ref": { "$link": cid }, "mimeType": mime, "size": size });
    let broken = tc.draw(gs::sampled_from(vec!["", "$type", "ref", "link"]));
    match broken {
        "$type" => blob["$type"] = "file".into(),
        "ref" => blob["ref"] = serde_json::Value::Null,
        "link" => blob["ref"]["$link"] = "not a cid".into(),
        _ => {}
    }
    let record = serde_json::json!({ "$type": RECORDING, "audioBlob": blob, "createdAt": "2026-10-04T09:30:00.000Z" });
    let err = validate(RECORDING, &record).err().map(|e| e.to_string());
    let want = if !broken.is_empty() || mime.is_empty() {
        Some("isn't a blob")
    } else if !(mime.starts_with("audio/") || mime.starts_with("video/")) {
        Some("which the Lexicon doesn't take")
    } else if size > MAX_BYTES {
        Some("more than the Lexicon takes")
    } else {
        None
    };
    match (want, &err) {
        (None, None) => {}
        (Some(w), Some(e)) => assert!(e.contains(w), "{w}: {e}"),
        _ => panic!("{want:?} but {err:?}"),
    }
}

/// A recording's title and artist take 1 to 256 bytes and its cover art a URI, as
/// `fm.plyr.track`'s do; its download policy takes any short word, the four it knows included.
#[hegel::test(test_cases = 100)]
fn prop_a_recordings_title_artist_cover_and_download_policy_fit_as_plyrs_do(tc: hegel::TestCase) {
    let blob = serde_json::json!({ "$type": "blob",
        "ref": { "$link": "bafkreibme22gw2h7y2h7tg2fhqotaqjucnbc24deqo72b6mkl2egezxhvy" },
        "mimeType": "audio/mp4", "size": 1000 });
    let field = tc.draw(gs::sampled_from(vec!["title", "artist", "imageUrl", "downloadPolicy"]));
    let value = tc.draw(gs::sampled_from(vec![
        String::new(),
        "\u{e9}".repeat(128),
        "a".repeat(257),
        "https://img.test/a.jpg".into(),
        "not a uri".into(),
        "supporters".into(),
    ]));
    let mut record =
        serde_json::json!({ "$type": RECORDING, "audioBlob": blob, "createdAt": "2026-10-04T09:30:00.000Z" });
    record[field] = value.clone().into();
    let err = validate(RECORDING, &record).err().map(|e| e.to_string());
    let want = match field {
        "imageUrl" if !value.starts_with("https:") => Some("isn't a URI"),
        "imageUrl" => None,
        "downloadPolicy" if value.len() > 64 => Some("outside what the Lexicon allows"),
        "downloadPolicy" => None,
        _ if value.is_empty() || value.len() > 256 => Some("outside what the Lexicon allows"),
        _ => None,
    };
    match (want, &err) {
        (None, None) => {}
        (Some(w), Some(e)) => assert!(e.contains(w), "{field} {value:?}, {w}: {e}"),
        _ => panic!("{field} {value:?}: {want:?} but {err:?}"),
    }
}

/// A plugin's Lexicon for `fm.plyr.track`: a title of 10 bytes at most, an album (a strongRef,
/// this crate's document) and a credit (its own definition).
fn shipped_track() -> Value {
    json!({ "lexicon": 1, "id": "fm.plyr.track", "defs": {
        "main": { "type": "record", "key": "tid", "record": { "type": "object", "required": ["title"], "properties": {
            "title": { "type": "string", "maxLength": 10 },
            "album": { "type": "ref", "ref": STRONG_REF },
            "credit": { "type": "ref", "ref": "#credit" },
        } } },
        "credit": { "type": "object", "properties": { "name": { "type": "string" } } },
    } })
}

/// A record of a plugin's type is checked against the Lexicon it ships, as strictly as one of
/// locallibrary's, its refs reaching its own definitions and locallibrary's documents; one of a
/// type locallibrary has is checked against locallibrary's, whatever a plugin ships for it; and a
/// Lexicon that refers to itself in a loop is an error.
#[test]
fn a_plugins_record_is_checked_against_its_lexicon_after_locallibrarys() {
    let shipped = [shipped_track()];
    let album = json!({ "uri": "at://did:plc:abc/fm.plyr.album/3l", "cid": CID });
    let track = json!({ "$type": "fm.plyr.track", "title": "Friday", "credit": { "name": "A" }, "album": album });
    validate_with(&shipped, "fm.plyr.track", &track).unwrap();
    let said = |r: &Value| validate_with(&shipped, "fm.plyr.track", r).unwrap_err().to_string();
    let mut extra = track.clone();
    extra["mood"] = "dark".into();
    assert_eq!(said(&extra), "the track record doesn't fit its Lexicon: mood isn't in the Lexicon");
    let mut long = track.clone();
    long["title"] = "Friday night".into();
    assert!(said(&long).ends_with("title is 12 bytes long, outside what the Lexicon allows"), "{}", said(&long));
    let mut broken = track.clone();
    broken["album"]["cid"] = "nope".into();
    assert!(said(&broken).ends_with("album.cid isn't a CID: \"nope\""), "{}", said(&broken));
    let mut broken = track.clone();
    broken["credit"] = json!({ "name": 1 });
    assert!(said(&broken).ends_with("credit.name should be text"), "{}", said(&broken));
    let e = validate("fm.plyr.track", &track).unwrap_err().to_string();
    assert!(e.contains("isn't one of locallibrary's record types"), "{e}");

    let loose = json!({ "lexicon": 1, "id": SETTINGS, "defs": { "main": { "type": "record", "record": { "type": "unknown" } } } });
    let anything = json!({ "$type": SETTINGS, "anything": true });
    // The plugin's Lexicon would take it; locallibrary's own, checked instead, doesn't.
    let e = validate_with(&[loose], SETTINGS, &anything).unwrap_err().to_string();
    assert!(e.starts_with("the settings record doesn't fit its Lexicon"), "{e}");

    let defs = json!({
        "main": { "type": "record", "record": { "type": "ref", "ref": "#a" } },
        "a": { "type": "ref", "ref": "#b" },
        "b": { "type": "ref", "ref": "#a" },
    });
    let looped = json!({ "lexicon": 1, "id": "fm.plyr.loop", "defs": defs });
    let e = validate_with(&[looped], "fm.plyr.loop", &json!({ "$type": "fm.plyr.loop" })).unwrap_err().to_string();
    assert!(e.contains("refers to itself in a loop"), "{e}");
}

/// Any document lexicons/network.json pins is fetched for a ref to it, not only those
/// locallibrary's own records use: here a color from standard.site's theme.
#[test]
fn a_ref_to_any_pinned_network_lexicon_is_checked_there() {
    let color = json!({ "type": "ref", "ref": "site.standard.theme.color#rgb" });
    let record = json!({ "type": "object", "properties": { "color": color } });
    let defs = json!({ "main": { "type": "record", "record": record } });
    let shipped = [json!({ "lexicon": 1, "id": "fm.plyr.swatch", "defs": defs })];
    let swatch =
        |color: Value| validate_with(&shipped, "fm.plyr.swatch", &json!({ "$type": "fm.plyr.swatch", "color": color }));
    swatch(json!({ "r": 255, "g": 0, "b": 128 })).unwrap();
    let e = swatch(json!({ "r": 256, "g": 0, "b": 0 })).unwrap_err().to_string();
    assert!(e.ends_with("color.r is 256, outside what the Lexicon allows"), "{e}");
}

/// For a plugin's Lexicon whose record is a chain of refs of any length, ending in an object or
/// back where it started: a record is checked against the object at its end, and a loop (or more
/// refs in a row than are followed) is an error.
#[hegel::test(test_cases = 60)]
fn prop_a_plugins_refs_are_followed_and_a_loop_is_an_error(tc: hegel::TestCase) {
    let n = tc.draw(gs::integers::<usize>().min_value(1).max_value(40));
    let looped: bool = tc.draw(gs::booleans());
    let mut defs = serde_json::Map::new();
    defs.insert("main".into(), json!({ "type": "record", "record": { "type": "ref", "ref": "#d0" } }));
    for i in 0..n {
        let def = match i + 1 < n {
            true => json!({ "type": "ref", "ref": format!("#d{}", i + 1) }),
            false if looped => json!({ "type": "ref", "ref": "#d0" }),
            false => json!({ "type": "object", "properties": { "n": { "type": "integer" } } }),
        };
        defs.insert(format!("d{i}"), def);
    }
    let shipped = [json!({ "lexicon": 1, "id": "fm.plyr.chain", "defs": defs })];
    let fits: bool = tc.draw(gs::booleans());
    let record = json!({ "$type": "fm.plyr.chain", "n": if fits { json!(1) } else { json!("one") } });
    let checked = validate_with(&shipped, "fm.plyr.chain", &record).map_err(|e| e.to_string());
    // The record's ref and the n - 1 after it, each followed while no more than MAX_HOPS came before.
    match (looped || n > MAX_HOPS + 1, fits) {
        (true, _) => assert!(checked.unwrap_err().contains("refers to itself in a loop"), "{n} {looped}"),
        (false, true) => checked.unwrap(),
        (false, false) => assert!(checked.unwrap_err().ends_with("n should be a whole number, not \"one\""), "{n}"),
    }
}

/// What publishing publishes can be taken down with the same sign-in: its permission set allows
/// deleting every record type it writes, so taking any of them down later needs no one to agree
/// to the set again.
#[test]
fn publishing_may_take_down_what_it_publishes() {
    let set =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../lexicons/computer/localnetwork/locallibraryPublishing.json");
    let set: Value = serde_json::from_str(&std::fs::read_to_string(set).unwrap()).unwrap();
    let permissions = set["defs"]["main"]["permissions"].as_array().unwrap();
    for collection in COLLECTIONS {
        let allows = permissions.iter().find(|p| p["resource"] == "repo" && p["collection"] == json!([collection]));
        let actions = &allows.unwrap_or_else(|| panic!("{collection}"))["action"];
        assert_eq!(actions, &json!(["create", "update", "delete"]), "{collection}");
    }
}
