//! The plugin host, running the test plugin (`src/bin/test-plugin`: loclib-plugin's echo
//! example, and what these tests need besides) as a child process, on a fixture drive.

mod accesses;
mod accounts;
mod analysis;
#[cfg(feature = "account")]
mod atmosphere;
mod bench;
mod blobs;
mod callbacks;
mod checks;
mod choose;
mod destinations;
mod ensure;
mod events;
mod exports;
mod fields;
mod hooks;
mod imports;
mod jobs;
mod key_accounts;
mod net;
mod panels;
mod plans;
mod printable;
mod props;
mod providers;
mod restoring;
mod roles;
mod services;
mod shared_accounts;
mod sources;
#[cfg(feature = "account")]
mod travels;

use std::cell::Cell;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use locallibrary::Track;
use locallibrary::api::RpcFailure;
use locallibrary::api::{self, LibraryCache};
use locallibrary::model::TrackRef;
use locallibrary::plugin::{Cli, CommandOutput, Launch, Options, PluginSpec, Plugins, Reads};
use locallibrary::progress::Ctx;
use locallibrary::vault::Vault;
use locallibrary::{Error, Result};
use loclib_model::test_util::track;
use loclib_plugin::{Context, HelloReply, Incoming, Manifest, PROTOCOL_VERSION, Peer, RpcError, View, method};
use serde_json::{Value, json};

use crate::common;
use crate::manifests::{self, ECHO, echo, set, text};

/// The test plugin, as cargo builds it with the tests. Its path is looked up when the test runs,
/// not built in, so it holds when nextest runs the tests from an archive somewhere else.
fn program() -> PathBuf {
    std::env::var_os("CARGO_BIN_EXE_test-plugin")
        .expect("cargo (1.94 and up) and nextest set it for integration tests")
        .into()
}

/// The test plugin with `args`, serving `manifest` (the echo plugin's unless it's another,
/// written to `dir` for it to read).
fn spec(dir: &Path, manifest: &str, args: &[&str]) -> PluginSpec {
    let mut args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    if manifest != ECHO {
        static WRITTEN: AtomicUsize = AtomicUsize::new(0);
        let file = dir.join(format!("manifest-{}.json", WRITTEN.fetch_add(1, Ordering::Relaxed)));
        std::fs::write(&file, manifest).unwrap();
        args.extend(["--manifest".into(), file.display().to_string()]);
    }
    PluginSpec::built_in(
        manifest,
        Launch { program: program(), args: args.into_iter().map(Into::into).collect(), env_remove: Vec::new() },
    )
    .unwrap()
}

/// The echo manifest, with `capabilities` besides its own.
fn with_capabilities(capabilities: &[&str]) -> String {
    text(&manifests::also_asking(echo(), capabilities))
}

/// The echo manifest with the id `id`.
fn echo_as(id: &str) -> Value {
    set(echo(), "/id", json!(id))
}

/// What the app reads for the plugins here: tracks from the drive, a failure for
/// `track.matches`, a wait for `track.show` until the test says, a panic for `playlists.tree`,
/// where the drive is for `drive.info`, and for any other read what the host asked (the method,
/// and the params as it passed them on).
struct TestReads {
    volumes: PathBuf,
    vault: PathBuf,
    entered: Mutex<Sender<()>>,
    release: Mutex<Receiver<()>>,
}

impl TestReads {
    /// Drive lookups on this (the callback's) thread see the test's drives and vault.
    fn isolate(&self) {
        locallibrary::testing::volumes_on_this_thread(Some(vec![self.volumes.clone()]));
        locallibrary::testing::vault_root_on_this_thread(Some(self.vault.clone()));
    }
}

impl Reads for TestReads {
    fn read(&self, method: &str, params: Value, _: &Ctx<'_>) -> Result<Value, RpcFailure> {
        self.isolate();
        match method {
            "tracks.query" => {
                let req = serde_json::from_value(params).unwrap();
                Ok(serde_json::to_value(api::tracks_query_cached(LibraryCache::none(), &req)?).unwrap())
            }
            "tracks.get" => {
                let req = serde_json::from_value(params).unwrap();
                Ok(serde_json::to_value(api::tracks_get(LibraryCache::none(), &req)?).unwrap())
            }
            "track.matches" => {
                let path = self.volumes.join("USB/PIONEER/rekordbox/export.pdb");
                let e = Error::Io { path, source: std::io::Error::other("unreadable") };
                Err(e.action(locallibrary::error::Action::elevate("Run it as an administrator")).into())
            }
            "track.show" => {
                self.entered.lock().unwrap().send(()).unwrap();
                // A call let through that the test meant to be refused fails, rather than waits.
                match self.release.lock().unwrap().recv_timeout(Duration::from_secs(5)) {
                    Ok(()) => Ok(json!("shown")),
                    Err(_) => Err(Error::Invalid("never let through".into()).into()),
                }
            }
            "playlists.tree" => panic!("a read that panics"),
            // Where the drive is, as `drive.info` and others say it.
            "drive.info" => {
                Ok(json!({ "root": params["drive"], "name": "USB", "drives": [{ "root": "/x", "id": 1 }] }))
            }
            // Where things are on this computer, as these reads say it.
            "vault.copies" => Ok(json!([{ "path": "/nas/copy", "from": "/vault", "name": "nas", "bytes": 1 }])),
            "vault.info" => {
                Ok(json!({ "copy_of": { "path": "/a", "from": "/b", "name": "n" }, "x": { "path": "kept" } }))
            }
            "sets.get" => Ok(set_of_a_mix()),
            "collection.diff" => {
                let at = |file: &str| TrackRef::from(&track(1, "A", "C", file));
                Ok(
                    json!({ "uncertain": [at("/srv/music/c.mp3")], "diff": { "added_tracks": [at("/Contents/a.mp3")] } }),
                )
            }
            "collection.info" => Ok(json!({ "path": "/Pioneer/master.db", "bytes": 1 })),
            "mix.reports.get" => Ok(mix_report()),
            "fleet.status" => {
                let usb = self.volumes.join("USB");
                Ok(json!({
                    "offline": [{ "last_mount": "/Volumes/Old", "name": "Old" }],
                    "duplicates": [{ "roots": [usb], "original": usb }],
                    "warnings": [format!("{}: unreadable", usb.join("PIONEER").display())],
                }))
            }
            _ => Ok(json!({ "method": method, "params": params })),
        }
    }

