//! `settings publish`, `profile publish`, `sets publish`, `settings import --from-handle` and the
//! publish RPC methods, against a pretend data server on 127.0.0.1 (standing in for Local
//! Network's directory and website too): what each shows before it
//! publishes (and how a record differs from the one published), and what it writes. The session
//! is written straight into the vault (as files, never the keychain); nothing signs in to a real
//! account or touches the network.

#![cfg(feature = "account")]

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use locallibrary::Vault;
use locallibrary::api::RpcFailure;
use locallibrary::flags::keys::{ATMOSPHERE_PUBLISHING, ATMOSPHERE_RECORDING_UPLOADS};
use locallibrary::op::Planned;
use locallibrary::plugin::{
    AccessQuestion, AskAccess, Launch, Options, PluginSpec, Plugins, Reads, RecordWrite, SetPublish,
};
use locallibrary::progress::{CancelToken, Ctx, Event, NoProgress, Phase};
use locallibrary::sets::SetBook;
use serde_json::{Value, json};

use crate::mock_pds::{MockPds, Writes};
use crate::support::account::{DID, PUBLISHING, sign_in, test_key};
use crate::support::{Env, Rpc, path, play};

const SETTINGS: &str = "computer.localnetwork.locallibrary.settings";
const SET: &str = "computer.localnetwork.dj.set";
const DELETE: &str = "com.atproto.repo.deleteRecord";

/// Asked in a terminal to sign in again to publish, the browser can approve a sign-in that still
/// doesn't allow it: that's said, and nothing is published.
#[cfg(unix)]
#[test]
fn signing_in_again_without_allowing_publishing_publishes_nothing() {
    use std::io::Write;
    let pds = crate::support::account::publishing_server();
    let env = Env::new().with_directory(&pds.url);
    env.ok(&["--yes", "settings", "set", "quantize=on"]);
    sign_in(&env.vault, &pds.url, &["atproto"], json!({}));
    // What the browser approves: the same account, again without publishing.
    let approved = env.outside("approved");
    sign_in(&approved, &pds.url, &["atproto"], json!({}));
    let (mut keyboard, stdin) = crate::support::terminal();
    keyboard.write_all(b"y\n").unwrap();
    let mut publish = env.command();
    publish.env("LOCALLIBRARY_TEST_SIGN_IN", &approved).args(["settings", "publish"]);
    let out = publish.stdin(std::process::Stdio::from(stdin)).output().unwrap();
    let err = String::from_utf8(out.stderr).unwrap();
    assert_eq!(out.status.code(), Some(1), "{err}");
    let said = "@dj.example.com didn't allow publishing (it wasn't allowed when you signed in)";
    assert!(err.contains("? Sign in again to allow publishing? [y/N] ") && err.contains(said), "{err}");
    assert!(pds.calls("com.atproto.repo.putRecord").is_empty());
}

/// With the website saying publishing is off, help leaves out every command that publishes, takes
/// down or imports what was published, but `sets publish`, whose `--to` goes to a plugin's
/// destination. Each that publishes or imports says in one line that it isn't available yet, dry
/// run or not (under `--json` as `invalid` naming the flag), before it plans or asks anything.
/// Taking down still runs (`profile_and_settings_unpublish_from_the_command_line`).
#[test]
fn publishing_stays_out_of_help_and_says_it_isnt_available_yet_while_its_flag_is_off() {
    let pds = MockPds::start();
    let env = Env::new().with_directory(&pds.url);
    env.ok(&["--yes", "settings", "set", "quantize=off"]);
    let drive = env.drive("A");
    env.ok(&["sets", "new", "--title", "Friday", "--date", "2026-10-03"]);
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    env.ok(&["account", "flags", "--refresh"]);
    for group in ["profile", "sets", "settings", "playlist"] {
        let help = env.ok(&[group, "--help"]);
        let listed = |verb: &str| help.lines().any(|l| l.trim_start().starts_with(&format!("{verb} ")));
        // `sets publish --to` hands a set to a plugin's destination, which checks the flag itself.
        assert_eq!((listed("publish"), listed("unpublish")), (group == "sets", false), "{group} --help:\n{help}");
    }
    let import = env.ok(&["settings", "import", "--help"]);
    let options: Vec<&str> = import.lines().map(str::trim_start).filter(|l| l.starts_with("--")).collect();
    assert!(options.iter().all(|l| !l.starts_with("--from-")), "{import}");
    let asked = pds.requests().len();
    for args in [
        &["settings", "publish"][..],
        &["profile", "publish", "--no-analysis"],
        &["sets", "publish", "Friday"],
        &["playlist", "publish", path(&drive), "Set"],
        &["settings", "import", "--from-handle", DID],
        &["settings", "import", "--from-account"],
    ] {
        for dry_run in [&[][..], &["--dry-run"]] {
            let args = [&["--yes"][..], args, dry_run].concat();
            assert_eq!(
                env.fails(1, &args),
                "error: publishing to an Atmosphere account isn't available yet\n",
                "{args:?}"
            );
        }
    }
    let r = env.run(&["--json", "--yes", "settings", "publish"]);
    let v: Value = serde_json::from_str(&r.out).unwrap();
    assert_eq!((&v["error"]["kind"], &v["error"]["reason"]), (&json!("invalid"), &json!("unavailable")), "{v}");
    assert_eq!(v["error"]["fields"]["flag"], "atmospherePublishing", "{v}");
    let since: Vec<String> = pds.requests().into_iter().skip(asked).map(|r| r.path).collect();
    assert!(since.is_empty(), "{since:?}");

    // On once the website says so: listed and run again.
    pds.set_flags(&[(ATMOSPHERE_PUBLISHING, true, 0)], &[]);
    env.ok(&["account", "flags", "--refresh"]);
    let lists_publish = |help: &str| help.lines().any(|l| l.trim_start().starts_with("publish "));
    assert!(lists_publish(&env.ok(&["settings", "--help"])));
    assert_eq!(env.json(&["settings", "publish", "--dry-run"])["outcome"], "dry_run");
    // Help reads the flags of the vault `--vault` names, over `$LOCALLIBRARY_VAULT`'s.
    let mut help = env.command();
    help.env("LOCALLIBRARY_VAULT", env.outside("elsewhere")).arg("--vault").arg(&env.vault);
    let out = help.args(["settings", "--help"]).output().unwrap();
    assert!(lists_publish(&String::from_utf8_lossy(&out.stdout)), "{}", String::from_utf8_lossy(&out.stderr));
}

