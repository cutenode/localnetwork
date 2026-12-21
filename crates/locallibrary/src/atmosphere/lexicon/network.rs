//! The Lexicon documents other authorities publish that `lexicons/network.json` pins ([`NETWORK`]), found
//! where the AT Protocol says each is published: the `_lexicon` TXT record of its NSID's
//! authority names a DID, and that account's repository holds the document as a
//! `com.atproto.lexicon.schema` record keyed by the NSID. Local Network's directory isn't asked
//! (it's the one HappyView call locallibrary makes, and every user shares its anonymous limit).
//!
//! The data server is asked only at a public https address, as a DID document is someone else's
//! say-so (see `crate::net`).
//!
//! Each document is kept in this computer's cache folder once fetched, and fetched again after
//! [`FRESH_FOR`]. Offline, or when the authority doesn't answer, the copy kept is used however
//! old; with none kept, checking a record that needs the document fails, saying so.
//!
//! `lexicons/network.json` pins each document by its record's CID, which `lex install` holds the
//! tests' copies to. A document published now that isn't the pinned one is still used (the
//! authority may have fixed it), but [`unpinned`] says so, for the publish plan's notes.

use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::{Duration, SystemTime};

use jacquard_common::types::cid::Cid;
use jacquard_common::types::did::Did;
use jacquard_common::types::ident::AtIdentifier;
use jacquard_identity::resolver::{IdentityError, IdentityResolver};
use serde_json::Value;
use sha2::Digest;

use super::super::identity::Resolver;
use crate::export::one_line;
use crate::{Error, Result, fsutil};

/// The documents fetched from the network: every one `lexicons/network.json` lists, so a document
/// pinned there for Local Network's records is one locallibrary's can refer to too.
pub static NETWORK: LazyLock<Vec<&'static str>> = LazyLock::new(|| {
    let listed = PINNED["lexicons"].as_array().expect("lexicons/network.json lists its lexicons");
    listed.iter().map(|nsid| nsid.as_str().expect("lexicons/network.json lists NSIDs")).collect()
});

/// How long a document kept is used before it's fetched again.
pub const FRESH_FOR: Duration = Duration::from_secs(7 * 24 * 60 * 60);

/// The record type a Lexicon document is published as.
const SCHEMA: &str = "com.atproto.lexicon.schema";

/// The repository's `lexicons/network.json`: each document's NSID, with the CID of the record it
/// was installed from.
const PINS: &str = include_str!("../../../../../lexicons/network.json");

static PINNED: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(PINS).expect("lexicons/network.json is JSON"));

/// The CID's codec for DAG-CBOR, and its hash's code for SHA-256, as a record's CID has them.
const DAG_CBOR: u64 = 0x71;
const SHA2_256: u64 = 0x12;

/// The environment variable that names a folder of these documents to read instead, never
/// fetching: the repository's `lexicons/network/`, where `pnpm lexicons:install` installs them as
/// `lexicons/network.json` pins them, which `.cargo/config.toml` names for every `cargo` run, so no
/// test reaches DNS.
pub const CACHE_ENV: &str = "LOCALLIBRARY_LEXICON_CACHE";

/// How to put the documents in [`CACHE_ENV`]'s folder, from anywhere in the repository.
const INSTALL: &str = "pnpm --filter localnetwork lexicons:install";

thread_local! {
    /// The cache folder for this thread instead, and whether it's fetched into: tests seed one
    /// that isn't, or fetch into one from stand-ins for DNS and the authority's server
    /// (`identity::THREAD_IDENTITY`), and never reach the network.
    pub(crate) static THREAD_CACHE: RefCell<Option<(PathBuf, bool)>> = const { RefCell::new(None) };
}

/// The cache folder, and whether fetching into it is allowed: this thread's, else [`CACHE_ENV`]'s
/// (never fetched into: a document missing there is an error saying to install it), else
/// `lexicons` in the platform's cache folder for locallibrary.
fn cache() -> Option<(PathBuf, bool)> {
    // Only tests set one, and `cfg!` leaves that out of a release.
    if cfg!(test)
        && let Some(given) = THREAD_CACHE.with(|c| c.borrow().clone())
    {
        return Some(given);
    }
    if let Some(dir) = std::env::var_os(CACHE_ENV).filter(|v| !v.is_empty()) {
        return Some((dir.into(), false));
    }
    let dirs = directories::ProjectDirs::from("", "", "locallibrary")?;
    Some((dirs.cache_dir().join("lexicons"), true))
}

/// Where `nsid`'s document is kept in `dir`: in the folder its NSID names, as `lex install` keeps
/// them (`community/lexicon/location/address.json`).
fn kept_at(dir: &Path, nsid: &str) -> PathBuf {
    let mut path = dir.to_path_buf();
    path.extend(nsid.split('.'));
    path.with_extension("json")
}

/// The DNS name whose TXT record names `nsid`'s authority: `_lexicon.` and the NSID's groups
/// (all but its name) backwards (`_lexicon.location.lexicon.community` for
/// `community.lexicon.location.address`).
pub fn authority_name(nsid: &str) -> String {
    let mut groups: Vec<&str> = nsid.split('.').collect();
    groups.pop();
    groups.reverse();
    format!("_lexicon.{}", groups.join("."))
}

