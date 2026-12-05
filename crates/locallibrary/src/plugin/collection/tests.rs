use std::sync::Arc;

use loclib_plugin::Manifest;
use serde_json::json;

use super::*;
use crate::plugin::blobs::Scratch;
use crate::plugin::process::{Host, Slot};
use crate::plugin::{AGREED, Launch, Options, Reads};
use crate::progress::Ctx;
use crate::store::Store;
use loclib_rekordbox_db::masterdb::{DEFAULT_KEY, PATH_ENV};
use loclib_rekordbox_db::test_util::{SECRET, has, library, plain, registry};

/// A process's state with one request under way (in a store), its scratch folder, and
/// rekordbox's `master.db` (the sample library) where [`PATH_ENV`] says, outside the folder.
fn under_way() -> (tempfile::TempDir, Live, Scratch, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let master = dir.path().join("rekordbox/master.db");
    std::fs::create_dir(dir.path().join("rekordbox")).unwrap();
    std::fs::write(&master, library().encrypted(DEFAULT_KEY)).unwrap();
    // SAFETY: nextest runs each test in a process of its own.
    unsafe { std::env::set_var(PATH_ENV, &master) };
    let live = Live::new(Some(Store::open_or_init(dir.path().join("store")).unwrap()));
    let scratch = live.scratches.make(&dir.path().join("scratch"), &[], Vec::new()).unwrap();
    let folder = scratch.dir().unwrap().to_path_buf();
    (dir, live, scratch, folder)
}

struct NoReads;

impl Reads for NoReads {
    fn read(&self, method: &str, _: Value, _: &Ctx<'_>) -> Result<Value, RpcFailure> {
        unreachable!("never asked: {method}")
    }
}

/// A plugin with `capabilities`, its requests' scratch folders holding `most` bytes at most.
fn plugin(capabilities: &[&str], most: u64) -> Slot {
    let capabilities: Vec<Value> =
        capabilities.iter().map(|c| json!({ "capability": c, "reason": "Tests." })).collect();
    let m = json!({ "id": "backup", "name": "Backup", "version": "0.1.0", "protocol": "^0.3", "capabilities": capabilities });
    let host = Arc::new(Host::new(Arc::new(NoReads), Options { max_blobs: most, ..Options::default() }));
    let launch = Launch { program: "nothing".into(), args: Vec::new(), env_remove: Vec::new() };
    Slot::new(Manifest::parse(&m.to_string()).unwrap(), launch, host)
}

/// The plugin with sign-in tokens agreed to in `live`'s store.
fn agreed(live: &Live) -> Slot {
    let p = plugin(&["collection:files", "collection:sign-in"], 512 << 20);
    let store = live.store.as_ref().unwrap();
    let file = store.root().join("plugins/backup/settings.json");
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    let settings: serde_json::Map<String, Value> =
        [(format!("{AGREED}collection:sign-in"), json!(true))].into_iter().collect();
    std::fs::write(&file, Value::Object(settings).to_string()).unwrap();
    p
}

fn call(live: &Live, method: &str, params: Value) -> Result<Value, RpcFailure> {
    answer(&agreed(live), live, method, params)
}

#[test]
fn only_its_own_reads_are_answered_here() {
    for method in METHODS {
        assert!(answers(method), "{method}");
    }
    assert!(!answers("collection.info") && !answers("tracks.query"));
}

/// Where the files are is said as it is; and whether rekordbox is running.
#[test]
fn locations_and_status_are_answered() {
    let (dir, live, _scratch, _) = under_way();
    let at = call(&live, "collection.locations", json!({})).unwrap();
    assert_eq!(at["master_db"], json!(dir.path().join("rekordbox/master.db")));
    assert_eq!(at["master_db_exists"], true);
    let status = call(&live, "collection.status", json!({})).unwrap();
    assert!(status["running"].is_boolean(), "{status}");
}

/// A copy goes into the request's scratch folder, without the cloud agent's sign-in unless
/// it's asked for, and reads back there.
#[test]
fn a_copy_goes_into_the_scratch_folder() {
    let (_dir, live, _scratch, folder) = under_way();
    let into = folder.join("master.db");
    let made = call(&live, "collection.copy", json!({ "into": into })).unwrap();
    assert_eq!((made["credentials_removed"].clone(), made["db_id"].clone()), (json!(1), json!("1234567890")));
    assert_eq!(made["bytes"], std::fs::metadata(&into).unwrap().len());
    assert!(!has(&plain(&into), SECRET));
    let kept = folder.join("with.db");
    let made = call(&live, "collection.copy", json!({ "into": kept, "with_credentials": true })).unwrap();
    assert_eq!(made["credentials_removed"], 0);
    assert_eq!(registry(&kept)[0], "agentCredentials");
    // Its tracks, from the copy.
    let read = call(&live, "collection.tracks", json!({ "db": into, "limit": 2 })).unwrap();
    assert_eq!((read["total"].clone(), read["tracks"].as_array().unwrap().len()), (json!(4), 2));
    assert_eq!(read["tracks"][1]["path"], "/Users/dj/Music/Downloads/ngo.mp3");
    // And rekordbox's own, without a copy named.
    assert_eq!(call(&live, "collection.tracks", json!({ "offset": 3, "limit": 500 })).unwrap()["tracks"][0]["id"], "4");
}

