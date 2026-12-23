//! The `cover` analyzer: a track's cover, as analysing it in rekordbox gives it one. The audio
//! file's own (its front cover, else its first picture) when it has one, else the Cover Art
//! Archive's front cover of the release group MusicBrainz has the track on, looked up as the
//! `covers` provider looks an album up (see [`crate::musicbrainz`]), and taken only when one
//! release group alone is found. The image goes to the host as a file in the request's scratch
//! folder, which it makes the square JPEG it keeps.
//!
//! The track's tags are the library's when the request names one (a drive's, or rekordbox's
//! collection's) and the track has an id there, else the audio file's own.

use std::path::Path;

use loclib_plugin::{Analysis, AnalyzeTrack, FieldValue, Host, RpcError, TrackTags};
use lofty::file::TaggedFileExt;
use lofty::picture::PictureType;
use lofty::tag::Accessor;
use lofty::tag::ItemKey;

use crate::musicbrainz::{self, Found, Group};
use crate::{albums, covers};

/// Where a cover is from, as the `source` field says.
pub(crate) const EMBEDDED: &str = "embedded";

/// The file the embedded cover goes in, in the scratch folder.
const EMBEDDED_FILE: &str = "embedded-cover";

/// `cover`: the track's cover and where it's from, and the release group it's the cover of when
/// it's from the Cover Art Archive; each null when it has none. Fails when MusicBrainz or the Cover
/// Art Archive can't be asked (to be asked again another time), or the hook is cancelled.
pub(crate) fn analyze_track(req: AnalyzeTrack, host: &Host) -> Result<Analysis, RpcError> {
    let scratch = req.context.scratch.as_deref().ok_or_else(|| {
        RpcError::invalid_params("the host gives the plugin no scratch folder for the cover (the blobs feature)")
    })?;
    let audio = &req.track.audio_path;
    if let Some(picture) = embedded(audio) {
        std::fs::write(scratch.join(EMBEDDED_FILE), picture)
            .map_err(|e| RpcError::failed("io", format!("{EMBEDDED_FILE}: {e}")))?;
        return Ok(found(EMBEDDED_FILE.into(), EMBEDDED, None));
    }
    let tags = match req.context.drive.as_deref() {
        Some(drive) if req.track.id != 0 => library_tags(host, drive, req.track.id)?,
        _ => file_tags(audio),
    };
    let Some(group) = release_group(host, tags)? else { return Ok(none()) };
    match covers::front_as_it_is(host, scratch, &group)? {
        Ok(file) => Ok(found(file, crate::SOURCE, Some(group))),
        Err(why) => {
            eprintln!("coverart: cover for {}: {why}", req.track.file_path);
            Ok(none())
        }
    }
}

/// The cover in `file`, as the scratch folder has it, from `source`.
fn found(file: String, source: &str, group: Option<String>) -> Analysis {
    let fields = [
        ("cover", FieldValue::cover(file)),
        ("source", FieldValue::String(source.into())),
        ("release_group", group.map_or(FieldValue::Null, FieldValue::String)),
    ];
    Analysis { fields: fields.into_iter().map(|(name, v)| (name.into(), v)).collect() }
}

/// Worked out: no cover.
fn none() -> Analysis {
    let fields = ["cover", "source", "release_group"].map(|name| (name.into(), FieldValue::Null));
    Analysis { fields: fields.into_iter().collect() }
}

/// The audio file's front cover, else its first picture; none for a file without one, one whose
/// tags can't be read, or one whose picture isn't an image locallibrary takes as artwork.
pub(crate) fn embedded(audio: &Path) -> Option<Vec<u8>> {
    let tagged = lofty::read_from_path(audio).ok()?;
    let pictures: Vec<_> = tagged.tags().iter().flat_map(|t| t.pictures()).collect();
    let chosen = pictures.iter().find(|p| p.pic_type() == PictureType::CoverFront).or_else(|| pictures.first());
    chosen.map(|p| p.data().to_vec()).filter(|data| covers::usable(data).is_ok())
}

/// Track `id`'s tags, as the library on `drive` has them.
fn library_tags(host: &Host, drive: &str, id: u32) -> Result<TrackTags, RpcError> {
    let Some(t) = host.drive(drive).tracks(&[id])?.tracks.into_iter().next() else {
        return Err(RpcError::failed("not_found", format!("the library has no track #{id}")));
    };
    let tags = TrackTags { id, artist: t.artist, title: t.title, album: t.album, isrc: t.isrc, ..TrackTags::default() };
    Ok(TrackTags { album_artist: t.album_artist, ..tags })
}

/// The audio file's own tags (none for one whose tags can't be read).
fn file_tags(audio: &Path) -> TrackTags {
    let Some(tagged) = lofty::read_from_path(audio).ok() else { return TrackTags::default() };
    let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) else { return TrackTags::default() };
    let text = |s: Option<std::borrow::Cow<'_, str>>| s.map(|s| s.into_owned()).unwrap_or_default();
    let item = |key: ItemKey| tag.get_string(key).unwrap_or_default().to_string();
    TrackTags {
        id: 0,
        artist: text(tag.artist()),
        title: text(tag.title()),
        album: text(tag.album()),
        album_artist: item(ItemKey::AlbumArtist),
        isrc: item(ItemKey::Isrc),
        duration: 0,
    }
}

/// The one release group MusicBrainz has the track on, by its ISRC, else by its album's name (or,
/// without one, a single named as the track is): none when there's none, or several. Fails when
/// MusicBrainz refuses the search.
fn release_group(host: &Host, tags: TrackTags) -> Result<Option<String>, RpcError> {
    let single = tags.album.trim().is_empty();
    let Some(album) = albums(&[tags], &mut Vec::new()).into_iter().next() else { return Ok(None) };
    let groups = match musicbrainz::release_group(host, &album)? {
        Found::Groups { groups, .. } => groups,
        Found::Refused(status) => {
            return Err(RpcError::failed("external", format!("{album}: MusicBrainz answered {status}")));
        }
    };
    // A track without an album was looked up by its title: only a single of that name is its
    // record, as an album of that name is its title track's.
    let fits = |g: &Group| !single || g.group.primary_type.as_deref() == Some("Single");
    let mut fitting = groups.into_iter().filter(fits);
    Ok(match (fitting.next(), fitting.next()) {
        (Some(one), None) => Some(one.group.id),
        _ => None,
    })
}
