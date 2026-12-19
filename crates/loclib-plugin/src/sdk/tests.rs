use std::io::pipe;
use std::path::Path;
use std::sync::mpsc::Receiver;
use std::thread::JoinHandle;
use std::time::Duration;

use hegel::TestCase;
use hegel::generators::{self as gs, Generator};
use loclib_progress::{Event, Phase, Steps};
use serde_json::json;

use super::*;
use crate::test_util::absolute;
use crate::{
    Analysis, AnalyzeTrack, Blob, Candidate, Candidates, CheckFinding, DestinationKind, Exported, ExportedFile,
    FieldValue, Finding, Findings, Fix, GetBlob, GetManifest, Got, GotManifest, HasBlobs, ImportAnswer, Imported,
    ImportedTrack, Kept, Level, LibraryPage, Missing, OpAnswer, OpPlan, Pair, Pending, PlanCheck, PlanOp,
    ProvideCandidates, PublishSet, Published, PutBlob, PutManifest, ReadImport, ReadLibrary, RenderPanel, RunCheck,
    RunCommand, SourceTrack, TrackMatch, View, When, WriteExport, code,
};

#[path = "../../examples/echo/plugin.rs"]
mod echo;
mod events;
mod plans;

/// The host's end of a plugin served on a thread, over pipes.
struct Session {
    host: Peer,
    incoming: Receiver<Incoming>,
    served: JoinHandle<()>,
}

fn start(hooks: Hooks) -> Session {
    start_with(echo::MANIFEST.into(), hooks)
}

/// Serving `manifest` (JSON).
fn start_with(manifest: String, hooks: Hooks) -> Session {
    let (plugin_in, to_plugin) = pipe().unwrap();
    let (from_plugin, plugin_out) = pipe().unwrap();
    let served = std::thread::spawn(move || serve(&manifest, hooks, plugin_in, plugin_out));
    let (host, incoming) = Peer::new(from_plugin, to_plugin);
    Session { host, incoming, served }
}

/// This protocol's major and minor (`0.3`): a version with both is compatible with it.
fn this_minor() -> &'static str {
    PROTOCOL_VERSION.rsplit_once('.').unwrap().0
}

fn hello(protocol: &str, features: &[&str]) -> Value {
    json!({ "protocol": protocol, "host": { "name": "locallibrary", "version": "0.1.0" }, "features": features })
}

/// Started and past `hello`.
fn greeted(hooks: Hooks) -> Session {
    let s = start(hooks);
    s.host.request::<_, HelloReply>(method::HELLO, &hello(PROTOCOL_VERSION, &[])).unwrap();
    s
}

impl Session {
    fn call(&self, method: &str, params: Value) -> Result<Value, RpcError> {
        self.host.request(method, &params)
    }

    fn next(&self) -> Incoming {
        self.incoming.recv_timeout(Duration::from_secs(10)).expect("a message from the plugin")
    }

    /// Answers the plugin's next callback, which must be `tracks.query`, with a track titled
    /// after the drive asked about.
    fn answer_tracks_query(&self) {
        let Incoming::Request(req) = self.next() else { panic!("not a callback") };
        assert_eq!(req.method, "tracks.query");
        let drive = req.params["drive"].as_str().unwrap().to_string();
        self.host.respond(&req.id, Ok(page(&drive, &format!("/Contents/{drive}.mp3"))));
    }

    /// Closes the plugin's input: it stops.
    fn stop(self) {
        self.host.close();
        self.served.join().unwrap();
    }
}

/// `tracks.query`'s answer: one track, titled after `drive`.
fn page(drive: &str, file_path: &str) -> Value {
    let track =
        loclib_model::Track { title: format!("{drive} track"), file_path: file_path.into(), ..Default::default() };
    json!({ "total": 1, "total_duration_secs": 0, "tracks": [track] })
}

fn run(command: &str, params: Value, drive: Option<&str>) -> Value {
    json!({ "command": command, "params": params, "context": { "drive": drive } })
}

fn echo_manifest() -> Manifest {
    Manifest::parse(echo::MANIFEST).unwrap()
}

/// The echo example's manifest, as JSON, with `change` made to it.
fn echo_changed(change: impl FnOnce(&mut Value)) -> String {
    let mut m: Value = serde_json::from_str(echo::MANIFEST).unwrap();
    change(&mut m);
    m.to_string()
}

/// `item` added to the contributions of `kind` (`services`) in a manifest's JSON.
fn contribute(m: &mut Value, kind: &str, item: Value) {
    let list = &mut m["contributes"][kind];
    match list.as_array_mut() {
        Some(list) => list.push(item),
        None => *list = json!([item]),
    }
}

/// `capability` asked for first, with a reason, in a manifest's JSON.
fn ask_first(m: &mut Value, capability: &str) {
    let list = m["capabilities"].as_array_mut().unwrap();
    list.insert(0, json!({ "capability": capability, "reason": "To test." }));
}

/// The echo example's manifest, with `item` added to its contributions of `kind`.
fn echo_with(kind: &str, item: Value) -> String {
    echo_changed(|m| contribute(m, kind, item))
}

/// `hello` says who the plugin is and the features of the hooks it has, whatever the host's.
#[test]
fn hello_answers_who_the_plugin_is_and_ignores_unknown_features() {
    let s = start(echo::hooks());
    let reply: HelloReply =
        s.host.request(method::HELLO, &hello(&format!("{}.7", this_minor()), &["telepathy"])).unwrap();
    let plugin = PluginInfo { id: "echo".into(), version: "0.1.0".into() };
    // And the SDK's own.
    let features = [
        "accounts",
        "analysis",
        "commands",
        "destinations",
        "operations",
        "panels",
        "analyzers",
        "atmosphere",
        "checks",
        "exporters",
        "importers",
        "providers",
        "blobs",
        "net",
        "choose",
        "views",
        "plans",
    ];
    let features = features.map(String::from).to_vec();
    assert_eq!(reply, HelloReply { protocol: PROTOCOL_VERSION.into(), plugin, features });
    let again = s.call(method::HELLO, hello(PROTOCOL_VERSION, &[])).unwrap_err();
    assert_eq!((again.code, again.message.as_str()), (code::INVALID_REQUEST, "hello was sent already"));
    s.stop();
}

#[test]
fn an_incompatible_protocol_is_refused() {
    let s = start(echo::hooks());
    for theirs in ["0.1.0", "1.2.0", "one"] {
        let e = s.call(method::HELLO, hello(theirs, &[])).unwrap_err();
        assert_eq!((e.code, e.kind()), (code::FAILED, Some("incompatible")), "{theirs}");
        assert_eq!(e.message, format!("protocol {theirs:?} isn't compatible with {PROTOCOL_VERSION}"));
    }
    // Refused, it's still waiting for a hello.
    assert_eq!(s.call(method::DESCRIBE, json!({})).unwrap_err().message, "hello first");
    let ours = format!("{}.0", this_minor());
    let e = s.call(method::HELLO, json!({ "protocol": ours })).unwrap_err();
    assert_eq!((e.kind(), e.message.as_str()), (Some("invalid_params"), "invalid params: missing field `host`"));
    s.call(method::HELLO, hello(&ours, &[])).unwrap();
    s.stop();
}

#[test]
fn nothing_before_hello_is_answered_but_with_a_refusal() {
    let s = start(echo::hooks());
    s.host.notify("progress", &json!({}));
    for (method, params) in [
        (method::DESCRIBE, json!({})),
        (method::RUN_COMMAND, run("echo", json!({}), None)),
        ("tracks.query", json!({})),
    ] {
        let e = s.call(method, params).unwrap_err();
        assert_eq!((e.code, e.message.as_str()), (code::INVALID_REQUEST, "hello first"), "{method}");
    }
    s.stop();
}

#[test]
fn describe_answers_the_manifest() {
    let s = greeted(echo::hooks());
    let described: Manifest = s.host.request(method::DESCRIBE, &json!({})).unwrap();
    assert_eq!(described, echo_manifest());
    let e = s.call("shutdown", json!({})).unwrap_err();
    assert_eq!((e.code, e.message.as_str()), (code::METHOD_NOT_FOUND, "unknown method \"shutdown\""));
    s.stop();
}

#[test]
fn a_headless_command_answers_any_json() {
    let s = greeted(echo::hooks());
    let params = json!({ "anything": [1, "two"] });
    assert_eq!(s.call(method::RUN_COMMAND, run("echo", params.clone(), None)).unwrap(), params);
    s.stop();
}

/// A view command calls back for the drive's tracks while the host waits for its answer.
#[test]
fn a_view_command_calls_back_to_the_host() {
    let s = greeted(echo::hooks());
    let pending = s.host.send_request(method::RUN_COMMAND, &run("titles", json!({}), Some("USB"))).unwrap();
    s.answer_tracks_query();
    let view: View = pending.wait().unwrap();
    let rows = vec![vec![json!("USB track")]];
    assert_eq!(view, View::Table { title: Some("USB".into()), columns: vec!["Title".into()], rows });
    s.stop();
}