    fn drive(&self, spec: &str) -> Result<PathBuf> {
        self.isolate();
        Ok(api::resolve_known_drive(spec)?.root().to_path_buf())
    }
}

/// A kept mix's report as `mix.reports.get` answers it: a play from a drive, and one from
/// rekordbox's collection with its files outside the home folder, as are an alternate's and those
/// of tracks it couldn't listen to. Made of the real types, so its shape is the app's.
pub(crate) fn mix_report() -> Value {
    use locallibrary::mix::index::{IndexReport, TrackFailure};
    use locallibrary::mix::{Alternate, MixSource};
    let at_home = Track {
        analyze_path: "/srv/rekordbox/share/c/ANLZ0000.DAT".into(),
        artwork_path: Some("/srv/rekordbox/share/c.jpg".into()),
        ..track(3, "A", "C", "/srv/music/c.mp3")
    };
    let alternate = |name: &str, file_path: &str| Alternate {
        track_id: 9,
        name: name.into(),
        file_path: file_path.into(),
        same_audio: false,
    };
    let error = "could not parse /srv/music/f.mp3: no audio track".to_string();
    let library = IndexReport {
        missing: vec![TrackRef::from(&track(5, "A", "E", "/srv/music/e.mp3"))],
        failed: vec![TrackFailure { track: TrackRef::from(&track(6, "A", "F", "/srv/music/f.mp3")), error }],
        ..IndexReport::default()
    };
    json!({
        "mix": { "path": "/rec.wav", "cover": { "kind": "file", "path": "/rec.jpg" }, "title": "Friday" },
        "audio": "/rec.wav",
        "sources": [MixSource::drive("USB", None), MixSource::collection()],
        "plays": [
            {
                "track": { "artist": "A", "title": "B", "file_path": "/Contents/a.mp3" },
                "source": 0,
                "alternates": [alternate("B2", "/Contents/b.mp3")],
            },
            { "track": at_home, "source": 1, "alternates": [alternate("D", "/srv/music/d.mp3")] },
        ],
        "library": library,
    })
}

/// A set made from a mix with a track from the drive and one from rekordbox's collection, its file
/// outside the home folder, as `sets.get` answers it.
fn set_of_a_mix() -> Value {
    use locallibrary::sets::{EntryOrigin, SetEntry};
    let entry =
        |title: &str, file: &str| SetEntry::from_track(&track(1, "A", title, file), EntryOrigin::Recording, None);
    json!({
        "recording": { "path": "/rec.wav", "report": "r" },
        "entries": [{ "path": "/Contents/a" }],
        "tracks": [entry("B", "/Contents/a.mp3"), entry("C", "/srv/music/c.mp3")],
    })
}

thread_local! {
    /// The plugins the library takes for the app's on this thread (see `locallibrary::plugin::set_hosted`).
    static HOSTED: Cell<Option<&'static Plugins>> = const { Cell::new(None) };
}

/// A fixture whose plugins are the app's host on this thread, as a refresh and an edit plan find them.
struct Hosted {
    _dir: tempfile::TempDir,
    vault: Vault,
    drive: PathBuf,
    plugins: &'static Plugins,
}

impl Hosted {
    /// `f`'s plugins, hosted. The host lives as long as the test process does (a plan holds it),
    /// its plugins stopped when the test ends.
    fn new(f: Fixture) -> Hosted {
        let Fixture { _dir, vault, drive, plugins, .. } = f;
        let plugins: &'static Plugins = Box::leak(Box::new(plugins));
        locallibrary::plugin::set_hosted(|| HOSTED.with(Cell::get));
        HOSTED.with(|h| h.set(Some(plugins)));
        Hosted { _dir, vault, drive, plugins }
    }
}

impl Drop for Hosted {
    fn drop(&mut self) {
        HOSTED.with(|h| h.set(None));
        self.plugins.shutdown();
    }
}

/// A vault, a fixture drive (`USB`, adopted) and the plugins `specs` makes.
struct Fixture {
    _dir: tempfile::TempDir,
    vault: Vault,
    drive: PathBuf,
    plugins: Plugins,
    /// What the plugins logged, with their ids.
    logs: Arc<Mutex<Vec<(String, String)>>>,
    /// A `track.show` callback has started.
    entered: Mutex<Receiver<()>>,
    /// Lets a `track.show` callback finish.
    release: Sender<()>,
}

