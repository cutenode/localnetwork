// paths: fuzz/fuzz_targets/masterdb.rs
// paths: fuzz/seeds/masterdb/**
// paths: fuzz/seeds/masterdb.sql
// paths: fuzz/src/lib.rs
// paths: crates/loclib-rekordbox-db/src/**
// paths: crates/loclib-sqlcipher/src/**
// paths: crates/loclib-model/src/{analysis,model,paths}.rs
// paths: crates/locallibrary/src/tags.rs
// coverage: crates/loclib-rekordbox-db/src/{masterdb,scratch,error}.rs
// coverage: crates/loclib-sqlcipher/src/untrusted.rs
// floor: lines 58 regions 56
//! rekordbox's `master.db` as plain SQLite: the collection `masterdb::open` reads from it
//! (tracks, playlist trees and intelligent playlists' rules, history, cues, My Tags, Cloud
//! Library Sync's files) and the counts `collection info` shows. An encrypted `master.db` is
//! decrypted and its WAL replayed by OneLibrary's code, which the `onelibrary` target covers.
//!
//! `open` takes a path and copies the file into a temporary folder before SQLite opens it, so
//! each input is written to a temporary file first. Only inputs starting with SQLite's magic are
//! tried: `open` takes anything else for an encrypted file, and deriving its salt's keys costs
//! 50 ms before the first page fails its HMAC.
//!
//! Each process sweeps abandoned scratch folders once, before its first input, over folders of its
//! own (`localnetwork_fuzz::sweep_once`), so the sweep's coverage is the same on every run.

#![no_main]

use std::io::Write;

use libfuzzer_sys::fuzz_target;
use locallibrary::tags::TagsByTrack;
use loclib_rekordbox_db::masterdb;
use loclib_rekordbox_db::onelibrary::cipher::SQLITE_MAGIC;

// SAFETY: libFuzzer runs `init` before it starts any thread.
fuzz_target!(init: unsafe { localnetwork_fuzz::sweep_once() }, |data: &[u8]| {
    if !data.starts_with(SQLITE_MAGIC) {
        return;
    }
    let mut file = tempfile::NamedTempFile::new().expect("a temporary file");
    file.write_all(data).expect("the input written");
    let Ok(collection) = masterdb::open(file.path(), masterdb::DEFAULT_KEY) else { return };
    collection.info();
    TagsByTrack::from_collection(&collection.tags, &collection.library);
    for list in collection.smart_lists.values() {
        let _ = list.filter();
    }
});
