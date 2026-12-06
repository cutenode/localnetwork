//! Records a plugin writes in the Atmosphere account (the `atmosphere` feature,
//! `atmosphere/put_record`), of the record types its `atmosphere:write:<nsid>` capabilities name.
//! Before the user is asked anything, the record is checked against its Lexicon (locallibrary's
//! own for the types it knows, else the one the manifest ships), its key and the version it
//! replaces are checked, publishing must be on ([`crate::publish::available`]), and the session
//! must be allowed to write the type. Then the front end shows the user the record and asks (see
//! [`super::AskAccess::write_record`]), one at a time, and it's written with the session
//! (`atmosphere::repo`) only once they confirm; nobody to ask, it isn't. A record is replaced only where the plugin names the version it replaces. The
//! plugin never sees the session, and its errors say how to sign in again allowing the type, or
//! that publishing isn't open yet when only publishing would allow it.
//! A plugin that writes records may also upload a file it may send for one to link to
//! (`atmosphere/upload_blob`, a set's recording, say).

#[cfg(feature = "account")]
use std::sync::Mutex;

#[cfg(feature = "account")]
use jacquard_common::SmolStr;
#[cfg(feature = "account")]
use jacquard_common::types::cid::Cid;
#[cfg(feature = "account")]
use jacquard_common::types::recordkey::Rkey;
#[cfg(feature = "account")]
use loclib_plugin::{Capability, ErrorData, Manifest, PutRecord, RpcError, StrongRef, UploadBlob, params};
use serde_json::Value;

#[cfg(feature = "account")]
use super::callbacks::{for_plugin, known_roots};
#[cfg(feature = "account")]
use super::process::{Live, Plugin};
#[cfg(feature = "account")]
use crate::api::RpcFailure;
#[cfg(feature = "account")]
use crate::atmosphere::{self, lexicon, repo};
#[cfg(feature = "account")]
use crate::error::Reason;
#[cfg(feature = "account")]
use crate::progress::{CancelToken, Ctx, Event, Phase};
#[cfg(feature = "account")]
use crate::store::Store;
#[cfg(feature = "account")]
use crate::{Error, lock};

/// A record a plugin asks to write in the Atmosphere account, for the user to confirm.
#[derive(Debug, Clone, PartialEq)]
pub struct RecordWrite {
    /// The plugin, as it's shown.
    pub plugin: String,
    /// The account signed in: `@handle`, or its DID.
    pub account: String,
    /// The record type, by NSID.
    pub collection: String,
    /// Its record key; `None`: one the account's server picks.
    pub rkey: Option<String>,
    /// The CID of the record it replaces; `None`: it creates one.
    pub swap: Option<String>,
    /// The record, with its `$type`, as it's written.
    pub record: Value,
}

impl RecordWrite {
    /// What's asked, in a line.
    pub fn summary(&self) -> String {
        let (c, account) = (&self.collection, &self.account);
        let what = match (&self.rkey, &self.swap) {
            (Some(rkey), Some(_)) => format!("replace its {c} record {rkey}"),
            (Some(rkey), None) => format!("create the {c} record {rkey}"),
            (None, _) => format!("create a {c} record"),
        };
        format!("{} wants to {what} in the Atmosphere account {account}, where anyone can read it", self.plugin)
    }

    /// The record as JSON over several lines, each control character and bidirectional text mark
    /// in it written as an escape (`\u001b`), so it can't move the cursor or reorder the text
    /// around it where it's shown.
    pub fn shown(&self) -> String {
        let json = serde_json::to_string_pretty(&self.record).expect("a record is JSON");
        let mut out = String::with_capacity(json.len());
        for c in json.chars() {
            let bidi = matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}');
            match c {
                '\n' => out.push('\n'),
                c if c.is_control() || bidi => out.push_str(&format!("\\u{:04x}", c as u32)),
                c => out.push(c),
            }
        }
        out
    }
}

/// Held while the user is asked about a record: one question at a time, whichever plugin asks.
#[cfg(feature = "account")]
static ASKING: Mutex<()> = Mutex::new(());