/// `nsid`'s document: the one kept when it's fresh, else fetched and kept, else the one kept
/// however old.
pub fn document(nsid: &str) -> Result<Value> {
    let (dir, may_fetch) = cache().ok_or_else(|| never_fetched(nsid, "this computer has no cache folder"))?;
    let path = kept_at(&dir, nsid);
    let kept: Option<Value> = fsutil::read_json_opt(&path).ok().flatten();
    let modified = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
    let age = modified.and_then(|t| SystemTime::now().duration_since(t).ok());
    if let Some(doc) = &kept
        && (age.is_some_and(|a| a < FRESH_FOR) || !may_fetch)
    {
        return Ok(doc.clone());
    }
    if !may_fetch {
        return Err(Error::Account(one_line(&format!(
            "locallibrary reads the Lexicon for {nsid} from {}, which has no copy of it: run `{INSTALL}`",
            dir.display()
        ))));
    }
    match fetch(nsid) {
        Ok(doc) => {
            // A cache that can't be written only means fetching again next time.
            if path.parent().is_some_and(|folder| std::fs::create_dir_all(folder).is_ok()) {
                let _ = fsutil::write_json_atomic(&path, &doc);
            }
            Ok(doc)
        }
        Err(why) => kept.ok_or_else(|| never_fetched(nsid, &why)),
    }
}

/// Why `doc`, `nsid`'s document as it's read now, isn't the one `lexicons/network.json` pins,
/// which this version of locallibrary was tested against: `None` when it is, or nothing is pinned.
/// Records are still checked against `doc`. Its record's CID is worked out here, the way a data
/// server does (DAG-CBOR, SHA-256, with its `$type`), rather than taken from the server's answer.
pub fn unpinned(nsid: &str, doc: &Value) -> Option<String> {
    let pin = PINNED["resolutions"][nsid]["cid"].as_str()?;
    let mut record = doc.clone();
    record.as_object_mut()?.insert("$type".into(), SCHEMA.into());
    let digest = serde_ipld_dagcbor::to_vec(&record).ok().map(|bytes| sha2::Sha256::digest(bytes).to_vec());
    let pinned = Cid::str(pin).to_ipld().ok().filter(|c| c.codec() == DAG_CBOR && c.hash().code() == SHA2_256);
    if digest.is_some() && digest.as_deref() == pinned.as_ref().map(|c| c.hash().digest()) {
        return None;
    }
    Some(format!(
        "the Lexicon for {nsid} isn't the one this version of locallibrary was tested with (lexicons/network.json \
         pins {pin}): its authority has changed it since, so records are checked against what it publishes now"
    ))
}

fn never_fetched(nsid: &str, why: &str) -> Error {
    Error::Account(one_line(&format!(
        "locallibrary needs the Lexicon for {nsid} to check this record and has never fetched it ({why}): \
         connect to the internet and run it again"
    )))
}

/// `nsid`'s document as its authority publishes it, without its `$type`, or why it can't be had.
fn fetch(nsid: &str) -> std::result::Result<Value, String> {
    let resolver = super::super::identity::resolver(true).map_err(|e| e.to_string())?;
    let name = authority_name(nsid);
    super::super::block_on(async {
        let did: Did = resolver.txt_did(&name).await?;
        let pds = pds_for(&resolver, &did).await.map_err(|e| crate::net::with_causes(&e))?;
        // Lexicon resolution: the AT Protocol publishes a schema as a record in its authority's own
        // repo, which HappyView doesn't index.
        // ast-grep-ignore: no-direct-pds-read-rust
        let url = format!("{}/xrpc/com.atproto.repo.getRecord", pds.as_str().trim_end_matches('/'));
        // The data server is the DID document's say-so, as when signing in: only a public https
        // address is asked (`crate::net`), and the client follows redirects only to one.
        if !super::super::identity::on_stand_in(&url) {
            crate::net::public(&url).map_err(|why| format!("the data server {did} names isn't asked: {why}"))?;
        }
        let client = super::super::net::client()?;
        let response = client
            .get(url)
            .timeout(Duration::from_secs(20))
            .query(&[("repo", did.as_str()), ("collection", SCHEMA), ("rkey", nsid)])
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let status = response.status();
        let bytes = super::super::net::body(response).await.map_err(|e| e.to_string())?;
        let body: Value = serde_json::from_slice(&bytes)
            .map_err(|e| format!("{} answered with what isn't JSON ({e})", pds.as_str()))?;
        checked(nsid, body).map_err(|why| format!("{} ({status}): {why}", pds.as_str()))
    })
}

/// The data server `did`'s document names, as jacquard's `pds_for_did` finds it (with its check
/// that the document is `did`'s), but reading the document the way signing in does
/// (`resolve_ident_owned` on a borrowed identifier): `pds_for_did` parses it another way, which
/// would build a second DID document parser into the binary.
async fn pds_for(resolver: &Resolver, did: &Did) -> std::result::Result<String, IdentityError> {
    let doc = resolver.resolve_ident_owned(&AtIdentifier::Did(did.borrow())).await?;
    if doc.id.as_str() != did.as_str() {
        return Err(IdentityError::doc_id_mismatch(did.clone(), doc));
    }
    let pds = doc.pds_endpoint().ok_or_else(|| IdentityError::missing_pds_endpoint(did.as_str()))?;
    Ok(pds.as_str().to_string())
}

/// The document in a `getRecord` answer `body`, once it's `nsid`'s, without its `$type`.
pub fn checked(nsid: &str, body: Value) -> std::result::Result<Value, String> {
    let mut doc = body.get("value").cloned().ok_or("no record")?;
    if doc["id"] != nsid || doc["lexicon"] != 1 {
        return Err(format!("the record there isn't the Lexicon for {nsid}"));
    }
    if let Some(fields) = doc.as_object_mut() {
        fields.remove("$type");
    }
    Ok(doc)
}

#[cfg(test)]
mod tests;
