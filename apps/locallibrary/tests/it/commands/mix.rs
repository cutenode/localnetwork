//! `locallibrary mix`: a drive's tracks found in a recorded set, from real (synthetic) audio.

use std::path::{Path, PathBuf};

use crate::support::{Env, path};

/// The rate fingerprints are made at: the audio needs nothing finer.
const RATE: u32 = 11_025;

/// A deterministic noise-like signal with structure (a decaying two-partial note every 120 ms),
/// as the library's own fingerprint tests make: each seed is a different "track".
fn synth(secs: u32, seed: u32) -> Vec<f32> {
    let n = (secs * RATE) as usize;
    let mut state = seed.wrapping_mul(2_654_435_761).max(1);
    let mut rand = move || {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        state as f32 / u32::MAX as f32
    };
    let mut out = vec![0.0f32; n];
    let note = (0.12 * RATE as f64) as usize;
    for start in (0..n).step_by(note) {
        let f = 150.0 + rand() * 2500.0;
        let g = 0.2 + rand() * 0.3;
        for i in 0..(note * 3).min(n - start) {
            let t = i as f32 / RATE as f32;
            let tau = 2.0 * std::f32::consts::PI * f * t;
            out[start + i] += (-t * 12.0).exp() * g * (tau.sin() + 0.5 * (1.5 * tau).sin());
        }
    }
    out
}

/// A 16-bit mono WAV of `samples`.
fn wav(samples: &[f32]) -> Vec<u8> {
    let data: Vec<u8> = samples.iter().flat_map(|s| ((s * 12_000.0) as i16).to_le_bytes()).collect();
    let mut wav = b"RIFF".to_vec();
    wav.extend((36 + data.len() as u32).to_le_bytes());
    wav.extend(b"WAVEfmt ");
    for (v, n) in [(16u32, 4), (1, 2), (1, 2), (RATE, 4), (RATE * 2, 4), (2, 2), (16, 2)] {
        wav.extend(&v.to_le_bytes()[..n]);
    }
    wav.extend(b"data");
    wav.extend((data.len() as u32).to_le_bytes());
    wav.extend(data);
    wav
}

/// The demo drive, both of whose tracks are the same 40 seconds of audio (as WAV, whatever the
/// file is called), and a recording that plays it and then 40 seconds the drive doesn't have.
pub(super) fn drive_and_recording(env: &Env) -> (PathBuf, PathBuf) {
    let drive = env.demo("Demo");
    let track = synth(40, 7919);
    for n in [1, 2] {
        std::fs::write(drive.join(format!("Contents/Loopmasters/UnknownAlbum/Demo Track {n}.mp3")), wav(&track))
            .unwrap();
    }
    let recording = env.outside("friday.wav");
    std::fs::write(&recording, wav(&[track, synth(40, 5 * 7919)].concat())).unwrap();
    (drive, recording)
}

fn files_in(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> =
        std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    names.sort();
    names
}

