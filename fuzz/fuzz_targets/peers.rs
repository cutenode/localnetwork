// paths: fuzz/fuzz_targets/peers.rs
// paths: fuzz/seeds/peers/**
// paths: crates/locallibrary/src/catalog/wire.rs
// paths: crates/locallibrary/src/catalog.rs
// paths: crates/locallibrary/src/vault.rs
// paths: crates/locallibrary/src/hash.rs
// coverage: crates/locallibrary/src/catalog/wire.rs
// floor: lines 99 regions 99
//! What another computer sends over the vault protocol: the request a serving computer reads, and
//! the catalog and snapshot manifests a fetching one reads.

#![no_main]

use libfuzzer_sys::fuzz_target;
use locallibrary::hash::Hash;
use locallibrary::testing::{PeerRequest, peer_catalog, peer_snapshot, snapshot_id};
use locallibrary::vault::{MANIFEST_READER, Snapshot};

fuzz_target!(|data: &[u8]| {
    let _ = PeerRequest::parse(data);
    let _ = peer_catalog(data);
    let Ok(mut snap) = serde_json::from_slice::<Snapshot>(data) else {
        // What doesn't read as a manifest never checks, whatever reader it says it needs.
        assert!(peer_snapshot(&Hash::of(data), data).is_err());
        return;
    };
    // A manifest checks only as the snapshot its content hashes to, whatever id it claims.
    if let Ok(read) = peer_snapshot(&snap.id, data) {
        assert_eq!(snapshot_id(&read), snap.id);
    }
    // The hash check refuses nearly every input, so the manifest goes on as a vault writes it,
    // with its own id: what a fetch then reads must check, unless it needs a newer reader.
    snap.id = snapshot_id(&snap);
    let written = serde_json::to_vec(&snap).expect("serializes");
    assert_eq!(peer_snapshot(&snap.id, &written).is_ok(), snap.min_reader <= MANIFEST_READER);
});
