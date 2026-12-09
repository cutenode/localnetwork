//! A plugin's events (`event/notify`), the services it runs (`service/start`) and what it tells
//! the user (`host/notify`).

use serde_json::Map;

use super::*;
use crate::{
    AnalyzeAction, DriveAction, EventName, EventNotify, ExportAction, FetchAction, HostAction, HostNotify,
    MAX_SUGGESTED_PARAMS, ProviderKind, StartService, Suggested, Suggestion,
};

/// The echo plugin's manifest, with a service.
fn with_service() -> String {
    format!("{}\n[[contributes.services]]\nname = \"beat\"\ntitle = \"Beat\"\n", echo::MANIFEST)
}

/// What it sends the host next, a notification: its method and params.
fn notified(s: &Session) -> (String, Value) {
    match s.next() {
        Incoming::Notification { method, params } => (method, params),
        Incoming::Request(req) => panic!("a request: {}", req.method),
    }
}

/// Each event, after `hello`, is handled in the order it came, by a handler that reads through
/// the host and tells the user; one sent before `hello` is dropped.
#[test]
fn events_are_handled_in_order_after_hello() {
    let hooks = Hooks::new().on_event(|e: EventNotify, host: &Host| {
        let drive = e.drive.clone().unwrap_or_default();
        let tracks: Value = host.call("tracks.query", &json!({ "drive": drive }))?;
        let message = format!("{} {} {}", e.event.name(), drive, tracks["total"]);
        let operation = Some(Suggested { name: "playlist".into(), params: json!({ "name": drive }) });
        host.notify(&HostNotify { message, operation, action: None });
        Ok(())
    });
    let s = start(hooks);
    let event =
        |drive: &str| EventNotify { event: EventName::DriveMounted, drive: Some(drive.into()), payload: json!({}) };
    s.host.notify(method::EVENT_NOTIFY, &event("early"));
    let reply: HelloReply = s.host.request(method::HELLO, &hello(PROTOCOL_VERSION, &[])).unwrap();
    assert_eq!(
        reply.features,
        ["accounts", "analysis", "events", "atmosphere", "blobs", "net", "choose", "views", "plans"]
    );
    for drive in ["A", "B"] {
        s.host.notify(method::EVENT_NOTIFY, &event(drive));
    }
    for drive in ["A", "B"] {
        s.answer_tracks_query();
        let (method, params) = notified(&s);
        assert_eq!(method, method::HOST_NOTIFY);
        let notice: HostNotify = serde_json::from_value(params).unwrap();
        assert_eq!(notice.message, format!("drive.mounted {drive} 1"));
        assert_eq!(notice.operation.unwrap().params, json!({ "name": drive }));
    }
    s.stop();
}

/// An event its handler fails on, or panics on, is the plugin's to log: the next is handled.
#[test]
fn a_failing_event_doesnt_stop_the_next() {
    let hooks = Hooks::new().on_event(|e: EventNotify, host: &Host| match e.drive.as_deref() {
        Some("fails") => Err(RpcError::failed("invalid", "no")),
        Some("panics") => panic!("a handler that panics"),
        _ => {
            host.notify(&HostNotify { message: "next".into(), ..HostNotify::default() });
            Ok(())
        }
    });
    let s = greeted(hooks);
    for drive in ["fails", "panics", "fine"] {
        let event = EventNotify { event: EventName::PlanApplied, drive: Some(drive.into()), payload: Value::Null };
        s.host.notify(method::EVENT_NOTIFY, &event);
    }
    let (_, params) = notified(&s);
    assert_eq!(params["message"], "next");
    s.stop();
}

