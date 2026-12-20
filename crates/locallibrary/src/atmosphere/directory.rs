//! Local Network's directory: the HappyView AppView that every record locallibrary reads comes
//! from, never an account's data server or Bluesky's AppView. Writes still go to the account's
//! data server ([`super::repo`]).
//!
//! HappyView learns of records from the network's firehose as they're written. Records an account
//! published before HappyView kept their collection aren't there until it reads the account's
//! repository again, which only Local Network's website can have it do: [`request_index`] asks it
//! to, once per account, with a token the account's server signs for that one method (atproto
//! inter-service auth, which [`super::FLAGS_SCOPE`] and [`super::PUBLISH_SET`] allow).

use std::cell::RefCell;
use std::path::Path;
use std::time::Duration;

use jacquard_api::com_atproto::server::get_service_auth::GetServiceAuth;
use jacquard_common::SmolStr;
use jacquard_common::types::nsid::Nsid;
use jacquard_common::xrpc::XrpcClient;
use jacquard_oauth::scopes::Scope;
use schemars::JsonSchema;
use serde::Serialize;
use serde_json::Value;

use super::session_store::{self, AccountFile, AccountLock};
use super::{AccountInfo, allows, block_on, net, restore};
use crate::atmosphere::repo::at_uri;
use crate::error::Reason;
use crate::export::one_line;
use crate::{Error, Result};

/// Local Network's HappyView, which serves the directory's queries.
pub const HAPPYVIEW_URL: &str = "https://happyview.localnetwork.computer";

/// The environment variable that names another HappyView (a development or test one).
pub const HAPPYVIEW_ENV: &str = "LOCALLIBRARY_HAPPYVIEW_URL";

/// Local Network's website, which has HappyView read an account's repository again.
pub const WEBSITE_URL: &str = "https://localnetwork.computer";

/// The environment variable that names another website (a development or test one).
pub const WEBSITE_ENV: &str = "LOCALLIBRARY_WEBSITE_URL";

/// The website's method that has HappyView read the caller's locallibrary records again.
pub const REQUEST_INDEX: &str = "computer.localnetwork.directory.requestIndex";

const GET_RECORDS: &str = "computer.localnetwork.directory.getRecords";

const LIST_RECORDS: &str = "computer.localnetwork.directory.listRecords";

const SEARCH_PROJECTS: &str = "computer.localnetwork.directory.searchProjects";

thread_local! {
    /// Where this thread finds both of them instead (`testing::directory_on_this_thread`).
    pub(crate) static THREAD_DIRECTORY: RefCell<Option<String>> = const { RefCell::new(None) };
}

/// `env`'s URL, else `default`, unless this thread names its own.
fn url(env: &str, default: &str) -> String {
    let url = THREAD_DIRECTORY
        .with(|d| d.borrow().clone())
        .or_else(|| std::env::var(env).ok().filter(|v| !v.trim().is_empty()))
        .unwrap_or_else(|| default.to_string());
    url.trim().trim_end_matches('/').to_string()
}

fn happyview() -> String {
    url(HAPPYVIEW_ENV, HAPPYVIEW_URL)
}

pub(super) fn website() -> String {
    url(WEBSITE_ENV, WEBSITE_URL)
}

fn host(url: &str) -> &str {
    url.split("://").nth(1).unwrap_or(url)
}

/// A record as the directory has it.
#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
pub struct Fetched {
    pub uri: String,
    /// The version the directory has.
    pub cid: String,
    /// The record as its collection's record script kept it, which may leave fields out and add
    /// its own.
    pub value: Value,
}

/// `collection/rkey` in `did`'s repository, as Local Network's directory has it. `None` when it
/// has no such record: there's none, or it was published before the directory kept it and the
/// directory hasn't read it since.
pub fn get_record(did: &str, collection: &str, rkey: &str) -> Result<Option<Fetched>> {
    let uri = at_uri(did, collection, rkey);
    let body = query(GET_RECORDS, &[("uris", &uri)], &uri, "records")?;
    Ok(views(&body, "records", "value").into_iter().find(|r| r.uri == uri))
}

/// Every record of `collection` in `did`'s repository, as Local Network's directory has them,
/// last first: none when it has none.
pub fn list_records(did: &str, collection: &str) -> Result<Vec<Fetched>> {
    let what = format!("{did}'s {collection} records");
    pages(LIST_RECORDS, &[("actor", did), ("collection", collection), ("limit", "100")], &what, "records", "value")
}

/// Every project on Local Network that `did` manages, active or not, as the directory has them:
/// each one's `value` is its `computer.localnetwork.project` record, managers and all.
pub fn projects_managed(did: &str) -> Result<Vec<Fetched>> {
    let what = format!("the projects {did} manages");
    let params = [("manager", did), ("includeInactive", "true"), ("sort", "recent"), ("limit", "60")];
    pages(SEARCH_PROJECTS, &params, &what, "projects", "record")
}

/// The most pages [`pages`] reads: a directory that never stops answering with another page
/// can't keep a command waiting.
const MOST_PAGES: usize = 100;

/// Every page the directory's `method` answers `params` with, following its cursor, as
/// [`views`] reads each.
fn pages(method: &str, params: &[(&str, &str)], what: &str, list: &str, value: &str) -> Result<Vec<Fetched>> {
    let mut all = Vec::new();
    let mut cursor: Option<String> = None;
    for _ in 0..MOST_PAGES {
        let body = {
            let mut asked = params.to_vec();
            asked.extend(cursor.as_deref().map(|c| ("cursor", c)));
            query(method, &asked, what, list)?
        };
        let page = views(&body, list, value);
        let next = body["cursor"].as_str().filter(|c| !page.is_empty() && Some(*c) != cursor.as_deref());
        all.extend(page);
        match next {
            Some(next) => cursor = Some(next.to_string()),
            None => return Ok(all),
        }
    }
    Ok(all)
}

