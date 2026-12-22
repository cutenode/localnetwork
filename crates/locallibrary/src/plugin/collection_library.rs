//! rekordbox's collection read as a drive, by an analyzer handed its tracks: while one is, the
//! plugin's reads of a library naming the drive [`COLLECTION`] are answered here, from the
//! collection's library the hook was handed tracks from (see [`super::process::Plugin::collection`]),
//! as the app answers them for a drive. Only the reads of its tracks and playlists are: the others
//! read a drive's files (its analysis, artwork, cues), which the collection keeps elsewhere.

use std::path::PathBuf;

use loclib_plugin::{COLLECTION, Manifest, code};
use serde::Deserialize;
use serde_json::Value;

use super::callbacks::{check, invalid_params};
use crate::api::{self, RpcFailure};
use crate::model::Library;

/// The reads answered here.
pub(crate) const METHODS: [&str; 3] = ["drive.contents", "tracks.get", "playlists.tree"];

/// Whether `params` name the collection as their drive.
pub(crate) fn named(params: &Value) -> bool {
    params.get("drive").and_then(Value::as_str) == Some(COLLECTION)
}

/// `drive.contents`'s params.
#[derive(Deserialize)]
struct Contents {
    #[serde(default)]
    offset: Option<usize>,
    /// Bounded by the host's check.
    limit: usize,
}

/// `tracks.get`'s params.
#[derive(Deserialize)]
struct ById {
    ids: Vec<u32>,
}

/// Answers the read `method` of `library`, the collection's, with `params` naming it, once
/// `manifest` allows it as it would for a drive. A read of a library not answered here is refused,
/// saying which are.
pub(crate) fn answer(manifest: &Manifest, library: &Library, method: &str, params: Value) -> Result<Value, RpcFailure> {
    let as_named = |spec: &str| match spec == COLLECTION {
        true => Ok(PathBuf::from(COLLECTION)),
        false => Err(crate::Error::NotFound(format!("drive {spec:?}"))),
    };
    let params = check(manifest, &as_named, method, params)?;
    if !METHODS.contains(&method) {
        let why = format!(
            "{method} isn't read from rekordbox's collection: its tracks and playlists are, with {}",
            METHODS.join(", ")
        );
        return Err(RpcFailure::new(code::FAILED, "denied", why));
    }
    let read = |e: serde_json::Error| invalid_params(e);
    let answer = match method {
        "drive.contents" => {
            let p: Contents = serde_json::from_value(params).map_err(read)?;
            serde_json::to_value(api::library_page(library, p.offset, Some(p.limit)))
        }
        "tracks.get" => {
            let p: ById = serde_json::from_value(params).map_err(read)?;
            serde_json::to_value(api::tracks_by_ids(library, &p.ids))
        }
        // `playlists.tree`, the last of them.
        _ => serde_json::to_value(api::playlist_tree(library)),
    };
    Ok(answer.expect("an answer is JSON"))
}

#[cfg(test)]
mod tests;
