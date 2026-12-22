//! A locallibrary plugin's release, read from its direct link (ADR 0008): a
//! `software.release.version` record names its `software.release.manifest`, whose artifacts are
//! the plugin's `locallibrary-plugin.json` (a [`PLUGIN`] artifact) and a program for each target
//! it's built for, one blob each. Both records are read through Local Network's directory, as
//! every record locallibrary reads is. A program's bytes come from the publisher's data server and
//! are refused unless they're the ones the release's CID names.

use std::time::Duration;

use jacquard_common::SmolStr;
use jacquard_common::types::aturi::AtUri;
use jacquard_common::types::did::Did;
use serde_json::Value;

use super::directory::{self, Fetched};
use super::identity::{on_stand_in, pds_for, resolver};
use super::{block_on, net, repo};
use crate::export::one_line;
use crate::plugin::pin;
use crate::{Error, Result};

/// The record a release's direct link names.
pub const VERSION: &str = "software.release.version";

/// The record a version names, listing the release's artifacts.
const MANIFEST: &str = "software.release.manifest";

/// The artifact carrying the plugin's `locallibrary-plugin.json`, as `manifest`.
pub const PLUGIN: &str = "computer.localnetwork.locallibrary.plugin";

/// The artifact carrying a program for one target, as a blob.
const BLOB: &str = "software.release.defs#blobArtifact";

/// The most a program may be: what HappyView is proven to mirror (ADR 0008).
pub const MOST_BYTES: u64 = 16 << 20;

/// A plugin's release, as its publisher wrote it.
#[derive(Debug, Clone, PartialEq)]
pub struct Release {
    /// Its version record's, with the publisher's DID.
    pub uri: String,
    pub did: String,
    /// What its version record says it is.
    pub version: String,
    /// The plugin's `locallibrary-plugin.json`, as it's written in the release.
    pub manifest: Value,
    pub programs: Vec<Program>,
}

/// A program a release carries, for one target.
#[derive(Debug, Clone, PartialEq)]
pub struct Program {
    /// Its blob's CID, which its bytes are held to ([`pin::check`]).
    pub cid: String,
    pub size: u64,
    /// The operating system and processors it's built for, as software.release names them
    /// (`macos`, `arm64`).
    pub os: Option<String>,
    pub architectures: Vec<String>,
}

/// The processor Rust names `arch` (`std::env::consts::ARCH`), as software.release names it.
pub fn arch_named(arch: &str) -> &str {
    match arch {
        "x86_64" => "amd64",
        "aarch64" => "arm64",
        "x86" => "386",
        arch => arch,
    }
}

impl Release {
    /// The program built for this computer, if the release has one.
    pub fn program_here(&self) -> Option<&Program> {
        self.programs.iter().find(|p| p.built_for(std::env::consts::OS, arch_named(std::env::consts::ARCH)))
    }
}

impl Program {
    /// Whether it's built for the operating system `os` and the processor `arch`.
    pub fn built_for(&self, os: &str, arch: &str) -> bool {
        self.os.as_deref() == Some(os) && self.architectures.iter().any(|a| a == arch)
    }

