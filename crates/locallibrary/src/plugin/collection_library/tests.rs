use serde_json::json;

use super::*;
use crate::model::{Playlist, Track};

/// A plugin with `capabilities`.
fn allowed(capabilities: &[&str]) -> Manifest {
    let capabilities: Vec<Value> =
        capabilities.iter().map(|c| json!({ "capability": c, "reason": "Tests need it." })).collect();
    let m = json!({ "id": "p", "name": "P", "version": "0.1.0", "protocol": "^0.3", "capabilities": capabilities });
    Manifest::parse(&m.to_string()).unwrap()
}

/// Three tracks, 4, 7 and 9, and a playlist of two of them.
fn library() -> Library {
    let track = |id: u32, title: &str| Track {
        id,
        title: title.into(),
        isrc: format!("GBDUW00000{id}"),
        file_path: format!("/Users/dj/Music/{title}.mp3"),
        duration_secs: 60,
        ..Track::default()
    };
    let playlist =
        Playlist { id: 1, parent_id: None, name: "Fri".into(), is_folder: false, sort_order: 0, track_ids: vec![7, 4] };
    Library {
        tracks: vec![track(4, "Only Here"), track(7, "Seven"), track(9, "Nine")],
        playlists: vec![playlist],
        ..Library::default()
    }
}

fn read(method: &str, params: Value) -> Result<Value, RpcFailure> {
    answer(&allowed(&["library:read"]), &library(), method, params)
}

#[test]
fn only_params_naming_the_collection_are_its() {
    assert!(named(&json!({ "drive": "collection", "ids": [4] })));
    assert!(!named(&json!({ "drive": "USB", "ids": [4] })));
    assert!(!named(&json!({ "ids": [4] })));
    assert!(!named(&json!(["collection"])));
}

/// Its tracks by id, in the order asked for, and the ids it doesn't have, as for a drive.
#[test]
fn tracks_are_read_by_id() {
    let got = read("tracks.get", json!({ "drive": "collection", "ids": [7, 404, 4] })).unwrap();
    let titles: Vec<&str> = got["tracks"].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap()).collect();
    assert_eq!(titles, ["Seven", "Only Here"]);
    assert_eq!(got["tracks"][1]["isrc"], "GBDUW000004");
    assert_eq!(got["missing"], json!([404]));
    // As exports read it too: the collection has one library.
    let combined = read("tracks.get", json!({ "drive": "collection", "combined": true, "ids": [9] })).unwrap();
    assert_eq!(combined["tracks"][0]["title"], "Nine");
}

/// The library a page at a time, the page bounded as for a drive, and its playlists as a tree.
#[test]
fn the_library_is_read_a_page_at_a_time() {
    let page = read("drive.contents", json!({ "drive": "collection", "offset": 1, "limit": 1 })).unwrap();
    assert_eq!(page["library"]["tracks"][0]["title"], "Seven");
    assert_eq!(page["page"], json!({ "offset": 1, "count": 1, "total": 3 }));
    let whole = read("drive.contents", json!({ "drive": "collection" })).unwrap();
    assert_eq!(whole["page"]["count"], 3, "{whole}");

    let tree = read("playlists.tree", json!({ "drive": "collection" })).unwrap();
    assert_eq!((&tree["playlists"][0]["name"], &tree["playlists"][0]["tracks"]), (&json!("Fri"), &json!(2)));
}

/// What reads a drive's files is refused, saying what's read from the collection; so is any read
/// the manifest doesn't allow, or with a param no plugin gives.
#[test]
fn other_reads_are_refused() {
    let e = read("cues.list", json!({ "drive": "collection", "ids": [4] })).unwrap_err();
    assert_eq!(e.kind, "denied");
    assert!(e.message.contains("cues.list isn't read from rekordbox's collection"), "{}", e.message);
    assert!(e.message.contains("drive.contents, tracks.get, playlists.tree"), "{}", e.message);

    let none = answer(&allowed(&[]), &library(), "tracks.get", json!({ "drive": "collection", "ids": [4] }));
    assert!(none.unwrap_err().message.contains("needs the library:read capability"));
    let extra = read("tracks.get", json!({ "drive": "collection", "ids": [4], "path": "/" })).unwrap_err();
    assert!(extra.message.contains("a plugin doesn't give tracks.get `path`"), "{}", extra.message);
}