/// A service runs until the host cancels it, telling the user as it goes, then answers that it
/// was cancelled; one the manifest doesn't declare is refused.
#[test]
fn a_service_runs_until_cancelled() {
    let service = |req: StartService, host: &Host| -> Result<(), RpcError> {
        host.notify(&HostNotify { message: format!("{} started", req.service), ..HostNotify::default() });
        loop {
            host.ctx().check()?;
            std::thread::sleep(Duration::from_millis(5));
        }
    };
    let s = start_with(with_service(), Hooks::new().on(service));
    let reply: HelloReply = s.host.request(method::HELLO, &hello(PROTOCOL_VERSION, &[])).unwrap();
    assert_eq!(
        reply.features,
        ["accounts", "analysis", "atmosphere", "services", "blobs", "net", "choose", "views", "plans"]
    );
    let e = s.call(method::SERVICE_START, json!({ "service": "other" })).unwrap_err();
    assert_eq!(e.message, "invalid params: the manifest declares no service \"other\"");
    let running = s.host.send_request(method::SERVICE_START, &json!({ "service": "beat" })).unwrap();
    assert_eq!(notified(&s).1["message"], "beat started");
    assert!(running.wait_timeout::<Value>(Duration::from_millis(100)).is_none(), "it's still running");
    running.cancel();
    let e = running.wait::<Value>().unwrap_err();
    assert_eq!(e.kind(), Some("cancelled"));
    s.stop();
}

/// The host's actions echo has contributions for (its metadata provider, its exporter and its
/// analyzer), on the drive `USB`.
fn echo_actions() -> Vec<HostAction> {
    let drive = "USB".to_string();
    let fetch = FetchAction { drive: drive.clone(), tracks: vec![1, 2], provider: Some("tags".into()) };
    let options = Map::from_iter([("loud".to_string(), json!(true))]);
    let export =
        ExportAction { format: "echo-m3u".into(), drive: Some(drive.clone()), options, ..ExportAction::default() };
    let analyze = AnalyzeAction { analyzer: "size".into(), drive, tracks: Vec::new() };
    vec![HostAction::TrackFetch(fetch), HostAction::Export(export), HostAction::Analyze(analyze)]
}

/// Echo's event handler suggests each of the host's actions it has contributions for, and the
/// host reads each back as it was sent; fetching cover art, which it has no provider of, it can
/// send, but the host refuses it.
#[test]
fn a_plugin_suggests_the_hosts_actions_on_its_own_contributions() {
    let art = HostAction::ArtFetch(FetchAction { drive: "USB".into(), ..FetchAction::default() });
    let actions: Vec<HostAction> = echo_actions().into_iter().chain([art]).collect();
    let sent = actions.clone();
    let hooks = echo::hooks().on_event(move |e: EventNotify, host: &Host| {
        let n = e.payload["n"].as_u64().unwrap() as usize;
        host.notify(&HostNotify::action(format!("suggestion {n}"), &sent[n]));
        Ok(())
    });
    let s = greeted(hooks);
    let manifest = Manifest::parse(echo::MANIFEST).unwrap();
    for (n, action) in actions.iter().enumerate() {
        let event =
            EventNotify { event: EventName::DriveMounted, drive: Some("USB".into()), payload: json!({ "n": n }) };
        s.host.notify(method::EVENT_NOTIFY, &event);
        let (method, params) = notified(&s);
        assert_eq!((method.as_str(), &params["message"]), (method::HOST_NOTIFY, &json!(format!("suggestion {n}"))));
        let notice: HostNotify = serde_json::from_value(params).unwrap();
        let taken = notice.suggestion(&manifest);
        match action {
            HostAction::ArtFetch(_) => {
                let refused = "it suggests the action \"art.fetch\", which it can't: no artwork provider";
                assert_eq!(taken, Err(refused.into()));
            }
            _ => assert_eq!(taken, Ok(Some(Suggestion::Action(action.clone())))),
        }
    }
    s.stop();
}

