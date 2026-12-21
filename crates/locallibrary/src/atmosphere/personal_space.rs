//! The DJ's personal space on their data server: one space of the type [`lexicon::PERSONAL_SPACE`]
//! under the DJ's own DID, key [`SKEY`], with a personal-space policy, which lets only its owner
//! (through apps they signed in to) read it. What goes in it and when is `crate::personal_space`'s.
//!
//! Spaces live on data servers, so this talks to the DJ's PDS, with the session. jacquard has no
//! types for the `com.atproto.space` methods and can't generate them from the alpha's Lexicons (its
//! generator reads published Lexicons, and the alpha's aren't), so the six used here are declared
//! below by hand, as the spaces alpha's Lexicons (`@atproto/api`
//! `0.0.0-spaces-alpha-20261124235736`, the version the website pins) define them. The session's scopes can't say whether it may use the space
//! (jacquard can't read `space:` scopes, see `net`), so the server decides, and a refusal asks to
//! sign in again allowing publishing, whose permission set grants it.
//!
//! A data server without spaces doesn't know the methods: [`ensure`] says so instead of failing,
//! and the data stays on this computer.
//!
//! [`put_in`] and [`delete_in`] write to the DJ's repo in a space someone else holds, which the DJ
//! is a member of: their backstage, under Local Network's root account ([`backstage`]), where
//! sharing a set with their managers puts it.

use indexmap::IndexMap;
use std::path::Path;

use jacquard_common::BosStr;
use jacquard_common::error::{ClientError, ClientErrorKind, HttpError};
use jacquard_common::xrpc::{GenericXrpcError, XrpcClient, XrpcError, XrpcMethod, XrpcRequest, XrpcResp};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::repo::{answer_error, client_error, refusal, writer};
use super::{AccountInfo, block_on, lexicon, restore};
use crate::{Error, Result};

/// The personal space's key: one per account.
pub const SKEY: &str = "self";

/// The most writes sent in one `applyWrites`, as a data server takes in one commit.
const BATCH: usize = 200;

/// The most bytes of JSON the spaces alpha reads in an `applyWrites` or `putRecord` request
/// (its `jsonLimit`): a bigger one is refused (413) whatever it holds.
pub const BODY_BYTES: usize = 1_000_000;

/// The most bytes one record may take in a request, as JSON (a record's text inside it escaped
/// again): what's left of [`BODY_BYTES`] for the rest of a request is far more than it needs.
pub const RECORD_BYTES: usize = 900_000;

/// The space of `authority` of the type `space_type` and key `skey`, as the spaces alpha of
/// 2026-11-24 names one: `at:space/<authority>/<type>/<skey>` (it refuses `at://<did>/space/...`).
fn space_uri(authority: &str, space_type: &str, skey: &str) -> String {
    format!("at:space/{authority}/{space_type}/{skey}")
}

/// The personal space of `did`: `at:space/<did>/<type>/self`.
pub fn uri(did: &str) -> String {
    space_uri(did, lexicon::PERSONAL_SPACE, SKEY)
}

/// The backstage of the DJ whose performer space is `performer`
/// (`at:space/<root>/computer.localnetwork.space.performer/<skey>`):
/// `at:space/<root>/computer.localnetwork.space.backstage/<skey>`, the space they and their
/// managers share, as Local Network's website keys it.
pub fn backstage(performer: &str) -> Result<String> {
    let bad = || {
        Error::invalid(format!(
            "{performer:?} isn't a performer space's URI (at:space/did:.../{}/...)",
            lexicon::PERFORMER_SPACE
        ))
    };
    let rest = performer.trim().strip_prefix("at:space/").ok_or_else(bad)?;
    let parts: Vec<&str> = rest.split('/').collect();
    match parts[..] {
        [did, lexicon::PERFORMER_SPACE, skey] if did.starts_with("did:") && !skey.is_empty() => {
            Ok(space_uri(did, lexicon::BACKSTAGE, skey))
        }
        _ => Err(bad()),
    }
}