#[test]
fn an_analyzer_answers_its_fields() {
    let dir = tempfile::tempdir().unwrap();
    let audio = dir.path().join("a.mp3");
    std::fs::write(&audio, b"12345").unwrap();
    let s = greeted(echo::hooks());
    let track = json!({ "id": 3, "file_path": "/Contents/a.mp3", "audio_path": audio });
    let analysis: Analysis =
        s.host.request(method::ANALYZE_TRACK, &json!({ "analyzer": "size", "track": track })).unwrap();
    assert_eq!(analysis.fields["bytes"], FieldValue::Integer(5));

    let track = json!({ "id": 3, "file_path": "/Contents/b.mp3", "audio_path": dir.path().join("b.mp3") });
    let e = s.call(method::ANALYZE_TRACK, json!({ "analyzer": "size", "track": track })).unwrap_err();
    assert_eq!(e.kind(), Some("io"));
    // Where in the params a bad one is.
    let e = s.call(method::ANALYZE_TRACK, json!({ "analyzer": "size", "track": { "id": "x" } })).unwrap_err();
    assert_eq!(e.data.unwrap().fields["path"], "track.id");
    s.stop();
}

#[test]
fn an_exporter_writes_its_files() {
    let dir = tempfile::tempdir().unwrap();
    let output = dir.path().join("USB.m3u");
    let s = greeted(echo::hooks());
    let req = json!({ "exporter": "echo-m3u", "source": { "drive": "USB" }, "output": output, "options": {} });
    let pending = s.host.send_request(method::WRITE_EXPORT, &req).unwrap();
    s.answer_tracks_query();
    let exported: Exported = pending.wait().unwrap();
    let text = "#EXTM3U\n/Contents/USB.mp3\n";
    let file = ExportedFile { path: output.clone(), what: "playlist".into(), bytes: text.len() as u64 };
    let counts = [("tracks".to_string(), 1)].into_iter().collect();
    assert_eq!(exported, Exported { files: vec![file], counts, ..Exported::default() });
    assert_eq!(std::fs::read_to_string(&output).unwrap(), text);
    s.stop();
}

/// A dry run says what it would write, so the host can ask before overwriting, and writes
/// nothing.
#[test]
fn an_exporters_dry_run_writes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let output = dir.path().join("USB.m3u");
    let s = greeted(echo::hooks());
    let source = json!({ "drive": "USB", "playlists": ["Sets/Friday"], "history": ["HISTORY 001"] });
    let req = json!({ "exporter": "echo-m3u", "source": source, "output": output, "dry_run": true });
    let pending = s.host.send_request(method::WRITE_EXPORT, &req).unwrap();
    s.answer_tracks_query();
    let exported: Exported = pending.wait().unwrap();
    let paths: Vec<&Path> = exported.files.iter().map(|f| f.path.as_path()).collect();
    assert_eq!((paths, exported.files[0].bytes), (vec![output.as_path()], 26));
    assert!(!output.exists());
    s.stop();
}

#[test]
fn an_operation_plans_core_edits() {
    let s = greeted(echo::hooks());
    let req = json!({ "operation": "playlist", "params": { "name": "Warm up" }, "context": { "drive": "USB" } });
    let plan: OpPlan = s.host.request(method::PLAN_OP, &req).unwrap();
    assert_eq!(plan.summary, "make the playlist Warm up");
    assert_eq!(plan.edits, [json!({ "op": "create_playlist", "path": "Warm up" })]);
    let e = s.call(method::PLAN_OP, json!({ "operation": "playlist", "params": {} })).unwrap_err();
    assert_eq!(e.message, "invalid params: missing field `name`");
    s.stop();
}

/// An importer answers what it read, or a file in its scratch folder holding it: told apart by
/// the `blob` key, so what's wrong with what it read is said as that.
#[test]
fn an_import_is_read_or_a_blob() {
    let s = greeted(echo::hooks());
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("list.txt");
    std::fs::write(&file, "/Contents/a.mp3\n\n /Contents/b.mp3\n").unwrap();
    let read: ImportAnswer =
        serde_json::from_value(s.call(method::READ_IMPORT, json!({ "importer": "lines", "file": file })).unwrap())
            .unwrap();
    let ImportAnswer::Read(read) = read else { panic!("what it read") };
    let paths: Vec<_> = read.tracks.iter().map(|t| t.find.path.as_deref().unwrap()).collect();
    assert_eq!(paths, ["/Contents/a.mp3", "/Contents/b.mp3"]);
    assert_eq!(read.tracks[0].my_tags, ["Genre/Echo"]);
    let blob: ImportAnswer = serde_json::from_value(json!({ "blob": "read.json" })).unwrap();
    assert_eq!(blob, ImportAnswer::Blob(Blob { blob: "read.json".into() }));
    let e = serde_json::from_value::<ImportAnswer>(json!({ "tracks": 5 })).unwrap_err().to_string();
    assert!(e.contains("expected a sequence"), "{e}");
    let e = s.call(method::READ_IMPORT, json!({ "importer": "lines", "file": dir.path().join("none") })).unwrap_err();
    assert_eq!(e.kind(), Some("io"), "{e:?}");
    s.stop();
}

/// An operation may ask the user first: its answer is `{"choose": ...}`, read back as one.
#[test]
fn an_operation_may_ask_first() {
    let ask = |req: PlanOp, host: &Host| -> Result<OpAnswer, RpcError> {
        let item = crate::ChoiceItem { label: "Warm up".into(), detail: None, value: json!("Warm up") };
        let choice = crate::Choice {
            title: "Which?".into(),
            param: "name".into(),
            multi: false,
            items: vec![item],
            more: Vec::new(),
        };
        match req.params.get("name") {
            Some(name) => echo::plan_op(PlanOp { params: json!({ "name": name }), ..req }, host).map(OpAnswer::from),
            None => Ok(choice.into()),
        }
    };
    let s = greeted(Hooks::new().on(ask));
    let asked = s.call(method::PLAN_OP, json!({ "operation": "playlist", "params": {} })).unwrap();
    assert_eq!(
        asked,
        json!({ "choose": { "title": "Which?", "param": "name", "items": [{ "label": "Warm up", "value": "Warm up" }] } })
    );
    let OpAnswer::Choose { choose } = serde_json::from_value(asked).unwrap() else { panic!("a question") };
    let answered = choose.answered(json!({}), vec![vec![choose.items[0].value.clone()]]);
    let planned: OpAnswer =
        s.host.request(method::PLAN_OP, &json!({ "operation": "playlist", "params": answered })).unwrap();
    let OpAnswer::Plan(plan) = planned else { panic!("a plan") };
    assert_eq!(plan.summary, "make the playlist Warm up");
    s.stop();
}

/// A provider answers what it has for each track, and only for the kind its manifest declares.
#[test]
fn a_provider_answers_candidates_of_its_kind() {
    let s = greeted(echo::hooks());
    let tracks = json!([{ "id": 4, "artist": "Burial", "title": "Archangel" }, { "id": 5 }]);
    let req = json!({ "provider": "tags", "kind": "metadata", "tracks": tracks });
    let found: Candidates = s.host.request(method::PROVIDE, &req).unwrap();
    let metadata: Vec<_> = found.candidates.iter().map(|c| (c.track, c.metadata.clone().unwrap())).collect();
    let archangel = crate::TrackMetadata {
        title: Some("Archangel".into()),
        artist: Some("Burial".into()),
        ..crate::TrackMetadata::default()
    };
    assert_eq!(metadata, [(4, archangel), (5, crate::TrackMetadata::default())]);
    let e = s.call(method::PROVIDE, json!({ "provider": "tags", "kind": "artwork", "tracks": [] })).unwrap_err();
    assert_eq!((e.code, e.message.as_str()), (code::INVALID_PARAMS, "invalid params: tags provides no artwork"));
    s.stop();
}

/// A destination answers for its kind alone: echo's store has nothing yet, and its set
/// destination says what it would publish, then where it did.
#[test]
fn a_destination_answers_for_its_kind() {
    let s = greeted(echo::hooks());
    let hash = "ab".repeat(32);
    let missing: Missing =
        s.host.request(method::BLOBS_HAS, &json!({ "destination": "folder", "hashes": [hash] })).unwrap();
    assert_eq!(missing.missing, std::slice::from_ref(&hash));
    let recording = absolute("set.wav");
    let set = json!({ "id": "3m4n", "date": "2026-10-03" });
    let publish = |dry_run: bool| {
        let req = json!({ "destination": "nowhere", "set": set, "recording": recording, "tracklist": [{}, {}], "dry_run": dry_run });
        s.host.request::<_, Published>(method::SET_PUBLISH, &req)
    };
    assert_eq!(
        publish(true).unwrap(),
        Published { warnings: vec!["2 tracks would be published".into()], ..Published::default() }
    );
    let published = publish(false).unwrap();
    assert_eq!(
        (published.url.as_deref(), published.name.as_deref()),
        (Some("https://sets.example/3m4n"), Some("Nowhere"))
    );
    let e = s.call(method::BLOBS_HAS, json!({ "destination": "nowhere", "hashes": [] })).unwrap_err();
    assert_eq!(
        (e.code, e.message.as_str()),
        (code::INVALID_PARAMS, "invalid params: nowhere isn't a store destination")
    );
    let req = json!({ "destination": "folder", "set": set, "recording": recording, "tracklist": [] });
    let e = s.call(method::SET_PUBLISH, req).unwrap_err();
    assert_eq!((e.code, e.message.as_str()), (code::INVALID_PARAMS, "invalid params: folder isn't a set destination"));
    s.stop();
}