/// The host refuses a suggestion the plugin may not make, saying why: an action on an exporter,
/// an analyzer or a provider that isn't its own, on what its exporter doesn't take, with params
/// the action doesn't take, one that isn't an action, one only the host takes (`pull`, `sync`),
/// both an operation and an action, and params too long. An operation alone is as it was.
#[test]
fn a_suggestion_the_plugin_may_not_make_is_refused() {
    let m = Manifest::parse(echo::MANIFEST).unwrap();
    let action = |name: &str, params: Value| HostNotify {
        message: "m".into(),
        operation: None,
        action: Some(Suggested { name: name.into(), params }),
    };
    let long = json!({ "drive": "x".repeat(MAX_SUGGESTED_PARAMS) });
    let playlist = Suggested { name: "playlist".into(), params: json!({ "name": "x" }) };
    let cases = [
        (
            action("export", json!({ "format": "xml", "drive": "USB" })),
            "\"export\", which it can't: no exporter \"xml\"",
        ),
        (
            action("export", json!({ "format": "echo-m3u", "set": "last" })),
            "\"export\", which it can't: its exporter \"echo-m3u\" doesn't write out a set",
        ),
        (
            action("analyze", json!({ "analyzer": "tempo", "drive": "USB" })),
            "\"analyze\", which it can't: no analyzer \"tempo\"",
        ),
        (
            action("track.fetch", json!({ "drive": "USB", "provider": "musicbrainz" })),
            "\"track.fetch\", which it can't: no metadata provider \"musicbrainz\"",
        ),
        (
            action("track.fetch", json!({ "drive": "USB", "output": "/tmp" })),
            "\"track.fetch\", which it can't: unknown field `output`",
        ),
        (action("track.fetch", json!(["USB"])), "\"track.fetch\" with params that aren't an object"),
        (action("delete", json!({})), "\"delete\", which it can't: unknown variant `delete`"),
        (action("pull", json!({ "drive": "USB" })), "\"pull\", which it can't: it's the host's own"),
        (action("sync", json!({ "drive": "USB" })), "\"sync\", which it can't: it's the host's own"),
        (action("analyze", long), "\"analyze\" with params longer than 65536 bytes"),
        (
            action("analyze", json!({ "analyzer": "size", "drive": "/Users/me/OldBackup" })),
            "\"analyze\", which it can't: \"/Users/me/OldBackup\" isn't a drive's id or name",
        ),
        (
            action("export", json!({ "format": "echo-m3u", "drive": "~" })),
            "\"export\", which it can't: \"~\" isn't a drive's id or name",
        ),
        (
            action("track.fetch", json!({ "drive": "..\\USB" })),
            "\"track.fetch\", which it can't: \"..\\\\USB\" isn't a drive's id or name",
        ),
    ];
    for (notice, why) in cases {
        let refused = notice.suggestion(&m).unwrap_err();
        assert!(refused.starts_with(&format!("it suggests the action {why}")), "{refused}");
    }
    let both = HostNotify { operation: Some(playlist.clone()), ..action("analyze", json!({})) };
    assert_eq!(both.suggestion(&m), Err("it suggests both an operation and an action".into()));
    let operation = HostNotify { operation: Some(playlist.clone()), ..HostNotify::default() };
    assert_eq!(operation.suggestion(&m), Ok(Some(Suggestion::Operation(playlist))));
}

/// An export of a set is taken for an exporter whose sources include sets, and refused for one that
/// writes out a drive's library alone; one naming both a set and a mix is refused either way.
#[test]
fn a_suggested_export_takes_a_source_its_exporter_writes_out() {
    let lists = "\n[[contributes.exporters]]\nformat = \"lists\"\ntitle = \"Lists\"\nextension = \"txt\"\nsource = [\"drive\", \"set\"]\n";
    let manifest = echo::MANIFEST.replacen(
        r#"capabilities = ["library:read""#,
        r#"capabilities = ["sets:read", "library:read""#,
        1,
    );
    let m = Manifest::parse(&(manifest + lists)).unwrap();
    let export = |format: &str, params: Value| {
        let mut params = params;
        params["format"] = json!(format);
        let action = Some(Suggested { name: "export".into(), params });
        HostNotify { message: "m".into(), operation: None, action }.suggestion(&m)
    };
    let set = ExportAction { format: "lists".into(), set: Some("last".into()), ..ExportAction::default() };
    assert_eq!(export("lists", json!({ "set": "last" })), Ok(Some(Suggestion::Action(HostAction::Export(set)))));
    assert!(matches!(export("lists", json!({ "drive": "USB" })), Ok(Some(_))));
    let refused =
        "it suggests the action \"export\", which it can't: its exporter \"echo-m3u\" doesn't write out a set";
    assert_eq!(export("echo-m3u", json!({ "set": "last" })), Err(refused.into()));
    let both = export("lists", json!({ "set": "last", "mix": "1" })).unwrap_err();
    assert!(both.ends_with("it names both a set and a mix"), "{both}");
}