impl Fixture {
    fn new(specs: impl FnOnce(&Path) -> Vec<PluginSpec>, options: Options) -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let vault_root = dir.path().join("vault");
        let vault = Vault::open_or_init(&vault_root).unwrap();
        // Every flag off, as just said: an export's flag check asks no website.
        locallibrary::testing::flags_answered(&vault_root, &[]);
        let volumes = common::isolate(dir.path(), Some(&vault_root));
        let drive = common::demo_drive(&volumes, "USB");
        common::adopt(Some(&vault), &drive, "USB");
        let ((entered_tx, entered), (release, release_rx)) = (mpsc::channel(), mpsc::channel());
        let reads =
            TestReads { volumes, vault: vault_root, entered: Mutex::new(entered_tx), release: Mutex::new(release_rx) };
        let logs = Arc::new(Mutex::new(Vec::new()));
        let logged = logs.clone();
        let log: locallibrary::plugin::Log =
            Arc::new(move |id, line| logged.lock().unwrap().push((id.into(), line.into())));
        let plugins = Plugins::new(specs(dir.path()), Arc::new(reads), Options { log, ..options }).unwrap();
        Fixture { _dir: dir, vault, drive, plugins, logs, entered: Mutex::new(entered), release }
    }

    /// The echo plugin, as the test plugin.
    fn echo() -> Fixture {
        Fixture::new(|dir| vec![spec(dir, ECHO, &[])], Options::default())
    }

    /// The echo plugin, its exporter declaring the test plugin's own options: `outside`, a file
    /// it says it writes in place of the export, `extra`, one it writes besides, and `sizes`, the
    /// sizes of the files it says it writes.
    fn exporting() -> Fixture {
        let options = json!({ "type": "object", "properties": {
            "extra": { "type": "string" },
            "outside": { "type": "string" },
            "sizes": { "type": "array", "items": { "type": "integer" } },
        } });
        let manifest = text(&set(echo(), "/contributes/exporters/0/options", options));
        Fixture::new(|dir| vec![spec(dir, &manifest, &[])], Options::default())
    }

    /// The user is on the drive.
    fn context(&self) -> Context {
        Context { drive: Some("USB".into()), ..Context::default() }
    }

    /// Runs the echo plugin's command `command`.
    fn command(&self, command: &str, params: Value, ctx: &Ctx<'_>) -> Result<CommandOutput> {
        self.plugins.run_command("echo", command, params, self.context(), Some(&self.vault), ctx, &|_| {})
    }

    /// What the echo command answers with `params`.
    fn echo_params(&self, params: Value) -> Result<Value> {
        self.echo_under(params, &Ctx::silent())
    }

    /// [`Fixture::echo_params`], run under `ctx`.
    fn echo_under(&self, params: Value, ctx: &Ctx<'_>) -> Result<Value> {
        match self.command("echo", params, ctx)? {
            CommandOutput::Headless(v) => Ok(v),
            view => panic!("a headless command answers JSON: {view:?}"),
        }
    }

    /// The folder the echo plugin runs in, started in `vault` if it isn't running.
    fn work_folder(&self, vault: Option<&Vault>) -> PathBuf {
        let params = json!({ "cwd": true });
        let answer = self.plugins.run_command("echo", "echo", params, self.context(), vault, &Ctx::silent(), &|_| {});
        let CommandOutput::Headless(Value::String(dir)) = answer.unwrap() else { panic!("a folder") };
        PathBuf::from(dir).canonicalize().unwrap()
    }
}

/// A JPEG, of `side` pixels square.
fn jpeg(side: u32) -> Vec<u8> {
    let image = image::RgbImage::from_fn(side, side, |x, y| image::Rgb([x as u8, y as u8, 128]));
    let mut out = std::io::Cursor::new(Vec::new());
    image.write_to(&mut out, image::ImageFormat::Jpeg).unwrap();
    out.into_inner()
}