#[test]
fn a_recording_is_identified_into_a_tracklist_a_report_and_data() {
    let env = Env::ascii();
    let (drive, recording) = drive_and_recording(&env);
    let d = path(&drive);
    let pages = env.outside("pages");
    let data = env.outside("friday.json");
    // A folder to make, named as the system names one: `pages/`, or `pages\` on Windows.
    let folder = format!("{}{}", pages.display(), std::path::MAIN_SEPARATOR);
    let out = env.ok(&["mix", path(&recording), "--drive", d, "--html", &folder]);
    let tracklist: Vec<&str> = out.lines().collect();
    assert_eq!(tracklist[0], "friday", "{out}");
    assert!(tracklist[1].starts_with("1:20 - 1 track from Demo - "), "{out}");
    let play = tracklist.iter().position(|l| l.contains("Loopmasters - Demo Track 1")).unwrap();
    assert!(tracklist[play].starts_with("  1      0:0"), "{out}");
    assert!(tracklist[play].contains("128.0   +0.0%"), "{out}");
    // The other track is the same audio: said under the play.
    assert_eq!(tracklist[play + 1].trim(), "same audio as Loopmasters - Demo Track 2", "{out}");
    assert!(tracklist[play + 2].contains("0:40  not in the library (0:40)"), "{out}");
    assert!(out.contains("fingerprinted 2 new track(s) on Demo"), "{out}");
    let pages_written = files_in(&pages);
    assert!(pages_written[0].starts_with("friday_") && pages_written[0].ends_with(".html"), "{pages_written:?}");
    assert!(out.contains(&format!("report: {}", pages.join(&pages_written[0]).display())), "{out}");

    // The fingerprints are kept: indexing finds nothing new, and the data file is written as named.
    let out = env.ok(&["mix", "--drive", d]);
    assert!(out.contains("Demo: 2 of 2 tracks fingerprinted (0 new)"), "{out}");
    // Writing the data is `mix export`'s, not a flag of `mix`.
    let err = env.fails(2, &["mix", path(&recording), "--drive", d, "--export", path(&data)]);
    assert!(err.contains("unexpected argument '--export'"), "{err}");
    assert!(!data.exists());
    let out = env.ok(&["mix", "export", path(&recording), "--drive", d, "-o", path(&data)]);
    assert!(out.contains(&format!("data: {}", data.display())) && !out.contains("fingerprinted"), "{out}");
    let doc: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&data).unwrap()).unwrap();
    assert_eq!(doc["plays"].as_array().unwrap().len(), 1, "{doc}");
}

/// Given no drive, a recording is matched against every mounted rekordbox drive at once: the
/// tracklist says where its tracks were found and why a drive gave none, and its JSON counts each
/// drive's tracks. A plugin's export points at the drive the tracks were found on. With only that
/// drive to match against, it still says why; a drive named where a recording goes is pointed at
/// `--drive`.
#[test]
fn a_recording_is_matched_against_every_mounted_drive() {
    let env = Env::ascii();
    let (_, recording) = drive_and_recording(&env);
    // The same export, with none of its tracks' audio, and before Demo in name.
    env.demo("Archive");
    let out = env.ok(&["mix", path(&recording)]);
    let tracklist: Vec<&str> = out.lines().collect();
    assert!(tracklist[1].starts_with("1:20 - 1 track from Demo - "), "{out}");
    assert_eq!(tracklist[2], "Archive: none of its 2 tracks has audio on the drive", "{out}");
    let v = env.json(&["mix", path(&recording)]);
    let counts =
        |s: &serde_json::Value| (s["name"].as_str().unwrap().to_string(), s["tracks"].clone(), s["indexed"].clone());
    let mut sources: Vec<_> = v["result"][0]["sources"].as_array().unwrap().iter().map(counts).collect();
    sources.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(sources, [("Archive".into(), 2.into(), 0.into()), ("Demo".into(), 2.into(), 2.into())], "{v}");

    // Fingerprinting ahead of time says so too.
    let out = env.ok(&["mix"]);
    assert!(out.contains("Archive: none of its 2 tracks has audio on the drive"), "{out}");

    let traktor = env.outside("traktor");
    env.ok(&["mix", "export", path(&recording), "--format", "traktor", "-o", path(&traktor)]);
    let nml: String = files_in(&traktor).iter().map(|f| std::fs::read_to_string(traktor.join(f)).unwrap()).collect();
    assert!(nml.contains("/:Demo/:Contents/:") && !nml.contains("/:Archive/:"), "{nml}");

    let out = env.ok(&["mix", path(&recording), "--drive", "Archive"]);
    assert!(out.contains("Archive: none of its 2 tracks has audio on the drive"), "{out}");
    let err = env.fails(2, &["mix", path(&recording), "Archive"]);
    assert!(err.contains("Archive isn't a recording. To look only in it: --drive Archive"), "{err}");
}

