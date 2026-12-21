use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use hegel::TestCase;
use hegel::generators as gs;
use loclib_plugin::test_util::{FakeHost, Response};
use loclib_plugin::{Capability, DestinationKind, Manifest, PublishedSet, SettingType, TracklistEntry, method};

use super::*;
use crate::audio::tests::mp3;

const CID: &str = "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm";

/// The blob a data server answers for an upload of `size` bytes of `mime`.
fn blob(mime: &str, size: u64) -> Value {
    json!({ "$type": "blob", "ref": { "$link": "bafkreibme22gw2h7y2h7tg2fhqotaqjucnbc24deqo72b6mkl2egezxhvy" },
        "mimeType": mime, "size": size })
}

fn set(recording: Option<StrongRef>) -> PublishedSet {
    PublishedSet { id: "3m4n5o6p7q8r9".into(), date: "2026-10-03".into(), recording, ..PublishedSet::default() }
}

fn timed(artist: Option<&str>, title: Option<&str>, start: Option<u32>) -> TracklistEntry {
    TracklistEntry {
        artist: artist.map(Into::into),
        title: title.map(Into::into),
        start_seconds: start,
        ..TracklistEntry::default()
    }
}

/// What the plugin uploaded (its path as it was asked, the file's bytes then, and its type) and
/// asked to write, the host answering as a data server would.
#[derive(Default)]
struct Seen {
    uploaded: Vec<(PathBuf, Vec<u8>, String)>,
    written: Vec<PutRecord>,
}

/// The plugin served to a fake host that uploads and writes what it's asked, keeping it in the
/// [`Seen`] it answers with.
fn host() -> (FakeHost, Arc<Mutex<Seen>>) {
    let host = FakeHost::start(MANIFEST, serve);
    let seen = Arc::new(Mutex::new(Seen::default()));
    let kept = seen.clone();
    host.on_call(method::ATMOSPHERE_UPLOAD_BLOB, move |params| {
        let req: UploadBlob = serde_json::from_value(params).unwrap();
        let bytes = std::fs::read(&req.path).unwrap_or_default();
        let answer = blob(&req.mime, bytes.len() as u64);
        kept.lock().unwrap().uploaded.push((req.path, bytes, req.mime));
        Response::Answer(Ok(answer))
    });
    let kept = seen.clone();
    host.on_call(method::ATMOSPHERE_PUT_RECORD, move |params| {
        let req: PutRecord = serde_json::from_value(params).unwrap();
        let uri = format!("at://did:plc:dj/{}/{}", req.collection, req.rkey.clone().unwrap_or_default());
        kept.lock().unwrap().written.push(req);
        Response::Answer(Ok(json!({ "uri": uri, "cid": CID })))
    });
    (host, seen)
}

/// A publish of `set` with the recording at `path`, `tracklist` and `settings`, as the host sends
/// one: its answer, and the scratch folder it was given.
fn publish(
    host: &FakeHost,
    set: &PublishedSet,
    path: &Path,
    tracklist: &[TracklistEntry],
    settings: Value,
    dry_run: bool,
) -> (Result<Published, RpcError>, Option<PathBuf>) {
    let req = json!({ "destination": "recording", "set": set, "recording": path, "tracklist": tracklist,
        "dry_run": dry_run, "context": { "settings": settings } });
    let sent = host.send(method::SET_PUBLISH, &req);
    let scratch = sent.scratch().map(Path::to_path_buf);
    (sent.wait(), scratch)
}

/// It's a set destination writing recording records alone, waiting on its flag, running ffmpeg,
/// with the most the data server takes as a setting; and it asks for no account.
#[test]
fn the_manifest_is_a_built_in_set_destination_in_the_atmosphere_account() {
    let manifest = Manifest::parse(MANIFEST).unwrap();
    manifest.validate().unwrap();
    let capabilities: Vec<&Capability> = manifest.capabilities.iter().collect();
    assert_eq!(capabilities, [&Capability::AtmosphereWrite(RECORDING.into()), &Capability::Exec("ffmpeg".into())]);
    assert_eq!(manifest.flag.as_deref(), Some("atmosphereRecordingUploads"));
    let [destination] = &manifest.contributes.destinations[..] else { panic!("{manifest:?}") };
    assert_eq!((manifest.id.as_str(), destination.name.as_str()), ("atmosphere", "recording"));
    assert_eq!(destination.kind, DestinationKind::Set);
    assert!(manifest.accounts.is_empty(), "the host's own session uploads");
    let settings: Vec<(&str, SettingType)> =
        manifest.contributes.settings.iter().map(|s| (s.key.as_str(), s.kind)).collect();
    assert_eq!(settings, [("max_mib", SettingType::Number)]);
}