#[test]
fn settings_publish_and_import_from_the_command_line() {
    let pds = crate::support::account::publishing_server();
    let env = Env::new().with_directory(&pds.url);
    env.ok(&["--yes", "settings", "set", "quantize=off", "jog_mode=cdj"]);

    // Signed out, it can be looked at but not published.
    let out = env.ok(&["settings", "publish", "--dry-run"]);
    assert!(out.contains("as it would be published") && out.contains("Jog Mode"), "{out}");
    let r = env.run(&["--yes", "settings", "publish"]);
    assert!(r.code != 0 && r.err.contains("account login <handle> --publish"), "{}", r.err);

    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    // Without a terminal or --yes, it shows what it would publish and stops (exit status 3).
    let r = env.run(&["settings", "publish"]);
    assert_eq!(r.code, 3, "{}", r.err);
    assert!(r.out.contains("Publish your My Settings as @dj.example.com"), "{}", r.out);
    assert!(r.out.contains(&format!("at://{DID}/{SETTINGS}/self · not published yet")), "{}", r.out);
    assert!(r.err.contains("not confirmed"), "{}", r.err);
    assert!(pds.calls("com.atproto.repo.putRecord").is_empty());

    let v = env.json(&["--yes", "settings", "publish"]);
    assert_eq!(v["report"]["written"], true);
    assert_eq!((&v["applied"], &v["outcome"]), (&json!(true), &json!("applied")));
    assert_eq!(v["plan"]["operation"], "settings.publish");
    assert_eq!(v["report"]["uri"], format!("at://{DID}/{SETTINGS}/self"));
    assert_eq!(v["plan"]["record"]["player"], json!({ "quantize": "off", "jogMode": "cdj" }));
    let (record, _) = pds.record(DID, SETTINGS, "self").unwrap();
    assert_eq!(record["player"]["quantize"], "off");
    let write = pds.calls("com.atproto.repo.putRecord").pop().unwrap();
    assert_eq!(write.header("authorization"), Some("DPoP access-token"));
    assert_eq!(write.dpop().unwrap().0["jwk"]["x"], test_key()["x"]);

    let out = env.ok(&["settings", "publish", "--yes"]);
    assert!(out.contains("already published, unchanged"), "{out}");

    // In the session's last two days, publishing warns that it's to sign in again (offering to
    // only in a terminal, without --yes).
    env.ok(&["--yes", "settings", "set", "quantize=on"]);
    let soon = (loclib_model::timestamp::now() + chrono::Duration::hours(30)).to_rfc3339();
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({ "sign_in_again_by": soon }));
    let out = env.ok(&["settings", "publish", "--yes"]);
    assert!(out.contains("! @dj.example.com: sign in again by ") && out.contains("published"), "{out}");
    assert!(!out.contains("Sign in again now?"), "{out}");
    env.ok(&["--yes", "settings", "set", "quantize=off"]);
    env.ok(&["--yes", "settings", "publish"]);

    // Another computer imports them, signed out, naming the account.
    let other = Env::new().with_directory(&pds.url);
    let from = ["settings", "import", "--from-handle", DID];
    let r = other.run(&[&["--json"][..], &from[..]].concat());
    let v: Value = serde_json::from_str(&r.out).unwrap();
    assert_eq!((r.code, &v["outcome"]), (3, &json!("not_confirmed")), "{}", r.out);
    assert!(v["applied"] == false && v["plan"]["changes"].as_array().unwrap().len() == 2, "{}", r.out);
    other.json(&[&from[..], &["--dry-run"][..]].concat());
    let out = other.ok(&[&["--yes"][..], &from[..]].concat());
    assert!(out.contains("imported 2 settings from did:plc:testdj"), "{out}");
    let profile = other.json(&["settings", "base"]);
    assert_eq!(profile["base"], json!({ "jog_mode": "cdj", "quantize": "off" }));
    // Read from the directory, never from the account's data server.
    assert!(pds.calls("com.atproto.repo.getRecord").is_empty());

    // The server refuses: say what to do.
    pds.set_writes(Writes::RefuseScope);
    env.ok(&["--yes", "settings", "set", "quantize=on"]);
    let r = env.run(&["--yes", "settings", "publish"]);
    // The library says what's wrong; the CLI says what to type.
    assert!(r.code != 0 && r.err.contains("sign in again, allowing publishing"), "{}", r.err);
    let hint = "hint: Sign in again, allowing publishing: locallibrary account login --publish";
    assert!(r.err.contains(hint), "{}", r.err);

    // A session signed in without permission to publish can't sign in again without a terminal.
    pds.set_writes(Writes::Accept);
    sign_in(&env.vault, &pds.url, &["atproto"], json!({}));
    let r = env.run(&["--yes", "settings", "publish"]);
    assert!(r.code != 0, "{}", r.out);
    assert!(r.err.contains("@dj.example.com's session doesn't allow publishing yet"), "{}", r.err);
    // The plan's warning is part of the plan, on stdout with it.
    assert!(r.out.contains("this session can't publish yet"), "{}", r.out);

    // Before Local Network publishes the permission set, no server can grant it: said before any
    // sign-in, and the plan says why instead.
    let unpublished = |args: &[&str]| {
        let out = env.command().env("LOCALLIBRARY_PERMISSION_SET", "unpublished").args(args).output().unwrap();
        (
            out.status.code(),
            String::from_utf8_lossy(&out.stdout).into_owned(),
            String::from_utf8_lossy(&out.stderr).into_owned(),
        )
    };
    let (code, out, err) = unpublished(&["--yes", "settings", "publish"]);
    assert!(code != Some(0) && err.contains("publishing isn't open yet") && err.contains("--dry-run"), "{err}");
    assert!(out.contains("publishing isn't open yet") && !out.contains("this session can't publish yet"), "{out}");
    let (code, out, _) = unpublished(&["settings", "publish", "--dry-run"]);
    assert!(code == Some(0) && out.contains("publishing isn't open yet"), "{out}");
    let (code, _, err) = unpublished(&["account", "login", DID, "--publish", "--no-browser", "--session-file"]);
    assert!(code != Some(0) && err.contains("publishing isn't open yet"), "{err}");
    assert!(!err.contains("open this link"), "no sign-in is started: {err}");
}

#[test]
fn sets_publish_from_the_command_line() {
    let pds = crate::support::account::publishing_server();
    let env = Env::new().with_directory(&pds.url);
    let declare = ["sets", "new", "--title", "Friday", "--date", "2026-10-03", "--venue", "Warehouse"];
    env.ok(&[&declare[..], &["--city", "London", "--country", "gb"]].concat());
    let tracks = ["--insert", "1:Floorplan - Never Grow Old", "--insert", "1:Someone - Dubplate"];
    env.ok(&[&["sets", "edit", "Friday"][..], &tracks].concat());

    // Signed out, it can be looked at but not published.
    let out = env.ok(&["sets", "publish", "Friday", "--dry-run", "--hide", "2"]);
    assert!(out.contains("This set, as it would be published"), "{out}");
    assert!(out.contains("  1. Floorplan - Never Grow Old") && out.contains("  2. ID - ID"), "{out}");
    let r = env.run(&["--yes", "sets", "publish", "Friday"]);
    assert!(r.code != 0 && r.err.contains("account login <handle> --publish"), "{}", r.err);

    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    // Without a terminal or --yes, it shows what it would publish and stops (exit status 3).
    let out = env.exits(3, &["sets", "publish", "Friday"]);
    assert!(out.contains("Publish this set as @dj.example.com"), "{out}");
    assert!(pds.calls("com.atproto.repo.putRecord").is_empty());

    let v = env.json(&["--yes", "sets", "publish", "Friday"]);
    let id = env.json(&["sets", "show", "Friday"])["id"].as_str().unwrap().to_string();
    assert_eq!((&v["outcome"], &v["plan"]["operation"]), (&json!("applied"), &json!("sets.publish")));
    assert_eq!(v["report"]["uri"], format!("at://{DID}/computer.localnetwork.dj.set/{id}"));
    let (record, _) = pds.record(DID, "computer.localnetwork.dj.set", &id).unwrap();
    assert_eq!((&record["venue"], &record["location"]["country"]), (&json!("Warehouse"), &json!("GB")));
    assert_eq!(record["tracks"][1]["trackName"], "Dubplate");

    let out = env.ok(&["sets", "publish", "Friday", "--yes"]);
    assert!(out.contains("this set already published, unchanged"), "{out}");
}