/// A check calls back for the drive's tracks and answers what it finds, with what fixes it; a
/// guard answers what it says about a plan.
#[test]
fn a_check_answers_its_findings_and_a_guard_what_it_says_about_a_plan() {
    let s = greeted(echo::hooks());
    let pending =
        s.host.send_request(method::RUN_CHECK, &json!({ "check": "untitled", "context": { "drive": "USB" } }));
    let Incoming::Request(req) = s.next() else { panic!("not a callback") };
    let untitled = loclib_model::Track { id: 7, ..Default::default() };
    let titled = loclib_model::Track { id: 8, title: "Glue".into(), ..Default::default() };
    s.host.respond(&req.id, Ok(json!({ "total": 2, "total_duration_secs": 0, "tracks": [untitled, titled] })));
    let found: Findings = pending.unwrap().wait().unwrap();
    let finding = Finding { tracks: vec![7], ..Finding::new(Level::Warning, "untitled", "1 track(s) have no title") };
    let fix = Fix { operation: "playlist".into(), params: json!({ "name": "Untitled" }) };
    assert_eq!(found, Findings { findings: vec![CheckFinding { finding, fix: Some(fix) }] });
    let req = json!({ "check": "edits", "operation": "edit", "edits": [{ "op": "create_playlist" }, {}] });
    let said: Findings = s.host.request(method::PLAN_CHECK, &req).unwrap();
    let finding = Finding::new(Level::Info, "edits", "edit makes 2 edit(s)");
    assert_eq!(said, Findings { findings: vec![CheckFinding { finding, fix: None }] });
    s.stop();
}

/// A panel answers a view of the track it's given, read through the host.
#[test]
fn a_panel_answers_a_view_of_its_track() {
    let s = greeted(echo::hooks());
    let req = json!({ "panel": "about", "context": { "drive": "USB", "tracks": [7] } });
    let rendering = s.host.send_request(method::RENDER_PANEL, &req).unwrap();
    let Incoming::Request(callback) = s.next() else { panic!("a callback") };
    assert_eq!((callback.method.as_str(), callback.params), ("tracks.get", json!({ "drive": "USB", "ids": [7] })));
    let track = loclib_model::Track { id: 7, title: "Archangel".into(), ..Default::default() };
    s.host.respond(&callback.id, Ok(json!({ "tracks": [track], "missing": [] })));
    let pairs =
        vec![Pair { label: "id".into(), value: json!(7) }, Pair { label: "title".into(), value: json!("Archangel") }];
    assert_eq!(rendering.wait::<View>().unwrap(), View::Kv { title: None, pairs });
    s.stop();
}

#[test]
fn hooks_run_only_for_what_the_manifest_declares() {
    let s = greeted(echo::hooks());
    let track = json!({ "id": 1, "file_path": "/a.mp3", "audio_path": "/a.mp3" });
    for (method, params, said) in [
        (method::RUN_COMMAND, run("nope", json!({}), None), "command \"nope\""),
        (method::ANALYZE_TRACK, json!({ "analyzer": "nope", "track": track }), "analyzer \"nope\""),
        (
            method::WRITE_EXPORT,
            json!({ "exporter": "nope", "source": { "drive": "A" }, "output": "/x" }),
            "exporter \"nope\"",
        ),
        (method::PLAN_OP, json!({ "operation": "nope" }), "operation \"nope\""),
        (method::PROVIDE, json!({ "provider": "nope", "kind": "metadata", "tracks": [] }), "provider \"nope\""),
        (method::RENDER_PANEL, json!({ "panel": "nope" }), "panel \"nope\""),
        (method::RUN_CHECK, json!({ "check": "nope" }), "check \"nope\""),
        // A check, but not one run before a plan is applied.
        (method::PLAN_CHECK, json!({ "check": "untitled", "operation": "edit", "edits": [] }), "guard \"untitled\""),
        (method::RUN_CHECK, json!({ "check": "edits" }), "check \"edits\""),
    ] {
        let e = s.call(method, params).unwrap_err();
        assert_eq!(e.code, code::INVALID_PARAMS);
        assert_eq!(e.message, format!("invalid params: the manifest declares no {said}"));
    }
    s.stop();
}

/// A library source answers its library a page at a time, from the folders it's given, and
/// only for a source the manifest declares.
#[test]
fn a_source_answers_its_library_a_page_at_a_time() {
    let manifest = echo_changed(|m| {
        ask_first(m, "fs:read");
        contribute(m, "sources", json!({ "name": "files", "title": "Files" }));
    });
    assert_eq!(Manifest::parse(&manifest).unwrap().validate().map_err(|e| e.to_string()), Ok(()));
    let read = |req: ReadLibrary, _: &Host| {
        let page: usize = req.cursor.as_deref().map_or(Ok(0), str::parse).map_err(|_| RpcError::invalid_params("x"))?;
        let track = SourceTrack { path: req.roots[0].join(format!("{page}.mp3")), ..SourceTrack::default() };
        Ok(LibraryPage { tracks: vec![track], next: (page == 0).then(|| "1".into()), ..LibraryPage::default() })
    };
    let s = start_with(manifest, Hooks::new().on(read));
    let reply: HelloReply = s.host.request(method::HELLO, &hello(PROTOCOL_VERSION, &[])).unwrap();
    assert_eq!(
        reply.features,
        ["accounts", "analysis", "atmosphere", "sources", "blobs", "net", "choose", "views", "plans"]
    );
    let mut paths = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let req = json!({ "source": "files", "roots": ["/music"], "cursor": cursor });
        let page: LibraryPage = s.host.request(method::READ_LIBRARY, &req).unwrap();
        paths.extend(page.tracks.into_iter().map(|t| t.path));
        cursor = page.next;
        if cursor.is_none() {
            break;
        }
    }
    assert_eq!(paths, [Path::new("/music/0.mp3"), Path::new("/music/1.mp3")]);
    let e = s.call(method::READ_LIBRARY, json!({ "source": "nope", "roots": [] })).unwrap_err();
    assert_eq!(e.message, "invalid params: the manifest declares no source \"nope\"");
    s.stop();
}

/// A plugin has the features of the hooks it implements (and the SDK's own), and a hook it
/// doesn't implement isn't found.
#[test]
fn a_hook_the_plugin_doesnt_implement_isnt_found() {
    let s = start(Hooks::new().on(echo::analyze_track));
    let reply: HelloReply = s.host.request(method::HELLO, &hello(PROTOCOL_VERSION, &[])).unwrap();
    assert_eq!(
        reply.features,
        ["accounts", "analysis", "analyzers", "atmosphere", "blobs", "net", "choose", "views", "plans"]
    );
    let track = json!({ "id": 1, "file_path": "/a.mp3", "audio_path": "/a.mp3" });
    for (method, params) in [
        (method::RUN_COMMAND, run("echo", json!({}), None)),
        (method::WRITE_EXPORT, json!({ "exporter": "echo-m3u", "source": { "drive": "A" }, "output": "/x" })),
        (method::PLAN_OP, json!({ "operation": "playlist" })),
        (method::PROVIDE, json!({ "provider": "tags", "kind": "metadata", "tracks": [] })),
        (method::RENDER_PANEL, json!({ "panel": "about" })),
        (method::RUN_CHECK, json!({ "check": "untitled" })),
        (method::PLAN_CHECK, json!({ "check": "edits", "operation": "edit", "edits": [] })),
    ] {
        let e = s.call(method, params).unwrap_err();
        assert_eq!((e.code, e.message), (code::METHOD_NOT_FOUND, format!("unknown method {method:?}")));
    }
    let e = s.call(method::ANALYZE_TRACK, json!({ "analyzer": "size", "track": track })).unwrap_err();
    assert_eq!(e.kind(), Some("io"), "the one it has runs");
    let none = start(Hooks::new());
    let reply: HelloReply = none.host.request(method::HELLO, &hello(PROTOCOL_VERSION, &[])).unwrap();
    assert_eq!(
        reply.features,
        ["accounts", "analysis", "atmosphere", "blobs", "net", "choose", "views", "plans"],
        "only the SDK's own"
    );
    none.stop();
    s.stop();
}

/// A hook reads the manifest `serve` was given.
#[test]
fn a_hook_reads_the_manifest() {
    let s = greeted(Hooks::new().on(|_: RunCommand, host: &Host| Ok(Value::from(host.manifest().name.clone()))));
    assert_eq!(s.call(method::RUN_COMMAND, run("echo", json!({}), None)).unwrap(), "Echo");
    s.stop();
}

#[test]
fn a_hook_that_panics_still_answers() {
    let s = greeted(Hooks::new().on(|_: RunCommand, _: &Host| -> Result<Value, RpcError> { panic!("a bug") }));
    let e = s.call(method::RUN_COMMAND, run("echo", json!({}), None)).unwrap_err();
    assert_eq!((e.code, e.message.as_str()), (code::INTERNAL, "internal error while handling \"command/run\""));
    // The plugin carries on.
    s.call(method::DESCRIBE, json!({})).unwrap();
    s.stop();
}

