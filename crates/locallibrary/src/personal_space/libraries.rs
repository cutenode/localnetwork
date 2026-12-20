//! What the personal space keeps of each library, read from the library's latest snapshot in the
//! vault: its playlists ([`super::playlists`]) and its tracks' prep ([`super::prep`]). Both are
//! copies kept in the space for every computer, keyed `export.<library id>` (and more after it),
//! and a sync never writes them to a drive. A library this vault doesn't have, or whose latest
//! snapshot is the one read at the last sync, counts as that sync's copy, so a newer copy from
//! another computer isn't undone by an older one here. So does one whose snapshot can't be read
//! now (an object missing from the vault, say): the sync says so, and reads it again next time.
//!
//! Tracks go by the key a published set gives them ([`SetEntry::track_key`]), MusicBrainz IDs
//! included: read from the files' tags on a plugged-in drive or in the vault, or from the analyzers
//! chosen for them, as making a set reads them. Each library's are read once a sync.

use indexmap::IndexMap;
use rustc_hash::FxHashMap;
use std::sync::Arc;

use serde_json::Value;

use super::Saved;
use crate::Result;
use crate::atmosphere::lexicon;
use crate::doctor::Databases;
use crate::hash::Hash;
use crate::model::Library;
use crate::sets::{EntryOrigin, SetEntry, build};
use crate::store::{LibraryRecord, Snapshot, Store};

/// A library's tracks' identity keys, by track id. A track nothing identifies has none.
pub(super) type Keys = FxHashMap<u32, String>;

/// What every record key of what's kept of a library starts with.
pub(super) const PREFIX: &str = "export.";

/// The record key prefix of what's kept of `library`.
pub(super) fn prefix(library: &LibraryRecord) -> String {
    format!("{PREFIX}{}", library.id)
}

/// The keys of `lib`'s tracks (`library`'s, in the snapshot being read), worked out once a sync.
fn keys(store: &Store, saved: &mut Saved, library: &LibraryRecord, lib: &Library) -> Arc<Keys> {
    if let Some(keys) = saved.run.keys.get(&library.id) {
        return keys.clone();
    }
    let mut entries: Vec<SetEntry> =
        lib.tracks.iter().map(|t| SetEntry::from_track(t, EntryOrigin::Added, None)).collect();
    build::read_musicbrainz(store, entries.iter_mut(), &crate::api::mounted_exports());
    let keys: Keys = lib.tracks.iter().zip(&entries).filter_map(|(t, e)| Some((t.id, e.track_key()?))).collect();
    let keys = Arc::new(keys);
    saved.run.keys.insert(library.id, keys.clone());
    keys
}

/// What `read` makes of `library`'s snapshot `head`.
fn read_library(
    store: &Store,
    saved: &mut Saved,
    library: &LibraryRecord,
    head: &Hash,
    read: impl Fn(&Store, &LibraryRecord, &Snapshot, &Library, &Keys) -> Result<IndexMap<String, Value>>,
) -> Result<IndexMap<String, Value>> {
    let snapshot = store.load_snapshot(head)?;
    let databases = Databases::from_snapshot(store, &snapshot)?;
    let keys = keys(store, saved, library, databases.primary());
    read(store, library, &snapshot, databases.primary(), &keys)
}

/// The records of `collection` kept of each library, by key: those of the last sync, with those
/// `read` makes from the latest snapshot of each library whose snapshot changed since.
pub(super) fn records(
    store: &Store,
    saved: &mut Saved,
    collection: &str,
    read: impl Fn(&Store, &LibraryRecord, &Snapshot, &Library, &Keys) -> Result<IndexMap<String, Value>>,
) -> Result<IndexMap<String, Value>> {
    let last = saved.synced.get(collection).cloned().unwrap_or_default();
    let mut out: IndexMap<String, Value> =
        last.iter().filter(|(k, _)| k.starts_with(PREFIX)).map(|(k, v)| (k.clone(), v.clone())).collect();
    for library in store.libraries()? {
        let Some(head) = library.head else { continue };
        let prefix = prefix(&library);
        let read_at = saved.heads.get(collection).and_then(|heads| heads.get(&library.id));
        if read_at == Some(&head) && last.keys().any(|k| k.starts_with(&prefix)) {
            continue;
        }
        let made = read_library(store, saved, &library, &head, &read);
        match made {
            Ok(records) => {
                out.retain(|k, _| !k.starts_with(&prefix));
                out.extend(records);
                saved.heads.entry(collection.to_string()).or_default().insert(library.id, head);
            }
            Err(e) => {
                let what = lexicon::short_name(collection);
                saved.run.left_out.push(format!("{what} of {}: {e}", library.name));
            }
        }
    }
    Ok(out)
}
