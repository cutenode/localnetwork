use std::net::TcpListener;

use serde_json::json;

use super::*;
use crate::atmosphere::identity::tests::{Records, StandIns};
use crate::atmosphere::tests::mock_pds::MockPds;

/// The cache folder on this thread, `dir`, fetched into or only read, until dropped.
struct Cache;

impl Cache {
    fn at(dir: &Path, fetched_into: bool) -> Cache {
        THREAD_CACHE.with(|c| *c.borrow_mut() = Some((dir.to_path_buf(), fetched_into)));
        Cache
    }
}

impl Drop for Cache {
    fn drop(&mut self) {
        THREAD_CACHE.with(|c| *c.borrow_mut() = None);
    }
}

/// The account that publishes the Lexicons in these tests.
const AUTHORITY: &str = "did:plc:lexicons";

/// `nsid`'s authority on this computer, for this thread: DNS naming [`AUTHORITY`] in its
/// `_lexicon` record, and a data server (the PLC directory too) holding `published` as its
/// document, if anything.
fn authority(nsid: &str, published: Option<Value>) -> (MockPds, StandIns) {
    let pds = MockPds::start();
    if let Some(doc) = published {
        pds.put(AUTHORITY, SCHEMA, nsid, doc);
    }
    let records = Records::default();
    records.lock().unwrap().insert(authority_name(nsid), vec![vec![format!("did={AUTHORITY}")]]);
    let stand_ins = StandIns::at(records, &pds.url);
    (pds, stand_ins)
}

#[test]
fn an_nsid_names_its_authority_backwards() {
    assert_eq!(authority_name(ADDRESS), "_lexicon.location.lexicon.community");
    assert_eq!(authority_name(DISCUSSION), "_lexicon.userinput.app");
    assert_eq!(authority_name(STRONG_REF), "_lexicon.repo.atproto.com");
}

#[test]
fn a_fetched_record_is_the_document_it_says_without_its_type() {
    let doc = json!({ "$type": SCHEMA, "lexicon": 1, "id": STRONG_REF, "defs": {} });
    assert_eq!(checked(STRONG_REF, json!({ "value": doc })), Ok(json!({ "lexicon": 1, "id": STRONG_REF, "defs": {} })));
    assert!(checked(ADDRESS, json!({ "value": doc })).unwrap_err().contains("isn't the Lexicon for"));
    assert_eq!(checked(ADDRESS, json!({ "error": "RecordNotFound" })), Err("no record".into()));
}

/// Each document is kept in the folder its NSID names, as `lex install` keeps them.
#[test]
fn a_document_is_kept_in_the_folder_its_nsid_names() {
    let at = kept_at(Path::new("kept"), ADDRESS);
    assert_eq!(at, Path::new("kept").join("community").join("lexicon").join("location").join("address.json"));
}

/// Every test reads the copies `pnpm lexicons:install` installs (`.cargo/config.toml`), which
/// lexicons/network.json pins, and each is the document for its NSID.
#[test]
fn every_network_document_is_pinned_and_read_from_the_installed_copies() {
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../lexicons/network.json");
    let pinned = fsutil::read_json_opt::<Value>(&manifest).unwrap().unwrap()["lexicons"].clone();
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../lexicons/network");
    let _cache = Cache::at(&dir, false);
    for nsid in NETWORK {
        assert!(pinned.as_array().unwrap().contains(&json!(nsid)), "{nsid} isn't in lexicons/network.json");
        assert_eq!(document(nsid).unwrap_or_else(|e| panic!("{e}"))["id"], nsid);
    }
}

/// A folder that's only read, missing a document, says to install it and never fetches it: no
/// test reaches DNS. Checking a record that needs it fails with the same words.
#[test]
fn a_document_not_installed_is_a_clear_error() {
    let dir = tempfile::tempdir().unwrap();
    let _cache = Cache::at(dir.path(), false);
    let e = document(ADDRESS).unwrap_err().to_string();
    assert!(e.contains("run `pnpm --filter localnetwork lexicons:install`") && e.contains(ADDRESS), "{e}");
    let set = json!({
        "$type": super::super::SET,
        "date": "2026-10-03",
        "tracks": [],
        "createdAt": "2026-10-04T09:30:00.000Z",
    });
    let e = super::super::validate(super::super::SET, &set).unwrap_err().to_string();
    assert!(e.contains("lexicons:install"), "{e}");
}

/// A copy kept is read as it is, whatever it holds: what the authority published when it was
/// fetched.
#[test]
fn a_kept_copy_is_read_as_kept() {
    let dir = tempfile::tempdir().unwrap();
    let doc = json!({ "lexicon": 1, "id": STRONG_REF, "defs": { "main": { "type": "object" } } });
    let path = kept_at(dir.path(), STRONG_REF);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, doc.to_string()).unwrap();
    let _cache = Cache::at(dir.path(), false);
    assert_eq!(document(STRONG_REF).unwrap(), doc);
}

/// A document not kept is fetched from its authority's repository (the account its `_lexicon`
/// record names, at the data server that account's DID document names), without its `$type`, and
/// kept in a folder made for it; while that copy is fresh, it's read and the authority isn't asked
/// again.
#[test]
fn a_document_is_fetched_where_its_authority_publishes_it_and_kept() {
    let defs = json!({ "main": { "type": "object", "required": ["uri", "cid"] } });
    let published = json!({ "$type": SCHEMA, "lexicon": 1, "id": STRONG_REF, "defs": defs });
    let (pds, _stand_ins) = authority(STRONG_REF, Some(published));
    let dir = tempfile::tempdir().unwrap();
    let kept = dir.path().join("lexicons");
    let _cache = Cache::at(&kept, true);
    let doc = json!({ "lexicon": 1, "id": STRONG_REF, "defs": defs });
    assert_eq!(document(STRONG_REF).unwrap(), doc);
    assert_eq!(fsutil::read_json_opt::<Value>(&kept_at(&kept, STRONG_REF)).unwrap(), Some(doc.clone()));
    let asked = pds.calls("com.atproto.repo.getRecord");
    let query: Vec<(&str, &str)> = asked[0].query.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    assert_eq!(query, [("repo", AUTHORITY), ("collection", SCHEMA), ("rkey", STRONG_REF)]);

    assert_eq!(document(STRONG_REF).unwrap(), doc);
    assert_eq!(pds.calls("com.atproto.repo.getRecord").len(), 1, "read from the copy kept");
}