/// Declares a `com.atproto.space` method: its request (the type), its answer, and its NSID.
macro_rules! method {
    ($request:ty, $answer:ident, $nsid:literal, $method:expr, $output:ty) => {
        struct $answer;
        impl XrpcResp for $answer {
            const NSID: &'static str = $nsid;
            const ENCODING: &'static str = "application/json";
            type Output<S: BosStr> = $output;
            type Err = GenericXrpcError;
        }
        impl XrpcRequest for $request {
            const NSID: &'static str = $nsid;
            const METHOD: XrpcMethod = $method;
            type Response = $answer;
        }
    };
}

#[derive(Serialize)]
struct GetSpace {
    space: String,
}
method!(GetSpace, GetSpaceAnswer, "com.atproto.space.getSpace", XrpcMethod::Query, Value);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CreateSpace {
    space_type: &'static str,
    skey: &'static str,
    policy: Value,
}
method!(
    CreateSpace,
    CreateSpaceAnswer,
    "com.atproto.space.createSpace",
    XrpcMethod::Procedure("application/json"),
    Value
);

#[derive(Serialize)]
struct ListRecords {
    space: String,
    repo: String,
    collection: String,
    limit: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    cursor: Option<String>,
}

#[derive(Deserialize)]
struct Listed {
    #[serde(default)]
    cursor: Option<String>,
    records: Vec<ListedRecord>,
}

#[derive(Deserialize)]
struct ListedRecord {
    rkey: String,
    #[serde(default)]
    value: Value,
}
method!(ListRecords, ListRecordsAnswer, "com.atproto.space.listRecords", XrpcMethod::Query, Listed);

#[derive(Serialize)]
struct ApplyWrites {
    space: String,
    repo: String,
    writes: Vec<Value>,
}
method!(
    ApplyWrites,
    ApplyWritesAnswer,
    "com.atproto.space.applyWrites",
    XrpcMethod::Procedure("application/json"),
    Value
);

#[derive(Serialize)]
struct PutRecord<'a> {
    space: &'a str,
    repo: &'a str,
    collection: &'a str,
    rkey: &'a str,
    record: &'a Value,
}
method!(
    PutRecord<'_>,
    PutRecordAnswer,
    "com.atproto.space.putRecord",
    XrpcMethod::Procedure("application/json"),
    Value
);

#[derive(Serialize)]
struct DeleteRecord<'a> {
    space: &'a str,
    repo: &'a str,
    collection: &'a str,
    rkey: &'a str,
}
method!(
    DeleteRecord<'_>,
    DeleteRecordAnswer,
    "com.atproto.space.deleteRecord",
    XrpcMethod::Procedure("application/json"),
    Value
);

/// What the DJ's data server can do with a personal space.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Host {
    /// The space is there (made now if it wasn't).
    Ready,
    /// The server doesn't support spaces yet.
    NoSpaces,
}

/// Whether `error` is a server saying it doesn't know the method: what a data server without
/// spaces answers (`MethodNotImplemented`, or a 404 that isn't a missing space).
fn unknown_method(status: u16, error: &str) -> bool {
    matches!(error, "MethodNotImplemented" | "XRPCNotSupported")
        || (status == 501 || status == 404) && error != "SpaceNotFound"
}

/// Whether a call that failed before its answer could be read (a server error status) is a server
/// without the method.
fn no_method(e: &ClientError) -> bool {
    let ClientErrorKind::Http { status } = e.kind() else { return false };
    let body = e.source_err().and_then(|s| s.downcast_ref::<HttpError>()).and_then(|h| h.body.as_ref());
    let answer: Value = body.and_then(|b| serde_json::from_slice(b).ok()).unwrap_or_default();
    unknown_method(status.as_u16(), answer["error"].as_str().unwrap_or_default())
}

/// The XRPC error name of a failed call's answer, if it has one.
fn named(e: &XrpcError<GenericXrpcError>) -> Option<&str> {
    match e {
        XrpcError::Xrpc(g) | XrpcError::Generic(g) => Some(g.error.as_str()),
        _ => None,
    }
}

/// The error for a call the server answered with `e`.
fn failed(info: &AccountInfo, collection: &str, status: u16, e: XrpcError<GenericXrpcError>) -> Error {
    match e {
        XrpcError::Xrpc(g) => refusal(info, collection, status, &g.error, g.message.as_deref().unwrap_or_default()),
        e => answer_error(info, collection, status, e),
    }
}

