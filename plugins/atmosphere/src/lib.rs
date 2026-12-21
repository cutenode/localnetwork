//! The atmosphere plugin: a set destination, `recording`, that uploads a set's recording to the
//! DJ's own Atmosphere account (see `audio`: as it is when browsers play it and it fits, else
//! encoded by ffmpeg, with the set's timed tracks as chapters) and writes it as the set's recording
//! record, `computer.localnetwork.dj.recording`, under the set's key and titled as the set is. It
//! answers that record, which the set's record then points at. The host uploads the file and writes
//! the record with the account's session, once the user confirms the record; the plugin never sees
//! the session.

mod audio;
mod chapters;

use std::io::{Read, Write};

use chrono::{DateTime, SecondsFormat, Utc};
use loclib_plugin::{Hooks, Host, PublishSet, Published, PutRecord, RpcError, StrongRef, UploadBlob, cut};
use serde_json::{Value, json};

use audio::Encoding;

/// `locallibrary-plugin.json`, which locallibrary compiles in and holds the plugin to.
pub const MANIFEST: &str = include_str!("../locallibrary-plugin.json");

/// The record type a recording is kept as, the one the manifest may write.
const RECORDING: &str = "computer.localnetwork.dj.recording";

/// The longest title a recording has, in bytes: the recording Lexicon's, as `fm.plyr.track`'s.
const MAX_TITLE: usize = 256;

/// Serves the plugin over `input` and `output` (stdin and stdout, for a real plugin) until `input`
/// closes.
pub fn serve(input: impl Read + Send + 'static, output: impl Write + Send + 'static) {
    loclib_plugin::serve(MANIFEST, Hooks::new().on(publish_set), input, output);
}

/// The most the data server takes, in bytes: the `max_mib` setting, when it's set below the
/// recording Lexicon's 300 MiB.
fn limit(req: &PublishSet) -> Result<u64, RpcError> {
    let Some(set) = req.context.settings.get("max_mib").filter(|v| !v.is_null()) else {
        return Ok(audio::MAX_BYTES);
    };
    match set.as_f64() {
        Some(mib) if mib >= 1.0 => Ok((mib * 1024.0 * 1024.0).min(audio::MAX_BYTES as f64) as u64),
        _ => Err(RpcError::failed(
            "invalid",
            format!(
                "the max_mib setting is {set}, not a size in MiB of 1 or more (locallibrary plugin settings atmosphere max_mib)"
            ),
        )),
    }
}

/// The CID of the recording record publishing the set replaces: the one under its key that the
/// set's record points at now, if that's one of these.
fn replaced(req: &PublishSet) -> Option<String> {
    let at = format!("/{RECORDING}/{}", req.set.id);
    req.set.recording.as_ref().filter(|r| r.uri.ends_with(&at)).map(|r| r.cid.clone())
}

/// The recording record titled `title` for an uploaded file (`blob`, as the data server answered it)
/// that plays for `duration_secs`.
pub(crate) fn record(blob: Value, title: &str, duration_secs: u64, now: DateTime<Utc>) -> Value {
    let created = now.to_rfc3339_opts(SecondsFormat::Millis, true);
    let mut r = json!({ "$type": RECORDING, "audioBlob": blob, "title": title, "createdAt": created });
    if duration_secs >= 1 {
        r["duration"] = duration_secs.into();
    }
    r
}

/// `set/publish` to `recording`: a recording that can't go up (not audio, too long to fit) is
/// refused before anything goes, and a dry run says how it would go.
fn publish_set(req: PublishSet, host: &Host) -> Result<Published, RpcError> {
    let limit = limit(&req)?;
    let audio = audio::probe(&req.recording)?;
    let how = audio::encoding(audio.playable.is_some(), audio.bytes, audio.duration_secs, limit)?;
    let (chapters, mut notes) = match audio::takes_chapters(&audio, how) {
        true => chapters::of(&req.tracklist, audio.duration_secs),
        false => Default::default(),
    };
    let mut title = req.set.name();
    if cut(&mut title, MAX_TITLE) {
        notes.push(format!("the recording's title is cut to {MAX_TITLE} bytes"));
    }
    if req.dry_run {
        let name = audio.path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let goes = match how {
            Encoding::AsIs => format!("as it is ({})", audio::bytes(audio.bytes)),
            Encoding::Aac { kbps, bytes } => {
                format!("encoded by ffmpeg as AAC at {kbps} kbit/s (about {})", audio::bytes(bytes))
            }
        };
        let replacing = if replaced(&req).is_some() { ", replacing the one there" } else { "" };
        let mut said = vec![format!("{name} ({}) would go up {goes} as the set's recording{replacing}", audio.format)];
        if !chapters.is_empty() {
            said.push(format!("its timed tracks as {} chapter(s)", chapters.len()));
        }
        return Ok(Published { warnings: [said, notes].concat(), ..Published::default() });
    }
    // What goes up as it is needs nowhere to be made in.
    let made_here = matches!(how, Encoding::Aac { .. }) || !chapters.is_empty();
    if made_here && req.context.scratch.is_none() {
        return Err(RpcError::invalid_params("no scratch folder to make what goes up in"));
    }
    let scratch = req.context.scratch.clone().unwrap_or_default();
    let upload = audio::prepare(&audio, how, limit, &chapters, &scratch, &host.ctx())?;
    let blob = host.upload_blob(&UploadBlob { path: upload.path().to_path_buf(), mime: upload.mime.clone() })?;
    // Gone before the record's asked about: the host refuses a scratch folder holding too much.
    drop(upload);
    // The record writes it to the millisecond (`record`), and a plugin keeps no instants of its own.
    #[expect(clippy::disallowed_methods, reason = "clippy.toml's rule is for locallibrary's own files")]
    let now = Utc::now();
    let written: StrongRef = host.put_record(&PutRecord {
        collection: RECORDING.into(),
        rkey: Some(req.set.id.clone()),
        record: record(blob, &title, audio.duration_secs, now),
        swap: replaced(&req),
    })?;
    Ok(Published { record: Some(written), warnings: notes, ..Published::default() })
}

#[cfg(test)]
mod tests;
