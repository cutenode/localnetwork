//! The tracks of rekordbox's collection handed to an analyzer, read as the drive [`COLLECTION`]:
//! while a hook under way has some, the plugin's `tracks.get` naming that drive is answered here,
//! from them (see [`super::process::Plugin::collection`]), as the app answers it for a drive.
//! Nothing else of the collection is: reading its other tracks and its playlists is
//! `collection:read`'s, and the other reads of a library read a drive's files (its analysis,
//! artwork, cues), which the collection keeps elsewhere.

use std::path::PathBuf;
use std::sync::Arc;

use loclib_plugin::{COLLECTION, Manifest, code};
use serde::Deserialize;
use serde_json::Value;

use super::callbacks::{check, invalid_params};
use crate::api::{self, RpcFailure};
use crate::model::Library;

/// The one read answered here.
const METHOD: &str = "tracks.get";

/// Whether `params` name the collection as their drive.
pub(crate) fn named(params: &Value) -> bool {
    params.get("drive").and_then(Value::as_str) == Some(COLLECTION)
}

/// `tracks.get`'s params.
#[derive(Deserialize)]
struct ById {
    ids: Vec<u32>,
}

/// Answers the read `method` with `params` naming the collection, from the tracks each hook under
/// way was `handed`, once `manifest` allows it as it would for a drive. Any other read of a library
/// is refused, saying which is answered. Two hooks on different collections could be handed tracks
/// with one id; the first hook's is answered.
pub(crate) fn answer(
    manifest: &Manifest,
    handed: &[Arc<Library>],
    method: &str,
    params: Value,
) -> Result<Value, RpcFailure> {
    // The only drive a library read's params name is `drive`, which is the collection here.
    let params = check(manifest, &|_| Ok(PathBuf::from(COLLECTION)), method, params)?;
    if method != METHOD {
        let why = format!("{method} isn't read from rekordbox's collection: {METHOD} is, for the tracks handed");
        return Err(RpcFailure::new(code::FAILED, "denied", why));
    }
    let p: ById = serde_json::from_value(params).map_err(invalid_params)?;
    let tracks = handed.iter().flat_map(|l| l.tracks.iter());
    Ok(serde_json::to_value(api::tracks_among(tracks, &p.ids)).expect("an answer is JSON"))
}

#[cfg(test)]
mod tests;
