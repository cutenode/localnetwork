//! Publishing a playlist from a library: shared as it is (`playlist publish`), or as the DJ's
//! Picks (`playlist publish --picks`), and taking either down (`playlist unpublish`). See
//! [`crate::publish::lists`].

use std::path::{Path, PathBuf};

use schemars::JsonSchema;
use serde::Deserialize;

use super::{PlannedPublish, planned};
use crate::api::{LibraryCache, LibraryRef, Published, TracksQuery, tracks_query_cached};
use crate::atmosphere::{self, AccountInfo, lexicon};
use crate::op::{Operation, Planned, Probe, Touched};
use crate::profile::{PREFS_FILE, ProfilePrefs};
use crate::progress::Ctx;
use crate::publish::{self, UnpublishPlan, Unpublished, lists};
use crate::vault::Vault;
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
pub fn playlist_publish_plan(vault_root: &Path, req: &PlaylistPublishRequest) -> Result<PlannedPublish> {
    publish::available(vault_root)?;
    let prefs = Vault::open(vault_root).ok().map(|s| ProfilePrefs::load(&s)).transpose()?.unwrap_or_default();
    let (_, _, lib) = LibraryCache::none().read(&req.library)?;
    let list =
        lib.find_playlist(&req.playlist).ok_or_else(|| Error::NotFound(format!("playlist {:?}", req.playlist)))?;
    if list.is_folder {
        return Err(Error::invalid(format!("{} is a folder: name one of the playlists in it", req.playlist)));
    }
    let query =
        TracksQuery { library: req.library.clone(), playlist: Some(req.playlist.clone()), ..Default::default() };
    let tracks = tracks_query_cached(LibraryCache::none(), &query)?.tracks;
    let now = loclib_model::timestamp::now();
    let (plan, what) = match req.picks {
        true => (
            publish::plan(vault_root, lexicon::PICKS, "self", lists::picks_record(&tracks, &prefs, now)?)?,
            "your Picks",
        ),
        false => {
            let record = lists::playlist_record(&list.name, &tracks, &prefs, now)?;
            let key = lists::playlist_key(vault_root, &lib.playlist_path(list.id))?;
            (publish::plan(vault_root, lexicon::PLAYLIST, &key, record)?, "this playlist")
        }
    };
    // The record is built from the playlist and the profile's choices: either changing makes it stale.
    let read_from = Touched::path(vault_root, false, vec![Probe::Content(vec![PREFS_FILE.into()])]);
    Ok(planned("playlist.publish", what, vault_root, plan).touches(read_from))
}

/// Publish a playlist (planned and published in one go). Publishing it again replaces its record.
pub fn playlist_publish_apply(vault_root: &Path, req: &PlaylistPublishRequest) -> Result<Published> {
    let plan = playlist_publish_plan(vault_root, req)?;
    publish::apply(plan.request(), &plan)
}

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PlaylistUnpublishRequest {
    /// The drive or library the playlist is in. Not with `picks`, nor with an at:// URI.
    #[serde(default)]
    pub drive: Option<String>,
    /// The playlist (path like Folder/Name, or a unique name), or the at:// URI it was published
    /// at, for one no longer in the library. Not with `picks`.
    #[serde(default)]
    pub playlist: Option<String>,
    /// Take down your Picks instead.
    #[serde(default)]
    pub picks: bool,
}

/// A published record ready to take down, as [`Planned::apply`] takes it (with the vault whose
/// account it's on).
pub type PlannedUnpublish = Planned<UnpublishPlan, PathBuf>;

impl Operation for UnpublishPlan {
    /// The vault's root.
    type Request = PathBuf;
    type Report = Unpublished;

    fn apply(planned: &PlannedUnpublish, _: Option<&Vault>, _: &Ctx<'_>) -> Result<Unpublished> {
        publish::unpublish(planned.request(), planned)
    }
}