/// The next notification, as JSON.
fn notification(s: &Session) -> Value {
    let Incoming::Notification { method, params } = s.next() else { panic!("not a notification") };
    assert_eq!(method, method::PROGRESS);
    params
}

#[test]
fn a_hook_sends_progress_and_stops_when_cancelled() {
    let s = greeted(echo::hooks());
    let pending = s.host.send_request(method::RUN_COMMAND, &run("wait", json!({}), None)).unwrap();
    let event = json!({ "event": "phase_start", "phase": "scan", "items": 0, "bytes": 0 });
    assert_eq!(notification(&s), json!({ "id": pending.id(), "event": event }));
    let item = json!({ "event": "item", "phase": "scan", "path": "a.mp3", "bytes": 0 });
    assert_eq!(notification(&s)["event"], item, "held back, then sent while the hook runs on");
    pending.cancel();
    assert_eq!(pending.wait::<Value>().unwrap_err(), RpcError::cancelled());
    s.stop();
}

/// Progress carries its step and drive, and items are coalesced, as the sidecar sends them.
#[test]
fn progress_carries_its_scope_and_items_are_coalesced() {
    let s = greeted(echo::hooks());
    let pending = s.host.send_request(method::RUN_COMMAND, &run("steps", json!({}), None)).unwrap();
    let step = json!({ "index": 1, "total": 1, "id": "scan" });
    assert_eq!(notification(&s)["event"], json!({ "event": "step", "step": step }));
    let item = json!({ "event": "item", "phase": "scan", "path": "c.mp3", "bytes": 0, "target": "USB", "step": step, "items": 3 });
    assert_eq!(notification(&s)["event"], item, "the held items go out before the answer");
    pending.wait::<Value>().unwrap();
    s.stop();
}

/// Cancelling a hook cancels the callback it's waiting for, which then fails at once.
#[test]
fn cancelling_a_hook_cancels_its_callback() {
    let s = greeted(echo::hooks());
    let pending = s.host.send_request(method::RUN_COMMAND, &run("titles", json!({}), Some("USB"))).unwrap();
    let Incoming::Request(callback) = s.next() else { panic!("not a callback") };
    pending.cancel();
    assert_eq!(pending.wait::<Value>().unwrap_err(), RpcError::cancelled());
    assert!(callback.cancel.is_cancelled(), "the plugin sent $/cancel for the callback first");
    // Answered late, it's dropped.
    s.host.respond(&callback.id, Ok(json!({ "tracks": [] })));
    s.call(method::DESCRIBE, json!({})).unwrap();
    s.stop();
}

/// Hooks run at once, each calling back to the host, which answers them out of order.
#[test]
fn concurrent_hooks_each_get_their_own_callbacks() {
    let s = greeted(echo::hooks());
    let drives = ["A", "B", "C", "D", "E", "F"];
    let pending: Vec<_> = drives
        .iter()
        .map(|d| s.host.send_request(method::RUN_COMMAND, &run("titles", json!({}), Some(d))).unwrap())
        .collect();
    let mut callbacks: Vec<Request> = drives
        .iter()
        .map(|_| match s.next() {
            Incoming::Request(r) => r,
            other => panic!("{other:?}"),
        })
        .collect();
    callbacks.reverse();
    for req in callbacks {
        let drive = req.params["drive"].as_str().unwrap().to_string();
        s.host.respond(&req.id, Ok(page(&drive, "/x")));
    }
    for (drive, p) in drives.iter().zip(pending) {
        let View::Table { rows, .. } = p.wait().unwrap() else { panic!("not a table") };
        assert_eq!(rows, [[json!(format!("{drive} track"))]]);
    }
    s.stop();
}

/// Closing the plugin's input cancels what's running, which answers before `serve` returns.
#[test]
fn closing_the_input_cancels_running_hooks() {
    let s = greeted(echo::hooks());
    let pending = s.host.send_request(method::RUN_COMMAND, &run("wait", json!({}), None)).unwrap();
    // Running: it has sent progress.
    s.next();
    s.host.close();
    assert_eq!(pending.wait::<Value>().unwrap_err(), RpcError::cancelled());
    s.served.join().unwrap();
}

// Properties.

/// The hooks a request names, and what each declares its contributions by.
const HOOKS: [(&str, &str); 15] = [
    (method::RUN_COMMAND, "command"),
    (method::ANALYZE_TRACK, "analyzer"),
    (method::WRITE_EXPORT, "exporter"),
    (method::PLAN_OP, "operation"),
    (method::PROVIDE, "provider"),
    (method::RENDER_PANEL, "panel"),
    (method::READ_IMPORT, "importer"),
    (method::RUN_CHECK, "check"),
    (method::PLAN_CHECK, "guard"),
    (method::BLOBS_HAS, "destination"),
    (method::SET_PUBLISH, "destination"),
    (method::BLOBS_PUT, "destination"),
    (method::BLOBS_GET, "destination"),
    (method::MANIFEST_PUT, "destination"),
    (method::MANIFEST_GET, "destination"),
];

/// A version the host might speak: mostly 0.x and 1.x, sometimes not a version at all.
#[hegel::test_helper]
fn protocol(tc: &TestCase) -> String {
    match tc.draw(gs::integers::<u8>().max_value(5)) {
        0 => tc.draw(gs::sampled_from(vec!["", "one", "0.2", "0.2.0.0", "^0.2.0", "v0.2.0"])).to_string(),
        _ => {
            let [major, minor] = tc.draw(gs::arrays(gs::integers::<u8>().max_value(3)));
            format!("{major}.{minor}.{}", tc.draw(gs::integers::<u16>()))
        }
    }
}

/// Until the host's `hello` names a protocol the plugin speaks, every request is refused (an
/// incompatible one saying so, a malformed one saying where) and notifications are ignored. Once
/// it has, the plugin answers who it is, refuses another `hello`, describes itself with exactly
/// the manifest it serves, and doesn't know any other method.
#[hegel::test(test_cases = 25)]
fn prop_hello_comes_first_and_then_the_plugin_describes_its_manifest(tc: TestCase) {
    let mut manifest = echo_manifest();
    manifest.id = tc.draw(gs::from_regex("[a-z][a-z0-9_-]{0,11}"));
    manifest.name = tc.draw(gs::text().min_size(1).max_size(12));
    manifest.version = format!("{}.{}.{}", tc.draw(gs::integers::<u8>()), tc.draw(gs::integers::<u8>()), 0);
    let s = start_with(serde_json::to_string_pretty(&manifest).unwrap(), echo::hooks());
    let others = vec![
        "describe",
        "command/run",
        "track/analyze",
        "export/write",
        "import/read",
        "op/plan",
        "tracks.query",
        "shutdown",
    ];
    let plugin = PluginInfo { id: manifest.id.clone(), version: manifest.version.clone() };
    // And the SDK's own.
    let features = [
        "accounts",
        "analysis",
        "commands",
        "destinations",
        "operations",
        "panels",
        "analyzers",
        "atmosphere",
        "checks",
        "exporters",
        "importers",
        "providers",
        "blobs",
        "net",
        "choose",
        "views",
        "plans",
    ];
    let features = features.map(String::from).to_vec();
    let greeting = HelloReply { protocol: PROTOCOL_VERSION.into(), plugin, features };
    let mut greeted = false;
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(6)) {
        match tc.draw(gs::integers::<u8>().max_value(3)) {
            0 => s.host.notify(tc.draw(gs::sampled_from(vec!["progress", "$/cancel", "ping"])), &json!({})),
            1 => {
                let e = s.call(tc.draw(gs::sampled_from(others.clone())), json!({})).unwrap_err();
                assert_eq!((e.code, e.message.as_str()), (code::INVALID_REQUEST, "hello first"));
            }
            2 => {
                let e = s.call(method::HELLO, json!({ "protocol": PROTOCOL_VERSION })).unwrap_err();
                let said = (e.kind(), e.message.as_str());
                assert_eq!(said, (Some("invalid_params"), "invalid params: missing field `host`"));
            }
            _ => {
                let theirs = protocol(&tc);
                let features: Vec<String> = tc.draw(gs::vecs(gs::from_regex("[a-z]{1,8}")).max_size(2));
                let features: Vec<&str> = features.iter().map(String::as_str).collect();
                let speaks =
                    semver::Version::parse(&theirs).is_ok_and(|v| format!("{}.{}", v.major, v.minor) == this_minor());
                match s.host.request::<_, HelloReply>(method::HELLO, &hello(&theirs, &features)) {
                    Ok(reply) => {
                        assert!(speaks, "{theirs:?}");
                        assert_eq!(reply, greeting);
                        greeted = true;
                        break;
                    }
                    Err(e) => {
                        assert!(!speaks, "{theirs:?}");
                        assert_eq!((e.code, e.kind()), (code::FAILED, Some("incompatible")));
                        assert_eq!(e.message, format!("protocol {theirs:?} isn't compatible with {PROTOCOL_VERSION}"));
                    }
                }
            }
        }
    }
    if !greeted {
        let ours = format!("{}.{}", this_minor(), tc.draw(gs::integers::<u16>()));
        assert_eq!(s.host.request::<_, HelloReply>(method::HELLO, &hello(&ours, &[])), Ok(greeting));
    }
    let again = s.call(method::HELLO, hello(PROTOCOL_VERSION, &[])).unwrap_err();
    assert_eq!((again.code, again.message.as_str()), (code::INVALID_REQUEST, "hello was sent already"));
    let described: Manifest = s.host.request(method::DESCRIBE, &json!({})).unwrap();
    assert_eq!(described, manifest);
    let unknown = tc.draw(
        gs::text()
            .max_size(10)
            .filter(|m: &String| !["hello", "describe"].contains(&m.as_str()) && !HOOKS.iter().any(|(h, _)| h == m)),
    );
    let e = s.call(&unknown, json!({})).unwrap_err();
    assert_eq!((e.code, e.message), (code::METHOD_NOT_FOUND, format!("unknown method {unknown:?}")));
    s.stop();
}