#[cfg(feature = "account")]
impl Plugin {
    /// Answers `atmosphere/put_record` (`asked`, a [`PutRecord`]) with the record's
    /// [`StrongRef`], as the module's docs say. An error about the account or the record says
    /// which record type (`fields.collection`).
    pub(crate) fn put_record(&self, live: &Live, asked: Value) -> Result<Value, RpcError> {
        let req: PutRecord = params(asked)?;
        let c = req.collection.as_str();
        if !self.manifest.capabilities.contains(&Capability::AtmosphereWrite(c.into())) {
            let id = &self.manifest.id;
            let e = format!(
                "writing {c} records needs the atmosphere:write:{c} capability, which the {id} plugin doesn't have"
            );
            return Err(RpcError::failed("denied", e));
        }
        if let Some(rkey) = req.rkey.as_deref().filter(|k| Rkey::<SmolStr>::new_owned(k).is_err()) {
            return Err(RpcError::invalid_params(format!("{rkey:?} isn't a record key")));
        }
        match (&req.rkey, &req.swap) {
            (None, Some(_)) => return Err(RpcError::invalid_params("a record replaced is named by its rkey")),
            (_, Some(swap)) if !Cid::str(swap).is_valid() => {
                return Err(RpcError::invalid_params(format!("{swap:?} isn't a CID")));
            }
            _ => {}
        }
        let roots = known_roots(live.store.as_ref(), &self.given());
        let failed = |e: Error| for_plugin(RpcFailure::from(e.with("collection", c)), &roots);
        lexicon::validate_with(&self.manifest.lexicons, c, &req.record).map_err(failed)?;
        let root = live.store.as_ref().map(Store::root).ok_or_else(|| failed(atmosphere::not_signed_in()))?;
        let info = atmosphere::status(root).map_err(failed)?.ok_or_else(|| failed(atmosphere::not_signed_in()))?;
        // A plugin's record is published like locallibrary's own, so it waits on the same flag.
        crate::publish::available(root).map_err(failed)?;
        let may = match req.rkey {
            Some(_) => atmosphere::missing_scope(&info, c).is_none(),
            None => atmosphere::may_create(&info, c),
        };
        if !may {
            return Err(failed(scope_refused(&info, c)));
        }
        let write = RecordWrite {
            plugin: self.manifest.name.clone(),
            account: info.name(),
            collection: c.into(),
            rkey: req.rkey.clone(),
            swap: req.swap.clone(),
            record: req.record,
        };
        let answer = {
            let _one = lock(&ASKING);
            self.host.options.ask.as_ref().and_then(|ask| ask.write_record(&write))
        };
        match answer {
            Some(true) => {}
            Some(false) => return Err(RpcError::cancelled()),
            None => {
                let e = "writing a record in the Atmosphere account needs the user to confirm it, which can't be asked here";
                return Err(RpcError::failed("invalid", e));
            }
        }
        let written = match &write.rkey {
            Some(rkey) => repo::put_checked(root, &info.did, c, rkey, &write.record, write.swap.as_deref()),
            None => repo::create_checked(root, &info.did, c, &write.record),
        };
        let written = written.map_err(failed)?;
        Ok(serde_json::to_value(StrongRef { uri: written.uri, cid: written.cid }).expect("an answer is JSON"))
    }