/// For any action suggested, the host takes it exactly when it's one of the host's actions with
/// params it takes, on echo's own contributions, alone and short enough, and then as it was sent:
/// anything else is refused, saying so, and never taken.
#[hegel::test(test_cases = 200)]
fn prop_only_actions_on_the_plugins_own_contributions_are_taken(tc: TestCase) {
    let m = Manifest::parse(echo::MANIFEST).unwrap();
    let name: &str =
        tc.draw(gs::sampled_from(vec!["art.fetch", "track.fetch", "export", "analyze", "pull", "sync", "delete"]));
    let fields = [
        (
            "drive",
            json!(tc.draw(gs::sampled_from(vec!["USB", "My drive", "/Users/me/OldBackup", "~", "..", "C:\\USB", ""]))),
        ),
        ("tracks", json!(tc.draw(gs::vecs(gs::integers::<u32>()).min_size(1).max_size(3)))),
        ("provider", json!(tc.draw(gs::sampled_from(vec!["tags", "covers"])))),
        ("format", json!(tc.draw(gs::sampled_from(vec!["echo-m3u", "xml"])))),
        ("set", json!("last")),
        ("mix", json!("1")),
        ("analyzer", json!(tc.draw(gs::sampled_from(vec!["size", "tempo"])))),
        ("options", json!({ "loud": tc.draw(gs::booleans()) })),
        ("output", json!("/Volumes/USB")),
    ];
    // What the action takes, mostly, and now and then what it doesn't.
    let takes: &[&str] = match name {
        "art.fetch" | "track.fetch" => &["drive", "tracks", "provider"],
        "export" => &["format", "drive", "options"],
        "pull" | "sync" => &["drive"],
        _ => &["analyzer", "drive", "tracks"],
    };
    let mut params: Map<String, Value> = fields
        .into_iter()
        .filter(|(k, _)| tc.draw(gs::weighted_booleans(if takes.contains(k) { 0.8 } else { 0.1 })))
        .map(|(k, v)| (k.to_string(), v))
        .collect();
    let (both, long) = (tc.draw(gs::weighted_booleans(0.1)), tc.draw(gs::weighted_booleans(0.1)));
    if long {
        params.insert("drive".into(), json!("x".repeat(MAX_SUGGESTED_PARAMS)));
    }
    // A drive by id or name: a path would be taken for a folder.
    let named = params.get("drive").and_then(Value::as_str).is_none_or(|d| {
        !d.is_empty() && !d.contains('/') && !d.contains('\\') && !d.starts_with('.') && !d.starts_with('~')
    });
    let has = |k: &str| params.contains_key(k) && (k != "drive" || named);
    let only = |takes: &[&str]| params.keys().all(|k| takes.contains(&k.as_str()));
    let is = |k: &str, v: &str| params.get(k) == Some(&json!(v));
    let fits = match name {
        "track.fetch" => {
            has("drive") && only(&["drive", "tracks", "provider"]) && (!has("provider") || is("provider", "tags"))
        }
        "export" => {
            is("format", "echo-m3u")
                && has("drive")
                && !has("set")
                && !has("mix")
                && only(&["format", "drive", "options"])
        }
        "analyze" => is("analyzer", "size") && has("drive") && only(&["analyzer", "drive", "tracks"]),
        // No artwork provider, the host's own, and no such action.
        _ => false,
    };
    let taken = fits && !both && !long;
    let params = Value::Object(params);
    let operation = both.then(|| Suggested { name: "playlist".into(), params: json!({ "name": "x" }) });
    let notice = HostNotify {
        message: "m".into(),
        operation,
        action: Some(Suggested { name: name.into(), params: params.clone() }),
    };
    match notice.suggestion(&m) {
        Ok(Some(Suggestion::Action(a))) => {
            assert!(taken, "{a:?} taken");
            assert_eq!(serde_json::to_value(&a).unwrap(), json!({ "name": name, "params": params }));
        }
        Ok(other) => panic!("{other:?}"),
        Err(why) => assert!(!taken && why.starts_with("it suggests "), "{why}"),
    }
}