/// An MP3 without timed tracks goes up as it is (the recording itself, as audio/mpeg), then its
/// record is written under the set's key, linking what the server answered and saying how long it
/// plays, creating it; the answer is that record, which the set's record points to.
#[test]
fn an_mp3_goes_up_as_it_is_and_its_record_is_written_under_the_sets_key() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Friday.mp3");
    std::fs::write(&path, mp3(40)).unwrap();
    let (host, seen) = host();
    let (answer, _) = publish(&host, &set(None), &path, &[timed(Some("Bicep"), Some("Glue"), None)], json!({}), false);
    host.stop();
    let published = answer.unwrap();
    let seen = seen.lock().unwrap();
    assert_eq!(seen.uploaded, [(path.clone(), mp3(40), "audio/mpeg".to_string())]);
    let [written] = &seen.written[..] else { panic!("{:?}", seen.written) };
    assert_eq!(
        (written.collection.as_str(), written.rkey.as_deref(), &written.swap),
        (RECORDING, Some("3m4n5o6p7q8r9"), &None)
    );
    assert_eq!(written.record["audioBlob"], blob("audio/mpeg", mp3(40).len() as u64));
    assert_eq!(written.record["duration"], 1);
    assert_eq!(written.record["title"], "DJ set, 2026-10-03", "titled as the set is");
    assert_eq!(written.record["$type"], RECORDING);
    let created = written.record["createdAt"].as_str().unwrap();
    assert!(DateTime::parse_from_rfc3339(created).is_ok() && created.ends_with('Z'), "{created}");
    let at = format!("at://did:plc:dj/{RECORDING}/3m4n5o6p7q8r9");
    assert_eq!(published.record, Some(StrongRef { uri: at, cid: CID.into() }));
    assert_eq!(published.url, None, "the recording has no page of its own");
    assert_eq!(published.warnings, ["no track has a start time, so there are no chapters"]);
}

/// Whatever the set's record points to now, publishing replaces a recording only that's this
/// destination's for the set (its type, under the set's key), naming the version it replaces; a
/// plyr.fm track, or another set's recording, it leaves alone, creating the set's own.
#[hegel::test(test_cases = 20)]
fn prop_publishing_again_replaces_only_the_sets_own_recording(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("set.mp3");
    std::fs::write(&path, mp3(40)).unwrap();
    let pointed = tc.draw(gs::sampled_from(vec![
        None,
        Some(format!("at://did:plc:dj/{RECORDING}/3m4n5o6p7q8r9")),
        Some(format!("at://did:plc:dj/{RECORDING}/3zzzzzzzzzzzz")),
        Some("at://did:plc:dj/fm.plyr.track/3m4n5o6p7q8r9".to_string()),
    ]));
    let ours = pointed.as_deref().is_some_and(|uri| uri.ends_with(&format!("{RECORDING}/3m4n5o6p7q8r9")));
    let current = pointed.map(|uri| StrongRef { uri, cid: "bafyreicurrent".into() });
    let (host, seen) = host();
    let (answer, _) = publish(&host, &set(current), &path, &[], json!({}), false);
    host.stop();
    answer.unwrap();
    let seen = seen.lock().unwrap();
    assert_eq!(seen.written[0].swap.as_deref(), ours.then_some("bafyreicurrent"));
}

/// Any set's recording is titled with its name, cut on a character boundary to the Lexicon's 256
/// bytes, which is said exactly when it's cut, in a dry run too.
#[hegel::test(test_cases = 20)]
fn prop_a_recording_is_titled_as_its_set_within_the_lexicon(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("set.mp3");
    std::fs::write(&path, mp3(40)).unwrap();
    let piece = tc.draw(gs::sampled_from(vec!["Friday", " \u{e9}t\u{e9} ", "\u{1f3a7}"]));
    let repeats = tc.draw(gs::sampled_from(vec![1usize, 63, 64, 65, 200]));
    let title = piece.repeat(repeats);
    let dry_run = tc.draw(gs::booleans());
    let set = PublishedSet { title: Some(title.clone()), ..set(None) };
    let (host, seen) = host();
    let (answer, _) = publish(&host, &set, &path, &[], json!({}), dry_run);
    host.stop();
    let said_cut = answer.unwrap().warnings.contains(&"the recording's title is cut to 256 bytes".to_string());
    let name = set.name();
    assert_eq!(said_cut, name.len() > 256, "{name:?}");
    let seen = seen.lock().unwrap();
    let Some(written) = seen.written.first() else { return assert!(dry_run, "only a dry run writes nothing") };
    let written = written.record["title"].as_str().unwrap();
    assert!(written.len() <= 256 && name.starts_with(written), "{written:?}");
    assert!(written == name || written.len() > 256 - 4, "cut only as far as a character boundary needs: {written:?}");
}

