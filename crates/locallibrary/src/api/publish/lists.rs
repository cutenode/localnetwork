//! Publishing a playlist from a library: shared as it is (`playlist publish`), or as the DJ's
//! Picks (`playlist publish --picks`). See [`crate::publish::lists`].

use std::path::Path;

use chrono::Utc;
use schemars::JsonSchema;
use serde::Deserialize;

use super::{PlannedPublish, planned};
use crate::api::{LibraryCache, LibraryRef, Published, TracksQuery, tracks_query_cached};
use crate::atmosphere::lexicon;
use crate::op::{Probe, Touched};
use crate::profile::{PREFS_FILE, ProfilePrefs};
use crate::publish::{self, lists};
use crate::store::Store;
use crate::{Error, Result};

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PlaylistPublishRequest {
    #[serde(flatten)]
    pub library: LibraryRef,
    /// The playlist (path like Folder/Name, or a unique name).
    pub playlist: String,
    /// Publish its tracks as your Picks (replacing the ones published) instead of sharing it.
    #[serde(default)]
    pub picks: bool,
}

/// The playlist `req` names as a record: shared under the key kept for it (see [`lists::playlist_key`]), or as the DJ's Picks.
/// Tracks the profile hides go out unidentified. Planned signed out, it can only be looked at.
pub fn playlist_publish_plan(store_root: &Path, req: &PlaylistPublishRequest) -> Result<PlannedPublish> {
    publish::available(store_root)?;
    let prefs = Store::open(store_root).ok().map(|s| ProfilePrefs::load(&s)).transpose()?.unwrap_or_default();
    let (_, _, lib) = LibraryCache::none().read(&req.library)?;
    let list =
        lib.find_playlist(&req.playlist).ok_or_else(|| Error::NotFound(format!("playlist {:?}", req.playlist)))?;
    if list.is_folder {
        return Err(Error::invalid(format!("{} is a folder: name one of the playlists in it", req.playlist)));
    }
    let query =
        TracksQuery { library: req.library.clone(), playlist: Some(req.playlist.clone()), ..Default::default() };
    let tracks = tracks_query_cached(LibraryCache::none(), &query)?.tracks;
    let now = Utc::now();
    let (plan, what) = match req.picks {
        true => (
            publish::plan(store_root, lexicon::PICKS, "self", lists::picks_record(&tracks, &prefs, now)?)?,
            "your Picks",
        ),
        false => {
            let record = lists::playlist_record(&list.name, &tracks, &prefs, now)?;
            let key = lists::playlist_key(store_root, &lib.playlist_path(list.id))?;
            (publish::plan(store_root, lexicon::PLAYLIST, &key, record)?, "this playlist")
        }
    };
    // The record is built from the playlist and the profile's choices: either changing makes it stale.
    let read_from = Touched::path(store_root, false, vec![Probe::Content(vec![PREFS_FILE.into()])]);
    Ok(planned("playlist.publish", what, store_root, plan).touches(read_from))
}

/// Publish a playlist (planned and published in one go). Publishing it again replaces its record.
pub fn playlist_publish_apply(store_root: &Path, req: &PlaylistPublishRequest) -> Result<Published> {
    let plan = playlist_publish_plan(store_root, req)?;
    publish::apply(plan.request(), &plan)
}