/// A DID document is someone else's say-so: one naming a data server on this computer or its
/// local network (here, a loopback address of each kind with a server listening, a private one,
/// a link-local one and an mDNS name) gets no request, and the document isn't fetched, saying why.
#[test]
fn a_data_server_on_this_computer_or_its_network_isnt_asked() {
    let listening = [TcpListener::bind("127.0.0.1:0").unwrap(), TcpListener::bind("[::1]:0").unwrap()];
    let mut named: Vec<String> = listening.iter().map(|l| format!("https://{}", l.local_addr().unwrap())).collect();
    named.extend(["https://10.0.0.1", "https://169.254.169.254", "https://pds.local"].map(String::from));
    for server in named {
        let (pds, _stand_ins) = authority(STRONG_REF, None);
        pds.set_data_server(Some(&server));
        let dir = tempfile::tempdir().unwrap();
        let _cache = Cache::at(dir.path(), true);
        let e = document(STRONG_REF).unwrap_err().to_string();
        let why = format!(
            "the data server {AUTHORITY} names isn't asked: {server}/xrpc/com.atproto.repo.getRecord is on this \
             computer or its local network"
        );
        assert!(e.contains("has never fetched it") && e.contains(&why), "{e}");
    }
    for l in listening {
        l.set_nonblocking(true).unwrap();
        let connected = l.accept().map(|(_, from)| from);
        assert_eq!(connected.unwrap_err().kind(), std::io::ErrorKind::WouldBlock, "{:?}", l.local_addr());
    }
}

/// When the authority doesn't have the document, a copy kept is read however old, and without
/// one it's an error saying what the authority's server answered.
#[test]
fn an_old_copy_is_read_when_the_authority_doesnt_have_the_document() {
    let (pds, _stand_ins) = authority(ADDRESS, None);
    let dir = tempfile::tempdir().unwrap();
    let _cache = Cache::at(dir.path(), true);
    let e = document(ADDRESS).unwrap_err().to_string();
    let answered = format!("{} (400 Bad Request): no record", pds.url);
    assert!(e.contains("has never fetched it") && e.contains(&answered), "{e}");

    let old = json!({ "lexicon": 1, "id": ADDRESS, "defs": {} });
    let path = kept_at(dir.path(), ADDRESS);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, old.to_string()).unwrap();
    let fetched = SystemTime::now() - 2 * FRESH_FOR;
    std::fs::File::options().write(true).open(&path).unwrap().set_modified(fetched).unwrap();
    assert_eq!(document(ADDRESS).unwrap(), old);
    assert_eq!(pds.calls("com.atproto.repo.getRecord").len(), 2, "asked again, as the copy is old");
}

/// Without a folder for this thread or the tests' variable, documents are kept in locallibrary's
/// folder in this computer's cache, and fetched into it.
#[test]
fn documents_are_kept_in_this_computers_cache_folder() {
    // SAFETY: nextest runs each test in a process of its own.
    unsafe { std::env::remove_var(CACHE_ENV) };
    let (dir, fetched_into) = cache().unwrap();
    assert!(dir.ends_with("locallibrary/lexicons") || dir.ends_with("cache/lexicons"), "{}", dir.display());
    assert!(fetched_into);
}

/// Each installed copy is the document lexicons/network.json pins, by the CID worked out here.
#[test]
fn the_installed_documents_are_the_pinned_ones() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../lexicons/network");
    let _cache = Cache::at(&dir, false);
    for nsid in NETWORK {
        assert_eq!(unpinned(nsid, &document(nsid).unwrap()), None, "{nsid}");
    }
}

/// A document its authority changed since it was pinned is still used, and said: each record
/// checked against it is planned with a note naming it.
#[test]
fn a_document_changed_since_its_pin_is_used_and_said() {
    let installed = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../lexicons/network");
    let docs: Vec<Value> = {
        let _cache = Cache::at(&installed, false);
        NETWORK.iter().map(|nsid| document(nsid).unwrap()).collect()
    };
    let kept = tempfile::tempdir().unwrap();
    for mut doc in docs {
        let nsid = doc["id"].as_str().unwrap().to_string();
        if nsid == ADDRESS {
            doc["description"] = "Changed upstream.".into();
        }
        let at = kept_at(kept.path(), &nsid);
        std::fs::create_dir_all(at.parent().unwrap()).unwrap();
        fsutil::write_json_atomic(&at, &doc).unwrap();
    }
    let _cache = Cache::at(kept.path(), false);
    let said = unpinned(ADDRESS, &document(ADDRESS).unwrap()).unwrap();
    assert!(said.contains("the Lexicon for community.lexicon.location.address isn't the one"), "{said}");
    assert!(said.contains("pins bafyrei"), "{said}");
    assert_eq!(unpinned(STRONG_REF, &document(STRONG_REF).unwrap()), None);
    assert_eq!(super::super::unpinned(super::super::SET).unwrap(), vec![said]);
    assert!(super::super::unpinned(super::super::SETTINGS).unwrap().is_empty());
}