    /// Answers `atmosphere/upload_blob` (`asked`, an [`UploadBlob`]) with the blob as the data
    /// server answered it, the bytes sent reported as the hook call's progress; cancelled through
    /// `cancel`. Only a plugin that writes records may upload: a file nothing links to shows
    /// nowhere, so only a record the user confirms makes it public. The file is one the call may
    /// send, as `net/fetch`'s `body_blob` is (see [`super::blobs::Scratches::open`]). An error about
    /// the account names the first record type the plugin writes (`fields.collection`), so passed
    /// on it says how to sign in again.
    pub(crate) fn upload_blob(&self, live: &Live, asked: Value, cancel: &CancelToken) -> Result<Value, RpcError> {
        let req: UploadBlob = params(asked)?;
        let writes = self.manifest.capabilities.iter().find_map(|c| match c {
            Capability::AtmosphereWrite(c) => Some(c.as_str()),
            _ => None,
        });
        let Some(c) = writes else {
            let id = &self.manifest.id;
            let e = format!(
                "uploading a file to the Atmosphere account needs an atmosphere:write: capability, which the {id} \
                 plugin doesn't have"
            );
            return Err(RpcError::failed("denied", e));
        };
        let (_, under) = live
            .scratches
            .open(&req.path)
            .map_err(|e| RpcError::invalid_params(format!("{}: {e}", req.path.display())))?;
        let roots = known_roots(live.store.as_ref(), &self.given());
        let failed = |e: Error| for_plugin(RpcFailure::from(e.with("collection", c)), &roots);
        let root = live.store.as_ref().map(Store::root).ok_or_else(|| failed(atmosphere::not_signed_in()))?;
        let info = atmosphere::status(root).map_err(failed)?.ok_or_else(|| failed(atmosphere::not_signed_in()))?;
        crate::publish::available(root).map_err(failed)?;
        if !atmosphere::may_upload(&info, &req.mime) {
            return Err(failed(scope_refused(&info, c)));
        }
        let sent = |e: &Event| {
            if let Event::Bytes { phase: Phase::Upload, bytes } = e {
                under.sent(*bytes);
            }
        };
        repo::upload_blob(root, &info.did, &req.path, &req.mime, &Ctx::new(&sent, cancel.clone())).map_err(failed)
    }
}

/// [`repo::scope_error`] for a session that may not write `c`, unless allowing it takes publishing
/// while publishing isn't open yet ([`atmosphere::publishing`]): then that, since signing in again
/// can't get it.
#[cfg(feature = "account")]
fn scope_refused(info: &atmosphere::AccountInfo, c: &str) -> Error {
    match repo::asks_publishing(c).then(|| atmosphere::publishing::availability().why_not()).flatten() {
        Some(why) => Error::Account(why.into()),
        None => repo::scope_error(info, c),
    }
}

/// Refuses running `manifest`'s plugin for real when it writes a record type that takes publishing
/// and nobody is signed in, or the session may not write it or upload the audio it's lent
/// ([`scope_refused`]): before it does any work (encoding a set's recording, say), not at its
/// upload.
#[cfg(feature = "account")]
pub(super) fn may_write_all(manifest: &Manifest, store: &Store) -> crate::Result<()> {
    let publishing: Vec<&str> = manifest
        .capabilities
        .iter()
        .filter_map(|c| match c {
            Capability::AtmosphereWrite(c) if repo::asks_publishing(c) => Some(c.as_str()),
            _ => None,
        })
        .collect();
    if publishing.is_empty() {
        return Ok(());
    }
    let info = atmosphere::status(store.root())?.ok_or_else(atmosphere::not_signed_in)?;
    let refused = publishing.iter().find(|c| atmosphere::missing_scope(&info, c).is_some());
    // A permission set can't include uploads, so a session may write the record and still not
    // upload its audio (`atmosphere::UPLOAD_SCOPE`).
    let refused = refused.or_else(|| (!atmosphere::may_upload(&info, "audio/*")).then(|| &publishing[0]));
    match refused {
        Some(c) => Err(scope_refused(&info, c)),
        None => Ok(()),
    }
}

/// The error a plugin's hook failed with when it passes on an `account` error `atmosphere/put_record`
/// answered (`data`) about a record type it writes (`fields.collection`): locallibrary's own,
/// saying it as `said`, offering to sign in again allowing that type, or to sign in. `None` for any
/// other `account` error (a sign-in that couldn't listen for the browser, say), which is the plugin
/// failing as before.
#[cfg(feature = "account")]
pub(super) fn account_error(
    manifest: &Manifest,
    store: Option<&Store>,
    data: Option<&ErrorData>,
    said: &str,
) -> Option<Error> {
    let data = data?;
    let reason = serde_json::from_value::<Reason>(data.reason.clone()?.into()).ok()?;
    if !matches!(reason, Reason::NotSignedIn | Reason::SessionEnded | Reason::MissingScope) {
        return None;
    }
    let c = data.fields.get("collection")?.as_str()?;
    if !manifest.capabilities.contains(&Capability::AtmosphereWrite(c.to_string())) {
        return None;
    }
    let again = match store.and_then(|s| atmosphere::status(s.root()).ok().flatten()) {
        Some(info) => repo::sign_in_again(&info, c),
        None => atmosphere::sign_in(),
    };
    Some(Error::Account(said.to_string()).because(reason).action(again))
}