/// An MP3 with timed tracks goes up as a copy in the scratch folder with them as chapters, named
/// as the set's record names them (`ID - ID` for a track published unnamed), gone once it's sent;
/// what's left out of the chapters is said.
#[test]
fn an_mp3_with_timed_tracks_goes_up_as_a_copy_with_chapters() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("set.mp3");
    std::fs::write(&path, mp3(80)).unwrap();
    let tracklist = [
        timed(Some("Bicep"), Some("Glue"), Some(0)),
        timed(None, None, Some(0)),
        timed(Some("Overmono"), Some("So U Kno"), None),
    ];
    let (host, seen) = host();
    let (answer, scratch) = publish(&host, &set(None), &path, &tracklist, json!({}), false);
    host.stop();
    let published = answer.unwrap();
    let seen = seen.lock().unwrap();
    let [(sent, bytes, mime)] = &seen.uploaded[..] else { panic!() };
    assert_eq!((sent.parent(), mime.as_str()), (scratch.as_deref(), "audio/mpeg"));
    assert!(bytes.ends_with(&mp3(80)) && bytes.len() > mp3(80).len(), "the same audio after a tag");
    assert!(!sent.exists(), "gone once it's sent");
    assert_eq!(
        published.warnings,
        [
            "track 3 has no start time, so no chapter",
            "track 2 starts when track 1 does (00:00), so no chapter of its own"
        ]
    );
    let (chapters, _) = chapters::of(&[timed(None, None, Some(0))], 60);
    assert_eq!(chapters[0].title, "ID - ID");
}

/// A dry run reads the recording and says how it would go up and how many chapters it has, and
/// uploads and writes nothing.
#[test]
fn a_dry_run_says_how_it_would_go_and_sends_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Friday.mp3");
    std::fs::write(&path, mp3(80)).unwrap();
    let (host, seen) = host();
    let current = StrongRef { uri: format!("at://did:plc:dj/{RECORDING}/3m4n5o6p7q8r9"), cid: CID.into() };
    let tracklist = [timed(Some("Bicep"), Some("Glue"), Some(0))];
    let (answer, _) = publish(&host, &set(Some(current)), &path, &tracklist, json!({}), true);
    let calls = host.calls();
    host.stop();
    let published = answer.unwrap();
    assert_eq!(published.record, None);
    let size = audio::bytes(mp3(80).len() as u64);
    assert_eq!(
        published.warnings,
        [
            format!("Friday.mp3 (MP3) would go up as it is ({size}) as the set's recording, replacing the one there"),
            "its timed tracks as 1 chapter(s)".to_string(),
        ]
    );
    assert!(calls.is_empty() && seen.lock().unwrap().uploaded.is_empty(), "{calls:?}");
}

/// The `max_mib` setting is the most the data server takes: a recording bigger goes up encoded to
/// fit (which needs ffmpeg), and a setting that isn't a size of 1 MiB or more is refused before
/// anything's read or sent.
#[test]
fn the_size_setting_is_the_most_the_server_takes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("set.mp3");
    std::fs::write(&path, mp3(40)).unwrap();
    let (host, seen) = host();
    for wrong in [json!(0), json!(0.5), json!("big"), json!(-3)] {
        let (answer, _) = publish(&host, &set(None), &path, &[], json!({ "max_mib": wrong }), true);
        let e = answer.unwrap_err();
        assert_eq!(e.kind(), Some("invalid"), "{wrong}");
        assert!(e.message.starts_with(&format!("the max_mib setting is {wrong}, not a size in MiB")), "{e:?}");
    }
    // Set, or left empty: the recording fits either way.
    for fits in [json!(1), json!(null)] {
        let (answer, _) = publish(&host, &set(None), &path, &[], json!({ "max_mib": fits }), true);
        assert!(answer.unwrap().warnings[0].contains("would go up as it is"), "{fits}");
    }
    host.stop();
    assert!(seen.lock().unwrap().uploaded.is_empty());
}

/// Every record it asks to write is of the one type its manifest declares, so the host never
/// refuses it one (it refuses any other, kind `denied`: `atmosphere/put_record`'s tests).
#[test]
fn every_record_it_writes_is_of_the_type_it_declares() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("set.mp3");
    std::fs::write(&path, mp3(40)).unwrap();
    let (host, _) = host();
    let (answer, _) = publish(&host, &set(None), &path, &[], json!({}), false);
    let calls = host.calls();
    host.stop();
    answer.unwrap();
    let manifest = Manifest::parse(MANIFEST).unwrap();
    let written: Vec<&Value> =
        calls.iter().filter(|(m, _)| m == method::ATMOSPHERE_PUT_RECORD).map(|(_, p)| &p["collection"]).collect();
    assert!(!written.is_empty());
    for c in written {
        let declared = Capability::AtmosphereWrite(c.as_str().unwrap().into());
        assert!(manifest.capabilities.contains(&declared), "{c}");
    }
}