/// Waits (up to ten seconds) until `done`.
fn eventually(what: &str, done: impl Fn() -> bool) {
    let until = Instant::now() + Duration::from_secs(10);
    while !done() {
        assert!(Instant::now() < until, "{what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// The message of an error a plugin caused.
fn failure(e: Error) -> String {
    assert_eq!(e.code(), "external", "{e}");
    e.to_string()
}

#[test]
fn a_plugin_starts_when_first_used_and_answers() {
    let f = Fixture::echo();
    assert!(!f.plugins.is_running("echo"));
    assert_eq!(f.echo_params(json!({ "n": 1 })).unwrap(), json!({ "n": 1 }));
    assert!(f.plugins.is_running("echo"));
    // A view command calls back for the drive's tracks, by the drive's id.
    let titles: Vec<Vec<Value>> = common::library(&f.drive).tracks.iter().map(|t| vec![json!(t.title)]).collect();
    let CommandOutput::View(View::Table { title, columns, rows }) =
        f.command("titles", Value::Null, &Ctx::silent()).unwrap()
    else {
        panic!("a table")
    };
    let id = locallibrary::Device::open(&f.drive).unwrap().id().unwrap().to_string();
    assert_eq!((title, columns, rows), (Some(id), vec!["Title".into()], titles));
    let e = f.command("echo", json!([1]), &Ctx::silent()).unwrap_err();
    assert_eq!(e.code(), "invalid", "params are checked against the command's schema: {e}");
    let e = f.command("nope", Value::Null, &Ctx::silent()).unwrap_err();
    assert_eq!(e.code(), "not_found");
    assert_eq!(
        f.plugins
            .run_command("nope", "echo", Value::Null, Context::default(), None, &Ctx::silent(), &|_| {})
            .unwrap_err()
            .code(),
        "not_found"
    );
}

/// A plugin is hosted by the rules for whoever made it: one locallibrary doesn't ship, by a third
/// party's, so it has no place of its own on the command line.
#[test]
fn plugins_are_hosted_by_the_rules_for_whoever_made_them() {
    let dir = tempfile::tempdir().unwrap();
    let new = |specs: Vec<PluginSpec>| match Plugins::new(specs, Arc::new(NoReads), Options::default()) {
        Ok(_) => String::new(),
        Err(e) => e.to_string(),
    };
    let echo = spec(dir.path(), ECHO, &[]);
    assert_eq!(new(vec![echo.clone()]), "");
    let third = PluginSpec { built_in: false, ..echo.clone() };
    assert_eq!(new(vec![third.clone()]), "");
    assert_eq!(new(vec![echo.clone(), third]), "two plugins are called \"echo\"");
    assert_eq!(new(vec![echo.clone(), echo.clone()]), "two plugins are called \"echo\"");
    let cli = |id: &str| {
        let m = set(echo_as(id), "/contributes/commands/0/cli", json!("say"));
        spec(dir.path(), &text(&m), &[])
    };
    assert_eq!(new(vec![cli("one"), cli("two")]), "the two plugin's command \"say\" is another plugin's too");
    // A plugin locallibrary doesn't ship has places on the command line as one it ships does.
    assert_eq!(new(vec![PluginSpec { built_in: false, ..cli("one") }]), "");
    PluginSpec::third_party(cli("one").manifest, launch_nothing()).unwrap();
    let hosted = PluginSpec::third_party(echo.manifest.clone(), launch_nothing()).unwrap();
    assert!(!hosted.built_in);
    // Local Network's token exchange signs people in as Local Network: until plugins install from
    // a reviewed registry, only an account plugin locallibrary ships may name it.
    let google = include_str!("../../../../plugins/accounts/google-account/locallibrary-plugin.json");
    let google = Manifest::parse(&google.replace("\"google-account\"", "\"my-google\"")).unwrap();
    let e = PluginSpec::third_party(google, launch_nothing()).unwrap_err().to_string();
    assert_eq!(
        e,
        "the my-google plugin's manifest: contributes.account_types[0].token_exchange: only plugins locallibrary \
         ships use Local Network's token exchange, until plugins install from a reviewed registry"
    );
    let hosted = Plugins::new(vec![cli("one")], Arc::new(NoReads), Options::default()).unwrap();
    let said =
        hosted.cli("say").map(|(id, c)| (id, matches!(c, locallibrary::plugin::Cli::Command(c) if c.name == "echo")));
    assert_eq!(said, Some(("one", true)));
    assert!(hosted.cli("echo").is_none());
    // A secret setting is kept in the keychain.
    let secret = set(
        manifests::echo(),
        "/contributes/settings/0",
        json!({ "key": "greeting", "title": "Greeting", "type": "secret" }),
    );
    let secret = PluginSpec { manifest: loclib_plugin::Manifest::parse(&text(&secret)).unwrap(), ..echo.clone() };
    assert_eq!(new(vec![secret]), "");
    // A manifest locallibrary ships was checked when it was built, never as it runs; another's is
    // checked here.
    let mut invalid = echo;
    invalid.manifest.name = " ".into();
    assert_eq!(new(vec![invalid.clone()]), "");
    assert_eq!(new(vec![PluginSpec { built_in: false, ..invalid }]), "the echo plugin's manifest: name: is empty");
    let e = PluginSpec::built_in("{\"id\": 1}", launch_nothing()).unwrap_err().to_string();
    assert!(e.starts_with("a plugin's manifest: "), "{e}");
    let e = PluginSpec::built_in("id = \"echo\"", launch_nothing()).unwrap_err().to_string();
    assert!(e.starts_with("a plugin's manifest: "), "a TOML manifest isn't read: {e}");
    PluginSpec::built_in(&text(&set(manifests::echo(), "/name", json!(""))), launch_nothing()).unwrap();
}

/// A plugin naming a `flag` is left out while a fresh flags cache in the vault says it's off,
/// saying why, and runs once it says it's on; one naming a `kill_switch` the other way round. The
/// flags are checked when a command first reaches the plugin.
#[cfg(feature = "account")]
#[test]
fn a_plugin_is_left_out_while_its_flags_say_so() {
    let key = "youtubeDestination";
    let held = "the echo plugin isn't available yet (its flag youtubeDestination is off)";
    let paused = "the echo plugin is paused for now (its kill switch youtubeDestination is on)";
    for (which, on, refused) in [
        ("flag", false, Some(held)),
        ("flag", true, None),
        ("kill_switch", true, Some(paused)),
        ("kill_switch", false, None),
    ] {
        let manifest = text(&set(echo(), &format!("/{which}"), json!(key)));
        let f = Fixture::new(|dir| vec![spec(dir, &manifest, &[])], Options::default());
        let flags = json!([{ "key": key, "enabled": true, "signedOut": on, "everyone": on, "percentage": 0, "targeted": false }]);
        let now = loclib_model::timestamp::now();
        let cache = json!({ "did": null, "fetched_at": now, "last_attempt_at": null, "flags": flags });
        std::fs::write(f.vault.root().join("flags.json"), cache.to_string()).unwrap();
        match (f.echo_params(json!({ "n": 1 })), refused) {
            (Ok(answer), None) => assert_eq!(answer, json!({ "n": 1 }), "{which} {on}"),
            (Err(e), Some(why)) => {
                assert!(e.to_string().contains(why), "{which} {on}: {e}");
                assert!(!f.plugins.is_running("echo"), "{which} {on}: it was started");
            }
            (got, _) => panic!("{which} {on}: {got:?}"),
        }
    }
}

#[test]
fn an_operation_has_a_place_on_the_command_line() {
    let dir = tempfile::tempdir().unwrap();
    let placed = |id: &str, hook: &str| {
        let m = set(echo_as(id), &format!("/contributes/{hook}/0/cli"), json!("playlist make"));
        spec(dir.path(), &text(&m), &[])
    };
    let operation = |id: &str| placed(id, "operations");
    let command = |id: &str| placed(id, "commands");
    let hosted = Plugins::new(vec![operation("one")], Arc::new(NoReads), Options::default()).unwrap();
    let found = hosted.cli("playlist make").map(|(id, c)| (id, matches!(c, Cli::Operation(o) if o.name == "playlist")));
    assert_eq!(found, Some(("one", true)));
    assert!(hosted.cli("playlist").is_none());
    // One place is one plugin's, whether a command or an operation has it.
    for specs in [vec![operation("one"), command("two")], vec![command("one"), operation("two")]] {
        let e = Plugins::new(specs, Arc::new(NoReads), Options::default()).err().unwrap();
        assert_eq!(e.to_string(), "the two plugin's command \"playlist make\" is another plugin's too");
    }
}

/// A plugin's error is locallibrary's of the kind it says, naming the plugin, with the values it
/// gives: a front end handles it as it handles any other. An `io` or `parse` error names its
/// file, or it's the plugin failing, as a `permission` or `stale_plan` error is.
#[test]
fn a_plugins_error_keeps_its_kind_and_fields() {
    let f = Fixture::echo();
    let fail = |kind: &str, fields: Value| {
        f.echo_params(json!({ "fail": kind, "message": "it went wrong", "fields": fields })).unwrap_err()
    };
    let path = f.vault.root().join("set.txt");
    for kind in ["invalid", "not_found", "conflict", "parse", "io"] {
        let e = fail(kind, json!({ "path": path }));
        assert_eq!(e.code(), kind, "{e}");
        assert!(e.to_string().ends_with("it went wrong (the Echo plugin)"), "{kind}: {e}");
    }
    assert_eq!(fail("not_found", json!({})).to_string(), "not found: it went wrong (the Echo plugin)");
    // An error about a file names the file. Running locallibrary elevated can't help a plugin,
    // and only locallibrary's own plans go stale.
    for kind in ["io", "parse", "permission", "stale_plan"] {
        let e = fail(kind, json!({}));
        assert_eq!((e.code(), e.detail().actions.len()), ("external", 0), "{kind}");
    }
    let e = fail("io", json!({ "path": path }));
    assert_eq!(e.to_string(), format!("{}: it went wrong (the Echo plugin)", path.display()));
    assert_eq!(e.detail().fields["path"], json!(path));
    let e = fail("conflict", json!({ "playlist": "Warmup" }));
    assert_eq!((e.code(), e.detail().fields["playlist"].clone()), ("conflict", json!("Warmup")));
    assert!(matches!(fail("cancelled", json!({})), Error::Cancelled));
    // A kind locallibrary has no error of is the plugin failing.
    assert_eq!(failure(fail("explode", json!({}))), "the Echo plugin failed: it went wrong");
}

/// A plugin locallibrary doesn't ship runs as one it does, once it has shaken hands: starting it
/// answers the features it and the host both have.
#[test]
fn a_third_partys_plugin_runs_once_it_has_shaken_hands() {
    let f = Fixture::new(
        |dir| {
            let third =
                |id: &str, args: &[&str]| PluginSpec { built_in: false, ..spec(dir, &text(&echo_as(id)), args) };
            vec![third("echo", &[]), third("unchoosing", &["--without", "choose"])]
        },
        Options::default(),
    );
    assert!(!f.plugins.is_running("echo"));
    let features = f.plugins.start("echo").unwrap();
    assert!(f.plugins.is_running("echo"));
    assert_eq!(f.plugins.start("echo").unwrap(), features, "the one running");
    assert!(features.iter().any(|n| n == "choose"), "{features:?}");
    let without: Vec<String> = features.iter().filter(|n| *n != "choose").cloned().collect();
    assert_eq!(f.plugins.start("unchoosing").unwrap(), without);
    assert_eq!(f.echo_params(json!({ "n": 1 })).unwrap(), json!({ "n": 1 }));
    assert_eq!(f.plugins.start("nope").unwrap_err().code(), "not_found");
}

fn launch_nothing() -> Launch {
    Launch { program: "nothing".into(), args: Vec::new(), env_remove: Vec::new() }
}

/// Reads for plugins that never call back.
struct NoReads;

impl Reads for NoReads {
    fn read(&self, method: &str, _: Value, _: &Ctx<'_>) -> Result<Value, RpcFailure> {
        panic!("nothing calls back here: {method}")
    }
}

#[test]
fn a_plugin_must_speak_the_protocol_and_be_what_its_manifest_says() {
    let f = Fixture::new(
        |dir| {
            let other = text(&set(echo_as("otherwise"), "/name", json!("Echoes")));
            let mut described_otherwise = spec(dir, &other, &[]);
            described_otherwise.manifest.name = "Echo".into();
            let mut another = spec(dir, ECHO, &["--protocol", "9.0.0"]);
            another.manifest.id = "old".into();
            let mut stranger = spec(dir, ECHO, &[]);
            stranger.manifest.id = "stranger".into();
            let mut missing = spec(dir, ECHO, &[]);
            (missing.manifest.id, missing.launch.program) = ("missing".into(), dir.join("no-such-program"));
            let lacking = spec(dir, &text(&echo_as("lacking")), &["--without", "analyzers"]);
            vec![described_otherwise, another, stranger, missing, lacking]
        },
        Options::default(),
    );
    let run = |id: &str| {
        let e = f
            .plugins
            .run_command(id, "echo", json!({}), Context::default(), None, &Ctx::silent(), &|_| {})
            .unwrap_err();
        failure(e)
    };
    assert_eq!(
        run("old"),
        format!("the Echo plugin failed: protocol \"9.0.0\" isn't compatible with {PROTOCOL_VERSION}")
    );
    assert_eq!(run("stranger"), "the Echo plugin failed: it says it's echo 0.1.0, not stranger 0.1.0");
    assert_eq!(
        run("otherwise"),
        "the Echo plugin failed: it describes itself otherwise than its manifest at name (\"Echoes\" in the program, \
         \"Echo\" in the manifest): rebuild it after editing the manifest"
    );
    assert!(run("missing").starts_with("the Echo plugin failed: it couldn't be started: "));
    // Its manifest adds an analyzer, which it says it can't run.
    let lacks = run("lacking");
    assert!(lacks.ends_with("it says it doesn't have the analyzers feature, which its manifest needs"), "{lacks}");
    assert!(!f.plugins.is_running("otherwise"), "a plugin refused isn't kept running");
}

/// A plugin runs in its folder in the vault (made for it, beside the host's files about it), or
/// without a vault in one in a new folder in the temporary folder, removed once it stops.
#[test]
fn a_plugin_runs_in_a_folder_of_its_own() {
    let f = Fixture::echo();
    let work = f.work_folder(None);
    let scratch = work.parent().unwrap();
    assert_eq!(
        (work.file_name().unwrap(), scratch.parent()),
        ("work".as_ref(), Some(std::env::temp_dir().canonicalize().unwrap().as_path()))
    );
    assert!(scratch.file_name().unwrap().to_string_lossy().starts_with("locallibrary-plugin-echo-"), "{scratch:?}");
    f.plugins.shutdown();
    assert!(!scratch.exists(), "{scratch:?} is left");
    let own = f.vault.root().join("plugins").join("echo").join("work");
    assert_eq!(f.work_folder(Some(&f.vault)), own.canonicalize().unwrap());
    f.plugins.set_setting("echo", &f.vault, "greeting", Some(json!("hi"))).unwrap();
    let beside = own.parent().unwrap().join("settings.json");
    assert!(beside.is_file() && !own.join("settings.json").exists(), "its settings are the host's, beside it");
}

/// A param from the selection (`x-from`) that isn't given is what the user has selected: the
/// tracks, the playlist, the drive (as the plugin names it). One given is as it's given, and one
/// given as null (cleared in a form) is left out.
#[test]
fn a_param_from_the_selection_is_filled_in() {
    let from = json!({ "type": "object", "properties": {
        "ids": { "type": "array", "items": { "type": "integer" }, "x-from": "selection.tracks" },
        "list": { "type": "string", "x-from": "selection.playlist" },
        "on": { "type": "string", "x-from": "selection.drive" },
    } });
    let manifest = text(&set(echo(), "/contributes/commands/0/params", from));
    let f = Fixture::new(|dir| vec![spec(dir, &manifest, &[])], Options::default());
    let context = Context { playlist: Some("Sets".into()), tracks: vec![2, 1], ..f.context() };
    let id = locallibrary::Device::open(&f.drive).unwrap().id().unwrap().to_string();
    let run = |params: Value, context: Context| match f
        .plugins
        .run_command("echo", "echo", params, context, None, &Ctx::silent(), &|_| {})
        .unwrap()
    {
        CommandOutput::Headless(v) => v,
        view => panic!("{view:?}"),
    };
    assert_eq!(run(Value::Null, context.clone()), json!({ "ids": [2, 1], "list": "Sets", "on": id }));
    assert_eq!(run(json!({ "list": "Other" }), context.clone())["list"], "Other");
    assert_eq!(run(json!({ "list": null, "on": null }), context), json!({ "ids": [2, 1] }), "cleared");
    assert_eq!(run(Value::Null, Context::default()), json!({}), "nothing selected");
}

#[test]
fn an_elevated_process_starts_no_plugin() {
    let f = Fixture::echo();
    locallibrary::testing::elevated_on_this_thread(Some(true));
    let e = f.echo_params(json!({})).unwrap_err();
    locallibrary::testing::elevated_on_this_thread(None);
    assert_eq!(e.code(), "invalid");
    assert!(e.to_string().contains("isn't started from a process running as an administrator (or root)"), "{e}");
    assert!(!f.plugins.is_running("echo"));
    assert!(f.echo_params(json!({})).is_ok());
}

#[test]
fn a_plugin_crashing_starts_again_on_next_use() {
    let f = Fixture::echo();
    assert_eq!(
        failure(f.echo_params(json!({ "exit": 3 })).unwrap_err()),
        "the Echo plugin failed: it stopped unexpectedly (exit status 3)"
    );
    assert!(!f.plugins.is_running("echo"));
    assert_eq!(f.echo_params(json!({ "again": true })).unwrap(), json!({ "again": true }));
}

#[test]
fn an_idle_plugin_is_stopped() {
    let options = Options { idle: Duration::from_secs(1), ..Options::default() };
    let f = Fixture::new(|dir| vec![spec(dir, ECHO, &[])], options);
    f.echo_params(json!({})).unwrap();
    assert!(f.plugins.is_running("echo"));
    eventually("an idle plugin is stopped", || !f.plugins.is_running("echo"));
    f.echo_params(json!({})).unwrap();
    assert!(f.plugins.is_running("echo"), "and started again when it's used");
}

#[test]
fn a_plugins_log_reaches_the_host() {
    let f = Fixture::echo();
    // What would draw on a terminal is left out.
    f.echo_params(json!({ "log": "\u{1b}[1;31mtuning\u{1b}[0m \u{1b}]0;title\u{7}up\u{7}" })).unwrap();
    eventually("its line is logged", || f.logs.lock().unwrap().contains(&("echo".into(), "tuning up".into())));
}

/// Progress events, with their drives.
#[derive(Default)]
struct Recorded(Mutex<Vec<(Option<String>, locallibrary::Event)>>);

impl locallibrary::Progress for Recorded {
    fn on_event(&self, event: &locallibrary::Event) {
        self.0.lock().unwrap().push((None, event.clone()));
    }

    fn on_scoped_event(&self, scope: &locallibrary::progress::Scope, event: &locallibrary::Event) {
        self.0.lock().unwrap().push((scope.target.clone(), event.clone()));
    }

    fn on_step(&self, scope: &locallibrary::progress::Scope) {
        panic!("a plugin's steps aren't passed on: {scope:?}");
    }
}

#[test]
fn a_plugins_progress_reaches_the_caller() {
    let f = Fixture::echo();
    let recorded = Recorded::default();
    f.command("steps", Value::Null, &Ctx::new(&recorded, Default::default())).unwrap();
    let items: Vec<Option<String>> = (recorded.0.lock().unwrap().iter())
        .map(|(target, e)| match e {
            locallibrary::Event::Item { .. } => target.clone(),
            other => panic!("only items: {other:?}"),
        })
        .collect();
    // Coalesced by the plugin (into one item standing for three), each about its drive.
    assert_eq!(items, vec![Some("USB".to_string()); 3]);
}

#[test]
fn cancelling_stops_a_plugins_work() {
    let f = Fixture::echo();
    let cancel = locallibrary::CancelToken::new();
    let started = cancel.clone();
    let on_event = move |_: &locallibrary::Event| started.cancel();
    let e = f.command("wait", Value::Null, &Ctx::new(&on_event, cancel)).unwrap_err();
    assert!(matches!(e, Error::Cancelled), "{e}");
    assert!(f.plugins.is_running("echo"), "it stopped as asked: it's still running");
}

#[test]
fn a_plugin_that_doesnt_stop_when_asked_is_killed() {
    let options = Options { grace: Duration::from_millis(200), ..Options::default() };
    let f = Fixture::new(|dir| vec![spec(dir, ECHO, &[])], options);
    let cancel = locallibrary::CancelToken::new();
    let cancelling = cancel.clone();
    let asked = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(200));
        cancelling.cancel();
    });
    let e = f.plugins.run_command(
        "echo",
        "echo",
        json!({ "stuck": true }),
        f.context(),
        None,
        &Ctx::new(&locallibrary::progress::NoProgress, cancel),
        &|_| {},
    );
    asked.join().unwrap();
    assert!(matches!(e, Err(Error::Cancelled)), "{e:?}");
    assert!(!f.plugins.is_running("echo"));
    assert!(f.logs.lock().unwrap().iter().any(|(_, line)| line.starts_with("killed: it didn't stop within 200ms")));
    assert_eq!(f.echo_params(json!({ "after": 1 })).unwrap(), json!({ "after": 1 }));
    // Cancelled before it started, nothing is asked.
    let cancelled = locallibrary::CancelToken::new();
    cancelled.cancel();
    let e = f.command("echo", json!({}), &Ctx::new(&locallibrary::progress::NoProgress, cancelled)).unwrap_err();
    assert!(matches!(e, Error::Cancelled));
}