/// Hooks that answer each from its request alone, and with a script for the `steps` command
/// report progress: `warn:<message>`, `start`, `end`, `item:<path>` (all in the scan phase) or
/// `step:<one, two or three>`.
fn answers() -> Hooks {
    let run_command = |req: RunCommand, host: &Host| match req.command.as_str() {
        "steps" => {
            let ctx = host.ctx();
            let steps = Steps::new(&ctx, vec!["one", "two", "three"]);
            let ctx = steps.ctx();
            let script: Vec<String> = params(req.params)?;
            for entry in &script {
                match entry.split_once(':').unwrap_or((entry, "")) {
                    ("warn", message) => ctx.warn(message),
                    ("start", _) => ctx.phase_start(Phase::Scan, 0, 0),
                    ("end", _) => ctx.phase_end(Phase::Scan),
                    ("item", path) => ctx.emit(Event::Item { phase: Phase::Scan, path: path.into(), bytes: 0 }),
                    (_, step) => steps.begin(["one", "two", "three"].into_iter().find(|s| *s == step).unwrap()),
                }
            }
            Ok(Value::Null)
        }
        // Calls back for the drive named, and answers what the host does.
        "titles" => host.call("tracks.query", &json!({ "drive": req.context.drive })),
        _ => Ok(json!({ "command": req.command, "params": req.params })),
    };
    let analyze_track = |req: AnalyzeTrack, _: &Host| {
        Ok(Analysis { fields: [("bytes".to_string(), FieldValue::Integer(req.track.id.into()))].into_iter().collect() })
    };
    let write_export = |req: WriteExport, _: &Host| {
        let file = ExportedFile { path: req.output, what: req.exporter, bytes: 0 };
        Ok(Exported { files: vec![file], ..Exported::default() })
    };
    let plan_op = |req: PlanOp, _: &Host| {
        Ok(OpPlan { summary: req.operation, warnings: Vec::new(), edits: vec![req.params], inputs: Vec::new() })
    };
    let provide = |req: ProvideCandidates, _: &Host| {
        let found = req.tracks.iter().map(|t| Candidate {
            track: t.id,
            score: 1.0,
            source: req.provider.clone(),
            label: String::new(),
            artwork: None,
            metadata: None,
        });
        Ok(Candidates { candidates: found.collect(), warnings: Vec::new() })
    };
    let has_blobs = |req: HasBlobs, _: &Host| Ok(Missing { missing: req.hashes });
    let get_blob = |req: GetBlob, _: &Host| Ok(Got { blob: Blob { blob: req.hash } });
    let publish_set = |req: PublishSet, _: &Host| Ok(Published { url: Some(req.set.id), ..Published::default() });
    // A track found by the file's name, its importer's name a tag.
    let read_import = |req: ReadImport, _: &Host| {
        let find = TrackMatch { path: Some(req.file.display().to_string()), ..TrackMatch::default() };
        Ok(Imported {
            tracks: vec![ImportedTrack { find, my_tags: vec![req.importer], ..ImportedTrack::default() }],
            ..Imported::default()
        })
    };
    let render_panel = |req: RenderPanel, _: &Host| Ok(View::Text { title: Some(req.panel), text: String::new() });
    let said = |check: String, message: String| Findings {
        findings: vec![CheckFinding { finding: Finding::new(Level::Info, check, message), fix: None }],
    };
    let run_check = move |req: RunCheck, _: &Host| Ok(said(req.check, String::new()));
    let plan_check = move |req: PlanCheck, _: &Host| Ok(said(req.check, req.operation));
    Hooks::new()
        .on(run_command)
        .on(analyze_track)
        .on(write_export)
        .on(plan_op)
        .on(provide)
        .on(render_panel)
        .on(read_import)
        .on(run_check)
        .on(plan_check)
        .on(has_blobs)
        .on(publish_set)
        .on(|_: PutBlob, _: &Host| Ok(Kept {}))
        .on(get_blob)
        .on(|_: PutManifest, _: &Host| Ok(Kept {}))
        .on(|_: GetManifest, _: &Host| Ok(GotManifest::default()))
}

/// Hooks that panic, every one.
fn panics_everywhere() -> Hooks {
    fn bug<H, A>(_: H, _: &Host) -> Result<A, RpcError> {
        panic!("a bug");
    }
    let hooks = Hooks::new().on(bug::<RunCommand, Value>).on(bug::<AnalyzeTrack, Analysis>);
    let hooks = hooks.on(bug::<WriteExport, Exported>).on(bug::<PlanOp, OpAnswer>);
    let hooks = hooks.on(bug::<ProvideCandidates, Candidates>).on(bug::<RenderPanel, View>);
    let hooks = hooks.on(bug::<ReadImport, ImportAnswer>).on(bug::<RunCheck, Findings>).on(bug::<PlanCheck, Findings>);
    let hooks = hooks.on(bug::<HasBlobs, Missing>).on(bug::<PublishSet, Published>);
    let hooks = hooks.on(bug::<PutBlob, Kept>).on(bug::<GetBlob, Got>);
    hooks.on(bug::<PutManifest, Kept>).on(bug::<GetManifest, GotManifest>)
}

/// The names the manifest declares for each of [`HOOKS`], in turn: the commands but echo's
/// `steps` and `titles`, the checks run with a check and with a plan, and every destination.
fn declared_names(c: &Contributions) -> [Vec<String>; 15] {
    let run_when = |when: When| c.checks.iter().filter(|x| x.when.contains(&when)).map(|x| x.name.clone()).collect();
    let destinations: Vec<String> = c.destinations.iter().map(|x| x.name.clone()).collect();
    [
        c.commands.iter().filter(|x| !["steps", "titles"].contains(&x.name.as_str())).map(|x| x.name.clone()).collect(),
        c.analyzers.iter().map(|x| x.name.clone()).collect(),
        c.exporters.iter().map(|x| x.format.clone()).collect(),
        c.operations.iter().map(|x| x.name.clone()).collect(),
        c.providers.iter().map(|x| x.name.clone()).collect(),
        c.panels.iter().map(|x| x.name.clone()).collect(),
        c.importers.iter().map(|x| x.format.clone()).collect(),
        run_when(When::Check),
        run_when(When::Apply),
        destinations.clone(),
        destinations.clone(),
        destinations.clone(),
        destinations.clone(),
        destinations.clone(),
        destinations,
    ]
}

/// The params of a request to hook `hook` (one of [`HOOKS`]) about the contribution `name`,
/// and what [`answers`] answers it.
#[hegel::test_helper]
fn hook_request(tc: &TestCase, hook: usize, name: &str) -> (Value, Value) {
    let id = tc.draw(gs::integers::<u32>());
    let echoed = json!({ "n": tc.draw(gs::integers::<i32>()) });
    let output = absolute("out");
    match hook {
        0 => (run(name, echoed.clone(), None), json!({ "command": name, "params": echoed })),
        1 => {
            let track = json!({ "id": id, "file_path": "/Contents/a.mp3", "audio_path": "/a.mp3" });
            (json!({ "analyzer": name, "track": track }), json!({ "fields": { "bytes": id } }))
        }
        2 => {
            let req = json!({ "exporter": name, "source": { "drive": "USB" }, "output": output });
            (req, json!({ "files": [{ "path": output, "what": name, "bytes": 0 }], "warnings": [] }))
        }
        3 => {
            let plan = json!({ "summary": name, "warnings": [], "edits": [echoed] });
            (json!({ "operation": name, "params": echoed }), plan)
        }
        4 => {
            // Echo's provider gives tags.
            let kind = tc.draw(gs::sampled_from(vec!["metadata", "artwork"]));
            let found = json!({ "candidates": [{ "track": id, "score": 1.0, "source": name, "label": "" }] });
            (json!({ "provider": name, "kind": kind, "tracks": [{ "id": id }] }), found)
        }
        5 => (json!({ "panel": name }), json!({ "kind": "text", "title": name, "text": "" })),
        6 => {
            let read = json!({ "tracks": [{ "match": { "path": output }, "my_tags": [name] }] });
            (json!({ "importer": name, "file": output }), read)
        }
        7 => {
            let found = json!({ "findings": [{ "level": "info", "check": name, "message": "" }] });
            (json!({ "check": name }), found)
        }
        8 => {
            let said = json!({ "findings": [{ "level": "info", "check": name, "message": "edit" }] });
            (json!({ "check": name, "operation": "edit", "edits": [echoed] }), said)
        }
        9 => {
            let hash = format!("{id:064x}");
            (json!({ "destination": name, "hashes": [hash] }), json!({ "missing": [hash] }))
        }
        10 => {
            let set = json!({ "id": format!("set{id}"), "date": "2026-10-03" });
            let req = json!({ "destination": name, "set": set, "recording": output, "tracklist": [{}] });
            (req, json!({ "url": format!("set{id}") }))
        }
        11 => (json!({ "destination": name, "hash": format!("{id:064x}"), "path": output }), json!({})),
        12 => {
            let hash = format!("{id:064x}");
            (json!({ "destination": name, "hash": hash }), json!({ "blob": { "blob": hash } }))
        }
        13 => (json!({ "destination": name, "name": "libraries.json", "blob": { "blob": "record" } }), json!({})),
        _ => (json!({ "destination": name, "name": "libraries.json" }), json!({})),
    }
}

