//! Signed in to an Atmosphere account without the network: a session as jacquard hands one over
//! after a sign-in, kept as locallibrary keeps it (in files, never the keychain).
//!
//! Shared by the library's and the CLI's tests (`#[path]`), so it only uses what both have.

#![allow(dead_code)]

use std::path::Path;

use jacquard_oauth::authstore::ClientAuthStore;
use locallibrary::atmosphere::store::{ACCOUNT_FILE, AccountFile, LocalStore};
use locallibrary::atmosphere::{Client, Storage};
use serde_json::{Value, json};

/// The account the tests sign in as.
pub const DID: &str = "did:plc:testdj";

/// A session for `did`, numbered `session_id` and granted `scopes`, with a fresh DPoP key and the
/// refresh token `refresh` (or none), its servers at `pds`, its access token running out at
/// `expires_at`.
pub fn session_json(
    did: &str,
    session_id: &str,
    pds: &str,
    scopes: &str,
    refresh: Option<&str>,
    expires_at: &str,
) -> Value {
    let key = jacquard_oauth::utils::generate_key(&["ES256"]).unwrap();
    json!({
        "account_did": did,
        "session_id": session_id,
        "host_url": pds,
        "authserver_url": pds,
        "authserver_token_endpoint": format!("{pds}/oauth/token"),
        "authserver_revocation_endpoint": format!("{pds}/oauth/revoke"),
        "scopes": scopes,
        "dpop_key": key,
        "dpop_authserver_nonce": "",
        "dpop_host_nonce": "",
        "iss": pds,
        "sub": did,
        "aud": pds,
        "scope": scopes,
        "refresh_token": refresh,
        "access_token": "access-token",
        "token_type": "DPoP",
        "expires_at": expires_at,
    })
}

/// Sign `session`'s account in on this computer, with the store at `root` (signing in makes the
/// folder a store first), as jacquard does at the end of a sign-in.
pub fn sign_in_as(root: &Path, session: Value) {
    locallibrary::Store::open_or_init(root).unwrap();
    let store = LocalStore::new(root, Storage::File, Client::Loopback, "http://127.0.0.1:1/callback".into(), vec![]);
    let rt = tokio::runtime::Builder::new_current_thread().build().unwrap();
    rt.block_on(store.upsert_session(serde_json::from_value(session).unwrap())).unwrap();
}

/// Sign [`DID`] (@dj.example.com) in at `pds` with `key` for its DPoP key, asking for `requested`
/// and granted `granted`, with the store at `root`, in place of whoever was (signing in over an
/// account kept in the keychain would remove its keychain entry). `info` replaces what the
/// account's details say (when to sign in again, the client, where the session is kept).
pub fn sign_in_dj(root: &Path, pds: &str, requested: &[&str], granted: &[String], key: Value, info: Value) {
    let _ = std::fs::remove_file(root.join(ACCOUNT_FILE));
    let mut session = session_json(DID, "s1", pds, &granted.join(" "), Some("refresh-1"), "2099-01-01T00:00:00.000Z");
    session["dpop_key"] = key;
    sign_in_as(root, session);
    let mut file = AccountFile::load(root).unwrap();
    let account = file.account.as_mut().unwrap();
    account.requested_scopes = requested.iter().map(|s| s.to_string()).collect();
    let mut details = serde_json::to_value(&account.info).unwrap();
    // The granted scopes stay as locallibrary saved them from the session: as jacquard writes them.
    let said = json!({
        "handle": "dj.example.com",
        "signed_in_at": "2026-10-05T00:00:00Z",
        "sign_in_again_by": "2099-01-01T00:00:00Z",
        "access_expires_at": null,
    });
    for v in [said, info] {
        details.as_object_mut().unwrap().extend(v.as_object().unwrap().clone());
    }
    account.info = serde_json::from_value(details).unwrap();
    file.save(root).unwrap();
}