/// With `--collection`, a recording is matched against rekordbox's collection after the drives;
/// `--drive collection` is pointed at it. With only the collection's tracks, there's no drive to
/// write a plugin's playlist for.
#[test]
fn a_recording_is_matched_against_the_collection_when_asked() {
    use loclib_rekordbox_db::masterdb::DEFAULT_KEY;
    let env = Env::ascii();
    let (demo, recording) = drive_and_recording(&env);
    let at_home = env.outside("Music/home.wav");
    std::fs::create_dir_all(at_home.parent().unwrap()).unwrap();
    std::fs::write(&at_home, wav(&synth(40, 5 * 7919))).unwrap();
    let f = loclib_rekordbox_db::test_util::Fixture::new();
    f.track("1", &at_home.to_string_lossy(), "Someone", "At Home");
    let db = env.outside("rekordbox/master.db");
    std::fs::create_dir_all(db.parent().unwrap()).unwrap();
    std::fs::write(&db, f.encrypted(DEFAULT_KEY)).unwrap();
    let run = |code: i32, args: &[&str]| {
        let out = env.command().env("LOCALLIBRARY_MASTERDB", &db).args(args).output().unwrap();
        let (stdout, stderr) = (String::from_utf8(out.stdout).unwrap(), String::from_utf8(out.stderr).unwrap());
        assert_eq!(out.status.code(), Some(code), "{args:?}\n{stdout}\n{stderr}");
        (stdout, stderr)
    };

    let (out, _) = run(0, &["mix", path(&recording), "--collection"]);
    let tracklist: Vec<&str> = out.lines().collect();
    assert!(tracklist[1].starts_with("1:20 - 1 track from Demo, 1 from rekordbox's collection - "), "{out}");
    assert!(out.contains("Someone - At Home"), "{out}");
    let (_, err) = run(2, &["mix", path(&recording), "--drive", "collection"]);
    assert!(err.contains("To look in rekordbox's collection: --collection"), "{err}");
    // Another drive that isn't there is no hint at the collection.
    let (_, err) = run(1, &["mix", path(&recording), "--drive", "Nowhere"]);
    assert!(err.contains("Nowhere") && !err.contains("--collection"), "{err}");

    // Every play from the collection, with a drive mounted: none is on a drive to point at.
    let at_home_only = env.outside("at home.wav");
    std::fs::write(&at_home_only, wav(&synth(40, 5 * 7919))).unwrap();
    let traktor = env.outside("traktor");
    for drive_mounted in [true, false] {
        let played = if drive_mounted { &at_home_only } else { &recording };
        if !drive_mounted {
            std::fs::remove_dir_all(&demo).unwrap();
        }
        let args = ["mix", "export", path(played), "--collection", "--format", "traktor", "-o", path(&traktor)];
        let (_, err) = run(1, &args);
        assert!(err.contains("--format writes a playlist of a drive's files"), "{err}");
    }
}

/// With none of an export's drives plugged in, a recording is matched against the export as the
/// vault kept it, and the tracklist says so; the export named looks only there.
#[test]
fn a_recording_is_matched_against_an_export_the_vault_keeps() {
    let env = Env::ascii();
    let (drive, recording) = drive_and_recording(&env);
    env.ok(&["--yes", "drive", "adopt", path(&drive), "--name", "Demo"]);
    env.ok(&["pull", "Demo", "-m", "first"]);
    std::fs::remove_dir_all(&drive).unwrap();

    let out = env.ok(&["mix", path(&recording)]);
    let tracklist: Vec<&str> = out.lines().collect();
    assert!(tracklist[1].starts_with("1:20 - 1 track from Demo in the vault - "), "{out}");
    assert!(out.contains("Loopmasters - Demo Track 1"), "{out}");
    let v = env.json(&["mix", path(&recording), "--drive", "Demo"]);
    let source = &v["result"][0]["sources"][0];
    let fields = (&source["kind"], &source["export"], &source["tracks"], &source["indexed"]);
    assert_eq!(fields, (&"kept".into(), &"Demo".into(), &2.into(), &2.into()), "{v}");
}