/// Any hooks, run at once: one the plugin doesn't implement isn't found, whatever its params. The
/// others answer only for a contribution the manifest declares (a provider or a destination, of
/// its kind), with
/// params that read: params that don't are refused saying where, an undeclared name saying what
/// isn't declared, and one that panics still answers. The rest answer what the plugin does.
#[hegel::test(test_cases = 25)]
fn prop_hooks_answer_only_for_what_the_manifest_declares(tc: TestCase) {
    let plugin = tc.draw(gs::sampled_from(vec!["answers", "bare", "panics"]));
    let s = match plugin {
        "answers" => greeted(answers()),
        "bare" => greeted(Hooks::new()),
        _ => greeted(panics_everywhere()),
    };
    let manifest = echo_manifest();
    let c = &manifest.contributes;
    let of_kind = |kind| c.destinations.iter().find(|x| x.kind == kind).map(|x| x.name.clone()).unwrap();
    let (store, set) = (of_kind(DestinationKind::Store), of_kind(DestinationKind::Set));
    let declared = declared_names(c);
    let mut sent = Vec::new();
    for _ in 0..tc.draw(gs::integers::<usize>().min_value(1).max_value(6)) {
        let hook = tc.draw(gs::integers::<usize>().max_value(HOOKS.len() - 1));
        let (method, what) = HOOKS[hook];
        let name = match tc.draw(gs::booleans()) {
            true => tc.draw(gs::sampled_from(declared[hook].clone())),
            false => {
                tc.draw(gs::from_regex("[a-z]{1,6}").filter(|n: &String| !declared.iter().flatten().any(|d| d == n)))
            }
        };
        let output = absolute("out");
        let (params, answer) = hook_request(&tc, hook, &name);
        // Params that don't read, and where `invalid_params` says they're wrong.
        let (params, path) = match tc.draw(gs::weighted_booleans(0.25)) {
            false => (params, None),
            true => match hook {
                0 => (json!({ "command": 5 }), Some("command")),
                1 => (json!({ "analyzer": name, "track": { "id": "x" } }), Some("track.id")),
                2 => (json!({ "exporter": name, "source": { "drive": "USB" } }), None),
                3 => (json!({ "operation": [] }), Some("operation")),
                4 => (json!({ "provider": name, "kind": "lyrics", "tracks": [] }), Some("kind")),
                5 => (json!({ "panel": 5 }), Some("panel")),
                6 => (json!({ "importer": name, "file": 5 }), Some("file")),
                7 => (json!({ "check": name, "context": { "tracks": "all" } }), Some("context.tracks")),
                8 => (json!({ "check": name, "operation": "edit", "edits": {} }), Some("edits")),
                9 => (json!({ "destination": name, "hashes": "all" }), Some("hashes")),
                10 => (json!({ "destination": name, "set": { "id": 5 }, "recording": output }), Some("set.id")),
                11 => (json!({ "destination": name, "hash": "ab", "path": 5 }), Some("path")),
                12 => (json!({ "destination": name, "hash": 5 }), Some("hash")),
                13 => (json!({ "destination": name, "name": "x", "blob": "record" }), Some("blob")),
                _ => (json!({ "destination": name, "name": [] }), Some("name")),
            },
        };
        let pending = s.host.send_request(method, &params).unwrap();
        let is_declared = declared[hook].contains(&name);
        // A destination of the other kind.
        let other_kind = match hook {
            9 | 11.. => (name == set).then_some("store"),
            10 => (name == store).then_some("set"),
            _ => None,
        };
        sent.push((method, what, name, is_declared, other_kind, params, path, answer, pending));
    }
    for (method, what, name, declared, other_kind, params, path, answer, pending) in sent {
        let got = pending.wait::<Value>();
        let malformed = path.is_some() || params.get("output").is_none() && method == method::WRITE_EXPORT;
        match got {
            Err(e) if plugin == "bare" => {
                assert_eq!((e.code, e.message), (code::METHOD_NOT_FOUND, format!("unknown method {method:?}")))
            }
            Err(e) if malformed => {
                assert_eq!(e.kind(), Some("invalid_params"), "{e}");
                let at = e.data.unwrap().fields.get("path").and_then(Value::as_str).map(str::to_string);
                assert_eq!(at.as_deref(), path);
            }
            Err(e) if !declared => {
                assert_eq!(
                    (e.code, e.message),
                    (code::INVALID_PARAMS, format!("invalid params: the manifest declares no {what} {name:?}"))
                );
            }
            Err(e) if params["kind"] == "artwork" => {
                assert_eq!(
                    (e.code, e.message),
                    (code::INVALID_PARAMS, format!("invalid params: {name} provides no artwork"))
                );
            }
            Err(e) if let Some(kind) = other_kind => {
                let said = format!("invalid params: {name} isn't a {kind} destination");
                assert_eq!((e.code, e.message), (code::INVALID_PARAMS, said));
            }
            Err(e) if plugin == "panics" => {
                assert_eq!((e.code, e.message), (code::INTERNAL, format!("internal error while handling {method:?}")));
            }
            got => assert_eq!(got, Ok(answer), "{method} {params}"),
        }
    }
    s.stop();
}

/// Every hook answers for a contribution the manifest declares, and refuses one it doesn't, or
/// a destination of the other kind, saying so: each of them in every run.
#[hegel::test(test_cases = 5)]
fn prop_every_hook_answers_only_for_what_the_manifest_declares(tc: TestCase) {
    let s = greeted(answers());
    let manifest = echo_manifest();
    let c = &manifest.contributes;
    let of_kind = |kind| c.destinations.iter().find(|x| x.kind == kind).map(|x| x.name.clone()).unwrap();
    let (store, set) = (of_kind(DestinationKind::Store), of_kind(DestinationKind::Set));
    let declared = declared_names(c);
    for (hook, (method, what)) in HOOKS.into_iter().enumerate() {
        let (ours, other) = match hook {
            9 | 11.. => (store.clone(), Some((set.clone(), "store"))),
            10 => (set.clone(), Some((store.clone(), "set"))),
            _ => (declared[hook][0].clone(), None),
        };
        let (params, answer) = hook_request(&tc, hook, &ours);
        let got = s.call(method, params.clone());
        match params["kind"] == "artwork" {
            true => assert_eq!(got.unwrap_err().message, format!("invalid params: {ours} provides no artwork")),
            false => assert_eq!(got, Ok(answer), "{method} {params}"),
        }
        // Echo's provider gives tags: asked for artwork, whatever was drawn, it refuses.
        if method == method::PROVIDE {
            let artwork = json!({ "provider": ours, "kind": "artwork", "tracks": [] });
            let e = s.call(method, artwork).unwrap_err();
            assert_eq!(e.message, format!("invalid params: {ours} provides no artwork"));
        }
        let unknown = "zz-undeclared";
        let (params, _) = hook_request(&tc, hook, unknown);
        let e = s.call(method, params).unwrap_err();
        let said = format!("invalid params: the manifest declares no {what} {unknown:?}");
        assert_eq!((e.code, e.message), (code::INVALID_PARAMS, said));
        let e = s.call(method, json!([tc.draw(gs::integers::<i64>())])).unwrap_err();
        assert_eq!(e.kind(), Some("invalid_params"), "{method}: {e}");
        if let Some((theirs, kind)) = other {
            let (params, _) = hook_request(&tc, hook, &theirs);
            let e = s.call(method, params).unwrap_err();
            assert_eq!(e.message, format!("invalid params: {theirs} isn't a {kind} destination"));
        }
    }
    s.stop();
}

/// A step, as progress names it.
fn step(id: &str) -> Value {
    let index = ["one", "two", "three"].iter().position(|s| *s == id).unwrap() + 1;
    json!({ "index": index, "total": 3, "id": id })
}