/// `sets publish SET --to atmosphere:recording`, with a stand-in ffmpeg on `PATH` and the
/// `atmosphereRecordingUploads` and `atmospherePublishing` flags on: a dry run says how the
/// recording goes up and sends nothing; without a terminal or --yes nothing goes; with --yes a WAV
/// is encoded as AAC with its timed track as a chapter, uploaded as audio/mp4 under the set's key,
/// and the set's record points at it. Without ffmpeg, it says to install it.
#[cfg(unix)]
#[test]
fn sets_publish_to_atmosphere_from_the_command_line() {
    let pds = crate::support::account::publishing_server();
    pds.set_account(DID, "dj.example.com");
    let env = Env::new().with_directory(&pds.url);
    let recording = env.outside("friday.wav");
    std::fs::write(&recording, loclib_testkit::audio::wav(8000, 16, 2.0)).unwrap();
    let (id, at) = ("3m4n5o6p7q8r9", "2026-10-03T23:00:00Z");
    let set = json!({
        "id": id, "title": "Friday", "date": "2026-10-03", "recording": { "path": recording },
        "tracks": [{ "title": "Glue", "artist": "Bicep", "origin": "added", "start_seconds": 0 }],
        "created_at": at, "updated_at": at,
    });
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    std::fs::write(env.vault.join("sets.json"), json!({ "sets": [set] }).to_string()).unwrap();
    let (bin, nothing) = (env.outside("bin"), env.outside("empty"));
    for dir in [&bin, &nothing] {
        std::fs::create_dir_all(dir).unwrap();
    }
    let args = env.outside("ffmpeg-args");
    let script = format!(
        "#!/bin/sh\nprintf '%s\\n' \"$@\" >'{}'\nfor last; do :; done\nprintf 'encoded audio' >\"$last\"\n\
         printf 'total_size=13\\nprogress=end\\n'\n",
        args.display()
    );
    std::fs::write(bin.join("ffmpeg"), script).unwrap();
    crate::support::set_mode(&bin.join("ffmpeg"), 0o755);
    // With `typed`, on a terminal it was typed ahead on.
    let run = |path: &std::path::Path, global: &[&str], more: &[&str], typed: Option<&str>| {
        let publish = ["sets", "publish", "Friday", "--to", "atmosphere:recording"];
        let mut command = env.command();
        command.env("PATH", path).args(global).args(publish).args(more);
        // The keyboard stays open until the command's done, as a terminal would.
        let _keyboard = typed.map(|typed| {
            let (mut keyboard, stdin) = crate::support::terminal();
            std::io::Write::write_all(&mut keyboard, typed.as_bytes()).unwrap();
            command.stdin(std::process::Stdio::from(stdin));
            keyboard
        });
        let out = command.output().unwrap();
        (out.status.code().unwrap(), String::from_utf8(out.stdout).unwrap(), String::from_utf8(out.stderr).unwrap())
    };

    let (code, out, err) = run(&bin, &[], &["--dry-run"], None);
    let said = format!("{out}{err}");
    assert_eq!(code, 0, "{said}");
    assert!(said.contains("friday.wav (WAV) would go up encoded by ffmpeg as AAC at 128 kbit/s"), "{said}");
    assert!(said.contains("its timed tracks as 1 chapter(s)"), "{said}");
    let (code, _, err) = run(&bin, &[], &[], None);
    assert_eq!(code, 3, "{err}");
    assert!(err.contains("not confirmed"), "{err}");
    assert!(pds.calls("com.atproto.repo.uploadBlob").is_empty() && !args.exists(), "nothing goes unasked");

    let (code, out, err) = run(&bin, &["--yes"], &[], None);
    assert_eq!(code, 0, "{out}\n{err}");
    let uri = format!("at://{DID}/computer.localnetwork.dj.recording/{id}");
    let ffmpeg: Vec<String> = std::fs::read_to_string(&args).unwrap().lines().map(String::from).collect();
    assert!(
        ffmpeg.windows(2).any(|w| w == ["-b:a", "128k"]) && ffmpeg.windows(2).any(|w| w == ["-movflags", "+faststart"])
    );
    assert!(
        ffmpeg.windows(3).any(|w| w[..2] == ["ffmetadata", "-i"])
            && ffmpeg.windows(2).any(|w| w == ["-map_chapters", "1"])
    );
    let (recorded, cid) = pds.record(DID, "computer.localnetwork.dj.recording", id).unwrap();
    let blob = pds.blob(recorded["audioBlob"]["ref"]["$link"].as_str().unwrap()).unwrap();
    assert_eq!(blob, ("audio/mp4".to_string(), b"encoded audio".to_vec()));
    assert_eq!(recorded["duration"], 2);
    let (set_record, _) = pds.record(DID, "computer.localnetwork.dj.set", id).unwrap();
    assert_eq!(set_record["recording"], json!({ "uri": uri, "cid": cid }));

    // Again, as JSON: the recording there is replaced, and the set's record points at the new one.
    let (code, out, err) = run(&bin, &["--json", "--yes"], &[], None);
    assert_eq!(code, 0, "{out}\n{err}");
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!((&v["outcome"], &v["plan"]["operation"]), (&json!("applied"), &json!("atmosphere.publish.recording")));
    let (_, again) = pds.record(DID, "computer.localnetwork.dj.recording", id).unwrap();
    assert_eq!(v["report"]["record"], json!({ "uri": uri, "cid": again }), "{out}");
    let (set_record, _) = pds.record(DID, "computer.localnetwork.dj.set", id).unwrap();
    assert_eq!(set_record["recording"], json!({ "uri": uri, "cid": again }));
    // Deleting the set names both records it would take off the account.
    let out = env.exits(3, &["sets", "delete", "Friday"]);
    let both = format!("and its records on your Atmosphere account (at://{DID}/{SET}/{id}, {uri})");
    assert!(out.contains(&both), "{out}");

    std::fs::remove_file(&args).unwrap();
    let (code, _, err) = run(&nothing, &["--yes"], &[], None);
    assert_ne!(code, 0);
    assert!(err.contains("ffmpeg, which encodes the recording (WAV)") && err.contains("https://ffmpeg.org"), "{err}");
}

/// Answers yes to every record a plugin writes.
struct Confirming;

impl AskAccess for Confirming {
    fn allow(&self, _: &AccessQuestion) -> Option<bool> {
        None
    }

    fn sign_in(&self, _: &str) {}

    fn write_record(&self, _: &RecordWrite) -> Option<bool> {
        Some(true)
    }
}

/// The atmosphere plugin reads nothing.
struct NoReads;

impl Reads for NoReads {
    fn read(&self, method: &str, _: Value, _: &Ctx<'_>) -> Result<Value, RpcFailure> {
        unreachable!("read {method}")
    }
}

/// The atmosphere plugin as locallibrary hosts it, a set with an MP3 of `frames` frames as its
/// recording (which goes up as it is) in a vault signed in at `pds` with publishing on, and the
/// plan of publishing it to `atmosphere:recording`; with the recording's size.
fn publishing_an_mp3(dir: &std::path::Path, pds: &str, frames: u32) -> (Plugins, Vault, Planned<SetPublish>, u64) {
    let vault = Vault::open_or_init(dir.join("vault")).unwrap();
    sign_in(vault.root(), pds, &PUBLISHING, json!({}));
    locallibrary::testing::flags_answered(vault.root(), &[ATMOSPHERE_PUBLISHING, ATMOSPHERE_RECORDING_UPLOADS]);
    let recording = dir.join("friday.mp3");
    let audio = loclib_testkit::audio::mp3(frames, None);
    std::fs::write(&recording, &audio).unwrap();
    let (id, at) = ("3m4n5o6p7q8r9", "2026-10-03T23:00:00Z");
    let set = json!({
        "id": id, "title": "Friday", "date": "2026-10-03", "recording": { "path": recording },
        "tracks": [{ "title": "Glue", "artist": "Bicep", "origin": "added" }],
        "created_at": at, "updated_at": at,
    });
    std::fs::write(vault.root().join("sets.json"), json!({ "sets": [set] }).to_string()).unwrap();
    let launch = Launch {
        program: assert_cmd::cargo::cargo_bin("locallibrary"),
        args: ["plugin", "serve", "atmosphere"].map(Into::into).to_vec(),
        env_remove: Vec::new(),
    };
    let spec = PluginSpec::built_in(locallibrary_plugin_atmosphere::MANIFEST, launch).unwrap();
    let options = Options { ask: Some(Arc::new(Confirming)), ..Options::default() };
    let plugins = Plugins::new(vec![spec], Arc::new(NoReads), options).unwrap();
    let plan = plugins.publish_plan("atmosphere:recording", "Friday", &[], &vault, &Ctx::silent()).unwrap();
    (plugins, vault, plan, audio.len() as u64)
}

/// The atmosphere destination's recording goes up through the host as the publishing's progress:
/// every byte sent is reported, those the server asked for again included, and nothing is sent
/// before it's applied.
#[test]
fn a_recording_going_to_atmosphere_reports_what_it_sends() {
    let pds = crate::support::account::publishing_server();
    pds.set_account(DID, "dj.example.com");
    let dir = tempfile::tempdir().unwrap();
    let (_plugins, vault, plan, size) = publishing_an_mp3(dir.path(), &pds.url, 2000);
    assert!(pds.calls("com.atproto.repo.uploadBlob").is_empty(), "the dry run sent nothing");
    let sent = AtomicU64::new(0);
    let progress = |e: &Event| {
        if let Event::Bytes { phase: Phase::Upload, bytes } = e {
            sent.fetch_add(*bytes, Ordering::Relaxed);
        }
    };
    let published = plan.apply(Some(&vault), &Ctx::new(&progress, CancelToken::new())).unwrap();
    assert!(published.record.is_some());
    let uploads = pds.calls("com.atproto.repo.uploadBlob");
    assert_eq!(uploads.last().unwrap().body.len() as u64, size);
    assert_eq!(sent.load(Ordering::Relaxed), size * uploads.len() as u64);
}

