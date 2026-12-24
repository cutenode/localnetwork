use serde_json::json;

use super::*;
use crate::model::Track;

/// A plugin with `capabilities`.
fn allowed(capabilities: &[&str]) -> Manifest {
    let capabilities: Vec<Value> =
        capabilities.iter().map(|c| json!({ "capability": c, "reason": "Tests need it." })).collect();
    let m = json!({ "id": "p", "name": "P", "version": "0.1.0", "protocol": "^0.3", "capabilities": capabilities });
    Manifest::parse(&m.to_string()).unwrap()
}

/// Tracks handed to one hook, by id and title.
fn handed(tracks: &[(u32, &str)]) -> Arc<Library> {
    let track = |&(id, title): &(u32, &str)| Track {
        id,
        title: title.into(),
        isrc: format!("GBDUW00000{id}"),
        file_path: format!("/Users/dj/Music/{title}.mp3"),
        ..Track::default()
    };
    Arc::new(Library { tracks: tracks.iter().map(track).collect(), ..Library::default() })
}

fn read(method: &str, params: Value) -> Result<Value, RpcFailure> {
    answer(&allowed(&["library:read"]), &[handed(&[(4, "Only Here"), (7, "Seven")])], method, params)
}

#[test]
fn only_params_naming_the_collection_are_its() {
    assert!(named(&json!({ "drive": "collection", "ids": [4] })));
    assert!(!named(&json!({ "drive": "USB", "ids": [4] })));
    assert!(!named(&json!({ "ids": [4] })));
    assert!(!named(&json!(["collection"])));
}

/// The tracks handed by id, in the order asked for, and the ids of any others, as for a drive.
#[test]
fn tracks_handed_are_read_by_id() {
    let got = read("tracks.get", json!({ "drive": "collection", "ids": [7, 404, 4] })).unwrap();
    let titles: Vec<&str> = got["tracks"].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap()).collect();
    assert_eq!(titles, ["Seven", "Only Here"]);
    assert_eq!(got["tracks"][1]["isrc"], "GBDUW000004");
    assert_eq!(got["missing"], json!([404]));
    // As exports read it too: the collection has one library.
    let combined = read("tracks.get", json!({ "drive": "collection", "combined": true, "ids": [7] })).unwrap();
    assert_eq!(combined["tracks"][0]["title"], "Seven");
}

/// Each hook's tracks are read while two are under way, the first's for an id both were handed.
#[test]
fn every_hooks_tracks_are_read() {
    let hooks = [handed(&[(4, "First"), (5, "Five")]), handed(&[(4, "Second"), (9, "Nine")])];
    let got =
        answer(&allowed(&["library:read"]), &hooks, "tracks.get", json!({ "drive": "collection", "ids": [9, 4, 5] }));
    let got = got.unwrap();
    let titles: Vec<&str> = got["tracks"].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap()).collect();
    assert_eq!(titles, ["Nine", "First", "Five"]);
}

/// Every other read of a library is refused, saying which is answered, the collection's pages and
/// playlists too; so is a read the manifest doesn't allow, or with a param no plugin gives, or one
/// that isn't of the type it takes.
#[test]
fn other_reads_are_refused() {
    for method in ["drive.contents", "playlists.tree", "cues.list"] {
        let e = read(method, json!({ "drive": "collection" })).unwrap_err();
        assert_eq!(e.kind, "denied");
        let said = format!("{method} isn't read from rekordbox's collection: tracks.get is, for the tracks handed");
        assert!(e.message.contains(&said), "{}", e.message);
    }

    let none = answer(&allowed(&[]), &[handed(&[])], "tracks.get", json!({ "drive": "collection", "ids": [4] }));
    assert!(none.unwrap_err().message.contains("needs the library:read capability"));
    let extra = read("tracks.get", json!({ "drive": "collection", "ids": [4], "path": "/" })).unwrap_err();
    assert!(extra.message.contains("a plugin doesn't give tracks.get `path`"), "{}", extra.message);
    let named = read("tracks.get", json!({ "drive": "collection", "ids": ["Seven"] })).unwrap_err();
    assert_eq!(named.kind, "invalid_params", "{}", named.message);
}