/// For any event, its drive's tracks may be new exactly when it's about a drive and is
/// `drive.mounted` with an export (its payload's `has_export` not false), or `drive.changed` with
/// its payload's `changed` saying `databases`.
#[hegel::test(test_cases = 100)]
fn prop_new_tracks_are_a_drive_plugged_in_or_its_databases_changed(tc: TestCase) {
    let event = tc.draw(gs::sampled_from(EventName::ALL.to_vec()));
    let drive: Option<String> = tc.draw(gs::optional(gs::sampled_from(vec!["USB".to_string(), "1f0e".into()])));
    let changed: Vec<String> =
        tc.draw(gs::vecs(gs::sampled_from(vec!["databases".to_string(), "state".into()])).max_size(2));
    let payload = match tc.draw(gs::integers::<u8>().max_value(2)) {
        0 => json!({ "changed": changed }),
        1 => json!({ "name": "USB", "has_export": tc.draw(gs::booleans()) }),
        _ => json!({ "name": "USB" }),
    };
    let databases = payload["changed"].as_array().is_some_and(|c| c.contains(&json!("databases")));
    let export = payload.get("has_export") != Some(&json!(false));
    let e = EventNotify { event, drive: drive.clone(), payload };
    let new = (event == EventName::DriveChanged && databases) || (event == EventName::DriveMounted && export);
    assert_eq!(e.new_tracks(), drive.as_deref().filter(|_| new));
}

/// An action on the most tracks a suggestion names, every id as long as one can be, is short
/// enough for the host to take.
#[test]
fn the_most_tracks_suggested_fit_the_params() {
    let m = Manifest::parse(echo::MANIFEST).unwrap();
    let tracks = vec![u32::MAX; crate::MAX_SUGGESTED_TRACKS];
    let analyze = HostAction::Analyze(AnalyzeAction { analyzer: "size".into(), drive: "USB".into(), tracks });
    let taken = HostNotify::action("m", &analyze).suggestion(&m);
    assert_eq!(taken, Ok(Some(Suggestion::Action(analyze))));
}

