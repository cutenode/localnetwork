//! Hegel properties for the plugin's commands: what `verify` and `backups` say of a backup's zip,
//! whatever its `contents.xml` holds, and what a backup leaves out or why it can't start.

use hegel::TestCase;
use hegel::generators as gs;
use loclib_plugin::{CollectionLocations, CollectionStatus, CollectionTrack, CommandPlan};
use zip::write::SimpleFileOptions;

use super::*;
use crate::tests::{DB_ID, MASTER_DB, as_view, fixture, host, plan, run, stamped};

/// The tracks the fake host's `master.db` has that rekordbox hasn't deleted.
const LIVE: usize = 5;

/// A zip holding `entries` in order, stored as they are.
fn zip_of(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, bytes) in entries {
        zip.start_file(*name, SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored)).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

/// A backup's zip, dated by its name or only by its file, whose `contents.xml` holds a drawn
/// part of what it needs (another library's id, another number of tracks) and music mapped in its
/// folder, out of it or under another track's name, with its music folder beside it or not and
/// some files gone from it; or one with a damaged entry, one whose `contents.xml` isn't XML, or
/// one that isn't a zip. `verify`
/// says each thing wrong, in the order it checks them, or that it's whole, and `backups` lists it
/// with what its `contents.xml` says. An empty backup folder lists none and has none to verify.
#[hegel::test(test_cases = 40)]
fn prop_verify_and_backups_say_what_a_backup_holds(tc: TestCase) {
    stamped();
    let f = fixture();
    let host = host(&f);
    if tc.draw(gs::booleans()) {
        let listed = as_view(run(&host, &f, "backups", json!({}), json!({})).unwrap());
        let View::Text { text, .. } = listed else { panic!("{listed:?}") };
        assert!(text.starts_with("No rekordbox library backups"), "{text}");
        let e = run(&host, &f, "verify", json!({}), json!({})).unwrap_err();
        assert_eq!(e.kind(), Some("not_found"), "{e:?}");
    }

    let dated = tc.draw(gs::booleans());
    let zip = f.dest.join(if dated { "rekordbox_bak_20260101.zip" } else { "rekordbox_bak_extra.zip" });
    let kind = tc.draw(gs::sampled_from(vec!["whole", "whole", "whole", "damaged", "not xml", "not a zip"]));
    let needed = [("DB_ID", DB_ID), ("CONTENT_NUM", "5"), ("BACKUP_RB_VER", "70214"), ("BACKUP_FILE_VER", "4")];
    let mut values: Vec<(String, String)> = Vec::new();
    let mut missing = Vec::new();
    for (name, value) in needed.into_iter().chain([("DIRECTORY_ARRAY", "/")]) {
        if tc.draw(gs::integers::<u8>().max_value(3)) == 0 {
            missing.push(name);
            continue;
        }
        let value = match name {
            "DB_ID" => tc.draw(gs::sampled_from(vec![DB_ID, DB_ID, "999"])),
            "CONTENT_NUM" => tc.draw(gs::sampled_from(vec!["5", "5", "4", "x"])),
            _ => value,
        };
        values.push((name.into(), value.into()));
    }
    let (mut good, mut outside, mut misnamed) = (Vec::new(), 0, 0);
    for i in 0..tc.draw(gs::integers::<usize>().max_value(3)) {
        let hex = format!("0000000{i}");
        let place = match tc.draw(gs::integers::<u8>().max_value(2)) {
            0 => {
                good.push(format!("{hex}_x.mp3"));
                format!("/Artist/Album/{hex}_x.mp3")
            }
            1 => {
                outside += 1;
                "/../x/y.mp3".into()
            }
            _ => {
                misnamed += 1;
                "/Artist/Album/0000000F_x.mp3".into()
            }
        };
        values.push((hex, place));
    }
    let folder = f.dest.join("rekordbox_bak");
    let beside = tc.draw(gs::booleans());
    let mut gone = 0;
    if beside {
        for name in &good {
            if tc.draw(gs::booleans()) {
                crate::tests::put(&folder, &format!("Artist/Album/{name}"), b"music");
            } else {
                gone += 1;
            }
        }
        std::fs::create_dir_all(&folder).unwrap();
    }
    let xml = match kind {
        "not xml" => b"<PROPERTIES><VALUE name=\"a\" val=\"b\"/></WRONG>".to_vec(),
        _ => contents::write(&values),
    };
    let library = b"the library's playlists, as rekordbox writes them";
    let mut bytes = match kind {
        "not a zip" => b"not a zip".to_vec(),
        _ => zip_of(&[("master.db", MASTER_DB), ("masterPlaylists6.xml", library), ("contents.xml", &xml)]),
    };
    if kind == "damaged" {
        let at = bytes.windows(library.len()).position(|w| w == library).unwrap();
        bytes[at] ^= 1;
    }
    std::fs::write(&zip, &bytes).unwrap();
    // Midday UTC is the same day in every time zone people live in.
    let made = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_750_000_000 - 1_750_000_000 % 86_400 + 43_200);
    File::options().write(true).open(&zip).unwrap().set_modified(made).unwrap();

    let said = values.iter().find(|(n, _)| n == "CONTENT_NUM").and_then(|(_, v)| v.parse::<usize>().ok());
    let mut expected: Vec<String> = Vec::new();
    match kind {
        "not a zip" => expected.push("it isn't a zip that opens".into()),
        "not xml" => expected.push("contents.xml isn't XML".into()),
        _ => {
            if kind == "damaged" {
                expected.push("masterPlaylists6.xml is damaged".into());
            }
            if !missing.is_empty() {
                expected.push(format!("contents.xml has no {}", missing.join(", ")));
            }
            if outside > 0 {
                expected.push(format!("contents.xml names {outside} music files outside the music folder"));
            }
            if misnamed > 0 {
                expected.push(format!("contents.xml names {misnamed} music files that aren't named after their track"));
            }
            if said != Some(LIVE) {
                let said = said.map_or("no number".into(), |n| n.to_string());
                expected.push(format!("its master.db has {LIVE} tracks and contents.xml says {said}"));
            }
            if !values.contains(&("DB_ID".into(), DB_ID.into())) {
                expected.push("its master.db is another library than contents.xml says (DB_ID)".into());
            }
            // A misnamed one is looked for too, under the name it has, which no file has.
            let (looked, gone) = (good.len() + misnamed, gone + misnamed);
            if beside && gone > 0 {
                expected.push(format!("{gone} of its {looked} music files aren't in {}", folder.display()));
            }
        }
    }
    let checked = run(&host, &f, "verify", json!({ "file": zip }), json!({}));
    match checked {
        Ok(view) => {
            assert_eq!(expected, Vec::<String>::new());
            let View::Sections { items, .. } = as_view(view) else { panic!() };
            let View::Kv { pairs, .. } = &items[0].view else { panic!("{items:?}") };
            let music = match (good.len(), beside) {
                (0, _) => "not in this backup".to_string(),
                (n, false) => format!("{n} files, but {} isn't beside the zip", folder.display()),
                (n, true) => format!("{n} files, all in {}", folder.display()),
            };
            let tail: Vec<(&str, Value)> = pairs[1..].iter().map(|p| (p.label.as_str(), p.value.clone())).collect();
            let want = [
                ("contents.xml", json!("rekordbox 7.2.14, format 4")),
                ("master.db", json!(format!("opens, {LIVE} tracks"))),
                ("Music", json!(music)),
            ];
            assert_eq!(tail, want);
        }
        Err(e) => {
            assert_eq!(e.kind(), Some("invalid"), "{e:?}");
            let (_, problems) = e.message.split_once(" isn't whole: ").unwrap();
            let problems: Vec<&str> = problems.split("; ").collect();
            assert_eq!(problems.len(), expected.len(), "{problems:?}");
            for (got, want) in problems.iter().zip(&expected) {
                assert!(got.starts_with(want.as_str()), "{got} is not {want}");
            }
        }
    }

    let listed = as_view(run(&host, &f, "backups", json!({}), json!({})).unwrap());
    let View::Sections { items, .. } = listed else { panic!("{listed:?}") };
    let View::Table { rows, .. } = &items[0].view else { panic!("{items:?}") };
    let [row] = &rows[..] else { panic!("{rows:?}") };
    let date = if dated { "2026-01-01" } else { "2025-06-15" };
    let start =
        [json!(zip.file_name().unwrap().to_string_lossy()), json!(date), json!(crate::size(bytes.len() as u64))];
    assert_eq!(row[..3], start);
    if !matches!(kind, "not xml" | "not a zip") {
        let tracks = values.iter().find(|(n, _)| n == "CONTENT_NUM").and_then(|(_, v)| v.parse::<u64>().ok());
        let version = values.iter().any(|(n, _)| n == "BACKUP_RB_VER").then_some("7.2.14");
        let mapped = good.len() + outside + misnamed;
        let music = match (mapped, beside) {
            (0, _) => "no",
            (_, true) => "yes",
            (_, false) => "missing",
        };
        assert_eq!(row[3..], [json!(tracks), json!(version), json!(music)]);
    } else {
        assert_eq!((&row[3], &row[5]), (&Value::Null, &Value::Null));
        assert!(row[4].as_str().is_some_and(|s| s.starts_with("can't read it: ")), "{row:?}");
    }
    host.stop();
}