/// The record key `req` names a shared playlist by: the one kept for the playlist's path in its
/// library when it was shared from this vault, or from the at:// URI it was published at, which
/// has to be on the `signed_in` account.
fn shared_key(vault_root: &Path, req: &PlaylistUnpublishRequest, signed_in: Option<&AccountInfo>) -> Result<String> {
    let playlist = req.playlist.as_deref().ok_or_else(|| Error::invalid("name a playlist, or `picks`"))?;
    if let Some(at) = playlist.strip_prefix("at://") {
        let (on, key) = match at.split('/').collect::<Vec<_>>()[..] {
            [on, collection, key] if collection == lexicon::PLAYLIST && !key.is_empty() => (on, key),
            _ => return Err(Error::invalid(format!("{playlist} isn't a shared playlist's at:// URI"))),
        };
        if let Some(info) = signed_in.filter(|i| on != i.did && Some(on) != i.handle.as_deref()) {
            return Err(Error::invalid(format!(
                "{playlist} is on {on}, and {} ({}) is signed in: only its own can be taken down",
                info.name(),
                info.did
            )));
        }
        return match req.drive {
            None => Ok(key.to_string()),
            Some(_) => Err(Error::invalid("an at:// URI names the playlist on its own: leave out the drive")),
        };
    }
    let drive = req.drive.clone().ok_or_else(|| Error::invalid("name the drive or library the playlist is in"))?;
    let (_, _, lib) = LibraryCache::none().read(&drive.into())?;
    let list = lib.find_playlist(playlist).ok_or_else(|| Error::NotFound(format!("playlist {playlist:?}")))?;
    lists::kept_key(vault_root, &lib.playlist_path(list.id))?.ok_or_else(|| {
        Error::NotFound(format!(
            "a shared playlist at {playlist:?}: none was shared from this computer at that path, so take it down by \
             the at:// URI `playlist publish` printed"
        ))
    })
}

/// Taking down a playlist shared from a library (by its path there, or by the at:// URI it was
/// published at, which still finds one renamed or deleted since) or the DJ's Picks: what's
/// published there now, and whether the session may delete it. Planned signed out, it can only
/// say nothing can be taken down. It works while publishing isn't available.
pub fn playlist_unpublish_plan(vault_root: &Path, req: &PlaylistUnpublishRequest) -> Result<PlannedUnpublish> {
    let named = req.drive.is_some() || req.playlist.is_some();
    let (plan, what) = match req.picks {
        true if named => return Err(Error::invalid("`picks` takes down your Picks: name no playlist with it")),
        true => (publish::unpublish_plan(vault_root, lexicon::PICKS, "self")?, "your Picks"),
        false => {
            let key = shared_key(vault_root, req, atmosphere::status(vault_root)?.as_ref())?;
            (publish::unpublish_plan(vault_root, lexicon::PLAYLIST, &key)?, "this playlist")
        }
    };
    let mut warnings = Vec::new();
    let line = match (&plan.account, &plan.uri, &plan.current) {
        (Some(info), Some(uri), Some(_)) => format!("take down {what}, published as {} ({uri})", info.name()),
        (Some(info), Some(uri), None) => {
            let directory = match &plan.unasked {
                None => "doesn't have".to_string(),
                Some(why) => format!("couldn't be asked about ({why})"),
            };
            format!("take down {what} as {} ({uri}), which Local Network's directory {directory}", info.name())
        }
        _ => {
            warnings.push("not signed in to an Atmosphere account: sign in to take it down".to_string());
            format!("{what} can't be looked up signed out")
        }
    };
    if plan.missing_scope.is_some() {
        warnings.push(
            "this session can't take it down yet: sign in again allowing publishing (`account.login.begin` with \
             `publish: true`)"
                .into(),
        );
    }
    let signed_in = plan.account.is_some();
    Ok(Planned::new("playlist.unpublish", plan, vault_root.to_path_buf())
        .summary(vec![line])
        .warnings(warnings)
        .noop(!signed_in)
        .destructive(signed_in))
}

/// Take down a shared playlist or the Picks (planned and taken down in one go).
pub fn playlist_unpublish_apply(vault_root: &Path, req: &PlaylistUnpublishRequest) -> Result<Unpublished> {
    let plan = playlist_unpublish_plan(vault_root, req)?;
    publish::unpublish(plan.request(), &plan)
}
