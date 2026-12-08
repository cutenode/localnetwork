//! Analyzers' fields (`echo.bytes`) beyond track listings: smart playlist rules, edit selectors
//! and sorting a playlist on the drive take those the plugins installed declare, as they're
//! declared, and read what the analyzers worked out.

use locallibrary::api::{DriveRef, EditRequest, SetSmartPlaylist};
use locallibrary::edit::{Edit, EditOptions};
use locallibrary::query::TrackSelector;
use loclib_plugin::FieldValue;

use super::*;

/// The fixture's two tracks with audio files of 2000 and 500 bytes, analyzed for their size when
/// `analyzed`.
fn sized(f: &Hosted, analyzed: bool) -> Vec<locallibrary::Track> {
    let tracks = common::library(&f.drive).tracks;
    assert_eq!(tracks.len(), 2);
    for (t, size) in tracks.iter().zip([2000, 500]) {
        std::fs::write(locallibrary::paths::to_fs(&f.drive, &locallibrary::paths::key(&t.file_path)), "x".repeat(size))
            .unwrap();
    }
    if analyzed {
        f.plugins.analyze("echo", "size", "USB", None, &f.store, &Ctx::silent()).unwrap();
    }
    tracks
}

fn rule(filter: &str, sort: Option<&str>) -> SetSmartPlaylist {
    let sort = sort.map(String::from);
    SetSmartPlaylist { path: "Smart/Big".into(), filter: filter.into(), sort, limit: None, drives: Vec::new() }
}

/// The playlist's tracks on the drive, by id.
fn entries(f: &Hosted, path: &str) -> Vec<u32> {
    common::library(&f.drive).find_playlist(path).unwrap().track_ids.clone()
}

/// A rule naming a plugin's field is kept when an analyzer installed declares it, and the value
/// it's given fits; applied, it reads what the analyzer worked out, sorted by it too.
#[test]
fn a_smart_rule_takes_a_plugins_field() {
    let f = Hosted::new(Fixture::echo());
    let tracks = sized(&f, true);
    api::smart_set(&f.store, &rule("echo.bytes:>100", Some("echo.bytes"))).unwrap();
    let e = api::smart_set(&f.store, &rule("echo.byte:>1000", None)).unwrap_err().to_string();
    assert!(e.contains("there's no field \"echo.byte\" (did you mean echo.bytes?)"), "{e}");
    let e = api::smart_set(&f.store, &rule("echo.bytes:big", None)).unwrap_err().to_string();
    assert!(e.contains("it's a number"), "{e}");
    let e = api::smart_set(&f.store, &rule("bpm:>1", Some("-echo.byte"))).unwrap_err().to_string();
    assert!(e.contains("did you mean echo.bytes?"), "{e}");

    let plan = api::smart_apply_plan(&f.store, &DriveRef { drive: "USB".into() }, &Ctx::silent()).unwrap();
    assert!(plan.warnings.is_empty(), "{:?}", plan.warnings);
    plan.apply(Some(&f.store), &Ctx::silent()).unwrap();
    assert_eq!(entries(&f, "Smart/Big"), [tracks[1].id, tracks[0].id]);
}

/// Without the analyzer's values, a rule naming its field says so: when no plugin installed
/// declares it, applying it is refused; when nothing was analyzed yet, the plan warns.
#[test]
fn a_smart_rule_on_a_field_says_when_it_cant_be_read() {
    let f = Hosted::new(Fixture::echo());
    sized(&f, false);
    api::smart_set(&f.store, &rule("echo.bytes:>1000", None)).unwrap();
    let plan = api::smart_apply_plan(&f.store, &DriveRef { drive: "USB".into() }, &Ctx::silent()).unwrap();
    assert_eq!(plan.warnings, ["no track here has a value for echo.bytes: analyze the tracks first"]);

    // A rule kept while a plugin was installed that isn't any more.
    let mut rules = f.store.smart_playlists().unwrap();
    rules.playlists[0].filter = "other.bytes:>1000".into();
    f.store.save_smart_playlists(&rules).unwrap();
    let e = api::smart_apply_plan(&f.store, &DriveRef { drive: "USB".into() }, &Ctx::silent()).unwrap_err();
    assert!(e.to_string().contains("there's no field \"other.bytes\" (no plugin installed has it)"), "{e}");
    let e = api::smart_set(&f.store, &rule("other.bytes:>1000", None)).unwrap_err();
    assert!(e.to_string().contains("(no plugin installed has it)"), "{e}");
}

/// An edit's selector and a playlist sorted on the drive take a plugin's field.
#[test]
fn edits_select_and_sort_by_a_plugins_field() {
    let f = Hosted::new(Fixture::echo());
    let tracks = sized(&f, true);
    let edit = |edits: Vec<Edit>| {
        let req = EditRequest { drive: "USB".into(), edits, options: EditOptions::default() };
        api::edit_plan(&req, &Ctx::silent()).and_then(|p| p.apply(Some(&f.store), &Ctx::silent()))
    };
    let add = |filter: &str| Edit::AddTracks {
        playlist: "Sized".into(),
        tracks: TrackSelector { filter: Some(filter.into()), ..TrackSelector::default() },
        position: None,
        sort: None,
        allow_repeats: false,
    };
    edit(vec![Edit::CreatePlaylist { path: "Sized".into(), folder: false }, add("echo.bytes:<1000")]).unwrap();
    assert_eq!(entries(&f, "Sized"), [tracks[1].id]);
    edit(vec![add("echo.bytes:>1000")]).unwrap();
    assert_eq!(entries(&f, "Sized"), [tracks[1].id, tracks[0].id]);
    edit(vec![Edit::SortPlaylist { playlist: "Sized".into(), by: "-echo.bytes".into() }]).unwrap();
    assert_eq!(entries(&f, "Sized"), [tracks[0].id, tracks[1].id]);
    let e = edit(vec![Edit::SortPlaylist { playlist: "Sized".into(), by: "other.bytes".into() }]).unwrap_err();
    assert!(e.to_string().contains("(no plugin installed has it)"), "{e}");
}