/// The views in `body`'s `list`, each with its record in `value`. A view without its version
/// can't be replaced safely (a write names the version it replaces), so it isn't one.
fn views(body: &Value, list: &str, value: &str) -> Vec<Fetched> {
    let fetched = |r: &Value| -> Option<Fetched> {
        let (uri, cid) = (r["uri"].as_str()?, r["cid"].as_str()?);
        r[value].is_object().then(|| Fetched { uri: uri.to_string(), cid: one_line(cid), value: r[value].clone() })
    };
    body[list].as_array().into_iter().flatten().filter_map(fetched).collect()
}

/// What the directory's `method` answers `params` with: an object holding its views in `list`.
/// `what` names them in an error.
fn query(method: &str, params: &[(&str, &str)], what: &str, list: &str) -> Result<Value> {
    let base = happyview();
    let unreachable =
        |e: net::NetError| Error::Account(one_line(&format!("couldn't reach Local Network's directory ({e})")));
    block_on(async {
        let response = net::client()
            .map_err(|e| unreachable(net::NetError::Refused(e)))?
            .get(format!("{base}/xrpc/{method}"))
            .timeout(Duration::from_secs(20))
            .query(params)
            .send()
            .await
            .map_err(|e| unreachable(e.into()))?;
        let status = response.status();
        let bytes = net::body(response).await.map_err(unreachable)?;
        let body: Value = serde_json::from_slice(&bytes).unwrap_or_default();
        if status.is_success() && body[list].is_array() {
            return Ok(body);
        }
        let why = match (body["error"].as_str(), body["message"].as_str()) {
            (Some(e), Some(m)) => format!("{e}: {m}"),
            (Some(e), None) => e.to_string(),
            _ => status.to_string(),
        };
        Err(Error::Account(one_line(&format!(
            "Local Network's directory at {} couldn't give {what} ({why})",
            host(&base)
        ))))
    })
}

/// The did:web the website at `url` goes by (`did:web:localnetwork.computer`), which service
/// tokens for it name as their audience.
pub(super) fn service_did(url: &str) -> Option<String> {
    let url = reqwest::Url::parse(url).ok()?;
    let host = url.host_str()?;
    Some(match url.port() {
        Some(port) => format!("did:web:{host}%3A{port}"),
        None => format!("did:web:{host}"),
    })
}

/// Have Local Network's directory read what `info`'s account published before it kept
/// locallibrary's records, so a plan that reads them back sees them. Asked once per account
/// (remembered in `atmosphere.json`); once it's done, the firehose brings every later write.
/// `Ok(None)` once it's done; otherwise a note on why it couldn't be, for the plan, which reads
/// what the directory has anyway. A session that has ended is an error, as writing would be.
pub fn request_index(root: &Path, info: &AccountInfo) -> Result<Option<String>> {
    let note = |why: &str| {
        Ok(Some(format!("Local Network's directory couldn't be asked to read this account's earlier records ({why})")))
    };
    if AccountFile::load(root)?.indexed.contains(&info.did) {
        return Ok(None);
    }
    let website = website();
    let Some(aud) = service_did(&website) else { return note(&format!("{website:?} isn't a URL")) };
    if !allows(info, [Scope::rpc(REQUEST_INDEX)]) {
        return note("the session doesn't allow it: sign in again, allowing publishing");
    }
    let token = session_store::lock(root).and_then(|lock| service_token(&lock, root, &aud, REQUEST_INDEX));
    let token = match token {
        Ok(token) => token,
        Err(e) if e.reason() == Some(Reason::SessionEnded) => return Err(e),
        Err(e) => return note(&e.to_string()),
    };
    match ask(&website, &token) {
        Ok(true) => {}
        Ok(false) => return note("it's still reading them"),
        Err(why) => return note(&why),
    }
    let _lock = session_store::lock(root)?;
    let mut file = AccountFile::load(root)?;
    if !file.indexed.contains(&info.did) {
        file.indexed.push(info.did.clone());
    }
    file.save(root)?;
    Ok(None)
}

/// A token from the signed-in account's server for the method `lxm` at the service `aud`. Taking
/// the account's lock is the caller's: restoring the session may refresh it.
pub(super) fn service_token(_lock: &AccountLock, root: &Path, aud: &str, lxm: &'static str) -> Result<String> {
    let session = restore(root)?;
    let lxm = Nsid::new_static(lxm).expect("a method's name is an NSID");
    let request = GetServiceAuth { aud: SmolStr::new(aud), exp: None, lxm: Some(lxm) };
    let refused = |e: &dyn std::fmt::Display| Error::Account(one_line(&format!("the account's server: {e}")));
    let response = block_on(session.send(request)).map_err(|e| refused(&e))?;
    Ok(response.into_output().map_err(|e| refused(&e))?.token.to_string())
}

/// Ask the website at `website` to have the directory read the account `token` is from again:
/// whether it has.
fn ask(website: &str, token: &str) -> std::result::Result<bool, String> {
    block_on(async {
        let response = net::client()?
            .post(format!("{website}/xrpc/{REQUEST_INDEX}"))
            .timeout(Duration::from_secs(30))
            .bearer_auth(token)
            .send()
            .await
            .map_err(|e| net::with_causes(&e))?;
        let status = response.status();
        let bytes = net::body(response).await.map_err(|e| e.to_string())?;
        let body: Value = serde_json::from_slice(&bytes).unwrap_or_default();
        if status.is_success() {
            return Ok(body["indexed"] == true);
        }
        Err(one_line(&format!("{} answered {}", host(website), body["error"].as_str().unwrap_or(status.as_str()))))
    })
}

#[cfg(test)]
mod tests;