/// The report shows what analyzers worked out of each track it plays, of the fields they say
/// how to show, as they say.
#[test]
fn the_report_shows_the_fields_analyzers_say_how_to_show() {
    let mut env = Env::ascii();
    let hinted = crate::manifests::edited(&crate::support::echo_plugin(), |m| {
        m["contributes"]["analyzers"][0]["display"] = serde_json::json!({ "bytes": { "unit": "B" } });
    });
    env.plugins(&[&hinted]);
    let (drive, recording) = drive_and_recording(&env);
    let d = path(&drive);
    env.ok(&["analyze", d, "--analyzer", "size"]);
    let page = env.outside("friday.html");
    env.ok(&["mix", path(&recording), "--drive", d, "--html", path(&page)]);
    let html = std::fs::read_to_string(&page).unwrap();
    let bytes = std::fs::metadata(drive.join("Contents/Loopmasters/UnknownAlbum/Demo Track 1.mp3")).unwrap().len();
    assert!(html.contains(&format!(r#""fields":[{{"label":"echo.bytes","value":"{bytes} B"}}]"#)), "{html}");
}

/// Whatever unit an analyzer says its field is shown in (or none), and whether the tracks were
/// analysed: the report shows the field, in that unit, exactly when they were and it says how to
/// show it.
#[hegel::test(test_cases = 4)]
fn prop_the_report_shows_a_field_only_as_its_analyzer_says(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let mut env = Env::ascii();
    let unit = tc.draw(gs::sampled_from(vec![None, Some("B"), Some("bytes"), Some("o")]));
    let hinted = crate::manifests::edited(&crate::support::echo_plugin(), |m| {
        if let Some(u) = unit {
            m["contributes"]["analyzers"][0]["display"] = serde_json::json!({ "bytes": { "unit": u } });
        }
    });
    env.plugins(&[&hinted]);
    let (drive, recording) = drive_and_recording(&env);
    let d = path(&drive);
    let page = env.outside("friday.html");
    let report = || {
        env.ok(&["mix", path(&recording), "--drive", d, "--html", path(&page), "--replace"]);
        std::fs::read_to_string(&page).unwrap()
    };
    // Before the tracks are analysed, too, now and then.
    if tc.draw(gs::booleans()) {
        let html = report();
        assert!(!html.contains(r#""label":"echo.bytes""#), "{html}");
    }
    env.ok(&["analyze", d, "--analyzer", "size"]);
    let html = report();
    let bytes = std::fs::metadata(drive.join("Contents/Loopmasters/UnknownAlbum/Demo Track 1.mp3")).unwrap().len();
    match unit {
        Some(u) => {
            let field = format!(r#""fields":[{{"label":"echo.bytes","value":"{bytes} {u}"}}]"#);
            assert!(html.contains(&field), "{field} in:\n{html}");
        }
        None => assert!(!html.contains(r#""label":"echo.bytes""#), "{html}"),
    }
}

#[test]
fn several_recordings_are_written_into_a_folder() {
    let env = Env::ascii();
    let (drive, recording) = drive_and_recording(&env);
    let again = env.outside("saturday.wav");
    std::fs::copy(&recording, &again).unwrap();
    let pages = env.outside("pages");
    let out = env.ok(&["mix", path(&recording), path(&again), "--drive", path(&drive), "--html", path(&pages)]);
    // One tracklist after the other.
    assert!(out.starts_with("friday\n") && out.contains("\n\nsaturday\n"), "{out}");
    let written = files_in(&pages);
    assert!(written[0].starts_with("friday_") && written[1].starts_with("saturday_"), "{written:?}");
}

/// `vault index-limit` sets the largest index `mix` keeps for a drive: under it, the drive keeps
/// none (and the one it kept goes), back at the default it keeps one again. The limit goes out
/// with the vault's settings.
#[test]
fn the_index_limit_decides_whether_a_drives_index_is_kept() {
    let env = Env::ascii();
    let drive = env.demo("Demo");
    let indexes = || std::fs::read_dir(env.vault.join("cache/fingerprints/index")).map_or(0, Iterator::count);
    let shown = env.ok(&["vault", "index-limit"]);
    assert_eq!(shown.trim(), "fingerprint indexes are kept up to 512 MiB a drive (the default)");
    env.ok(&["mix", "--drive", path(&drive)]);
    assert_eq!(indexes(), 1);

    assert_eq!(env.ok(&["vault", "index-limit", "0"]).trim(), "v fingerprint indexes aren't kept");
    let out = env.ok(&["mix", "--drive", path(&drive)]);
    assert_eq!(indexes(), 0, "{out}");
    assert_eq!(env.json(&["settings", "export"])["mix"], serde_json::json!({ "index_limit_mib": 0 }));

    env.ok(&["vault", "index-limit", "default"]);
    env.ok(&["mix", "--drive", path(&drive)]);
    assert_eq!(indexes(), 1);
    assert_eq!(env.json(&["vault", "index-limit"])["default"], true);
}

#[test]
fn indexing_says_which_tracks_it_couldnt_fingerprint() {
    let env = Env::ascii();
    let drive = env.demo("Demo");
    std::fs::remove_file(drive.join("Contents/Loopmasters/UnknownAlbum/Demo Track 2.mp3")).unwrap();
    let out = env.ok(&["mix", "--drive", path(&drive)]);
    assert!(out.contains("Demo: 0 of 2 tracks fingerprinted (0 new)"), "{out}");
    assert!(out.contains("1 track(s) have no audio file on the drive"), "{out}");
    assert!(out.contains("couldn't read Loopmasters - Demo Track 1: "), "{out}");
}

/// A cover given with `--cover` goes into the report and the data made to be shared, as one
/// embedded in the recording does; a file that isn't an image is refused before identifying.
#[test]
fn a_given_cover_goes_into_the_report_and_the_data() {
    let env = Env::ascii();
    let (drive, recording) = drive_and_recording(&env);
    let cover = env.outside("cover.png");
    image::RgbImage::from_pixel(32, 32, image::Rgb([200, 40, 90])).save(&cover).unwrap();
    let (page, data) = (env.outside("friday.html"), env.outside("friday.mix.json"));
    let d = path(&drive);
    env.ok(&["mix", path(&recording), "--drive", d, "--html", path(&page), "--cover", path(&cover)]);
    let html = std::fs::read_to_string(&page).unwrap();
    assert!(html.contains(r#""cover":"data:image/jpeg;base64,"#), "the page holds the cover");
    env.ok(&["mix", "export", path(&recording), "--drive", d, "-o", path(&data), "--cover", path(&cover)]);
    let doc: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&data).unwrap()).unwrap();
    assert!(doc["mix"]["cover"].as_str().is_some_and(|c| c.starts_with("data:image/jpeg;base64,")), "{doc}");

    let notes = env.outside("notes.txt");
    std::fs::write(&notes, "not an image").unwrap();
    let err = env.fails(1, &["mix", path(&recording), "--drive", d, "--cover", path(&notes)]);
    assert!(err.contains("notes.txt can't be a cover"), "{err}");
    let err = env.fails(1, &["mix", path(&recording), path(&recording), "--cover", path(&cover)]);
    assert!(err.contains("--cover goes with a single mix"), "{err}");
}

/// The audio `--audio` names is what the report's player plays, not the recording.
#[test]
fn the_report_plays_the_audio_given() {
    let env = Env::ascii();
    let (drive, recording) = drive_and_recording(&env);
    let (page, audio) = (env.outside("friday.html"), env.outside("friday.m4a"));
    std::fs::write(&audio, "audio").unwrap();
    let args = ["mix", path(&recording), "--drive", path(&drive), "--html", path(&page)];
    env.ok(&[&args[..], &["--audio", path(&audio)]].concat());
    let html = std::fs::read_to_string(&page).unwrap();
    assert!(html.contains(r#""audio":"friday.m4a","audioName":"friday.m4a""#), "{html}");
}

/// A dry run of a plugin's format lists what the run itself then writes. It writes none of it, keeps
/// no report and makes no vault where there's none, with nothing left of the one it used instead.
#[test]
fn a_mixs_dry_run_keeps_no_report_and_makes_no_vault() {
    let env = Env::ascii();
    let (drive, recording) = drive_and_recording(&env);
    let (out, temp) = (env.outside("traktor"), env.outside("temp"));
    std::fs::create_dir(&temp).unwrap();
    let left = || std::fs::read_dir(&temp).unwrap().map(|e| e.unwrap().path()).collect::<Vec<_>>();
    let reports = || std::fs::read_dir(env.vault.join("reports")).map_or(0, Iterator::count);
    let args = ["mix", "export", path(&recording), "--drive", path(&drive), "--format", "traktor", "-o", path(&out)];
    let dry_run = || {
        let mut c = env.command();
        c.args(["--json"]).args(args).arg("--dry-run");
        let run = c.env("TMPDIR", &temp).env("TMP", &temp).env("TEMP", &temp).output().unwrap();
        assert!(run.status.success(), "{run:?}");
        let v: serde_json::Value = serde_json::from_slice(&run.stdout).unwrap();
        assert_eq!(v["outcome"], "dry_run", "{v}");
        assert!(!out.exists(), "a dry run writes nothing to -o");
        v["plan"].clone()
    };
    let files = |plan: &serde_json::Value| {
        let files = plan["files"].as_array().unwrap();
        files.iter().map(|f| f["path"].as_str().unwrap().to_string()).collect::<Vec<_>>()
    };

    let without = dry_run();
    assert!(!env.vault.exists() && left().is_empty(), "{:?}", left());
    env.ok(&["mix", path(&recording), "--drive", path(&drive)]);
    assert!(env.vault.join("vault.json").is_file(), "there's a vault now");
    let with = dry_run();
    assert_eq!((reports(), left()), (0, Vec::new()));

    let real = env.json(&args);
    assert_eq!(reports(), 1, "the run itself keeps it");
    for plan in [&without, &with] {
        assert!(!files(plan).is_empty());
        assert_eq!((files(plan), &plan["counts"]), (files(&real["plan"]), &real["plan"]["counts"]), "{real}");
    }
}

/// The vault a dry run used where there's none goes too when what it was for can't be planned.
#[test]
fn a_mixs_dry_run_that_fails_leaves_no_vault() {
    let env = Env::ascii();
    let (drive, recording) = drive_and_recording(&env);
    let (out, temp) = (env.outside("traktor"), env.outside("temp"));
    std::fs::create_dir(&temp).unwrap();
    let mut c = env.command();
    c.args(["mix", "export", path(&recording), "--drive", path(&drive), "--format", "traktor", "-o", path(&out)]);
    c.args(["--option", "no_such_option=1", "--dry-run"]);
    let run = c.env("TMPDIR", &temp).env("TMP", &temp).env("TEMP", &temp).output().unwrap();
    let said = String::from_utf8(run.stderr).unwrap();
    assert!(!run.status.success() && said.contains("no_such_option"), "{said}");
    let left: Vec<_> = std::fs::read_dir(&temp).unwrap().map(|e| e.unwrap().path()).collect();
    assert!(left.is_empty() && !env.vault.exists(), "{left:?}");
}

#[test]
fn only_recordings_mix_can_read_are_taken() {
    let env = Env::ascii();
    let notes = env.outside("notes.txt");
    std::fs::write(&notes, "not audio").unwrap();
    let err = env.fails(1, &["mix", path(&env.outside("gone.wav"))]);
    assert!(err.contains("gone.wav doesn't exist"), "{err}");
    let err = env.fails(1, &["mix", path(&notes)]);
    assert!(err.contains("notes.txt isn't a format mix reads"), "{err}");
    let set = env.outside("set.wav");
    std::fs::write(&set, wav(&synth(1, 1))).unwrap();
    let err = env.fails(1, &["mix", path(&set), path(&set), "--audio", path(&set)]);
    assert!(err.contains("--audio goes with a single mix"), "{err}");
}
