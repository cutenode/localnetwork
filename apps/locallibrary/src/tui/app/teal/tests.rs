use std::path::PathBuf;
use std::time::{Duration, Instant};

use locallibrary::atmosphere::teal;
use locallibrary::{Device, Library, api};
use rodio::mixer::MixerSource;
use serde_json::Value;
use tempfile::TempDir;

use crate::mock_pds::{MockPds, Writes};
use crate::session::{self, DID};
use crate::tui::app::testing::{press, publishing_on, track, wait};
use crate::tui::app::{App, Level, Loaded};
use crate::tui::audio::Audio;
use crate::tui::audio::tests::wav;

/// A drive with one track on it, 40 seconds of audio that rekordbox says is 10 seconds long and
/// identifies by its ISRC: heard for 10 seconds, it's a play on teal.fm.
fn drive() -> (TempDir, PathBuf, Library) {
    let dir = tempfile::tempdir().unwrap();
    let drive = dir.path().join("drive");
    std::fs::create_dir_all(drive.join("Contents")).unwrap();
    std::fs::write(drive.join("Contents/1.wav"), wav(8000, 8000 * 40, 1000)).unwrap();
    let mut t = track(1, "Bicep", "Glue");
    (t.file_path, t.duration_secs, t.isrc) = ("/Contents/1.wav".into(), 10, "GBAHT1700123".into());
    (dir, drive, Library { tracks: vec![t], ..Default::default() })
}

/// The drive's track playing through a mixer at 8 kHz, its vault beside the drive, the DJ signed
/// in there at `pds` and allowed to write plays, with publishing on, and plays on if `plays_on`.
fn listening(pds: &MockPds, plays_on: bool) -> (TempDir, App, MixerSource) {
    let (dir, drive, lib) = drive();
    let mut app = App::with_library(&drive, lib);
    app.vault_root = dir.path().join("vault");
    let scopes = format!("atproto {}", teal::PLAY_SCOPE);
    session::sign_in_as(
        &app.vault_root,
        session::session_json(DID, "s1", &pds.url, &scopes, Some("refresh-1"), "2099-01-01T00:00:00.000Z"),
    );
    publishing_on(&mut app);
    if plays_on {
        api::teal_plays_set(&app.vault_root, &api::TealPlaysRequest { on: true }).unwrap();
    }
    let (audio, out) = output();
    app.audio = Some(audio);
    let l = app.loaded.as_ref().unwrap();
    let (library, root) = (l.library.clone(), l.root().to_path_buf());
    app.play_tracks(library, vec![0], root, 0);
    started(&mut app);
    (dir, app, out)
}

/// An output with no device, at 8 kHz: what plays through it is read from the mixer.
fn output() -> (Audio, MixerSource) {
    let (mut audio, out) = Audio::offline(8000);
    audio.set_volume(1.0);
    (audio, out)
}

/// Wait for the track to be open and playing.
fn started(app: &mut App) {
    wait(app, |a| a.now.as_ref().is_some_and(|n| !n.opening) && a.is_playing());
}

/// Play on for `secs` seconds, the output taking the audio a tick's worth (0.4 s) at a time.
fn play_for(app: &mut App, out: &mut MixerSource, secs: f64) {
    for _ in 0..(secs / 0.4).round() as usize {
        out.by_ref().take(3200).for_each(drop);
        app.tick();
    }
}

/// The plays asked of the account's server: the key of each. Only asks with the server's DPoP
/// nonce count, since the first write is told to use one and asks again.
fn asked(pds: &MockPds) -> Vec<String> {
    let puts = pds.calls("com.atproto.repo.putRecord").into_iter();
    let bodies = puts.filter(|r| r.dpop().unwrap().1["nonce"] == "nonce-1").map(|r| r.json());
    bodies.filter(|b| b["collection"] == teal::PLAY).map(|b| b["rkey"].as_str().unwrap().to_string()).collect()
}

/// The play the account has under `key`.
fn play(pds: &MockPds, key: &str) -> Option<Value> {
    pds.record(DID, teal::PLAY, key).map(|(r, _)| r)
}

