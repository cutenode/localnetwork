//! teal.fm plays of the tracks a DJ listens to while preparing: off until they turn it on
//! (`teal_plays` in [`super::session_store::AccountFile`]), and then one `fm.teal.feed.play` record per
//! listen past teal's threshold, in their own repository.
//!
//! The record key is a TID made from when the track started, written only where there's nothing
//! yet: a retry, or another teal client writing the same listen, can't count it twice. Only an
//! identified track is played: one with an ISRC or a recording MusicBrainz ID, a title and an
//! artist, none of them longer than teal takes (a cut name would be another track), and that the
//! DJ's profile doesn't hide (`profile hide`), as no other record names it. Optional fields too
//! long are left out. Nothing is backfilled: a server allows a few thousand creates a day across
//! every app.

use std::path::Path;

use chrono::{DateTime, Utc};
use serde_json::{Map, Value, json};

use super::repo::{self, Written};
use crate::Result;
use crate::error::Reason;
use crate::model::{artist_credits, isrc};
use crate::profile::ProfilePrefs;
use crate::sets::SetEntry;
use crate::vault::Vault;

/// teal's play record type, kept here alone: teal has renamed its namespace before.
pub const PLAY: &str = "fm.teal.feed.play";

/// What writing plays needs, asked for only when the DJ turns them on: a permission set can't name
/// another authority's records.
pub const PLAY_SCOPE: &str = "repo:fm.teal.feed.play?action=create&action=update";

/// The most bytes teal takes in a track's, release's or artist's name.
const NAME_BYTES: usize = 256;

/// The most bytes teal takes in a discriminant.
const DISCRIMINANT_BYTES: usize = 128;

/// Whether listening for `listened` seconds to a track `duration` seconds long counts as a play
/// on teal: all of it under two minutes, else half of it, at most four minutes.
pub fn counts(duration: u32, listened: u32) -> bool {
    let needed = if duration < 120 { duration } else { (duration / 2).min(240) };
    duration > 0 && listened >= needed
}

/// The play record for `e` started at `started`, or `None` when it can't be one (see the module
/// docs).
pub fn play_record(e: &SetEntry, started: DateTime<Utc>) -> Option<Value> {
    if isrc(&e.isrc).is_none() && e.musicbrainz.recording.is_none() {
        return None;
    }
    let fits = |s: &str, max: usize| Some(s.trim().to_string()).filter(|s| !s.is_empty() && s.len() <= max);
    let title = fits(&e.title, NAME_BYTES)?;
    let names = artist_credits(&e.artist);
    if names.is_empty() || names.iter().any(|n| n.len() > NAME_BYTES) {
        return None;
    }
    let mut r = Map::new();
    r.insert("$type".into(), PLAY.into());
    r.insert("trackName".into(), title.into());
    r.insert("artists".into(), names.iter().map(|n| json!({ "artistName": n })).collect::<Vec<_>>().into());
    let mut put = |k: &str, v: Option<Value>| {
        if let Some(v) = v {
            r.insert(k.into(), v);
        }
    };
    put("trackDiscriminant", fits(&e.mix_name, DISCRIMINANT_BYTES).map(Value::from));
    put("releaseName", fits(&e.album, NAME_BYTES).map(Value::from));
    put("isrc", isrc(&e.isrc).map(Value::from));
    let mbid = |id: Option<uuid::Uuid>| id.map(|id| Value::from(format!("{}{id}", crate::identity::MBID_PREFIX)));
    put("recordingMbId", mbid(e.musicbrainz.recording));
    put("releaseMbId", mbid(e.musicbrainz.release));
    put("duration", (e.duration_secs > 0).then(|| e.duration_secs.into()));
    put("playedTime", Some(crate::profile::timestamp(started).into()));
    put("submissionClientAgent", Some(format!("locallibrary/{}", env!("CARGO_PKG_VERSION")).into()));
    Some(Value::Object(r))
}

/// The record key of a play started at `started`: a TID of its microseconds, clock id 0, the same
/// however often it's written.
pub fn play_key(started: DateTime<Utc>) -> String {
    crate::sets::tid(started.timestamp_micros().max(0) as u64, 0)
}

/// Write the play of `e`, started at `started` and listened to for `listened` seconds, to the
/// signed-in account, when plays are on and it counts. `Ok(None)`: nothing written, because
/// they're off, it doesn't count, the profile hides it or it can't be a play, or it's there already.
/// An error, and nothing written, when what the profile hides can't be read. A play is published
/// like locallibrary's own records, so it's refused while publishing isn't
/// [`crate::publish::available`].
pub fn listened(root: &Path, e: &SetEntry, started: DateTime<Utc>, listened: u32) -> Result<Option<Written>> {
    let file = super::session_store::AccountFile::load(root)?;
    let Some(account) = file.account.filter(|_| file.teal_plays) else { return Ok(None) };
    let Some(record) = play_record(e, started).filter(|_| counts(e.duration_secs, listened)) else { return Ok(None) };
    if !e.may_name(&ProfilePrefs::load(&Vault::open(root)?)?) {
        return Ok(None);
    }
    crate::publish::available(root)?;
    match repo::put_checked(root, &account.info.did, PLAY, &play_key(started), &record, None) {
        Ok(written) => Ok(Some(written)),
        // There's a play with its key: this listen, written before.
        Err(e) if e.reason() == Some(Reason::Changed) => Ok(None),
        Err(e) => Err(e),
    }
}

/// Turn teal plays on or off for the signed-in account. On, the scope to write them is what the
/// session may still lack: sign in again with it ([`PLAY_SCOPE`]) before any is written.
pub fn set_plays(root: &Path, on: bool) -> Result<Option<String>> {
    let mut file = super::session_store::AccountFile::load(root)?;
    let info = file.account.as_ref().map(|a| a.info.clone()).ok_or_else(super::not_signed_in)?;
    file.teal_plays = on;
    file.save(root)?;
    Ok(super::missing_scope(&info, PLAY).filter(|_| on))
}

#[cfg(test)]
mod tests;