/// The atmosphere destination's recording doesn't start going up for a session that doesn't allow
/// publishing, or with nobody signed in: it's refused before the plugin runs, saying publishing
/// isn't open yet while it isn't, else to sign in again allowing it, or to sign in, and nothing
/// reaches the server.
#[test]
fn a_recording_going_to_atmosphere_waits_for_a_session_allowing_publishing() {
    use locallibrary::atmosphere::publishing::Availability;
    let pds = crate::support::account::publishing_server();
    pds.set_account(DID, "dj.example.com");
    let dir = tempfile::tempdir().unwrap();
    let (_plugins, vault, plan, _) = publishing_an_mp3(dir.path(), &pds.url, 20);
    sign_in(vault.root(), &pds.url, &["atproto"], json!({}));
    for (answer, said) in [
        (Availability::NotOpen, "publishing isn't open yet"),
        (Availability::Open, "sign in again, allowing publishing"),
    ] {
        locallibrary::testing::publishing_on_this_thread(Some(answer));
        let e = plan.apply(Some(&vault), &Ctx::silent()).unwrap_err();
        assert!(e.to_string().contains(said), "{answer:?}: {e}");
        assert!(!e.to_string().contains("plugin"), "refused before the plugin ran: {e}");
    }
    locallibrary::testing::publishing_on_this_thread(None);
    locallibrary::atmosphere::logout(vault.root()).unwrap();
    let e = plan.apply(Some(&vault), &Ctx::silent()).unwrap_err();
    assert!(e.to_string().contains("not signed in"), "{e}");
    assert!(!e.to_string().contains("plugin"), "refused before the plugin ran: {e}");
    assert!(pds.calls("com.atproto.repo.uploadBlob").is_empty());
}

/// A session that may write the recording's record but not upload audio (a permission set can't
/// include uploads) is refused before the plugin runs too, saying to sign in again allowing
/// publishing, so no recording is encoded only to fail at its upload.
#[test]
fn a_recording_going_to_atmosphere_waits_for_a_session_allowing_uploads() {
    let pds = crate::support::account::publishing_server();
    pds.set_account(DID, "dj.example.com");
    let dir = tempfile::tempdir().unwrap();
    let (_plugins, vault, plan, _) = publishing_an_mp3(dir.path(), &pds.url, 20);
    sign_in(vault.root(), &pds.url, &PUBLISHING[..2], json!({}));
    locallibrary::testing::publishing_on_this_thread(Some(locallibrary::atmosphere::publishing::Availability::Open));
    let e = plan.apply(Some(&vault), &Ctx::silent()).unwrap_err();
    assert!(e.to_string().contains("sign in again, allowing publishing"), "{e}");
    locallibrary::testing::publishing_on_this_thread(None);
    assert!(!e.to_string().contains("plugin"), "refused before the plugin ran: {e}");
    assert!(pds.calls("com.atproto.repo.uploadBlob").is_empty());
}

/// Publishing cancelled while the atmosphere destination's recording is being sent stops sending
/// it, and the set keeps no record.
#[test]
fn a_recording_going_to_atmosphere_stops_once_publishing_is_cancelled() {
    use std::io::{Read, Write};
    use std::time::Duration;
    // More than a connection holds unread, and less than the recording.
    const MOST: u64 = 16 << 20;
    // A data server that answers everything but the upload, where it cancels publishing and reads
    // no more until publishing has stopped; then it reads what's left, up to MOST, and answers how
    // much came.
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let cancel = CancelToken::new();
    let cancelling = cancel.clone();
    let (stopped, publishing_stopped) = std::sync::mpsc::channel::<()>();
    let server = std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let mut head = Vec::new();
            let mut buf = [0; 8192];
            while !head.windows(4).any(|w| w == b"\r\n\r\n") {
                match stream.read(&mut buf) {
                    Ok(n @ 1..) => head.extend_from_slice(&buf[..n]),
                    _ => break,
                }
            }
            if !head.starts_with(b"POST /xrpc/com.atproto.repo.uploadBlob") {
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nDPoP-Nonce: n\r\nContent-Length: 2\r\n\
                      Connection: close\r\n\r\n{}",
                );
                continue;
            }
            cancelling.cancel();
            // Waits only so long, so an upload that goes on is read here, and fails the test, instead
            // of running into its own time limit minutes later.
            let _ = publishing_stopped.recv_timeout(Duration::from_secs(10));
            let mut read = head.len() as u64;
            while read < MOST
                && let Ok(n @ 1..) = stream.read(&mut buf)
            {
                read += n as u64;
            }
            return read;
        }
        unreachable!("it listens until the upload")
    });
    let dir = tempfile::tempdir().unwrap();
    let (_plugins, vault, plan, size) = publishing_an_mp3(dir.path(), &url, 80_000);
    let e = plan.apply(Some(&vault), &Ctx::new(&NoProgress, cancel)).unwrap_err();
    assert_eq!(e.code(), "cancelled", "{e}");
    drop(stopped);
    let read = server.join().unwrap();
    assert!(read < MOST && MOST < size, "{read} of {size} sent");
    assert!(SetBook::load(&vault).unwrap().sets[0].recording_record.is_none());
}

/// The test plugin's `heard` analyzer, chosen for the MusicBrainz roles over the musicbrainz
/// plugin's, which would go online. It answers what the test wrote in the audio file, as JSON.
#[cfg(debug_assertions)]
fn heard_for_musicbrainz(env: &mut Env) {
    let ids = json!({
        "name": "heard",
        "title": "Heard",
        "version": "1",
        "fields": { "recording": "string", "release": "string", "artists": "string[]", "isrc": "string", "credits": "string[]" },
        "roles": { "recording": "recording", "release": "release", "artists": "artists", "isrc": "isrc", "credits": "credits" },
    });
    env.plugins(&[&crate::manifests::adding(&crate::support::echo_plugin(), "/contributes/analyzers", ids)]);
    for role in ["recording", "release", "artists", "isrc", "credits"] {
        env.ok(&["--yes", "plugin", "roles", role, "echo.heard"]);
    }
}