/// A second of what the player does with nothing more played: long enough for a play it asked
/// for to reach the account's server.
fn settle(app: &mut App) {
    let until = Instant::now() + Duration::from_secs(1);
    while Instant::now() < until {
        app.tick();
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn logged(app: &App, start: &str) -> Option<(String, Level)> {
    app.log.iter().find(|(m, ..)| m.starts_with(start)).map(|(m, l, _)| (m.clone(), *l))
}

/// Auditioning isn't a play: under teal's threshold, nothing is written. Heard as long as the
/// track (it's under two minutes), it's one play however long it plays on, under a key made
/// from when it started, and the messages say so.
#[test]
fn a_listen_long_enough_is_one_play_on_teal() {
    let pds = MockPds::start();
    let (_dir, mut app, mut out) = listening(&pds, true);
    let before = loclib_model::timestamp::now();
    play_for(&mut app, &mut out, 9.6);
    settle(&mut app);
    assert_eq!(asked(&pds), Vec::<String>::new(), "auditioning");

    play_for(&mut app, &mut out, 0.8);
    wait(&mut app, |a| logged(a, "wrote a teal.fm play").is_some());
    play_for(&mut app, &mut out, 2.0);
    settle(&mut app);
    let keys = asked(&pds);
    assert_eq!(keys.len(), 1, "{keys:?}");
    let record = play(&pds, &keys[0]).expect("the play");
    assert_eq!((&record["trackName"], &record["isrc"]), (&"Glue".into(), &"GBAHT1700123".into()));
    let played: chrono::DateTime<chrono::Utc> = record["playedTime"].as_str().unwrap().parse().unwrap();
    assert!(played <= before, "when it started: {played} {before}");
    assert_eq!(keys[0], teal::play_key(played));
    assert_eq!(
        logged(&app, "wrote a teal.fm play"),
        Some(("wrote a teal.fm play of Bicep - Glue".into(), Level::Info))
    );
}

/// With plays off, a listen however long writes nothing.
#[test]
fn with_plays_off_no_play_is_written() {
    let pds = MockPds::start();
    let (_dir, mut app, mut out) = listening(&pds, false);
    play_for(&mut app, &mut out, 12.0);
    settle(&mut app);
    assert_eq!(asked(&pds), Vec::<String>::new());
    assert!(app.log.iter().all(|(m, ..)| !m.contains("teal.fm")), "{:?}", app.log);
}

/// A play goes on being one play: through another output (picked while it plays, so it opens
/// again), played over from the start, and carried on with on the next run. It's written once,
/// and the next run's ask is under the same key, which the server already has.
#[test]
fn playing_on_is_still_one_play() {
    let pds = MockPds::start();
    let (dir, mut app, mut out) = listening(&pds, true);
    play_for(&mut app, &mut out, 6.0);
    let (audio, mut out) = output();
    crate::tui::deck::picked_output(&mut app, None, audio);
    started(&mut app);
    play_for(&mut app, &mut out, 4.8);
    wait(&mut app, |_| asked(&pds).len() == 1);
    let key = asked(&pds).remove(0);
    let cid = pds.record(DID, teal::PLAY, &key).unwrap().1;

    app.seek_to(Duration::ZERO);
    play_for(&mut app, &mut out, 16.0);
    settle(&mut app);
    assert_eq!(asked(&pds), std::slice::from_ref(&key), "played over");

    let saved = app.saved_state();
    let drive = saved.queue.as_ref().unwrap().root.clone();
    let lib = Library::clone(&app.loaded.as_ref().unwrap().library);
    drop(app);
    let mut next = App::blank(dir.path().join("vault"), None);
    next.apply_saved(&saved, false);
    next.install(drive.clone(), Loaded::prepare(Device::open(&drive).unwrap(), lib));
    let (audio, mut out) = output();
    next.audio = Some(audio);
    press(&mut next, " ");
    started(&mut next);
    play_for(&mut next, &mut out, 10.4);
    wait(&mut next, |_| asked(&pds).len() == 2);
    settle(&mut next);
    assert_eq!(asked(&pds), [key.clone(), key.clone()], "the same play");
    assert_eq!(pds.record(DID, teal::PLAY, &key).unwrap().1, cid, "as it was");
    assert!(
        logged(&next, "wrote a teal.fm play").is_none() && logged(&next, "couldn't write the teal.fm play").is_none()
    );
}

/// A play the server refuses is said in the messages, and the track plays on.
#[test]
fn a_play_the_server_refuses_leaves_playback_be() {
    let pds = MockPds::start();
    pds.set_writes(Writes::RefuseRecord);
    let (_dir, mut app, mut out) = listening(&pds, true);
    play_for(&mut app, &mut out, 10.4);
    wait(&mut app, |a| logged(a, "couldn't write the teal.fm play").is_some());
    let (said, level) = logged(&app, "couldn't write the teal.fm play").unwrap();
    assert!(said.starts_with("couldn't write the teal.fm play of Bicep - Glue: "), "{said}");
    assert_eq!(level, Level::Error);
    assert!(app.toast.is_none(), "{:?}", app.toast);
    let at = app.position();
    play_for(&mut app, &mut out, 2.0);
    assert!(app.is_playing() && app.position() >= at + Duration::from_millis(1900), "{:?}", app.position());
}