/// An upload the host fails (signed out, say) fails the publish as it said, and no record is
/// written.
#[test]
fn an_upload_that_fails_writes_no_record() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("set.mp3");
    std::fs::write(&path, mp3(40)).unwrap();
    let host = FakeHost::start(MANIFEST, serve);
    let signed_out = RpcError::failed("account", "not signed in to an Atmosphere account");
    host.on_call(method::ATMOSPHERE_UPLOAD_BLOB, move |_| Response::Answer(Err(signed_out.clone())));
    let (answer, _) = publish(&host, &set(None), &path, &[], json!({}), false);
    let calls = host.calls();
    host.stop();
    let e = answer.unwrap_err();
    assert_eq!((e.kind(), e.message.as_str()), (Some("account"), "not signed in to an Atmosphere account"));
    assert!(calls.iter().all(|(m, _)| m != method::ATMOSPHERE_PUT_RECORD), "{calls:?}");
}

/// A recording that isn't audio is refused before anything's sent, saying what to attach.
#[test]
fn what_isnt_audio_is_refused_before_anything_goes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("notes.txt");
    std::fs::write(&path, "not audio").unwrap();
    let (host, _) = host();
    let (answer, _) = publish(&host, &set(None), &path, &[], json!({}), false);
    let calls = host.calls();
    host.stop();
    let e = answer.unwrap_err();
    assert_eq!(e.kind(), Some("invalid"));
    assert!(e.message.contains("isn't audio locallibrary can read"), "{e:?}");
    assert!(calls.is_empty(), "{calls:?}");
}

/// A recording that has to be encoded goes up as what ffmpeg made in the scratch folder, as
/// audio/mp4, with the timed tracks as chapters; the encoding is gone once it's sent.
#[cfg(unix)]
#[test]
fn a_wav_goes_up_as_ffmpegs_aac() {
    use crate::audio::tests::wav;
    use crate::audio::tests::with_ffmpeg::{FakeTools, fake_ffmpeg};
    let fake = FakeTools::new();
    fake_ffmpeg(&fake, "encoded", 0, "");
    let path = fake.dir().join("set.wav");
    std::fs::write(&path, wav(2)).unwrap();
    let (host, seen) = host();
    let (answer, scratch) =
        publish(&host, &set(None), &path, &[timed(Some("Bicep"), Some("Glue"), Some(0))], json!({}), false);
    host.stop();
    answer.unwrap();
    let seen = seen.lock().unwrap();
    let [(sent, bytes, mime)] = &seen.uploaded[..] else { panic!() };
    assert_eq!((sent.parent(), bytes.as_slice(), mime.as_str()), (scratch.as_deref(), &b"encoded"[..], "audio/mp4"));
    assert!(!sent.exists(), "gone once it's sent");
    let metadata = std::fs::read_to_string(fake.dir().join("ffmpeg-metadata")).unwrap();
    assert!(metadata.contains("title=Bicep - Glue\n"), "{metadata}");
    assert_eq!(seen.written[0].record["duration"], 2);
}

/// An M4A browsers play goes up as it is, with no chapters: only an MP3 or what ffmpeg encodes
/// takes them.
#[test]
fn an_m4a_goes_up_as_it_is_without_chapters() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../crates/locallibrary/tests/fixtures/audio/silence.m4a");
    let (host, _) = host();
    let (answer, _) =
        publish(&host, &set(None), &path, &[timed(Some("Bicep"), Some("Glue"), Some(0))], json!({}), true);
    host.stop();
    let warnings = answer.unwrap().warnings;
    assert!(warnings[0].starts_with("silence.m4a (M4A) would go up as it is ("), "{warnings:?}");
    assert!(!warnings.iter().any(|w| w.contains("chapter")), "{warnings:?}");
}

/// What has to be made before it goes up (an MP3 copy with chapters) needs a scratch folder: from
/// a host that gives none, nothing goes and it says why.
#[test]
fn what_has_to_be_made_first_needs_a_scratch_folder() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Friday.mp3");
    std::fs::write(&path, mp3(40)).unwrap();
    let (host, seen) = host();
    let tracklist = [timed(Some("Bicep"), Some("Glue"), Some(0))];
    let context = json!({ "settings": {}, "scratch": null });
    let req = json!({ "destination": "recording", "set": set(None), "recording": path, "tracklist": tracklist,
        "dry_run": false, "context": context });
    let answer: Result<Published, RpcError> = host.send(method::SET_PUBLISH, &req).wait();
    host.stop();
    assert_eq!(answer.unwrap_err().message, "invalid params: no scratch folder to make what goes up in");
    assert!(seen.lock().unwrap().uploaded.is_empty());
}