/// `sets publish` first runs the analyzer chosen for the MusicBrainz roles on the tracks it names
/// that have no IDs, keeps what it finds in the set and publishes it as bare UUIDs: a track it
/// fails on is a warning, tracks whose drive isn't plugged in are said once, and `--no-lookup`,
/// `--dry-run` and an unconfirmed `--json` run nothing. The sidecar's `sets.lookup` counts the
/// same, asking only about the tracks still without IDs.
#[cfg(debug_assertions)]
#[test]
fn sets_publish_looks_up_musicbrainz_ids_first() {
    const RECORDING: &str = "8dfae998-efd4-4ebe-a482-1523ff687362";
    let pds = crate::support::account::publishing_server();
    let mut env = Env::new().with_directory(&pds.url);
    heard_for_musicbrainz(&mut env);
    let root = env.demo("USB");
    let tracks = locallibrary::Device::open(&root).unwrap().library().unwrap().tracks;
    env.ok(&["sets", "new", "--title", "Friday", "--date", "2026-10-03"]);
    let insert = |t: &locallibrary::Track| format!("1:{}", t.file_path);
    let (first, second) = (insert(&tracks[1]), insert(&tracks[0]));
    env.ok(&["sets", "edit", "Friday", "--drive", path(&root), "--insert", &first, "--insert", &second]);
    let vault = locallibrary::Vault::open(&env.vault).unwrap();
    let mut book = locallibrary::sets::SetBook::load(&vault).unwrap();
    let gone = locallibrary::sets::SetEntry::added("Gone - Away");
    book.sets[0].tracks.push(locallibrary::sets::SetEntry { file: Some("/Contents/gone.mp3".into()), ..gone });
    book.save(&vault).unwrap();
    let id = env.json(&["sets", "show", "Friday"])["id"].as_str().unwrap().to_string();
    // What the test plugin's `heard` answers: what's in the audio file (and failing, without JSON).
    let credits = locallibrary::model::artist_credits(&tracks[0].artist);
    let artists: Vec<String> = (0..credits.len()).map(|i| format!("e0ddb3c4-0a5c-44d5-9c38-04d9a2e4e8a{i}")).collect();
    let audio = |t: &locallibrary::Track| locallibrary::paths::to_fs(&root, &locallibrary::paths::key(&t.file_path));
    let isrc = locallibrary::model::isrc(&tracks[0].isrc);
    let heard = json!({
        "recording": RECORDING.to_uppercase(), "release": null, "artists": artists, "isrc": isrc, "credits": credits,
    });
    std::fs::write(audio(&tracks[0]), heard.to_string()).unwrap();
    std::fs::write(audio(&tracks[1]), "not json").unwrap();
    let published = || pds.record(DID, "computer.localnetwork.dj.set", &id).unwrap().0["tracks"][1].clone();

    // Nothing is looked up for a set that can't be published: signed out, only shown, or not
    // confirmed (no terminal to ask in, or --json without --yes).
    let r = env.run(&["--yes", "sets", "publish", "Friday"]);
    assert!(r.code != 0 && r.err.contains("account login <handle> --publish"), "{}", r.err);
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    let out = env.ok(&["sets", "publish", "Friday", "--dry-run"]);
    assert!(!out.contains("MusicBrainz"), "{out}");
    env.exits(3, &["sets", "publish", "Friday"]);
    env.exits(3, &["--json", "sets", "publish", "Friday"]);
    env.ok(&["--yes", "sets", "publish", "Friday", "--no-lookup"]);
    assert!(published().get("recordingMbId").is_none(), "{}", published());
    assert!(!env.vault.join("cache/fields/echo").exists(), "nothing analysed");

    let r = env.run(&["--yes", "sets", "publish", "Friday"]);
    assert_eq!(r.code, 0, "{}", r.err);
    assert!(r.out.contains("found MusicBrainz IDs for 1 track\n"), "{}", r.out);
    assert!(r.out.contains("plug in the drive to look up MusicBrainz IDs for 1 track\n"), "{}", r.out);
    assert!(r.err.contains(&tracks[1].file_path), "the track it failed on: {}", r.err);
    let track = published();
    assert_eq!(
        (&track["recordingMbId"], track.get("releaseMbId")),
        (&json!(format!("mbid:{RECORDING}")), None),
        "{track}"
    );
    let paired: Vec<Value> =
        track["artists"].as_array().into_iter().flatten().map(|a| a["artistMbId"].clone()).collect();
    assert_eq!(paired, artists.iter().map(|a| json!(format!("mbid:{a}"))).collect::<Vec<_>>());
    assert_eq!(env.json(&["sets", "show", "Friday"])["tracks"][1]["musicbrainz"]["recording"], RECORDING);
    // With --json, what the lookup did is among the plan's notes.
    let v = env.json(&["--yes", "sets", "publish", "Friday"]);
    assert_eq!(v["plan"]["notes"], json!(["plug in the drive to look up MusicBrainz IDs for 1 track"]), "{v}");

    let mut rpc = Rpc::start(env.command());
    let looked = rpc.call(1, "sets.lookup", json!({ "set": "Friday" }));
    assert_eq!(looked["result"], json!({ "asked": 1, "found": 0, "failed": 1, "unmounted": 1 }), "{looked}");
}

/// What the lookup kept for an audio file stops counting once it's about another ISRC than the
/// set's track has (a library can retag a track without changing its file, and what's kept goes
/// by the file): `sets.lookup` works that track out again, over what it kept, and finds its IDs.
#[cfg(debug_assertions)]
#[test]
fn a_lookup_works_out_again_what_it_kept_for_another_isrc() {
    const RECORDING: &str = "8dfae998-efd4-4ebe-a482-1523ff687362";
    let mut env = Env::new();
    heard_for_musicbrainz(&mut env);
    let root = env.demo("USB");
    let track = locallibrary::Device::open(&root).unwrap().library().unwrap().tracks.remove(0);
    env.ok(&["sets", "new", "--title", "Friday", "--date", "2026-10-03"]);
    env.ok(&["sets", "edit", "Friday", "--drive", path(&root), "--insert", &format!("1:{}", track.file_path)]);
    let isrc = locallibrary::model::isrc(&track.isrc);
    let other = ["GBCFB1700586", "USRC17607839"].into_iter().find(|i| isrc.as_deref() != Some(*i)).unwrap();
    let credits = locallibrary::model::artist_credits(&track.artist);
    let artists: Vec<String> = (0..credits.len()).map(|i| format!("e0ddb3c4-0a5c-44d5-9c38-04d9a2e4e8a{i}")).collect();
    let heard = |isrc: Value| {
        json!({ "recording": RECORDING, "release": null, "artists": artists, "isrc": isrc, "credits": credits })
            .to_string()
    };
    // The same length both times, padded with spaces JSON ignores: with the same modification
    // time too, it's the same file to what's kept.
    let (stale, now) = (heard(json!(other)), heard(json!(isrc)));
    let width = stale.len().max(now.len());
    let audio = locallibrary::paths::to_fs(&root, &locallibrary::paths::key(&track.file_path));
    std::fs::write(&audio, format!("{stale:<width$}")).unwrap();
    let modified = std::fs::metadata(&audio).unwrap().modified().unwrap();

    let mut rpc = Rpc::start(env.command());
    let looked = rpc.call(1, "sets.lookup", json!({ "set": "Friday" }));
    assert_eq!(looked["result"], json!({ "asked": 1, "found": 0, "failed": 0, "unmounted": 0 }), "{looked}");
    std::fs::write(&audio, format!("{now:<width$}")).unwrap();
    std::fs::File::options().write(true).open(&audio).unwrap().set_modified(modified).unwrap();
    let looked = rpc.call(2, "sets.lookup", json!({ "set": "Friday" }));
    assert_eq!(looked["result"], json!({ "asked": 1, "found": 1, "failed": 0, "unmounted": 0 }), "{looked}");
    assert_eq!(env.json(&["sets", "show", "Friday"])["tracks"][0]["musicbrainz"]["recording"], RECORDING);
}

#[test]
fn an_unchanged_record_needs_no_permission_to_leave_as_it_is() {
    let pds = crate::support::account::publishing_server();
    let env = Env::new().with_directory(&pds.url);
    env.ok(&["--yes", "settings", "set", "quantize=off"]);
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    env.ok(&["--yes", "settings", "publish"]);
    // Signed in again, only to say who you are: there's nothing to publish, so nothing to allow.
    sign_in(&env.vault, &pds.url, &["atproto"], json!({}));
    let out = env.ok(&["account"]);
    assert!(out.contains("signed in as the development client"), "{out}");
    let out = env.ok(&["--yes", "settings", "publish"]);
    assert!(out.contains("already published, unchanged"), "{out}");
    // Signing in again for publishing takes the sign-in's browser options.
    for flag in ["--no-browser", "--paste", "--timeout=60"] {
        env.ok(&["settings", "publish", "--dry-run", flag]);
    }
}

/// `playlist publish DRIVE PLAYLIST`: a dry run shows the playlist as it would be shared, its
/// tracks in order; with --yes and `--picks` it goes out as the DJ's Picks.
#[test]
fn playlist_publish_from_the_command_line() {
    let pds = crate::support::account::publishing_server();
    let env = Env::new().with_directory(&pds.url);
    let drive = env.drive("USB");
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    let out = env.ok(&["playlist", "publish", path(&drive), "Set", "--dry-run"]);
    assert!(out.contains("  Name    Set") && out.contains("2 tracks") && out.contains("    1. "), "{out}");
    let v = env.json(&["--yes", "playlist", "publish", path(&drive), "Set", "--picks"]);
    assert_eq!(v["outcome"], "applied", "{v}");
    assert!(pds.record(DID, "computer.localnetwork.dj.picks", "self").is_some());
}