/// Makes sure `did`'s personal space is there, making it when it isn't. `did` has to be the
/// account signed in. A server without spaces is [`Host::NoSpaces`], not an error.
pub fn ensure(root: &Path, did: &str) -> Result<Host> {
    let collection = lexicon::DRAFT;
    let (_lock, info) = writer(root, did, collection, |_| true)?;
    let session = restore(root)?;
    let space = uri(&info.did);
    let response = match block_on(session.send(GetSpace { space })) {
        Ok(response) => response,
        Err(e) if no_method(&e) => return Ok(Host::NoSpaces),
        Err(e) => return Err(client_error(&info, collection, e)),
    };
    let status = response.status().as_u16();
    match response.into_output() {
        Ok(_) => return Ok(Host::Ready),
        Err(e) if named(&e) == Some("SpaceNotFound") => {}
        Err(e) if unknown_method(status, named(&e).unwrap_or_default()) => {
            return Ok(Host::NoSpaces);
        }
        Err(e) => return Err(failed(&info, collection, status, e)),
    }
    let create = CreateSpace {
        space_type: lexicon::PERSONAL_SPACE,
        skey: SKEY,
        policy: json!({ "$type": "com.atproto.personalspace.policy" }),
    };
    let response = match block_on(session.send(create)) {
        Ok(response) => response,
        Err(e) if no_method(&e) => return Ok(Host::NoSpaces),
        Err(e) => return Err(client_error(&info, collection, e)),
    };
    let status = response.status().as_u16();
    match response.into_output() {
        // Another computer made it in between.
        Err(e) if named(&e) == Some("SpaceAlreadyExists") => Ok(Host::Ready),
        Ok(_) => Ok(Host::Ready),
        Err(e) if unknown_method(status, named(&e).unwrap_or_default()) => Ok(Host::NoSpaces),
        Err(e) => Err(failed(&info, collection, status, e)),
    }
}

/// Every record of `collection` in `did`'s own repo in its personal space, by record key.
pub fn list(root: &Path, did: &str, collection: &str) -> Result<IndexMap<String, Value>> {
    let (_lock, info) = writer(root, did, collection, |_| true)?;
    let session = restore(root)?;
    let mut out = IndexMap::new();
    let mut cursor = None;
    loop {
        let request = ListRecords {
            space: uri(&info.did),
            repo: info.did.clone(),
            collection: collection.into(),
            limit: 100,
            cursor,
        };
        let response = block_on(session.send(request)).map_err(|e| client_error(&info, collection, e))?;
        let status = response.status().as_u16();
        let page = response.into_output().map_err(|e| failed(&info, collection, status, e))?;
        out.extend(page.records.into_iter().map(|r| (r.rkey, r.value)));
        match page.cursor {
            Some(next) if !next.is_empty() => cursor = Some(next),
            _ => return Ok(out),
        }
    }
}

/// One change to a record in the personal space.
#[derive(Debug, Clone, PartialEq)]
pub enum Write {
    /// A record that isn't there yet.
    Create {
        collection: &'static str,
        rkey: String,
        record: Value,
    },
    /// A record that's there, replaced.
    Update {
        collection: &'static str,
        rkey: String,
        record: Value,
    },
    Delete {
        collection: &'static str,
        rkey: String,
    },
}

impl Write {
    fn collection(&self) -> &'static str {
        match self {
            Write::Create { collection, .. } | Write::Update { collection, .. } | Write::Delete { collection, .. } => {
                collection
            }
        }
    }

    fn rkey(&self) -> &str {
        match self {
            Write::Create { rkey, .. } | Write::Update { rkey, .. } | Write::Delete { rkey, .. } => rkey,
        }
    }

    fn json(&self) -> Value {
        let op = |action: &str| format!("com.atproto.space.applyWrites#{action}");
        match self {
            Write::Create { collection, rkey, record } => {
                json!({ "$type": op("create"), "collection": collection, "rkey": rkey, "value": record })
            }
            Write::Update { collection, rkey, record } => {
                json!({ "$type": op("update"), "collection": collection, "rkey": rkey, "value": record })
            }
            Write::Delete { collection, rkey } => {
                json!({ "$type": op("delete"), "collection": collection, "rkey": rkey })
            }
        }
    }
}