/// Any action names the drive it's on, as its params do, and the tracks it's for, when it has
/// them, which a host may rename as it knows them; a fetch says its kind of provider.
#[hegel::test(test_cases = 50)]
fn prop_an_action_names_its_drive_and_tracks(tc: TestCase) {
    let drive = tc.draw(gs::text().max_size(6));
    let tracks: Vec<u32> = tc.draw(gs::vecs(gs::integers::<u32>()).max_size(3));
    let fetch = FetchAction { drive: drive.clone(), tracks: tracks.clone(), provider: None };
    let export_drive = tc.draw(gs::optional(gs::text().max_size(6)));
    let actions = [
        (HostAction::ArtFetch(fetch.clone()), Some(drive.clone()), Some(tracks.clone())),
        (HostAction::TrackFetch(fetch), Some(drive.clone()), Some(tracks.clone())),
        (
            HostAction::Export(ExportAction {
                format: "echo-m3u".into(),
                drive: export_drive.clone(),
                ..Default::default()
            }),
            export_drive,
            None,
        ),
        (
            HostAction::Analyze(AnalyzeAction {
                analyzer: "size".into(),
                drive: drive.clone(),
                tracks: tracks.clone(),
            }),
            Some(drive.clone()),
            Some(tracks),
        ),
        (HostAction::Pull(DriveAction { drive: drive.clone() }), Some(drive.clone()), None),
        (HostAction::Sync(DriveAction { drive: drive.clone() }), Some(drive), None),
    ];
    for (mut action, drive, tracks) in actions {
        assert_eq!(action.drive(), drive.as_deref());
        let kind = match &action {
            HostAction::ArtFetch(f) => Some((ProviderKind::Artwork, f.clone())),
            HostAction::TrackFetch(f) => Some((ProviderKind::Metadata, f.clone())),
            _ => None,
        };
        assert_eq!(action.fetch().map(|(k, f)| (k, f.clone())), kind);
        let (named, which) = action.scope_mut();
        assert_eq!((named.cloned(), which.cloned()), (drive.clone(), tracks.clone()));
        let (named, which) = action.scope_mut();
        if let Some(named) = named {
            named.push('!');
        }
        if let Some(which) = which {
            which.push(7);
        }
        assert_eq!(action.drive().map(str::to_string), drive.map(|d| format!("{d}!")));
        let renamed = match &action {
            HostAction::ArtFetch(f) | HostAction::TrackFetch(f) => Some(f.tracks.clone()),
            HostAction::Analyze(a) => Some(a.tracks.clone()),
            _ => None,
        };
        assert_eq!(renamed, tracks.map(|t| [t, vec![7]].concat()));
    }
}

/// An export suggested with any options is taken exactly when its exporter's options schema
/// takes them, and refused, saying so, when it names no drive, set or mix at all.
#[hegel::test(test_cases = 50)]
fn prop_an_export_takes_options_its_exporter_takes_and_names_a_source(tc: TestCase) {
    let loud = "\n[[contributes.exporters]]\nformat = \"loud\"\ntitle = \"Loud\"\nextension = \"txt\"\n\
                options = { type = \"object\", properties = { loud = { type = \"boolean\" } } }\n";
    let m = Manifest::parse(&format!("{}{loud}", echo::MANIFEST)).unwrap();
    let suggest = |params: Value| {
        let action = Some(Suggested { name: "export".into(), params });
        HostNotify { message: "m".into(), operation: None, action }.suggestion(&m)
    };
    let given = match tc.draw(gs::booleans()) {
        true => json!(tc.draw(gs::booleans())),
        false => json!(tc.draw(gs::text().max_size(4))),
    };
    let taken = suggest(json!({ "format": "loud", "drive": "USB", "options": { "loud": given } }));
    match given.is_boolean() {
        true => assert!(matches!(taken, Ok(Some(Suggestion::Action(HostAction::Export(_))))), "{taken:?}"),
        false => {
            let refused = taken.unwrap_err();
            assert!(refused.starts_with("it suggests the action \"export\", which it can't: options: "), "{refused}");
        }
    }
    let format = tc.draw(gs::sampled_from(vec!["loud", "echo-m3u"]));
    let nowhere = suggest(json!({ "format": format })).unwrap_err();
    assert_eq!(nowhere, "it suggests the action \"export\", which it can't: it names no drive, set or mix");
    let mix = suggest(json!({ "format": format, "mix": tc.draw(gs::text().max_size(4)) })).unwrap_err();
    assert_eq!(
        mix,
        format!("it suggests the action \"export\", which it can't: its exporter {format:?} doesn't write out a mix")
    );
}