/// `playlist unpublish DRIVE PLAYLIST` and `--picks`: a dry run shows what's published and
/// deletes nothing; with --yes the record goes. It works with publishing off, and for a record the
/// directory doesn't have.
#[test]
fn playlist_unpublish_from_the_command_line() {
    const PLAYLIST: &str = "computer.localnetwork.dj.playlist";
    const PICKS: &str = "computer.localnetwork.dj.picks";
    let pds = crate::support::account::publishing_server();
    let env = Env::new().with_directory(&pds.url);
    let drive = env.drive("USB");
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    let shared = env.json(&["--yes", "playlist", "publish", path(&drive), "Set"]);
    let key = shared["report"]["uri"].as_str().unwrap().rsplit('/').next().unwrap().to_string();
    env.json(&["--yes", "playlist", "publish", path(&drive), "Set", "--picks"]);

    let out = env.ok(&["playlist", "unpublish", path(&drive), "Set", "--dry-run"]);
    assert!(out.contains("Take down this playlist, published as @dj.example.com"), "{out}");
    assert!(out.contains("  Name    Set") && out.contains("2 tracks"), "{out}");
    let out = env.ok(&["playlist", "unpublish", "--picks", "--dry-run"]);
    assert!(out.contains("Take down your Picks, published as @dj.example.com"), "{out}");
    assert!(pds.calls(DELETE).is_empty(), "a dry run deletes nothing");
    assert!(pds.record(DID, PLAYLIST, &key).is_some() && pds.record(DID, PICKS, "self").is_some());

    // Another account's, with the same key.
    let theirs = format!("at://did:plc:someoneelse/{PLAYLIST}/{key}");
    let err = env.fails(1, &["--yes", "playlist", "unpublish", &theirs]);
    assert!(err.contains("is on did:plc:someoneelse, and @dj.example.com"), "{err}");
    assert!(pds.calls(DELETE).is_empty() && pds.record(DID, PLAYLIST, &key).is_some());

    let v = env.json(&["--yes", "playlist", "unpublish", path(&drive), "Set"]);
    assert_eq!((&v["outcome"], &v["report"]["deleted"]), (&json!("applied"), &json!(true)), "{v}");
    assert!(pds.record(DID, PLAYLIST, &key).is_none());
    // Gone already: the directory has none, and the data server didn't say it had one.
    let out = env.ok(&["--yes", "playlist", "unpublish", path(&drive), "Set"]);
    assert!(out.contains("Take down this playlist as @dj.example.com"), "{out}");
    assert!(out.contains("Local Network's directory doesn't have it, so this asks your data server"), "{out}");
    assert!(out.contains("your data server didn't say it had this playlist; nothing's published there now"), "{out}");
    let v = env.json(&["--yes", "playlist", "unpublish", "--picks"]);
    assert_eq!(v["outcome"], "applied", "{v}");
    assert!(pds.record(DID, PICKS, "self").is_none());

    // Publishing turned off since, and the directory hasn't read it: it comes down all the same.
    pds.put_unindexed(DID, PICKS, "self", json!({ "$type": PICKS }));
    pds.set_flags(&[], &[]);
    env.ok(&["account", "flags", "--refresh"]);
    let out = env.ok(&["--yes", "playlist", "unpublish", "--picks"]);
    assert!(out.contains("took down your Picks"), "{out}");
    assert!(pds.record(DID, PICKS, "self").is_none());
}

/// `playlist unpublish` signed out says how to sign in, and stops there; from a session that may
/// not delete it says taking it down signs in again, which only a terminal can; with the directory
/// out of reach it says so, and asks the data server once confirmed.
#[test]
fn playlist_unpublish_says_what_stands_in_its_way() {
    let pds = crate::support::account::publishing_server();
    let env = Env::new().with_directory(&pds.url);
    let out = env.ok(&["playlist", "unpublish", "--picks", "--dry-run"]);
    assert!(out.contains("Take down your Picks"), "{out}");
    assert!(out.contains("not signed in: `locallibrary account login <handle> --publish` signs in"), "{out}");
    let err = env.fails(1, &["--yes", "playlist", "unpublish", "--picks"]);
    assert!(err.contains("not signed in to an Atmosphere account"), "{err}");

    sign_in(&env.vault, &pds.url, &["atproto"], json!({}));
    let out = env.ok(&["playlist", "unpublish", "--picks", "--dry-run"]);
    assert!(out.contains("this session can't take it down yet: taking it down signs in again"), "{out}");
    let unpublished = ["playlist", "unpublish", "--picks", "--dry-run"];
    let r = env.command().env("LOCALLIBRARY_PERMISSION_SET", "unpublished").args(unpublished).output().unwrap();
    let out = String::from_utf8(r.stdout).unwrap();
    assert!(out.contains("publishing isn't open yet") && !out.contains("take it down yet"), "{out}");
    let err = env.fails(1, &["--yes", "playlist", "unpublish", "--picks"]);
    let again = "session doesn't allow publishing yet: sign in again with `locallibrary account login --publish`";
    assert!(err.contains(again), "{err}");
    // Before Local Network publishes the permission, it says so, in words that fit taking down too.
    let args = ["--yes", "playlist", "unpublish", "--picks"];
    let r = env.command().env("LOCALLIBRARY_PERMISSION_SET", "unpublished").args(args).output().unwrap();
    let err = String::from_utf8_lossy(&r.stderr);
    assert!(err.contains("publishing isn't open yet") && err.ends_with("`--dry-run` shows the plan\n"), "{err}");
    assert!(!err.contains("would be published"), "{err}");

    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    let out = env.with_directory("http://127.0.0.1:9").exits(3, &["playlist", "unpublish", "--picks"]);
    assert!(out.contains("Local Network's directory couldn't be asked (couldn't reach"), "{out}");
    assert!(pds.calls(DELETE).is_empty(), "not confirmed: nothing taken down");
}

/// In a terminal, from a session that may not delete, taking it down asks to sign in again first:
/// said no, it stops there as declined.
#[cfg(unix)]
#[test]
fn declining_to_sign_in_again_takes_nothing_down() {
    let pds = crate::support::account::publishing_server();
    let env = Env::new().with_directory(&pds.url);
    sign_in(&env.vault, &pds.url, &["atproto"], json!({}));
    let r = env.typed_ahead(&["playlist", "unpublish", "--picks"], "n\n");
    let said = format!("exited {}\n{}\n{}", r.code, r.out, r.err);
    assert_eq!(r.code, 3, "{said}");
    assert!(r.err.contains("? Sign in again to allow publishing? [y/N] "), "{said}");
    assert!(pds.calls(DELETE).is_empty(), "{said}");
}

/// Deleting a set takes its records off the account with the directory out of reach too: it says
/// it couldn't look them up, and asks.
#[test]
fn a_set_is_deleted_when_the_directory_cant_be_asked() {
    let pds = crate::support::account::publishing_server();
    let env = Env::new().with_directory(&pds.url);
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    env.ok(&["--yes", "sets", "new", "--title", "Friday", "--date", "2026-10-03"]);
    env.ok(&["--yes", "sets", "publish", "Friday"]);
    let id = env.json(&["sets", "show", "Friday"])["id"].as_str().unwrap().to_string();
    assert!(pds.record(DID, SET, &id).is_some());

    let env = env.with_directory("http://127.0.0.1:9");
    let out = env.exits(3, &["sets", "delete", "Friday"]);
    assert!(out.contains("any records of it on your Atmosphere account, not looked up (couldn't reach"), "{out}");
    assert!(pds.record(DID, SET, &id).is_some(), "not confirmed: still there");
    env.ok(&["--yes", "sets", "delete", "Friday"]);
    assert!(pds.record(DID, SET, &id).is_none());
    assert_eq!(env.json(&["sets"])["result"].as_array().map(Vec::len), Some(0));
}

#[test]
fn rpc_publish_methods() {
    let pds = crate::support::account::publishing_server();
    let env = Env::new().with_directory(&pds.url);
    env.ok(&["--yes", "settings", "set", "quantize=off"]);
    sign_in(&env.vault, &pds.url, &["atproto"], json!({}));
    let mut rpc = Rpc::start(env.command());
    let version = rpc.call(1, "version", Value::Null);
    let methods = version["result"]["methods"].as_array().unwrap();
    for m in [
        "settings.publish.plan",
        "settings.publish.apply",
        "settings.import_published.plan",
        "settings.import_published.apply",
        "profile.publish.plan",
        "profile.publish.apply",
        "sets.lookup",
        "sets.publish.plan",
        "sets.publish.apply",
        "playlist.unpublish.plan",
        "playlist.unpublish.apply",
    ] {
        assert!(methods.contains(&Value::from(m)), "{m}");
    }
    let plan = &rpc.call(2, "settings.publish.plan", Value::Null)["result"];
    assert_eq!(plan["missing_scope"], format!("repo:{SETTINGS}?action=create&action=update"));
    assert_eq!(plan["record"]["player"]["quantize"], "off");
    assert_eq!(rpc.call(3, "settings.publish.apply", Value::Null)["error"]["data"]["kind"], "account");
    // No sets yet.
    assert_eq!(rpc.call(4, "sets.publish.plan", json!({ "set": "last" }))["error"]["data"]["kind"], "not_found");
    // Nothing published yet.
    assert_eq!(rpc.call(5, "settings.import_published.plan", Value::Null)["error"]["data"]["kind"], "not_found");
}