#[test]
fn a_plugin_that_doesnt_shake_hands_in_time_is_stopped() {
    let options = Options { handshake: Duration::from_millis(500), ..Options::default() };
    let f = Fixture::new(|dir| vec![spec(dir, ECHO, &["--silent"])], options);
    let asked = Instant::now();
    let e = failure(f.echo_params(json!({})).unwrap_err());
    assert!(asked.elapsed() < Duration::from_secs(4), "its own time, not the grace: {:?}", asked.elapsed());
    assert_eq!(e, "the Echo plugin failed: it didn't answer hello in time");
    assert!(!f.plugins.is_running("echo"));
}

#[test]
fn shutting_down_stops_every_plugin() {
    let f =
        Fixture::new(|dir| vec![spec(dir, ECHO, &[]), spec(dir, &text(&echo_as("other")), &[])], Options::default());
    for id in ["echo", "other"] {
        f.plugins.run_command(id, "echo", json!({}), Context::default(), None, &Ctx::silent(), &|_| {}).unwrap();
    }
    assert!(f.plugins.is_running("echo") && f.plugins.is_running("other"));
    f.plugins.shutdown();
    assert!(!f.plugins.is_running("echo") && !f.plugins.is_running("other"));
    assert_eq!(f.echo_params(json!({ "after": 1 })).unwrap(), json!({ "after": 1 }), "used again, it starts");
}