/// A copy with rekordbox's sign-in tokens needs `collection:sign-in`, which the user agrees to on
/// its own: a plugin without it, or one asking for it that the user hasn't agreed to, is denied
/// as a missing capability, and nothing is written. A copy without the tokens needs neither.
#[test]
fn a_copy_with_sign_in_tokens_needs_its_own_capability_agreed_to() {
    let (_dir, live, _scratch, folder) = under_way();
    let into = folder.join("with.db");
    let asking = json!({ "into": into, "with_credentials": true });
    for (p, said) in [
        (plugin(&["collection:files"], 512 << 20), "which the backup plugin doesn't have"),
        (plugin(&["collection:files", "collection:sign-in"], 512 << 20), "which you haven't agreed to"),
    ] {
        let e = answer(&p, &live, "collection.copy", asking.clone()).unwrap_err();
        assert_eq!(e.kind, "denied", "{}", e.message);
        assert!(e.message.contains("collection:sign-in") && e.message.contains(said), "{}", e.message);
        assert!(!into.exists(), "a copy was written");
        let plain_copy = folder.join("plain.db");
        answer(&p, &live, "collection.copy", json!({ "into": plain_copy })).unwrap();
        std::fs::remove_file(plain_copy).unwrap();
    }
    let made = answer(&agreed(&live), &live, "collection.copy", asking).unwrap();
    assert_eq!(made["credentials_removed"], 0);
    assert_eq!(registry(&into)[0], "agentCredentials");
}

/// A copy is written only into the scratch folder of a request under way, as a new file, and
/// as far as the folder has room; tracks are read only from a file there, itself.
#[test]
fn files_outside_the_scratch_folder_are_refused() {
    let (dir, live, _scratch, folder) = under_way();
    let master = dir.path().join("rekordbox/master.db");
    let before = std::fs::read(&master).unwrap();
    for into in [dir.path().join("outside.db"), master.clone(), PathBuf::from("master.db")] {
        let e = call(&live, "collection.copy", json!({ "into": into })).unwrap_err();
        assert_eq!(e.kind, "invalid", "{}", e.message);
        assert!(e.message.ends_with("isn't in the scratch folder of a request under way"), "{}", e.message);
    }
    assert!(!dir.path().join("outside.db").exists());
    assert_eq!(std::fs::read(&master).unwrap(), before, "rekordbox's own is never written");
    let e = call(&live, "collection.copy", json!({ "into": folder.join("../escape.db") })).unwrap_err();
    assert_eq!(e.kind, "invalid", "{}", e.message);
    // Not over a file there already, nor past the folder's room.
    std::fs::write(folder.join("mine"), "mine").unwrap();
    assert!(call(&live, "collection.copy", json!({ "into": folder.join("mine") })).is_err());
    assert_eq!(std::fs::read_to_string(folder.join("mine")).unwrap(), "mine");
    let small = plugin(&["collection:files"], 4096);
    let e = answer(&small, &live, "collection.copy", json!({ "into": folder.join("big.db") })).unwrap_err();
    assert_eq!(e.kind, "too_big");
    assert!(!folder.join("big.db").exists());
    // Tracks of a file outside, or of a link in the folder to one outside.
    let e = call(&live, "collection.tracks", json!({ "db": master, "limit": 1 })).unwrap_err();
    assert_eq!(e.kind, "invalid");
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&master, folder.join("link.db")).unwrap();
        let e = call(&live, "collection.tracks", json!({ "db": folder.join("link.db"), "limit": 1 })).unwrap_err();
        assert_eq!(e.kind, "invalid", "{}", e.message);
    }
    let e = call(&live, "collection.copy", json!({ "with_credentials": true })).unwrap_err();
    assert_eq!(e.kind, "invalid_params");
}

/// Tracks asked for without saying how many, or of a file in the folder that isn't a collection,
/// are refused; and without rekordbox's own collection, a copy of it and its tracks say it isn't
/// there, leaving nothing in the folder.
#[test]
fn reads_that_cant_be_answered_say_why() {
    let (dir, live, _scratch, folder) = under_way();
    let e = call(&live, "collection.tracks", json!({ "offset": 1 })).unwrap_err();
    assert_eq!(e.kind, "invalid_params", "{}", e.message);
    let notes = folder.join("notes.db");
    std::fs::write(&notes, "not a database").unwrap();
    let e = call(&live, "collection.tracks", json!({ "db": notes, "limit": 1 })).unwrap_err();
    assert_eq!(e.kind, "parse", "{}", e.message);
    std::fs::remove_file(dir.path().join("rekordbox/master.db")).unwrap();
    let into = folder.join("copy.db");
    let reads = [("collection.copy", json!({ "into": into })), ("collection.tracks", json!({ "limit": 1 }))];
    for (method, params) in reads {
        let e = call(&live, method, params).unwrap_err();
        assert_eq!(e.kind, "not_found", "{method}: {}", e.message);
    }
    assert!(!into.exists());
}