/// `writes` as the `applyWrites` requests that send them, in order, each with the record type of
/// its first write: as many as fit [`BODY_BYTES`] of JSON and [`BATCH`] writes each. A write too
/// big for a request of its own is refused before any is sent.
fn batches(space: &str, repo: &str, writes: &[Write]) -> Result<Vec<(ApplyWrites, &'static str)>> {
    let request = || ApplyWrites { space: space.into(), repo: repo.into(), writes: Vec::new() };
    let envelope = serde_json::to_vec(&request()).map_err(|e| Error::invalid(e.to_string()))?.len();
    let mut out: Vec<(ApplyWrites, &'static str)> = Vec::new();
    let mut bytes = envelope;
    for w in writes {
        let json = w.json();
        // The write, and the comma before it.
        let size = serde_json::to_vec(&json).map_err(|e| Error::invalid(e.to_string()))?.len() + 1;
        if envelope + size > BODY_BYTES {
            return Err(Error::invalid(format!(
                "the {} record {} is {size} bytes, more than one request to your data server takes ({BODY_BYTES})",
                lexicon::short_name(w.collection()),
                w.rkey()
            )));
        }
        let full = out.last().is_none_or(|(last, _)| bytes + size > BODY_BYTES || last.writes.len() == BATCH);
        if full {
            out.push((request(), w.collection()));
            bytes = envelope;
        }
        out.last_mut().expect("one was just made if there was none").0.writes.push(json);
        bytes += size;
    }
    Ok(out)
}

/// Make `writes` in `did`'s own repo in its personal space, each record checked against its
/// Lexicon first. They go in batches, each made all together or not at all, as many in each as
/// fit one request (see `batches`).
pub fn apply(root: &Path, did: &str, writes: &[Write]) -> Result<()> {
    for w in writes {
        if let Write::Create { collection, record, .. } | Write::Update { collection, record, .. } = w {
            lexicon::validate(collection, record)?;
        }
    }
    let Some(first) = writes.first() else { return Ok(()) };
    let (_lock, info) = writer(root, did, first.collection(), |_| true)?;
    let requests = batches(&uri(&info.did), &info.did, writes)?;
    let session = restore(root)?;
    for (request, collection) in requests {
        let response = block_on(session.send(request)).map_err(|e| client_error(&info, collection, e))?;
        let status = response.status().as_u16();
        response.into_output().map_err(|e| failed(&info, collection, status, e))?;
    }
    Ok(())
}

/// A space write that failed before its answer could be read: a server without spaces says so.
fn sent(info: &AccountInfo, collection: &str, e: ClientError) -> Error {
    match no_method(&e) {
        true => Error::Account(format!(
            "{} doesn't support spaces yet, so this can't be shared from your account",
            info.pds.split("://").nth(1).unwrap_or(&info.pds).trim_end_matches('/')
        )),
        false => client_error(info, collection, e),
    }
}

/// Writes `record` (checked against its Lexicon) as `collection/rkey` in `did`'s own repo in
/// `space`, a space `did` is a member of, replacing what's there.
pub fn put_in(root: &Path, did: &str, space: &str, collection: &str, rkey: &str, record: &Value) -> Result<()> {
    lexicon::validate(collection, record)?;
    let (_lock, info) = writer(root, did, collection, |_| true)?;
    let session = restore(root)?;
    let request = PutRecord { space, repo: &info.did, collection, rkey, record };
    let response = block_on(session.send(request)).map_err(|e| sent(&info, collection, e))?;
    let status = response.status().as_u16();
    response.into_output().map_err(|e| failed(&info, collection, status, e))?;
    Ok(())
}

/// Deletes `collection/rkey` from `did`'s own repo in `space`, whether or not it's there.
pub fn delete_in(root: &Path, did: &str, space: &str, collection: &str, rkey: &str) -> Result<()> {
    let (_lock, info) = writer(root, did, collection, |_| true)?;
    let session = restore(root)?;
    let request = DeleteRecord { space, repo: &info.did, collection, rkey };
    let response = block_on(session.send(request)).map_err(|e| sent(&info, collection, e))?;
    let status = response.status().as_u16();
    response.into_output().map_err(|e| failed(&info, collection, status, e))?;
    Ok(())
}

#[cfg(test)]
mod tests;