/// The things a plan says it leaves out: the first five, then how many more.
fn left_out(plan: &CommandPlan) -> usize {
    let known = ["rekordbox is running", "is there already, and is replaced", "sign-in tokens"];
    let said: Vec<&String> = plan.warnings.iter().filter(|w| !known.iter().any(|k| w.contains(k))).collect();
    let more: Option<usize> =
        said.last().and_then(|w| w.strip_prefix("... and ")?.strip_suffix(" more left out")?.parse().ok());
    match more {
        Some(more) => {
            assert_eq!(said.len(), 6, "{said:?}");
            5 + more
        }
        None => {
            assert!(said.len() <= 5, "{said:?}");
            said.len()
        }
    }
}

/// However many tracks have an id that isn't a number (so their music can't be named in the
/// backup), the plan says the first five things it leaves out and counts the rest, those tracks
/// among them only when it copies the music, and the backup is made all the same; rekordbox
/// running is said first. A backup that can't start says why, in its plan and when made: the
/// library isn't on this computer, rekordbox's version can't be told, or the backup folder isn't
/// there.
#[hegel::test(test_cases = 30)]
fn prop_a_backup_says_what_it_leaves_out_or_why_it_cant_start(tc: TestCase) {
    stamped();
    let mut f = fixture();
    let music = tc.draw(gs::booleans());
    let settings = json!({ "music": music });
    let first = host(&f);
    let base = left_out(&plan(&first, &f, settings.clone()).unwrap());
    first.stop();
    let odd = tc.draw(gs::integers::<usize>().max_value(7));
    for i in 0..odd {
        let path = crate::tests::put(&f.path("music"), &format!("odd {i}.mp3"), b"odd");
        let id = format!("x{i}");
        let track = CollectionTrack {
            uuid: Some(format!("uuid-{id}")),
            id,
            path: path.to_string_lossy().into(),
            ..Default::default()
        };
        f.tracks.push(track);
    }
    let (running, place) = (tc.draw(gs::booleans()), tc.draw(gs::integers::<usize>().max_value(3)));
    let host = host(&f);
    let version = (place != 2).then(|| "7.2.14.0323".to_string());
    host.read("collection.status", CollectionStatus { running, version });
    match place {
        1 => {
            host.read("collection.locations", CollectionLocations { master_db_exists: false, ..f.at.clone() });
        }
        3 => std::fs::remove_dir(&f.dest).unwrap(),
        _ => {}
    }
    let planned = plan(&host, &f, settings.clone());
    let made = run(&host, &f, "backup", json!({}), settings);
    host.stop();
    if place > 0 {
        let why = ["", "rekordbox's library isn't on this computer", "can't tell which version", "isn't there"][place];
        for e in [planned.unwrap_err(), made.unwrap_err()] {
            assert_eq!(e.kind(), Some("not_found"), "{e:?}");
            assert!(e.message.contains(why), "{e:?}");
        }
        return;
    }
    let planned = planned.unwrap();
    let said_running = planned.warnings.first().is_some_and(|w| w.starts_with("rekordbox is running"));
    assert_eq!(said_running, running, "{:?}", planned.warnings);
    assert_eq!(left_out(&planned), base + if music { odd } else { 0 }, "{:?}", planned.warnings);
    made.unwrap();
    assert!(f.zip().is_file());
}