/// A smart rule comparing a plugin's field with any size, applied, holds exactly the tracks the
/// analyzer found to compare so, in the order asked for; before anything was analyzed, it holds
/// none and the plan says to analyze the tracks first.
#[hegel::test(test_cases = 6)]
fn prop_a_smart_rule_on_a_field_holds_what_was_analyzed(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let f = Hosted::new(Fixture::echo());
    let analyzed = tc.draw(gs::booleans());
    let tracks = sized(&f, analyzed);
    let bigger = tc.draw(gs::booleans());
    let size = tc.draw(gs::integers::<u32>().min_value(100).max_value(3000));
    let descending = tc.draw(gs::booleans());
    let filter = format!("echo.bytes:{}{size}", if bigger { ">" } else { "<" });
    let sort = if descending { "-echo.bytes" } else { "echo.bytes" };
    api::smart_set(&f.store, &rule(&filter, Some(sort))).unwrap();
    let plan = api::smart_apply_plan(&f.store, &DriveRef { drive: "USB".into() }, &Ctx::silent()).unwrap();
    let unanalyzed = "no track here has a value for echo.bytes: analyze the tracks first";
    assert_eq!(plan.warnings.iter().any(|w| w == unanalyzed), !analyzed, "{:?}", plan.warnings);
    plan.apply(Some(&f.store), &Ctx::silent()).unwrap();
    let mut want: Vec<(u32, u32)> = match analyzed {
        true => tracks
            .iter()
            .zip([2000, 500])
            .filter(|(_, s)| if bigger { *s > size } else { *s < size })
            .map(|(t, s)| (s, t.id))
            .collect(),
        false => Vec::new(),
    };
    want.sort();
    if descending {
        want.reverse();
    }
    let want: Vec<u32> = want.into_iter().map(|(_, id)| id).collect();
    assert_eq!(entries(&f, "Smart/Big"), want, "{filter} by {sort}");
}

/// rekordbox's collection on this computer, its tracks' audio where `dir` says: One More Time's
/// and Only Here's files of 2000 and 500 bytes, Never Grow Old's not there.
fn collection(dir: &Path) -> api::CollectionRef {
    use loclib_rekordbox_db::masterdb::DEFAULT_KEY;
    let music = dir.join("Music");
    std::fs::create_dir_all(&music).unwrap();
    std::fs::write(music.join("One More Time.mp3"), "x".repeat(2000)).unwrap();
    std::fs::write(music.join("Only Here.mp3"), "x".repeat(500)).unwrap();
    let f = loclib_rekordbox_db::test_util::sample();
    f.exec(&format!(
        "UPDATE djmdContent SET FolderPath = '{0}/One More Time.mp3' WHERE ID = '84935471';
         UPDATE djmdContent SET FolderPath = '{0}/gone/ngo.mp3' WHERE ID = '205356547';
         UPDATE djmdContent SET FolderPath = '{0}/Only Here.mp3' WHERE ID = '4';",
        music.display()
    ));
    let db = dir.join("master.db");
    std::fs::write(&db, f.encrypted(DEFAULT_KEY)).unwrap();
    api::CollectionRef { db: Some(db), key: Some(DEFAULT_KEY.into()) }
}

/// An analyzer runs on rekordbox's collection as on a drive: each track's fields are kept by its
/// audio file and read back from the computer's root, as the player reads the collection's, and a
/// track whose audio isn't on this computer fails. Run again, nothing is analysed twice.
#[test]
fn an_analyzer_runs_on_rekordboxs_collection() {
    let f = Fixture::echo();
    let dir = tempfile::tempdir().unwrap();
    let c = collection(dir.path());
    let analyzed = f.plugins.analyze_collection("echo", "size", &c, None, &f.store, &Ctx::silent()).unwrap();
    assert_eq!((analyzed.analyzed, analyzed.kept, analyzed.failed), (2, 0, 1));

    let cloud = loclib_rekordbox_db::masterdb::CloudFolders::this_computer();
    let library = api::open_collection(&c).unwrap().library_from_root(&cloud);
    let installed = locallibrary::fields::Installed::new(Some(Store::open(f.store.root()).unwrap()), Some(&f.plugins));
    let computer = locallibrary::Device::open("/").unwrap();
    let values = locallibrary::fields::TrackValues::read(installed.source(), &computer, &library);
    let bytes = |id: u32| values.get(id, "echo.bytes").cloned();
    assert_eq!(bytes(84935471), Some(FieldValue::Integer(2000)));
    assert_eq!(bytes(4), Some(FieldValue::Integer(500)));
    assert_eq!(bytes(205356547), None);

    let again = f.plugins.analyze_collection("echo", "size", &c, Some(&[4]), &f.store, &Ctx::silent()).unwrap();
    assert_eq!((again.analyzed, again.kept, again.failed), (0, 1, 0));
}