/// Any action the host knows, suggested in a line, reads back as it was sent when it's on echo's
/// own contributions; one on an analyzer, a provider, or a set and a mix it hasn't, with params
/// that aren't an object, is refused saying so; and echo's own operation is taken as it was sent.
#[hegel::test(test_cases = 30)]
fn prop_actions_and_operations_are_taken_only_on_the_plugins_own(tc: TestCase) {
    let m = Manifest::parse(echo::MANIFEST).unwrap();
    let drive = tc.draw(gs::from_regex("[A-Z][a-z]{0,5}").fullmatch(true));
    let tracks: Vec<u32> = tc.draw(gs::vecs(gs::integers::<u32>()).max_size(3));
    let message = tc.draw(gs::text().max_size(8));
    let tags = Some("tags".to_string());
    for action in [
        HostAction::TrackFetch(FetchAction { drive: drive.clone(), tracks: tracks.clone(), provider: None }),
        HostAction::TrackFetch(FetchAction { drive: drive.clone(), tracks: tracks.clone(), provider: tags }),
        HostAction::Analyze(AnalyzeAction { analyzer: "size".into(), drive: drive.clone(), tracks }),
    ] {
        let notice = HostNotify::action(message.clone(), &action);
        assert_eq!(notice.message, message);
        assert_eq!(notice.suggestion(&m), Ok(Some(Suggestion::Action(action))));
    }
    let analyzer =
        tc.draw(gs::from_regex("[a-z]{1,6}").fullmatch(true).filter(|a: &String| a != "size" && a != "tags"));
    let (set, mix) = (tc.draw(gs::text().max_size(4)), tc.draw(gs::text().max_size(4)));
    let refused = [
        (
            HostAction::ArtFetch(FetchAction { drive: drive.clone(), ..FetchAction::default() }),
            "no artwork provider".to_string(),
        ),
        (
            HostAction::TrackFetch(FetchAction {
                drive: drive.clone(),
                provider: Some(analyzer.clone()),
                ..FetchAction::default()
            }),
            format!("no metadata provider {analyzer:?}"),
        ),
        (
            HostAction::Export(ExportAction {
                format: analyzer.clone(),
                drive: Some(drive.clone()),
                ..ExportAction::default()
            }),
            format!("no exporter {analyzer:?}"),
        ),
        (
            HostAction::Analyze(AnalyzeAction { analyzer: analyzer.clone(), drive: drive.clone(), tracks: Vec::new() }),
            format!("no analyzer {analyzer:?}"),
        ),
        (
            HostAction::Export(ExportAction {
                format: "echo-m3u".into(),
                set: Some(set.clone()),
                mix: Some(mix),
                ..ExportAction::default()
            }),
            "it names both a set and a mix".into(),
        ),
        (
            HostAction::Export(ExportAction { format: "echo-m3u".into(), set: Some(set), ..ExportAction::default() }),
            "its exporter \"echo-m3u\" doesn't write out a set".into(),
        ),
    ];
    for (action, why) in refused {
        let name = serde_json::to_value(&action).unwrap()["name"].clone();
        let said = format!("it suggests the action {name}, which it can't: {why}");
        assert_eq!(HostNotify::action(message.clone(), &action).suggestion(&m), Err(said));
    }
    let params = json!([tc.draw(gs::integers::<i64>())]);
    let notice = HostNotify {
        message: message.clone(),
        operation: None,
        action: Some(Suggested { name: "analyze".into(), params }),
    };
    let said = "it suggests the action \"analyze\" with params that aren't an object";
    assert_eq!(notice.suggestion(&m), Err(said.into()));
    let playlist = Suggested { name: "playlist".into(), params: json!({ "name": tc.draw(gs::text().max_size(6)) }) };
    let notice = HostNotify { message, operation: Some(playlist.clone()), action: None };
    assert_eq!(notice.suggestion(&m), Ok(Some(Suggestion::Operation(playlist))));
}