/// Once shutting down returns, a plugin has exited and its temporary folder is gone, however often
/// another thread asks meanwhile whether it runs: asking never leaves that thread to stop it. The
/// plugin takes a while to exit, so a folder another thread was left to remove is still there.
#[test]
fn shutting_down_waits_for_a_plugin_others_ask_about() {
    let f = Fixture::echo();
    let asking = AtomicBool::new(true);
    let shut_down = |_| {
        let params = json!({ "cwd": true, "linger": 50 });
        let answer = f.plugins.run_command("echo", "echo", params, f.context(), None, &Ctx::silent(), &|_| {});
        let CommandOutput::Headless(Value::String(work)) = answer.unwrap() else { panic!("a folder") };
        let folder = PathBuf::from(work).parent().unwrap().to_path_buf();
        f.plugins.shutdown();
        folder.exists().then_some(folder)
    };
    let left: std::thread::Result<Vec<PathBuf>> = std::thread::scope(|s| {
        s.spawn(|| {
            while asking.load(Ordering::SeqCst) {
                f.plugins.is_running("echo");
            }
        });
        // Stopped asking before a failure is reported, which waits for the thread asking.
        let left = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| (0..20).filter_map(shut_down).collect()));
        asking.store(false, Ordering::SeqCst);
        left
    });
    assert_eq!(left.unwrap(), Vec::<PathBuf>::new(), "left once shutting down returned");
}