#[test]
fn a_publish_plan_is_applied_by_its_id_and_only_over_what_it_read() {
    let pds = crate::support::account::publishing_server();
    let env = Env::new().with_directory(&pds.url);
    env.ok(&["--yes", "settings", "set", "quantize=off"]);
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    let mut s = Rpc::start(env.command());
    let plan = s.call(1, "settings.publish.plan", json!({}))["result"].clone();
    assert_eq!(
        (&plan["operation"], &plan["noop"], &plan["destructive"]),
        (&json!("settings.publish"), &json!(false), &json!(false))
    );
    assert!(plan["summary"][0].as_str().unwrap().contains("publish your My Settings as @dj.example.com"), "{plan}");
    let id = plan["plan_id"].clone();
    let done = s.call(2, "settings.publish.apply", json!({ "plan_id": id }));
    assert_eq!(done["result"]["written"], true, "{done}");
    assert_eq!(pds.record(DID, SETTINGS, "self").unwrap().0["player"]["quantize"], "off");
    let again = s.call(3, "settings.publish.apply", json!({ "plan_id": id }));
    assert_eq!(again["error"]["data"]["kind"], "stale_plan", "{again}");

    // Published from another computer after the plan read it: refused, and nothing is replaced.
    env.ok(&["--yes", "settings", "set", "quantize=on"]);
    let plan = s.call(4, "settings.publish.plan", json!({}))["result"].clone();
    assert_eq!(plan["destructive"], true, "it replaces what's published: {plan}");
    let theirs = json!({ "$type": SETTINGS, "updatedAt": "2026-10-05T00:00:00.000Z" });
    pds.put(DID, SETTINGS, "self", theirs.clone());
    let refused = s.call(5, "settings.publish.apply", json!({ "plan_id": plan["plan_id"] }));
    assert_eq!(refused["error"]["data"]["kind"], "stale_plan", "{refused}");
    assert_eq!(pds.record(DID, SETTINGS, "self").unwrap().0, theirs);

    // The settings profile changed since: refused before anything is sent.
    let plan = s.call(6, "settings.publish.plan", json!({}))["result"].clone();
    env.ok(&["--yes", "settings", "set", "quantize=off"]);
    let writes = pds.calls("com.atproto.repo.putRecord").len();
    let refused = s.call(7, "settings.publish.apply", json!({ "plan_id": plan["plan_id"] }));
    assert_eq!(refused["error"]["data"]["kind"], "stale_plan", "{refused}");
    assert_eq!(pds.calls("com.atproto.repo.putRecord").len(), writes);

    // Importing applies what it showed, and not over a profile changed since.
    let import = s.call(8, "settings.import_published.plan", json!({}))["result"].clone();
    assert_eq!(import["operation"], "settings.import_published", "{import}");
    env.ok(&["--yes", "settings", "set", "jog_mode=cdj"]);
    let refused = s.call(9, "settings.import_published.apply", json!({ "plan_id": import["plan_id"] }));
    assert_eq!(refused["error"]["data"]["kind"], "stale_plan", "{refused}");
    // Theirs has no values: adding them changes nothing, replacing the base with them empties it.
    let import = s.call(10, "settings.import_published.plan", json!({}))["result"].clone();
    assert_eq!(import["noop"], true, "{import}");
    let import = s.call(11, "settings.import_published.plan", json!({ "replace": true }))["result"].clone();
    let done = s.call(12, "settings.import_published.apply", json!({ "plan_id": import["plan_id"] }));
    assert!(done["result"]["base"].as_object().is_some_and(|b| b.is_empty()), "theirs has no values: {done}");
}

#[test]
fn settings_are_shown_against_what_was_published_and_imported_elsewhere() {
    let pds = crate::support::account::publishing_server();
    let env = Env::ascii().with_directory(&pds.url);
    env.ok(&["--yes", "settings", "set", "quantize=off", "waveform_color=rgb", "crossfader_curve=slow-cut"]);
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    // --json doesn't ask: without --yes, it's not confirmed.
    env.exits(3, &["--json", "settings", "publish"]);

    // Published from another app: no date, a value of its own, and one locallibrary doesn't know.
    let player = json!({ "quantize": "on", "madeUp": "x" });
    pds.put(DID, SETTINGS, "self", json!({ "$type": SETTINGS, "player": player }));
    let out = env.ok(&["settings", "publish", "--dry-run"]);
    assert!(out.contains(&format!("at://{DID}/{SETTINGS}/self - replaces what's published there")), "{out}");
    for line in [
        "  Player\n    Quantize                           Off (was On)\n",
        "    made_up                            no longer published (was x)\n",
        "  Display\n    Waveform Color                     RGB (new)\n",
        "  Mixer\n    Crossfader Curve                   Slow Cut (new)\n",
    ] {
        assert!(out.contains(line), "{line:?} in\n{out}");
    }
    env.ok(&["--yes", "settings", "publish"]);

    // Another computer imports them: first adding to its profile, then replacing its base.
    let other = Env::ascii().with_directory(&pds.url);
    other.ok(&["--yes", "settings", "set", "jog_mode=cdj"]);
    let from = ["settings", "import", "--from-handle", DID];
    let out = other.ok(&[&from[..], &["--dry-run"]].concat());
    assert!(out.starts_with(&format!("My Settings published by {DID} (")), "{out}");
    assert!(out.contains("    Quantize                           (not set) -> Off\n"), "{out}");
    assert!(out.contains("Importing adds these to your settings profile's base (--replace replaces it)"), "{out}");
    let out = other.ok(&[&from[..], &["--replace", "--dry-run"]].concat());
    assert!(out.contains("    Jog Mode                           CDJ -> (not set)\n"), "{out}");
    assert!(out.contains("Importing replaces your settings profile's base; per-drive overrides stay."), "{out}");
    let out = other.ok(&[&["--yes"], &from[..], &["--replace"]].concat());
    assert!(out.contains(&format!("imported 3 settings from {DID}")), "{out}");
    let out = other.ok(&[&["--yes"], &from[..]].concat());
    assert!(out.contains("  the same as your settings profile\n"), "{out}");
}

#[test]
fn a_profile_is_shown_against_what_was_published() {
    let pds = crate::support::account::publishing_server();
    let env = Env::ascii().with_directory(&pds.url);
    let club = env.club("Club");
    play(&club, "HISTORY 001", &[1, 2, 3, 4, 5, 6]);
    play(&club, "HISTORY 002", &[9, 10, 1, 2, 12, 7]);
    let d = path(&club);
    let out = env.ok(&["profile", "publish", d, "--dry-run"]);
    assert!(out.starts_with("Your profile, as it would be published\n"), "{out}");
    assert!(out.contains("  Genres            "), "{out}");
    assert!(!out.contains("  Tempo ") && !out.contains("  Headline "), "what was played isn't published: {out}");
    assert!(out.contains("  rounded numbers - `locallibrary profile sections` shows what each section reveals"));

    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    env.ok(&["--yes", "profile", "publish", d]);
    env.ok(&["profile", "exclude", "genres"]);
    env.ok(&["profile", "include", "artists"]);
    let out = env.ok(&["profile", "publish", d, "--dry-run"]);
    assert!(out.contains("  Genres            no longer published\n"), "{out}");
    assert!(out.lines().any(|l| l.starts_with("  Artists           ") && l.ends_with(" (new)")), "{out}");
}