/// Every event says its name as a manifest writes it; a notice suggesting nothing suggests
/// nothing, and one suggesting an operation the plugin hasn't is refused.
#[hegel::test(test_cases = 20)]
fn prop_events_say_their_names_and_notices_suggest_only_the_plugins_operations(tc: TestCase) {
    for event in EventName::ALL {
        assert_eq!(json!(event.name()), serde_json::to_value(event).unwrap());
    }
    let m = Manifest::parse(echo::MANIFEST).unwrap();
    let message = tc.draw(gs::text().max_size(8));
    assert_eq!(HostNotify { message: message.clone(), ..HostNotify::default() }.suggestion(&m), Ok(None));
    let name = tc.draw(gs::from_regex("[a-z]{1,8}").fullmatch(true).filter(|n: &String| n != "playlist"));
    let operation = Some(Suggested { name: name.clone(), params: json!({}) });
    let refused = HostNotify { message, operation, action: None }.suggestion(&m);
    assert_eq!(refused, Err(format!("it suggests {name:?}, which isn't one of its operations")));
}

/// Events, after `hello`, are each handled in the order they came, whatever the one before did:
/// answered, failed, panicked, or never reached its handler, its params not an event's. A handler
/// reads the manifest it's served with.
#[hegel::test(test_cases = 20)]
fn prop_events_are_handled_in_order_whatever_the_one_before_did(tc: TestCase) {
    let hooks = Hooks::new().on_event(|e: EventNotify, host: &Host| {
        let n = e.payload["n"].as_u64().unwrap_or_default();
        match e.drive.as_deref() {
            Some("fails") => Err(RpcError::failed("invalid", "no")),
            Some("panics") => panic!("a handler that panics"),
            _ => {
                host.notify(&HostNotify { message: format!("{} {n}", host.manifest().id), ..HostNotify::default() });
                Ok(())
            }
        }
    });
    let s = greeted(hooks);
    let outcomes = tc.draw(gs::vecs(gs::sampled_from(vec!["fine", "fails", "panics", "unread"])).max_size(5));
    let mut told = Vec::new();
    for (n, outcome) in outcomes.iter().chain([&"fine"]).enumerate() {
        let event = match *outcome {
            "unread" => json!({ "event": "drive.exploded", "payload": { "n": n } }),
            drive => json!({ "event": "drive.mounted", "drive": drive, "payload": { "n": n } }),
        };
        s.host.notify(method::EVENT_NOTIFY, &event);
        if *outcome == "fine" {
            told.push(format!("echo {n}"));
        }
    }
    for message in told {
        let (method, params) = notified(&s);
        assert_eq!((method.as_str(), params["message"].as_str()), (method::HOST_NOTIFY, Some(message.as_str())));
    }
    s.stop();
}

/// An event's handler calling back once the host has closed the plugin's input fails with
/// `closed`: the call it was waiting on, and any it makes after, which isn't sent.
#[hegel::test(test_cases = 10)]
fn prop_an_events_callbacks_fail_once_the_host_closes(tc: TestCase) {
    let hooks = Hooks::new().on_event(|e: EventNotify, host: &Host| {
        let query = json!({ "drive": e.drive });
        let waited = host.call::<_, Value>("tracks.query", &query).unwrap_err();
        let after = host.call::<_, Value>("tracks.query", &query).unwrap_err();
        host.notify(&HostNotify { message: format!("{:?} {:?}", waited.kind(), after.kind()), ..Default::default() });
        Ok(())
    });
    let s = greeted(hooks);
    let drive = tc.draw(gs::from_regex("[A-Z]{1,6}").fullmatch(true));
    s.host.notify(method::EVENT_NOTIFY, &json!({ "event": "drive.mounted", "drive": drive }));
    let Incoming::Request(req) = s.next() else { panic!("not a callback") };
    assert_eq!((req.method.as_str(), &req.params["drive"]), ("tracks.query", &json!(drive)));
    s.host.close();
    let (_, params) = notified(&s);
    assert_eq!(params["message"], "Some(\"closed\") Some(\"closed\")");
    s.served.join().unwrap();
}