/// A plugin is started without the environment variables its launch leaves out.
#[test]
fn a_plugin_starts_without_what_its_launch_leaves_out() {
    let f = Fixture::new(
        |dir| {
            let mut echo = spec(dir, ECHO, &[]);
            echo.launch.env_remove = vec!["PATH".into()];
            vec![echo]
        },
        Options::default(),
    );
    assert_eq!(f.echo_params(json!({ "env": "PATH" })).unwrap(), Value::Null);
    let g = Fixture::echo();
    assert!(g.echo_params(json!({ "env": "PATH" })).unwrap().is_string());
}

/// A file a plugin is given is named by an absolute path, whoever gives it: a plugin runs in a
/// folder of its own.
#[test]
fn a_file_param_is_an_absolute_path() {
    let file = json!({ "type": "object", "properties": { "file": { "type": "string", "x-path": true } } });
    let manifest = text(&set(echo(), "/contributes/commands/0/params", file));
    let f = Fixture::new(|dir| vec![spec(dir, &manifest, &[])], Options::default());
    let e = f.echo_params(json!({ "file": "list.txt" })).unwrap_err();
    assert_eq!((e.code(), e.detail().fields["path"].clone()), ("invalid", json!("/file")));
    assert!(e.to_string().ends_with("\"list.txt\" isn't an absolute path"), "{e}");
    let absolute = f.vault.root().join("list.txt");
    assert_eq!(f.echo_params(json!({ "file": absolute })).unwrap(), json!({ "file": absolute }));
}