    /// A blob artifact as one, if it names its blob.
    fn of(artifact: &Value) -> Option<Program> {
        let blob = &artifact["blob"];
        let target = &artifact["target"];
        Some(Program {
            cid: blob["ref"]["$link"].as_str()?.to_string(),
            size: blob["size"].as_u64()?,
            os: target["os"].as_str().map(String::from),
            architectures: target["architectures"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(String::from)
                .collect(),
        })
    }
}

/// The release `link` names: `at://ACCOUNT/software.release.version/KEY`, the account by its DID
/// or handle.
pub fn read(link: &str) -> Result<Release> {
    let wrong =
        || Error::invalid(format!("{:?} isn't a release's link: give at://ACCOUNT/{VERSION}/KEY", one_line(link)));
    let parsed = AtUri::<SmolStr>::new_owned(link.trim()).map_err(|_| wrong())?;
    let is_version = parsed.collection().is_some_and(|c| c.as_str() == VERSION);
    let rkey = parsed.rkey().filter(|_| is_version).ok_or_else(wrong)?.as_ref().to_string();
    let did = repo::resolve(parsed.authority().as_str())?.did;
    let version = record(&did, VERSION, &rkey)?;
    let pointer = &version.value["manifest"];
    let named = pointer["uri"].as_str().and_then(|u| AtUri::<SmolStr>::new_owned(u).ok());
    let ours =
        named.filter(|u| u.authority().as_str() == did && u.collection().is_some_and(|c| c.as_str() == MANIFEST));
    let Some(manifest_key) = ours.as_ref().and_then(|u| u.rkey()) else {
        return Err(malformed(&version.uri, "its manifest isn't a software.release.manifest of the same account"));
    };
    let manifest = record(&did, MANIFEST, manifest_key.as_ref())?;
    if pointer["cid"].as_str() != Some(manifest.cid.as_str()) {
        return Err(malformed(&version.uri, "its manifest has changed since it was named"));
    }
    let artifacts = manifest.value["artifacts"].as_array().map(Vec::as_slice).unwrap_or_default();
    let of = |kind: &'static str| artifacts.iter().filter(move |a| a["$type"] == kind);
    let plugins: Vec<&Value> = of(PLUGIN).collect();
    let [plugin] = plugins[..] else {
        return Err(malformed(&version.uri, &format!("it has {} {PLUGIN} artifacts, not one", plugins.len())));
    };
    Ok(Release {
        uri: version.uri.clone(),
        did,
        version: version.value["version"].as_str().unwrap_or_default().to_string(),
        manifest: plugin["manifest"].clone(),
        programs: of(BLOB).filter_map(Program::of).collect(),
    })
}

/// `collection/rkey` in `did`'s repository, as Local Network's directory has it.
fn record(did: &str, collection: &str, rkey: &str) -> Result<Fetched> {
    let uri = repo::at_uri(did, collection, rkey);
    directory::get_record(did, collection, rkey)?
        .ok_or_else(|| Error::NotFound(format!("the release record {uri} (Local Network's directory doesn't have it)")))
}

fn malformed(uri: &str, why: &str) -> Error {
    Error::invalid(format!("the release {uri} can't be installed: {why}"))
}

/// `program`'s bytes from `did`'s data server, once they're the ones its CID names. The data server
/// is the DID document's say-so, so only a public https address is asked.
pub fn download(did: &str, program: &Program) -> Result<Vec<u8>> {
    if program.size > MOST_BYTES {
        return Err(Error::invalid(format!(
            "the plugin's program is {} bytes, more than the {} MiB a plugin's may be",
            program.size,
            MOST_BYTES >> 20
        )));
    }
    let failed =
        |why: String| Error::Account(one_line(&format!("couldn't fetch the plugin's program {} ({why})", program.cid)));
    let parsed = Did::<SmolStr>::new_owned(did).map_err(|e| failed(e.to_string()))?;
    let resolver = resolver(true)?;
    let bytes = block_on(async {
        let pds = pds_for(&resolver, &parsed).await.map_err(|e| crate::net::with_causes(&e))?;
        // A program's bytes: HappyView doesn't mirror them yet (ADR 0008's copy job), and the CID
        // check below holds them to the release whichever server answers.
        // ast-grep-ignore: no-direct-pds-read-rust
        let url = format!("{}/xrpc/com.atproto.sync.getBlob", pds.trim_end_matches('/'));
        if !on_stand_in(&url) {
            crate::net::public(&url).map_err(|why| format!("the data server {did} names isn't asked: {why}"))?;
        }
        let response = net::client()?
            .get(url)
            .timeout(Duration::from_secs(120))
            .query(&[("did", did), ("cid", program.cid.as_str())])
            .send()
            .await
            .map_err(|e| crate::net::with_causes(&e))?;
        let status = response.status();
        let body = net::body_up_to(response, MOST_BYTES as usize).await.map_err(|e| e.to_string())?;
        match status.is_success() {
            true => Ok(body),
            false => Err(format!("its data server answered {status}")),
        }
    })
    .map_err(failed)?;
    pin::check(&program.cid, &bytes)
        .map_err(|why| Error::invalid(format!("the plugin's program isn't the release's: {why}")))?;
    Ok(bytes)
}

#[cfg(test)]
mod tests;