#[test]
fn a_set_is_shown_against_what_was_published() {
    let pds = crate::support::account::publishing_server();
    let env = Env::ascii().with_directory(&pds.url);
    let club = env.club("Club");
    env.ok(&["sets", "new", "--title", "Friday", "--date", "2026-10-03", "--venue", "Warehouse"]);
    env.ok(&[
        "sets",
        "edit",
        "Friday",
        "--insert",
        "1:Deluxe Cynic",
        "--with",
        "Sam=did:plc:abc",
        "--drive",
        path(&club),
    ]);
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    let out = env.ok(&["--yes", "sets", "publish", "Friday"]);
    assert!(out.contains("  With    Sam (did:plc:abc)\n"), "{out}");
    assert!(out.contains("    1. [a]pendics.shuffle - Deluxe Cynic  128.00 BPM - 5A\n"), "{out}");

    env.ok(&["sets", "edit", "Friday", "--venue", "", "--insert", "2:Someone - Dubplate"]);
    let out = env.ok(&["sets", "publish", "Friday", "--dry-run"]);
    assert!(out.contains("  Venue   no longer published\n"), "{out}");
    assert!(out.contains("  2 tracks (changed)\n"), "{out}");
}

/// Every step of signing in, publishing and unpublishing that doesn't need a real account, one
/// after another as a DJ would take them: the session is written in place of `account login`'s
/// browser round trip, and the pretend server stands in for the account's PDS, Local Network's
/// directory and its website.
#[test]
fn sign_in_publish_and_unpublish_end_to_end() {
    let pds = crate::support::account::publishing_server();
    pds.set_account(DID, "dj.example.com");
    let env = Env::from_template().with_directory(&pds.url);
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));

    let out = env.ok(&["account", "status", "--check"]);
    assert!(out.contains(&format!("{} answered for this session", pds.url)), "{out}");
    let out = env.ok(&["account"]);
    assert!(out.contains("can publish your My Settings, profile, sets and their recordings;"), "{out}");

    env.ok(&["--yes", "settings", "set", "quantize=off"]);
    env.ok(&["--yes", "settings", "publish"]);
    assert_eq!(pds.record(DID, SETTINGS, "self").unwrap().0["player"]["quantize"], "off");
    env.ok(&["--yes", "profile", "publish", "A", "--no-analysis"]);
    assert!(pds.record(DID, "computer.localnetwork.dj.profile", "self").is_some());
    env.ok(&["--yes", "sets", "new", "--from", "HISTORY 001", "--title", "Friday", "--date", "2026-10-03"]);
    env.ok(&["--yes", "sets", "publish", "Friday"]);
    let id = env.json(&["sets", "show", "Friday"])["id"].as_str().unwrap().to_string();
    let uri = format!("at://{DID}/{SET}/{id}");
    assert!(pds.record(DID, SET, &id).is_some());

    // Another computer, signed out, imports the My Settings published.
    let other = Env::new().with_directory(&pds.url);
    let out = other.ok(&["--yes", "settings", "import", "--from-handle", DID]);
    assert!(out.contains(&format!("imported 1 setting from {DID}")), "{out}");

    // Deleting the set says it takes the record off the account, and does.
    let out = env.exits(3, &["sets", "delete", "Friday"]);
    assert!(out.contains(&format!("and its record on your Atmosphere account ({uri})")), "{out}");
    assert!(pds.record(DID, SET, &id).is_some(), "not confirmed: still there");
    let out = env.ok(&["--yes", "sets", "delete", "Friday"]);
    assert!(out.contains("deleted"), "{out}");
    assert!(pds.record(DID, SET, &id).is_none() && pds.indexed(DID, SET, &id).is_none());
    assert_eq!(pds.calls(DELETE).len(), 4, "its record and its recording's, each told to use the server's nonce once");
    assert_eq!(env.json(&["sets"])["result"].as_array().map(Vec::len), Some(0));
    // The rest stays.
    assert!(pds.record(DID, SETTINGS, "self").is_some());

    let out = env.ok(&["account", "logout"]);
    assert!(out.starts_with("✓ Signed out of @dj.example.com\n"), "{out}");
    assert!(env.ok(&["account"]).contains("`locallibrary account login dj.example.com` signs in"));
    assert_eq!(env.run(&["account", "status", "--check"]).code, 1);
}

/// `profile unpublish` and `settings unpublish`: a dry run shows what's published and deletes
/// nothing; with --yes the record goes, with publishing off too.
#[test]
fn profile_and_settings_unpublish_from_the_command_line() {
    const PROFILE: &str = "computer.localnetwork.dj.profile";
    let pds = crate::support::account::publishing_server();
    let env = Env::ascii().with_directory(&pds.url);
    let club = env.club("Club");
    play(&club, "HISTORY 001", &[1, 2, 3, 4, 5, 6]);
    play(&club, "HISTORY 002", &[9, 10, 1, 2, 12, 7]);
    env.ok(&["--yes", "settings", "set", "quantize=off"]);
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    env.ok(&["--yes", "profile", "publish", path(&club)]);
    env.ok(&["--yes", "settings", "publish"]);

    let out = env.ok(&["profile", "unpublish", "--dry-run"]);
    assert!(out.starts_with("Take down your profile, published as @dj.example.com\n"), "{out}");
    assert!(out.contains("  Genres            "), "{out}");
    let out = env.ok(&["settings", "unpublish", "--dry-run"]);
    assert!(out.starts_with("Take down your My Settings, published as @dj.example.com\n"), "{out}");
    assert!(out.contains("  Player\n    Quantize                           Off\n"), "{out}");
    assert!(pds.calls(DELETE).is_empty(), "a dry run deletes nothing");

    // Publishing turned off since: what's public still comes down.
    pds.set_flags(&[], &[]);
    env.ok(&["account", "flags", "--refresh"]);
    let v = env.json(&["--yes", "profile", "unpublish"]);
    assert_eq!((&v["outcome"], &v["report"]["deleted"]), (&json!("applied"), &json!(true)), "{v}");
    assert!(pds.record(DID, PROFILE, "self").is_none());
    let out = env.ok(&["--yes", "settings", "unpublish"]);
    assert!(out.contains("took down your My Settings"), "{out}");
    assert!(pds.record(DID, SETTINGS, "self").is_none());
}

/// The sidecar takes them down as the commands do: a plan applied by its id, or planned and
/// applied in one go.
#[test]
fn rpc_unpublish_methods() {
    const PROFILE: &str = "computer.localnetwork.dj.profile";
    let pds = crate::support::account::publishing_server();
    let env = Env::new().with_directory(&pds.url);
    sign_in(&env.vault, &pds.url, &PUBLISHING, json!({}));
    pds.put(DID, SETTINGS, "self", json!({ "$type": SETTINGS }));
    pds.put(DID, PROFILE, "self", json!({ "$type": PROFILE }));
    let mut s = Rpc::start(env.command());
    let plan = s.call(1, "settings.unpublish.plan", json!({}))["result"].clone();
    assert_eq!((&plan["operation"], &plan["destructive"]), (&json!("settings.unpublish"), &json!(true)), "{plan}");
    let summary = plan["summary"][0].as_str().unwrap();
    assert!(summary.starts_with("take down your My Settings, published as @dj.example.com"), "{plan}");
    let done = s.call(2, "settings.unpublish.apply", json!({ "plan_id": plan["plan_id"] }));
    assert_eq!(done["result"]["deleted"], true, "{done}");
    assert!(pds.record(DID, SETTINGS, "self").is_none());
    let done = s.call(3, "profile.unpublish.apply", json!({}));
    assert_eq!(done["result"]["deleted"], true, "{done}");
    assert!(pds.record(DID, PROFILE, "self").is_none());
    let plan = s.call(4, "profile.unpublish.plan", json!({}))["result"].clone();
    assert_eq!(plan["current"], Value::Null, "gone: {plan}");
    // The player's keys, which then stay off the account.
    let keybinds = locallibrary::atmosphere::lexicon::KEYBINDS;
    pds.put(DID, keybinds, "self", json!({ "$type": keybinds, "bindings": [] }));
    let done = s.call(5, "keys.unpublish.apply", json!({}));
    assert_eq!(done["result"]["deleted"], true, "{done}");
    assert!(pds.record(DID, keybinds, "self").is_none());
    assert!(locallibrary::keybinds::kept_off(&env.vault));
}