/// loclib-plugin's SDK serving the test plugin as its own process over real stdio, spoken to with
/// the SDK's `Peer` and no host: it says who it is and what its manifest is, answers, and when its
/// input closes while a hook runs, the hook is cancelled and answers before the plugin exits.
#[test]
fn the_sdk_serves_a_plugin_over_stdio() {
    let mut child = std::process::Command::new(program())
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    let (host, incoming) = Peer::new(child.stdout.take().unwrap(), child.stdin.take().unwrap());
    let hello =
        json!({ "protocol": PROTOCOL_VERSION, "host": { "name": "locallibrary", "version": "0.1.0" }, "features": [] });
    let reply: HelloReply = host.request(method::HELLO, &hello).unwrap();
    assert_eq!(reply.plugin.id, "echo");
    let described: Manifest = host.request(method::DESCRIBE, &json!({})).unwrap();
    assert_eq!(described, Manifest::parse(ECHO).unwrap());
    let run =
        |command: &str, params: Value| json!({ "command": command, "params": params, "context": { "drive": null } });
    let answer: Value = host.request(method::RUN_COMMAND, &run("echo", json!({ "n": 1 }))).unwrap();
    assert_eq!(answer, json!({ "n": 1 }));
    let waiting = host.send_request(method::RUN_COMMAND, &run("wait", json!({}))).unwrap();
    assert!(
        matches!(incoming.recv_timeout(Duration::from_secs(10)), Ok(Incoming::Notification { .. })),
        "it has started"
    );
    host.close();
    assert_eq!(waiting.wait::<Value>().unwrap_err(), RpcError::cancelled());
    assert!(child.wait().unwrap().success());
}