/// What a hook reports reaches the host as it happened, in order and before the hook's answer,
/// each event with the step it's in: everything but items at once, and items coalesced, so a run
/// of them comes as one or more reports that add up to it and end with its last.
#[hegel::test(test_cases = 25)]
fn prop_a_hooks_progress_reaches_the_host_in_order_before_its_answer(tc: TestCase) {
    let s = greeted(answers());
    let entry = gs::one_of(vec![
        gs::from_regex("warn:[a-z ]{0,6}").boxed(),
        gs::sampled_from(vec!["start".to_string(), "end".to_string()]).boxed(),
        gs::from_regex("item:[a-z]{1,4}\\.mp3").boxed(),
        gs::sampled_from(vec!["step:one".to_string(), "step:two".to_string(), "step:three".to_string()]).boxed(),
    ]);
    let script: Vec<String> = tc.draw(gs::vecs(entry).max_size(12));
    // What the host should see, items merged.
    let mut expected: Vec<Value> = Vec::new();
    let mut current: Option<Value> = None;
    for entry in &script {
        let (kind, rest) = entry.split_once(':').unwrap_or((entry, ""));
        let mut event = match kind {
            "warn" => json!({ "event": "warning", "message": rest }),
            "start" => json!({ "event": "phase_start", "phase": "scan", "items": 0, "bytes": 0 }),
            "end" => json!({ "event": "phase_end", "phase": "scan" }),
            "item" => json!({ "event": "item", "phase": "scan", "path": rest, "bytes": 0 }),
            _ => {
                current = Some(step(rest));
                expected.push(json!({ "event": "step", "step": step(rest) }));
                continue;
            }
        };
        if let Some(step) = &current {
            event["step"] = step.clone();
        }
        expected.push(event);
    }
    let pending = s.host.send_request_reporting(method::RUN_COMMAND, &run("steps", json!(script), None)).unwrap();
    let answer = pending.wait_timeout::<Value>(Duration::from_secs(60)).expect("answered");
    assert_eq!(answer, Ok(Value::Null));
    let got: Vec<Value> = pending.progress().map(|r| serde_json::to_value(r).unwrap()).collect();
    assert_eq!(merged(got), merged(expected), "{script:?}");
    s.stop();
}

/// `reports` with each run of item reports one report, of how many items they stood for together
/// and the last one's path.
fn merged(reports: Vec<Value>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for mut r in reports {
        let items = r.as_object_mut().unwrap().remove("items").and_then(|n| n.as_u64()).unwrap_or(1);
        if let Some(last) = out.last_mut().filter(|l| l["event"] == "item" && r["event"] == "item") {
            let before = last["items"].as_u64().unwrap();
            r["items"] = (before + items).into();
            *last = r;
            continue;
        }
        if r["event"] == "item" {
            r["items"] = items.into();
        }
        out.push(r);
    }
    out
}

/// Cancelling hooks reaches each, and the callback it's waiting for: it fails with `cancelled`
/// at once, and the plugin cancels the callback too, while the other hooks get their callbacks'
/// answers. Hooks still waiting when the host closes the plugin's input fail with `closed`, and
/// the plugin stops once they have answered.
#[hegel::test(test_cases = 25)]
fn prop_cancelling_a_hook_reaches_it_and_its_callback(tc: TestCase) {
    let s = greeted(answers());
    let hooks = tc.draw(gs::integers::<usize>().min_value(1).max_value(4));
    let closing = tc.draw(gs::integers::<usize>().max_value(2));
    let start =
        |n: usize| s.host.send_request(method::RUN_COMMAND, &run("titles", json!({}), Some(&format!("d{n}")))).unwrap();
    let pending: Vec<Pending> = (0..hooks).map(start).collect();
    let mut callbacks: Vec<Option<Request>> = (0..hooks).map(|_| None).collect();
    for _ in 0..hooks {
        let Incoming::Request(req) = s.next() else { panic!("not a callback") };
        let n: usize = req.params["drive"].as_str().unwrap()[1..].parse().unwrap();
        callbacks[n] = Some(req);
    }
    let cancelled = tc.draw(gs::vecs(gs::integers::<usize>().max_value(hooks - 1)).unique(true).max_size(hooks));
    for (n, (p, callback)) in pending.into_iter().zip(callbacks).enumerate() {
        let callback = callback.unwrap();
        if cancelled.contains(&n) {
            p.cancel();
            assert_eq!(p.wait::<Value>(), Err(RpcError::cancelled()));
            assert!(callback.cancel.is_cancelled(), "the plugin cancelled its callback first");
            // Answered late, it's dropped.
            s.host.respond(&callback.id, Ok(json!(n)));
        } else {
            s.host.respond(&callback.id, Ok(json!(n)));
            assert_eq!(p.wait::<usize>(), Ok(n));
        }
    }
    let waiting: Vec<Pending> = (hooks..hooks + closing).map(start).collect();
    for _ in &waiting {
        assert!(matches!(s.next(), Incoming::Request(_)), "a callback");
    }
    s.host.close();
    for p in waiting {
        assert_eq!(p.wait::<Value>(), Err(RpcError::closed()));
    }
    s.served.join().unwrap();
}

/// For any of an account type's scopes, naming an access or not: echo's `ensure` asks the host
/// which it may use (`accounts/ensure`, its request as the host gets it), and answers what the host
/// does, which scopes are allowed and which declined, or its error, as it is.
#[hegel::test(test_cases = 25)]
fn prop_a_hook_asks_the_host_which_scopes_of_an_account_it_may_use(tc: TestCase) {
    let scopes: Vec<String> =
        ["read", "write", "upload"].into_iter().filter(|_| tc.draw(gs::booleans())).map(String::from).collect();
    let access = tc.draw(gs::optional(gs::sampled_from(vec!["0a1b2c3d".to_string()])));
    let ensure = EnsureAccount { kind: "mock".into(), scopes: scopes.clone(), access: access.clone() };
    let s = greeted(echo::hooks());
    let asked = json!({ "type": "mock", "scopes": scopes, "access": access });
    let pending = s.host.send_request(method::RUN_COMMAND, &run("ensure", asked, None)).unwrap();
    let Incoming::Request(req) = s.next() else { panic!("not a callback") };
    assert_eq!(req.method, method::ACCOUNTS_ENSURE);
    assert_eq!(req.params, serde_json::to_value(&ensure).unwrap());
    assert_eq!((&req.params["type"], req.params.get("access").is_some()), (&json!("mock"), access.is_some()));
    let answer = match tc.draw(gs::booleans()) {
        true => Err(RpcError::failed("scope", "it may not")),
        false => {
            let (allowed, declined) = scopes.into_iter().partition(|_| tc.draw(gs::booleans()));
            Ok(Ensured { allowed, declined })
        }
    };
    s.host.respond(&req.id, answer.clone().map(|a| serde_json::to_value(a).unwrap()));
    assert_eq!(pending.wait_timeout::<Ensured>(Duration::from_secs(10)).unwrap(), answer);
    s.stop();
}

/// A hook fetches through the host (`net/fetch`, its request as the host gets it), and sends a
/// view's rows and items in parts, which reach the host's request before its answer, in order.
#[test]
fn a_hook_fetches_through_the_host_and_sends_its_rows_in_parts() {
    let s = greeted(Hooks::new().on(|_: RunCommand, host: &Host| {
        host.partial_rows(vec![vec![json!("first")]]);
        host.partial_items(vec![crate::ListItem { label: "an item".into(), detail: None }]);
        let fetched =
            host.fetch(&Fetch { into_blob: Some("/scratch/a.jpg".into()), ..Fetch::get("https://a.org/x") })?;
        host.partial_rows(vec![vec![json!("second")], vec![json!(fetched.status)]]);
        Ok(serde_json::to_value(fetched).expect("JSON"))
    }));
    let pending = s.host.send_request_reporting(method::RUN_COMMAND, &run("echo", json!({}), None)).unwrap();
    let Incoming::Request(req) = s.next() else { panic!("not a callback") };
    assert_eq!(req.method, method::NET_FETCH);
    assert_eq!(req.params, json!({ "url": "https://a.org/x", "method": "GET", "into_blob": "/scratch/a.jpg" }));
    let answer = json!({ "status": 200, "headers": { "content-type": "image/jpeg" }, "blob": "/scratch/a.jpg" });
    s.host.respond(&req.id, Ok(answer.clone()));
    assert_eq!(pending.wait_timeout::<Value>(Duration::from_secs(10)).unwrap().unwrap(), answer);
    let parts: Vec<(Vec<Vec<Value>>, Vec<String>)> =
        pending.partials().map(|p| (p.rows, p.items.into_iter().map(|i| i.label).collect())).collect();
    assert_eq!(
        parts,
        [
            (vec![vec![json!("first")]], vec![]),
            (vec![], vec!["an item".to_string()]),
            (vec![vec![json!("second")], vec![json!(200)]], vec![])
        ]
    );
    s.stop();
}

/// For any record a hook writes, at a record key replacing a version or not, or under a key the
/// server picks: it asks the host (`atmosphere/put_record`, its request as the host gets it) and
/// answers what the host does, the record's URI and CID, or its error, as it is.
#[hegel::test(test_cases = 25)]
fn prop_a_hook_writes_a_record_through_the_host(tc: TestCase) {
    let rkey = tc.draw(gs::optional(gs::sampled_from(vec!["self".to_string(), "3lzy2ji4nms2z".into()])));
    let cid = "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm".to_string();
    let swap = rkey.as_ref().and(tc.draw(gs::optional(gs::just(cid.clone()))));
    let record = json!({ "$type": "fm.plyr.track", "title": tc.draw(gs::text().max_size(8)) });
    let put = PutRecord { collection: "fm.plyr.track".into(), rkey, record, swap };
    let asked = put.clone();
    let s = greeted(
        Hooks::new()
            .on(move |_: RunCommand, host: &Host| Ok(serde_json::to_value(host.put_record(&asked)?).expect("JSON"))),
    );
    let pending = s.host.send_request(method::RUN_COMMAND, &run("echo", json!({}), None)).unwrap();
    let Incoming::Request(req) = s.next() else { panic!("not a callback") };
    assert_eq!(req.method, method::ATMOSPHERE_PUT_RECORD);
    assert_eq!(req.params, serde_json::to_value(&put).unwrap());
    assert_eq!(
        (req.params.get("rkey").is_some(), req.params.get("swap").is_some()),
        (put.rkey.is_some(), put.swap.is_some())
    );
    let answer = match tc.draw(gs::booleans()) {
        true => Err(RpcError::failed("account", "not signed in to an Atmosphere account")),
        false => Ok(StrongRef {
            uri: format!("at://did:plc:abc/fm.plyr.track/{}", put.rkey.as_deref().unwrap_or("3m")),
            cid,
        }),
    };
    s.host.respond(&req.id, answer.clone().map(|a| serde_json::to_value(a).unwrap()));
    let answered = pending.wait_timeout::<StrongRef>(Duration::from_secs(10)).unwrap();
    assert_eq!(answered, answer);
    s.stop();
}

/// For any file a hook uploads, of any type: it asks the host (`atmosphere/upload_blob`, its
/// request as the host gets it) and answers what the host does, the blob as a record links to it,
/// or its error, as it is.
#[hegel::test(test_cases = 25)]
fn prop_a_hook_uploads_a_blob_through_the_host(tc: TestCase) {
    let mime = tc.draw(gs::sampled_from(vec!["audio/mp4".to_string(), "image/jpeg".into()]));
    let upload = UploadBlob { path: absolute("scratch/set.m4a").into(), mime };
    let asked = upload.clone();
    let s = greeted(Hooks::new().on(move |_: RunCommand, host: &Host| host.upload_blob(&asked)));
    let pending = s.host.send_request(method::RUN_COMMAND, &run("echo", json!({}), None)).unwrap();
    let Incoming::Request(req) = s.next() else { panic!("not a callback") };
    assert_eq!(req.method, method::ATMOSPHERE_UPLOAD_BLOB);
    assert_eq!(req.params, serde_json::to_value(&upload).unwrap());
    let answer = match tc.draw(gs::booleans()) {
        true => Err(RpcError::failed("account", "not signed in to an Atmosphere account")),
        false => Ok(json!({
            "$type": "blob",
            "ref": { "$link": "bafkreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm" },
            "mimeType": upload.mime,
            "size": tc.draw(gs::integers::<u32>()),
        })),
    };
    s.host.respond(&req.id, answer.clone());
    assert_eq!(pending.wait_timeout::<Value>(Duration::from_secs(10)).unwrap(), answer);
    s.stop();
}

/// For any rows and items a hook sends in parts, around a fetch of any URL: the fetch reaches the
/// host as its request, after the parts sent before it, and the parts reach the host's request in
/// order, before its answer, which is what the host's fetch answered.
#[hegel::test(test_cases = 20)]
fn prop_a_hooks_fetch_and_parts_reach_the_host_in_order(tc: TestCase) {
    let sent: Vec<(bool, String)> = tc.draw(gs::vecs(gs::tuples!(gs::booleans(), gs::text().max_size(4))).max_size(4));
    let fetched_at = tc.draw(gs::integers::<usize>().max_value(sent.len()));
    let url = format!("https://a.org/{}", tc.draw(gs::from_regex("[a-z]{0,6}").fullmatch(true)));
    let (parts, fetch) = (sent.clone(), url.clone());
    let s = greeted(Hooks::new().on(move |_: RunCommand, host: &Host| {
        let mut fetched = None;
        for (i, (row, text)) in parts.iter().enumerate() {
            if i == fetched_at {
                fetched = Some(host.fetch(&Fetch::get(fetch.clone()))?);
            }
            match row {
                true => host.partial_rows(vec![vec![json!(text)]]),
                false => host.partial_items(vec![ListItem { label: text.clone(), detail: None }]),
            }
        }
        let fetched = match fetched {
            Some(f) => f,
            None => host.fetch(&Fetch::get(fetch.clone()))?,
        };
        Ok(serde_json::to_value(fetched).expect("JSON"))
    }));
    let pending = s.host.send_request_reporting(method::RUN_COMMAND, &run("echo", json!({}), None)).unwrap();
    let Incoming::Request(req) = s.next() else { panic!("not a callback") };
    assert_eq!((req.method.as_str(), req.params.clone()), (method::NET_FETCH, json!({ "url": url, "method": "GET" })));
    let parts = || -> Vec<(bool, String)> {
        let part = |p: crate::Partial| match p.rows.is_empty() {
            true => (false, p.items[0].label.clone()),
            false => (true, p.rows[0][0].as_str().unwrap().to_string()),
        };
        pending.partials().map(part).collect()
    };
    // Those sent before the fetch are there when it is, the rest only after its answer.
    assert_eq!(parts(), sent[..fetched_at]);
    let status = tc.draw(gs::integers::<u16>().min_value(100).max_value(599));
    let answer = json!({ "status": status, "headers": {}, "body": "ok" });
    s.host.respond(&req.id, Ok(answer.clone()));
    assert_eq!(pending.wait_timeout::<Value>(Duration::from_secs(10)).unwrap().unwrap(), answer);
    assert_eq!(parts(), sent[fetched_at..]);
    s.stop();
}

/// A hook the host cancels before it calls back fails its callback at once with `cancelled`, the
/// callback never sent, and answers that.
#[hegel::test(test_cases = 10)]
fn prop_a_hook_cancelled_before_it_calls_back_isnt_called_back(tc: TestCase) {
    let s = greeted(Hooks::new().on(|req: RunCommand, host: &Host| {
        host.notify(&HostNotify { message: "started".into(), ..HostNotify::default() });
        while host.ctx().check().is_ok() {
            std::thread::yield_now();
        }
        host.call::<_, Value>("tracks.query", &json!({ "drive": req.context.drive }))
    }));
    let drive = tc.draw(gs::from_regex("[A-Z]{1,6}").fullmatch(true));
    let pending = s.host.send_request(method::RUN_COMMAND, &run("echo", json!({}), Some(&drive))).unwrap();
    let Incoming::Notification { params, .. } = s.next() else { panic!("not a notification") };
    assert_eq!(params["message"], "started");
    pending.cancel();
    assert_eq!(pending.wait::<Value>().unwrap_err(), RpcError::cancelled());
    s.call(method::DESCRIBE, json!({})).unwrap();
    assert!(s.incoming.try_recv().is_err(), "no callback was sent");
    s.stop();
}

/// A hook the host cancels before it has started never runs, and answers `cancelled`. Whether the
/// cancel comes before the hook starts is a race, so it's run until it does.
#[hegel::test(test_cases = 5)]
fn prop_a_hook_cancelled_before_it_starts_never_runs(tc: TestCase) {
    let started = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let runs = started.clone();
    let s = greeted(Hooks::new().on(move |_: RunCommand, host: &Host| {
        runs.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        host.ctx().check()?;
        Ok(Value::Null)
    }));
    let command = run("echo", json!({ "n": tc.draw(gs::integers::<i32>()) }), None);
    let never_ran = (0..1000).any(|_| {
        let before = started.load(std::sync::atomic::Ordering::SeqCst);
        let pending = s.host.send_request(method::RUN_COMMAND, &command).unwrap();
        pending.cancel();
        let got = pending.wait::<Value>();
        assert!(matches!(&got, Ok(Value::Null)) || got == Err(RpcError::cancelled()), "{got:?}");
        got.is_err() && started.load(std::sync::atomic::Ordering::SeqCst) == before
    });
    assert!(never_ran, "the cancel never came first");
    s.stop();
}

/// A service starts, and a source reads its library, only for one the manifest declares: one it
/// doesn't is refused saying so.
#[hegel::test(test_cases = 10)]
fn prop_a_service_or_source_runs_only_when_declared(tc: TestCase) {
    let manifest = echo_changed(|m| {
        ask_first(m, "fs:read");
        contribute(m, "services", json!({ "name": "beat", "title": "Beat" }));
        contribute(m, "sources", json!({ "name": "beat", "title": "Beat" }));
    });
    let hooks = Hooks::new().on(|_: crate::StartService, _: &Host| Ok(()));
    let s = start_with(manifest, hooks.on(|_: ReadLibrary, _: &Host| Ok(LibraryPage::default())));
    s.host.request::<_, HelloReply>(method::HELLO, &hello(PROTOCOL_VERSION, &[])).unwrap();
    let other = tc.draw(gs::from_regex("[a-z]{1,6}").fullmatch(true).filter(|n: &String| n != "beat"));
    for (method, what, answer) in
        [(method::SERVICE_START, "service", Value::Null), (method::READ_LIBRARY, "source", json!({}))]
    {
        let asked = |name: &str| json!({ "service": name, "source": name, "roots": [] });
        assert_eq!(s.call(method, asked("beat")), Ok(answer));
        let e = s.call(method, asked(&other)).unwrap_err();
        assert_eq!(e.message, format!("invalid params: the manifest declares no {what} {other:?}"));
    }
    s.stop();
}
