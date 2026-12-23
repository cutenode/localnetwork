//! Events (`event/notify`) told to the plugins listening for them, and what they tell the user
//! back (`host/notify`).

use std::time::{Duration, Instant};

use locallibrary::api::{JobEvent, Notice, WatchAction};
use locallibrary::plugin::{Event, Options, PluginNotice, forget_suggested, keep_suggested, suggested};
use locallibrary::watch::{MountedDrive, WatchEvent};
use loclib_plugin::{
    AnalyzeAction, EventName, ExportAction, FetchAction, HostAction, HostNotify, Suggested, Suggestion,
};
use serde_json::json;

use super::*;

/// The echo plugin's manifest, listening for `on` (its capabilities allowing it).
pub(super) fn listening(on: &[&str]) -> String {
    let m =
        crate::manifests::also_asking(echo(), &["events:drives", "events:jobs", "events:plans", "events:collection"]);
    text(&crate::manifests::push(m, "/contributes/events", json!({ "on": on })))
}

/// The plugins `specs` makes, and what they tell the user.
pub(super) fn told(
    specs: impl FnOnce(&Path) -> Vec<PluginSpec>,
    options: Options,
) -> (Fixture, Arc<Mutex<Vec<PluginNotice>>>) {
    let notices = Arc::new(Mutex::new(Vec::new()));
    let kept = notices.clone();
    let options = Options { notices: Arc::new(move |n| kept.lock().unwrap().push(n)), ..options };
    (Fixture::new(specs, options), notices)
}

/// The fixture drive, as the watcher describes it.
fn mounted(f: &Fixture) -> MountedDrive {
    let id = locallibrary::Device::open(&f.drive).unwrap().id();
    MountedDrive { root: f.drive.clone(), id, name: "USB".into(), has_export: true }
}

/// What the plugin logged of the events it was told of: each one's name, drive and payload.
fn heard(f: &Fixture) -> Vec<(String, String, Value)> {
    let logs = f.logs.lock().unwrap();
    let heard = logs.iter().filter_map(|(_, l)| {
        let mut said = l.strip_prefix("event ")?.splitn(3, ' ');
        let (name, drive) = (said.next()?.to_string(), said.next()?.to_string());
        Some((name, drive, serde_json::from_str(said.next()?).ok()?))
    });
    heard.collect()
}

/// A plugin is told of an event it listens for, by the drive's id and without where the drive
/// is, and tells the user it heard it, suggesting one of its operations; an event it doesn't
/// listen for isn't sent, and a plugin listening for nothing isn't started.
#[test]
fn a_plugin_is_told_of_what_it_listens_for() {
    let (f, notices) = told(
        |dir| {
            let other = ECHO.replace("\"id\": \"echo\"", "\"id\": \"other\"");
            vec![spec(dir, &listening(&["drive.mounted", "job.finished"]), &[]), spec(dir, &other, &[])]
        },
        Options::default(),
    );
    let drive = mounted(&f);
    assert!(f.plugins.listens(EventName::DriveMounted));
    assert!(!f.plugins.listens(EventName::DriveUnmounted));
    for notice in
        [Notice::Watch(WatchEvent::Detached(drive.clone())), Notice::Watch(WatchEvent::Attached(drive.clone()))]
    {
        for event in Event::of(&notice) {
            f.plugins.deliver(&event, Some(&f.vault));
        }
    }
    let finished = JobEvent::Finished { id: json!(7), method: "sync.apply".into(), ok: true, kind: None };
    for event in Event::of(&Notice::Job(finished)) {
        f.plugins.deliver(&event, Some(&f.vault));
    }
    eventually("it hears both", || heard(&f).len() == 2);
    let id = drive.id.unwrap().to_string();
    let said = heard(&f);
    let payload = json!({ "id": id, "name": "USB", "has_export": true });
    assert_eq!(said[0], ("drive.mounted".into(), id.clone(), payload));
    assert_eq!(said[1], ("job.finished".into(), "-".into(), json!({ "id": 7, "method": "sync.apply", "ok": true })));
    eventually("it tells the user", || notices.lock().unwrap().len() == 2);
    let suggested = Suggested { name: "playlist".into(), params: json!({ "name": "drive.mounted" }) };
    let first = PluginNotice {
        plugin: "echo".into(),
        message: "heard drive.mounted".into(),
        suggests: Some(Suggestion::Operation(suggested)),
    };
    assert_eq!(notices.lock().unwrap()[0], first);
    assert!(!f.plugins.is_running("other"), "listening for nothing, it isn't started");
}

/// A drive pulled is `drive.pulled`, and one back from a set `set.returned` too; a plan applied
/// is `plan.applied`, on the drive it wrote. What else the sidecar says, plugins aren't told.
#[test]
fn events_are_what_the_host_says_happens() {
    let drive = MountedDrive { root: "/Volumes/USB".into(), id: None, name: "USB".into(), has_export: true };
    let changed = WatchEvent::Changed { drive: drive.clone(), changed: vec![locallibrary::watch::DriveChange::State] };
    let names = |n: Notice| Event::of(&n).into_iter().map(|e| (e.name, e.drive)).collect::<Vec<_>>();
    assert_eq!(names(Notice::Watch(changed)), [(EventName::DriveChanged, Some("USB".into()))]);
    let vault = WatchEvent::VaultChanged { root: "/vault".into(), changed: vec!["sets"] };
    assert_eq!(names(Notice::Watch(vault)), []);
    for (watched, name) in [
        (WatchEvent::CollectionChanged, EventName::CollectionChanged),
        (WatchEvent::RekordboxStarted, EventName::RekordboxStarted),
        (WatchEvent::RekordboxQuit, EventName::RekordboxQuit),
    ] {
        assert_eq!(names(Notice::Watch(watched)), [(name, None)]);
    }
    let waiting = WatchAction::Waiting { drive: drive.clone(), reason: "locked".into() };
    assert_eq!(names(Notice::Watched(waiting)), []);
    let started =
        JobEvent::Started { id: json!(1), method: "drives.list".into(), started: loclib_model::timestamp::now() };
    assert_eq!(names(Notice::Job(started)), []);
}

/// Once too many events wait for a plugin the oldest are dropped, saying so, and adding one never
/// waits for the plugin, even one slow to start: the one it's sending goes once it has, then the
/// newest that waited.
#[test]
fn a_plugins_events_wait_in_a_queue_of_their_own() {
    let mut go = PathBuf::new();
    let specs = |dir: &Path| {
        go = dir.join("go");
        vec![spec(dir, &listening(&["plan.applied"]), &["--paused", &go.display().to_string()])]
    };
    let (f, _) = told(specs, Options { events: 2, ..Options::default() });
    let event = |n: usize| Event { name: EventName::PlanApplied, drive: None, payload: json!({ "n": n }) };
    let said = |what: &str| f.logs.lock().unwrap().iter().filter(|(_, l)| l.starts_with(what)).count();
    f.plugins.deliver(&event(0), Some(&f.vault));
    eventually("it's sending the first, to the plugin starting", || said("paused") == 1);
    let started = Instant::now();
    for n in 1..5 {
        f.plugins.deliver(&event(n), Some(&f.vault));
    }
    assert!(started.elapsed() < Duration::from_millis(150), "it doesn't wait for the plugin");
    assert_eq!(said("dropped a plan.applied event: 2 were waiting"), 2);
    std::fs::write(&go, "").unwrap();
    eventually("it hears the rest", || heard(&f).len() == 3);
    let sent: Vec<Value> = heard(&f).into_iter().map(|(_, _, payload)| payload["n"].clone()).collect();
    assert_eq!(sent, [0, 3, 4]);
}

/// Shutting down waits a while for the events left to be sent, then drops them, saying so: the
/// plugin isn't started again for them once it has stopped. One that can't be sent is logged.
#[test]
fn shutting_down_drops_the_events_left_waiting() {
    let options =
        Options { handshake: Duration::from_millis(300), grace: Duration::from_millis(100), ..Options::default() };
    let specs = |dir: &Path| {
        let never = dir.join("never").display().to_string();
        vec![spec(dir, &listening(&["plan.applied"]), &["--paused", &never])]
    };
    let (f, _) = told(specs, options);
    let event = Event { name: EventName::PlanApplied, drive: None, payload: json!({}) };
    for _ in 0..3 {
        f.plugins.deliver(&event, Some(&f.vault));
    }
    f.plugins.shutdown();
    let said = |what: &str| f.logs.lock().unwrap().iter().filter(|(_, l)| l.starts_with(what)).count();
    let started = said("paused");
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(said("paused"), started, "it isn't started again");
    assert!(!f.plugins.is_running("echo"));
    let logs = f.logs.lock().unwrap().clone();
    let dropped: Vec<&str> = logs.iter().filter_map(|(_, l)| l.strip_prefix("it's stopping: ")).collect();
    let [dropped] = dropped[..] else { panic!("dropped {dropped:?}") };
    assert!(dropped.ends_with(" of its events waiting weren't sent"), "{dropped}");
    assert!(said("the plan.applied event wasn't sent: ") >= 1);
}

/// What a plugin tells the user is a line of text, cut short past a few hundred characters; an
/// empty one isn't told, and a suggestion with params that aren't an object, or that are too
/// long, is left out of it.
#[test]
fn what_a_plugin_tells_the_user_is_a_short_line() {
    let (f, notices) = told(|dir| vec![spec(dir, &listening(&["plan.applied"]), &[])], Options::default());
    let suggests = |message: &str, params: Value| json!({ "message": message, "operation": { "name": "playlist", "params": params } });
    let tells = [
        json!({ "message": " " }),
        suggests("not an object", json!([1])),
        suggests("too long", json!({ "name": "x".repeat(70 << 10) })),
        json!({ "message": format!("a\u{1b}[31mred\nline {}", "x".repeat(600)) }),
    ];
    for tell in tells {
        let event = Event { name: EventName::PlanApplied, drive: None, payload: json!({ "tell": tell }) };
        f.plugins.deliver(&event, Some(&f.vault));
    }
    eventually("it tells the user", || notices.lock().unwrap().len() == 3);
    let notices = notices.lock().unwrap().clone();
    let said: Vec<(&str, bool)> = notices[..2].iter().map(|n| (n.message.as_str(), n.suggests.is_some())).collect();
    assert_eq!(said, [("not an object", false), ("too long", false)]);
    assert!(notices[2].message.starts_with("ared line xxx"), "a newline is a space");
    assert_eq!(notices[2].message.chars().count(), 500);
    let logs = f.logs.lock().unwrap().clone();
    for refused in [
        "it tells the user nothing",
        "it suggests \"playlist\" with params that aren't an object",
        "it suggests \"playlist\" with params longer than 65536 bytes",
    ] {
        assert!(logs.iter().any(|(_, l)| l == refused), "{refused}");
    }
}

/// What a plugin tells the user is suggestion only when it's one of its operations; the player
/// and the watch agent keep suggestions until each is reviewed or dismissed, the newest few. A
/// file of them that can't be read is left as it is.
#[test]
fn a_suggestion_is_one_of_the_plugins_operations() {
    let manifest = listening(&["plan.applied"]).replace("\"name\": \"playlist\"", "\"name\": \"other\"");
    let (f, notices) = told(|dir| vec![spec(dir, &manifest, &[])], Options::default());
    let event = Event { name: EventName::PlanApplied, drive: Some("USB".into()), payload: json!({}) };
    f.plugins.deliver(&event, Some(&f.vault));
    eventually("it tells the user", || !notices.lock().unwrap().is_empty());
    let notice = notices.lock().unwrap()[0].clone();
    assert_eq!((notice.message.as_str(), notice.suggests.is_none()), ("heard plan.applied", true));
    let logs = f.logs.lock().unwrap().clone();
    assert!(logs.iter().any(|(_, l)| l == "it suggests \"playlist\", which isn't one of its operations"));
    assert_eq!(suggested(&f.vault).unwrap().notices, []);
    let suggests = Suggested { name: "playlist".into(), params: json!({}) };
    let kept = |n: usize| PluginNotice {
        message: n.to_string(),
        suggests: Some(Suggestion::Operation(suggests.clone())),
        ..notice.clone()
    };
    for n in 0..locallibrary::plugin::MAX_SUGGESTED + 2 {
        keep_suggested(&f.vault, &kept(n)).unwrap();
    }
    let all = suggested(&f.vault).unwrap().notices;
    assert_eq!(all.len(), locallibrary::plugin::MAX_SUGGESTED);
    assert_eq!(all[0].message, "2", "the oldest go");
    assert_eq!(suggested(&f.vault).unwrap().notices, all, "kept until reviewed or dismissed");
    let left = forget_suggested(&f.vault, &kept(5)).unwrap();
    assert_eq!(left, [&all[..3], &all[4..]].concat());
    assert_eq!(forget_suggested(&f.vault, &kept(0)).unwrap(), left, "one not kept changes nothing");
    let file = f.vault.root().join("plugins/suggested.json");
    std::fs::write(&file, "not json").unwrap();
    assert!(suggested(&f.vault).is_err() && keep_suggested(&f.vault, &kept(1)).is_err());
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "not json");
}

/// The host's actions the echo plugin may suggest on the fixture's drive `USB` and some it may not
/// (fetching cover art it has no provider of, another plugin's export format, params too long, an
/// action with an operation too, a drive that isn't known here or is a path, and tracks the drive
/// doesn't have), each as `host/notify` says it, with what the host takes of it: the drive by its
/// id `drive`, and its tracks those the drive has, each once.
fn actions(drive: &str) -> Vec<(Value, Option<HostAction>)> {
    let fetch = FetchAction { drive: "USB".into(), tracks: vec![1], provider: Some("tags".into()) };
    let export = ExportAction { format: "echo-m3u".into(), drive: Some("USB".into()), ..ExportAction::default() };
    let analyze = AnalyzeAction { analyzer: "size".into(), drive: "USB".into(), tracks: Vec::new() };
    let some = AnalyzeAction { tracks: vec![2, 2, 999, 1], ..analyze.clone() };
    let taken = [
        HostAction::TrackFetch(fetch),
        HostAction::Export(export),
        HostAction::Analyze(analyze),
        HostAction::Analyze(some),
    ];
    let taken = taken.into_iter().map(|a| {
        let tell = serde_json::to_value(HostNotify::action("taken", &a)).unwrap();
        let mut known = a;
        let (named, tracks) = known.scope_mut();
        if let Some(named) = named {
            *named = drive.into();
        }
        if let Some(tracks) = tracks.filter(|t| t.len() > 1) {
            *tracks = vec![2, 1];
        }
        (tell, Some(known))
    });
    let action =
        |name: &str, params: Value| json!({ "message": "refused", "action": { "name": name, "params": params } });
    let mut both = action("analyze", json!({ "analyzer": "size", "drive": "USB" }));
    both["operation"] = json!({ "name": "playlist", "params": { "name": "x" } });
    let refused = [
        action("art.fetch", json!({ "drive": "USB" })),
        action("export", json!({ "format": "xml", "drive": "USB" })),
        action("analyze", json!({ "analyzer": "size", "drive": "x".repeat(70 << 10) })),
        both,
        action("analyze", json!({ "analyzer": "size", "drive": "ELSEWHERE" })),
        action("analyze", json!({ "analyzer": "size", "drive": "/Users/me/OldBackup" })),
        action("track.fetch", json!({ "drive": "USB", "tracks": [999] })),
    ];
    taken.chain(refused.into_iter().map(|r| (r, None))).collect()
}

/// The fixture drive's id, as the host names it in what a plugin suggests.
fn drive_id(f: &Fixture) -> String {
    locallibrary::Device::open(&f.drive).unwrap().id().unwrap().to_string()
}

/// A plugin may suggest one of the host's actions on its own contributions instead of an
/// operation: the front end is told it, on the drive as this computer knows it (its id) and the
/// tracks it has, and it's kept for the player as it is until it's reviewed or dismissed. One it
/// may not suggest is left out, logged, and the line still told.
#[test]
fn a_plugin_may_suggest_the_hosts_actions() {
    let (f, notices) = told(|dir| vec![spec(dir, &listening(&["plan.applied"]), &[])], Options::default());
    let actions = actions(&drive_id(&f));
    for (tell, _) in &actions {
        let event = Event { name: EventName::PlanApplied, drive: None, payload: json!({ "tell": tell }) };
        f.plugins.deliver(&event, Some(&f.vault));
    }
    eventually("it tells the user", || notices.lock().unwrap().len() == actions.len());
    let notices = notices.lock().unwrap().clone();
    let said: Vec<(&str, Option<Suggestion>)> =
        notices.iter().map(|n| (n.message.as_str(), n.suggests.clone())).collect();
    let expected: Vec<(&str, Option<Suggestion>)> = actions
        .iter()
        .map(|(_, a)| (if a.is_some() { "taken" } else { "refused" }, a.clone().map(Suggestion::Action)))
        .collect();
    assert_eq!(said, expected);
    let logs = f.logs.lock().unwrap().clone();
    for refused in [
        "it suggests the action \"art.fetch\", which it can't: no artwork provider",
        "it suggests the action \"export\", which it can't: no exporter \"xml\"",
        "it suggests the action \"analyze\" with params longer than 65536 bytes",
        "it suggests both an operation and an action",
        "1 of the tracks it suggests aren't on USB: left out",
        "it suggests the action \"analyze\", which it can't: \"/Users/me/OldBackup\" isn't a drive's id or name",
        "it suggests an action on tracks USB doesn't have",
    ] {
        assert!(logs.iter().any(|(_, l)| l == refused), "{refused}");
    }
    let unknown = "it suggests an action on \"ELSEWHERE\", which isn't a drive known here: ";
    assert!(logs.iter().any(|(_, l)| l.starts_with(unknown)), "{logs:?}");
    keep_suggested(&f.vault, &notices[0]).unwrap();
    assert_eq!(suggested(&f.vault).unwrap().notices, [notices[0].clone()], "kept as it is");
    assert_eq!(forget_suggested(&f.vault, &notices[0]).unwrap(), []);
}

/// What a plugin suggests that's waiting to be reviewed, or was reviewed or dismissed, isn't
/// told again: an action on tracks is told for the others alone, and left out (logged) when it has
/// none; an action on every track, or an operation, the same again is left out. Another plugin's,
/// or another action, is told as it is.
#[test]
fn what_was_suggested_before_isnt_told_again() {
    let (f, notices) = told(|dir| vec![spec(dir, &listening(&["plan.applied"]), &[])], Options::default());
    let drive = drive_id(&f);
    let analyze =
        |tracks: Vec<u32>| HostAction::Analyze(AnalyzeAction { analyzer: "size".into(), drive: "USB".into(), tracks });
    let fetch = HostAction::TrackFetch(FetchAction { drive: "USB".into(), tracks: vec![1], provider: None });
    let left_out = "it suggests only what was reviewed, dismissed or is waiting: left out";
    let left = || f.logs.lock().unwrap().iter().filter(|(_, l)| l == left_out).count();
    // What's told of `action` next: its tracks, or none once it's left out.
    let tell = |action: &HostAction| -> Option<Suggestion> {
        let (told, logged) = (notices.lock().unwrap().len(), left());
        let tell = serde_json::to_value(HostNotify::action("new", action)).unwrap();
        let event = Event { name: EventName::PlanApplied, drive: None, payload: json!({ "tell": tell }) };
        f.plugins.deliver(&event, Some(&f.vault));
        eventually("it's told or left out", || notices.lock().unwrap().len() > told || left() > logged);
        notices.lock().unwrap().get(told).map(|n| n.suggests.clone().unwrap())
    };
    let on = |tracks: Vec<u32>| {
        let mut a = analyze(tracks);
        *a.scope_mut().0.unwrap() = drive.clone();
        Some(Suggestion::Action(a))
    };
    let notice = |suggests: Option<Suggestion>| PluginNotice { plugin: "echo".into(), message: "new".into(), suggests };
    // Waiting.
    let first = tell(&analyze(vec![1]));
    assert_eq!(first, on(vec![1]));
    keep_suggested(&f.vault, &notice(first.clone())).unwrap();
    assert_eq!(tell(&analyze(vec![1])), None);
    assert_eq!(tell(&analyze(vec![1, 2])), on(vec![2]));
    // Reviewed or dismissed.
    forget_suggested(&f.vault, &notice(first)).unwrap();
    assert_eq!(tell(&analyze(vec![1])), None);
    assert_eq!(tell(&analyze(vec![2, 1])), on(vec![2]));
    assert!(matches!(tell(&fetch), Some(Suggestion::Action(HostAction::TrackFetch(_)))), "another action");
    // On every track: all of them were.
    forget_suggested(&f.vault, &notice(on(Vec::new()))).unwrap();
    assert_eq!(tell(&analyze(vec![2])), None);
    assert_eq!(tell(&analyze(Vec::new())), None);
    assert_eq!(suggested(&f.vault).unwrap().notices, [], "nothing kept here but what the test kept");
}

/// Suggestions kept by an older version (operations alone) read as they were; ones this version
/// can't read (an action it doesn't know, a newer version's say, or one that isn't a suggestion)
/// aren't offered, are counted, and are kept as they are as the others are kept and forgotten.
#[test]
fn suggestions_kept_by_other_versions_are_read_or_left_be() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path()).unwrap();
    let older = json!({ "plugin": "echo", "message": "older", "operation": { "name": "playlist", "params": {} } });
    let newer = json!({ "plugin": "echo", "message": "newer", "action": { "name": "playlist.sort", "params": {} } });
    let odd = json!({ "plugin": "echo" });
    let file = dir.path().join("plugins/suggested.json");
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, serde_json::to_vec(&json!([older, newer, odd])).unwrap()).unwrap();
    let read = PluginNotice {
        plugin: "echo".into(),
        message: "older".into(),
        suggests: Some(Suggestion::Operation(Suggested { name: "playlist".into(), params: json!({}) })),
    };
    let kept = suggested(&vault).unwrap();
    assert_eq!((kept.notices, kept.unread), (vec![read.clone()], 2));
    let more = PluginNotice { message: "more".into(), ..read.clone() };
    assert_eq!(keep_suggested(&vault, &more).unwrap(), [read.clone(), more.clone()]);
    assert_eq!(forget_suggested(&vault, &read).unwrap(), std::slice::from_ref(&more));
    let on_disk: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    assert_eq!(on_disk, json!([newer, odd, more]), "the ones it can't read are left as they are");
}

/// For any suggestions a plugin makes, of actions it may suggest or not, the front end is told
/// each line in order, with exactly the actions it may suggest: none it may not ever reaches it,
/// so none can be planned.
#[hegel::test(test_cases = 5)]
fn prop_only_the_actions_a_plugin_may_suggest_reach_the_front_end(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (f, notices) = told(|dir| vec![spec(dir, &listening(&["plan.applied"]), &[])], Options::default());
    let all = actions(&drive_id(&f));
    let picked: Vec<usize> = tc.draw(gs::vecs(gs::integers::<usize>().max_value(all.len() - 1)).max_size(8));
    for &i in &picked {
        let event = Event { name: EventName::PlanApplied, drive: None, payload: json!({ "tell": all[i].0 }) };
        f.plugins.deliver(&event, Some(&f.vault));
    }
    eventually("it tells the user", || notices.lock().unwrap().len() == picked.len());
    let got: Vec<Option<Suggestion>> = notices.lock().unwrap().iter().map(|n| n.suggests.clone()).collect();
    let expected: Vec<Option<Suggestion>> = picked.iter().map(|&i| all[i].1.clone().map(Suggestion::Action)).collect();
    assert_eq!(got, expected);
}

/// Shutting down sends the events still waiting first, as a command run once needs.
#[test]
fn shutting_down_sends_the_events_waiting() {
    let (f, _) = told(|dir| vec![spec(dir, &listening(&["plan.applied"]), &[])], Options::default());
    let event = Event { name: EventName::PlanApplied, drive: None, payload: json!({ "operation": "edit" }) };
    f.plugins.deliver(&event, Some(&f.vault));
    f.plugins.shutdown();
    assert!(!f.plugins.is_running("echo"));
    eventually("it hears it", || !heard(&f).is_empty());
    assert_eq!(heard(&f), [("plan.applied".into(), "-".into(), json!({ "operation": "edit" }))]);
}

/// For any events, a plugin listening for some of them hears exactly those, in the order they
/// happened, each with its drive and payload.
#[hegel::test(test_cases = 5)]
fn prop_a_plugin_hears_what_it_listens_for_in_order(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let on: Vec<EventName> = tc.draw(gs::subsequences(EventName::ALL.to_vec()).min_size(1));
    let names: Vec<&str> = on.iter().map(|e| e.name()).collect();
    let (f, _) = told(|dir| vec![spec(dir, &listening(&names), &[])], Options::default());
    let drawn = gs::tuples!(gs::sampled_from(EventName::ALL.to_vec()), gs::optional(gs::from_regex("[A-Z]{1,4}")));
    let events: Vec<(EventName, Option<String>)> = tc.draw(gs::vecs(drawn).max_size(8));
    for (i, (name, drive)) in events.iter().enumerate() {
        let event = Event { name: *name, drive: drive.clone(), payload: json!({ "n": i }) };
        f.plugins.deliver(&event, Some(&f.vault));
    }
    let expected: Vec<(String, String, Value)> = events
        .iter()
        .enumerate()
        .filter(|(_, (name, _))| on.contains(name))
        .map(|(i, (name, drive))| (name.name().into(), drive.clone().unwrap_or("-".into()), json!({ "n": i })))
        .collect();
    f.plugins.shutdown();
    eventually("it hears them all", || heard(&f).len() == expected.len());
    assert_eq!(heard(&f), expected);
}

/// For any suggestions kept and forgotten, what's kept is the newest [`MAX_SUGGESTED`] kept,
/// oldest first, without each forgotten (the oldest the same as it), and those another version
/// kept that this one can't read are left as they are.
#[hegel::test(test_cases = 20)]
fn prop_the_newest_suggestions_are_kept_until_forgotten(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use locallibrary::plugin::MAX_SUGGESTED;
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path()).unwrap();
    let names: Vec<String> = tc.draw(gs::vecs(gs::from_regex("[a-z]{1,6}\\.[a-z]{1,6}")).max_size(3));
    let unread: Vec<Value> =
        names.iter().map(|name| json!({ "plugin": "echo", "message": "newer", "action": { "name": name } })).collect();
    let file = dir.path().join("plugins/suggested.json");
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, serde_json::to_vec(&unread).unwrap()).unwrap();
    let changes: Vec<(bool, String)> = tc.draw(
        gs::vecs(gs::tuples!(gs::booleans(), gs::sampled_from(vec![String::new(), "a".into(), "b".into()])))
            .max_size(MAX_SUGGESTED * 3),
    );
    let operation = Some(Suggestion::Operation(Suggested { name: "playlist".into(), params: json!({}) }));
    let mut expected: Vec<PluginNotice> = Vec::new();
    for (keep, message) in changes {
        let notice = PluginNotice { plugin: "echo".into(), message, suggests: operation.clone() };
        let now = match keep {
            true => {
                expected.push(notice.clone());
                expected.drain(..expected.len().saturating_sub(MAX_SUGGESTED));
                keep_suggested(&vault, &notice).unwrap()
            }
            false => {
                if let Some(i) = expected.iter().position(|n| *n == notice) {
                    expected.remove(i);
                }
                forget_suggested(&vault, &notice).unwrap()
            }
        };
        assert_eq!(now, expected);
    }
    let kept = suggested(&vault).unwrap();
    assert_eq!((kept.notices, kept.unread), (expected, unread.len()));
    let on_disk: Vec<Value> = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    assert_eq!(on_disk[..unread.len()], unread[..]);
}

/// For any drive pulled (into any library), it's `drive.pulled`, and `set.returned` too exactly
/// when it was saved beside the export's newest snapshot (a drive back from a set): both about
/// the drive, by id.
#[hegel::test(test_cases = 1)]
fn prop_a_drive_pulled_beside_the_newest_is_a_set_returned_too(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let export: String = tc.draw(gs::from_regex("[A-Za-z]{1,8}").fullmatch(true));
    let f = Fixture::echo();
    common::age(&f.drive);
    let opts = locallibrary::sync::PullOptions { export: None, message: None, force: false };
    let mut device = locallibrary::Device::open(&f.drive).unwrap();
    let snapshot = locallibrary::sync::pull(&f.vault, &mut device, &opts, &Ctx::silent()).unwrap().snapshot.unwrap();
    for beside in [false, true] {
        let pulled = WatchAction::Pulled {
            drive: mounted(&f),
            export: export.clone(),
            snapshot: Box::new(snapshot.clone()),
            history_lists: Vec::new(),
            beside,
        };
        let events: Vec<(EventName, Option<String>)> =
            Event::of(&Notice::Watched(pulled)).into_iter().map(|e| (e.name, e.drive)).collect();
        let mut expected = vec![(EventName::DrivePulled, Some(drive_id(&f)))];
        if beside {
            expected.push((EventName::SetReturned, Some(drive_id(&f))));
        }
        assert_eq!(events, expected);
    }
}

/// What a plugin suggests when what was suggested before can't be read
/// (`plugins/suggested.json` damaged) is told as it is, saying so; an export of a set (on no
/// drive) is told as it is; and an action on tracks of a drive whose library can't be read
/// is left out, saying why, the line still told. A host with no front end says the same.
#[hegel::test(test_cases = 1)]
fn prop_a_suggestion_that_cant_be_checked_is_told_or_left_out_saying_why(tc: hegel::TestCase) {
    for by_default in [true, false] {
        prop_a_suggestion_that_cant_be_checked_is_told_or_left_out_saying_why_case(&tc, by_default);
    }
}

/// [`prop_a_suggestion_that_cant_be_checked_is_told_or_left_out_saying_why`], `by_default` with no
/// front end told.
#[hegel::test_helper]
fn prop_a_suggestion_that_cant_be_checked_is_told_or_left_out_saying_why_case(tc: &hegel::TestCase, by_default: bool) {
    use hegel::generators as gs;
    let message: String = tc.draw(gs::from_regex("[a-z]{1,8}").fullmatch(true));
    let sheet = json!({ "format": "sheet", "title": "Set sheet", "extension": "txt", "source": "set" });
    let manifest = crate::manifests::edited(&listening(&["plan.applied"]), |m| {
        *m = crate::manifests::push(
            crate::manifests::also_asking(m.take(), &["sets:read"]),
            "/contributes/exporters",
            sheet,
        );
    });
    let specs = |dir: &Path| vec![spec(dir, &manifest, &[])];
    let (f, notices) = match by_default {
        true => (Fixture::new(specs, Options::default()), Arc::new(Mutex::new(Vec::new()))),
        false => told(specs, Options::default()),
    };
    let tell = |action: HostAction| {
        let tell = serde_json::to_value(HostNotify::action(message.clone(), &action)).unwrap();
        let event = Event { name: EventName::PlanApplied, drive: None, payload: json!({ "tell": tell }) };
        f.plugins.deliver(&event, Some(&f.vault));
    };
    let logged = |line: &str| f.logs.lock().unwrap().iter().any(|(_, l)| l.starts_with(line));
    let export = HostAction::Export(ExportAction {
        format: "sheet".into(),
        set: Some("Friday".into()),
        ..ExportAction::default()
    });
    let suggested_file = f.vault.root().join("plugins/suggested.json");
    std::fs::create_dir_all(suggested_file.parent().unwrap()).unwrap();
    std::fs::write(&suggested_file, "not json").unwrap();
    tell(export.clone());
    eventually("it's told, saying so", || logged("what was suggested before can't be read: "));
    std::fs::remove_file(&suggested_file).unwrap();
    tell(export.clone());
    std::fs::write(f.drive.join(locallibrary::paths::EXPORT_PDB), "damaged").unwrap();
    tell(HostAction::Analyze(AnalyzeAction { analyzer: "size".into(), drive: "USB".into(), tracks: vec![1] }));
    eventually("an action on its tracks is left out", || logged("it suggests an action on USB: "));
    if by_default {
        return;
    }
    eventually("each is told", || notices.lock().unwrap().len() == 3);
    let told: Vec<Option<Suggestion>> = notices.lock().unwrap().iter().map(|n| n.suggests.clone()).collect();
    let export = Some(Suggestion::Action(export));
    assert_eq!(told, [export.clone(), export, None]);
}

/// Where [`suggestions_kept_at_once_by_two_processes_are_all_kept`] runs as one of the two:
/// the vault, then what this one's suggestions start with.
const KEEPER: &str = "LOCALLIBRARY_TEST_SUGGESTION_KEEPER";

/// Two processes (the player and the `watch` agent, say) keeping suggestions at the same time
/// lose none of them: each keeps its own, all at once, and every one is kept.
#[test]
fn suggestions_kept_at_once_by_two_processes_are_all_kept() {
    const EACH: usize = locallibrary::plugin::MAX_SUGGESTED / 2;
    let notice = |message: String| PluginNotice {
        plugin: "echo".into(),
        message,
        suggests: Some(Suggestion::Operation(Suggested { name: "playlist".into(), params: json!({}) })),
    };
    if let Some(keeper) = std::env::var_os(KEEPER) {
        let keeper = keeper.into_string().unwrap();
        let (root, tag) = keeper.rsplit_once('\n').unwrap();
        let vault = Vault::open(Path::new(root)).unwrap();
        while !Path::new(root).join("go").exists() {
            std::thread::sleep(Duration::from_millis(1));
        }
        for n in 0..EACH {
            keep_suggested(&vault, &notice(format!("{tag} {n}"))).unwrap();
        }
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path()).unwrap();
    let name = "plugins::events::suggestions_kept_at_once_by_two_processes_are_all_kept";
    let keepers: Vec<std::process::Child> = ["a", "b"]
        .into_iter()
        .map(|tag| {
            let keeper = format!("{}\n{tag}", dir.path().display());
            std::process::Command::new(std::env::current_exe().unwrap())
                .args([name, "--exact", "--nocapture"])
                .env(KEEPER, keeper)
                .stdout(std::process::Stdio::null())
                .spawn()
                .unwrap()
        })
        .collect();
    std::fs::write(dir.path().join("go"), "").unwrap();
    for mut keeper in keepers {
        assert!(keeper.wait().unwrap().success(), "a keeper failed");
    }
    let mut kept: Vec<String> = suggested(&vault).unwrap().notices.into_iter().map(|n| n.message).collect();
    kept.sort();
    let mut expected: Vec<String> =
        ["a", "b"].iter().flat_map(|t| (0..EACH).map(move |n| format!("{t} {n}"))).collect();
    expected.sort();
    assert_eq!(kept, expected, "none lost");
}

/// What a plugin tells the user, as [`prop_what_a_plugin_tells_is_told_or_left_out_saying_why`]
/// draws it.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Telling {
    /// Nothing but spaces.
    Nothing,
    /// An action suggested before, and waiting.
    Waiting,
    /// An action on a drive not known here.
    Elsewhere,
    /// An action on tracks the drive doesn't have.
    NoTracks,
    /// An action on tracks the drive has.
    Tracks,
    /// An action on a drive known here by its name alone (it has no id).
    Unadopted,
    /// An action on tracks the drive has, and one it doesn't.
    SomeTracks,
}

/// For anything a plugin tells the user: nothing is left out, saying so; an action suggested
/// before and waiting, or on a drive not known here, or on tracks the drive doesn't have, is left
/// out of what's told (the line told all the same, or not, when all of it was suggested
/// before), saying why; an action on tracks the drive has is told on them, by the drive's id.
#[hegel::test(test_cases = 1)]
fn prop_what_a_plugin_tells_is_told_or_left_out_saying_why(tc: hegel::TestCase) {
    for telling in [
        Telling::Nothing,
        Telling::Waiting,
        Telling::Elsewhere,
        Telling::NoTracks,
        Telling::Tracks,
        Telling::Unadopted,
        Telling::SomeTracks,
    ] {
        prop_what_a_plugin_tells_is_told_or_left_out_saying_why_case(&tc, telling);
    }
}

/// [`prop_what_a_plugin_tells_is_told_or_left_out_saying_why`] for one `telling`.
#[hegel::test_helper]
fn prop_what_a_plugin_tells_is_told_or_left_out_saying_why_case(tc: &hegel::TestCase, telling: Telling) {
    use hegel::generators as gs;
    let (f, notices) = told(|dir| vec![spec(dir, &listening(&["plan.applied"]), &[])], Options::default());
    let message: String = tc.draw(gs::from_regex("[a-z]{1,8}").fullmatch(true));
    let analyze = |drive: &str, tracks: Vec<u32>| {
        HostAction::Analyze(AnalyzeAction { analyzer: "size".into(), drive: drive.into(), tracks })
    };
    let ids: Vec<u32> = common::library(&f.drive).tracks.iter().map(|t| t.id).collect();
    let (tell, logged) = match telling {
        Telling::Nothing => (json!({ "message": " " }), Some("it tells the user nothing")),
        Telling::Waiting => {
            let mut kept = analyze(&drive_id(&f), vec![ids[0]]);
            let notice = PluginNotice {
                plugin: "echo".into(),
                message: "kept".into(),
                suggests: Some(Suggestion::Action(kept.clone())),
            };
            keep_suggested(&f.vault, &notice).unwrap();
            *kept.scope_mut().0.unwrap() = "USB".into();
            let tell = serde_json::to_value(HostNotify::action(message.clone(), &kept)).unwrap();
            (tell, Some("it suggests only what was reviewed, dismissed or is waiting: left out"))
        }
        Telling::Elsewhere => {
            let tell =
                serde_json::to_value(HostNotify::action(message.clone(), &analyze("ELSEWHERE", vec![]))).unwrap();
            (tell, Some("it suggests an action on \"ELSEWHERE\", which isn't a drive known here: "))
        }
        Telling::NoTracks => {
            let tell =
                serde_json::to_value(HostNotify::action(message.clone(), &analyze("USB", vec![999_999]))).unwrap();
            (tell, Some("it suggests an action on tracks USB doesn't have"))
        }
        Telling::Tracks => {
            (serde_json::to_value(HostNotify::action(message.clone(), &analyze("USB", ids.clone()))).unwrap(), None)
        }
        Telling::SomeTracks => {
            let some = [ids.clone(), vec![999_999]].concat();
            let tell = serde_json::to_value(HostNotify::action(message.clone(), &analyze("USB", some))).unwrap();
            (tell, Some("1 of the tracks it suggests aren't on USB: left out"))
        }
        Telling::Unadopted => {
            common::demo_drive(f.drive.parent().unwrap(), "Plain");
            (serde_json::to_value(HostNotify::action(message.clone(), &analyze("Plain", Vec::new()))).unwrap(), None)
        }
    };
    let event = Event { name: EventName::PlanApplied, drive: None, payload: json!({ "tell": tell }) };
    f.plugins.deliver(&event, Some(&f.vault));
    let logs = || f.logs.lock().unwrap().clone();
    match logged {
        Some(why) => eventually("it says why", || logs().iter().any(|(_, l)| l.starts_with(why))),
        None => eventually("it's told", || !notices.lock().unwrap().is_empty()),
    }
    f.plugins.shutdown();
    let told: Vec<PluginNotice> = notices.lock().unwrap().clone();
    match telling {
        Telling::Nothing | Telling::Waiting => assert_eq!(told, []),
        Telling::Elsewhere | Telling::NoTracks => {
            assert_eq!(
                told.iter().map(|n| (n.message.as_str(), n.suggests.is_none())).collect::<Vec<_>>(),
                [(message.as_str(), true)]
            )
        }
        Telling::Tracks | Telling::SomeTracks => {
            assert_eq!(told[0].suggests, Some(Suggestion::Action(analyze(&drive_id(&f), ids))));
        }
        Telling::Unadopted => assert_eq!(told[0].suggests, Some(Suggestion::Action(analyze("Plain", Vec::new())))),
    }
}

/// For any events past how many may wait for a plugin slow to start, the oldest are dropped,
/// saying so, and the host letting go of the plugin then drops the rest; shutting down before
/// they're sent drops them too, saying how many.
#[hegel::test(test_cases = 1)]
fn prop_events_past_the_queue_or_left_at_shutdown_are_dropped_saying_so(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let more = tc.draw(gs::integers::<usize>().min_value(1).max_value(3));
    let event = Event { name: EventName::PlanApplied, drive: None, payload: json!({}) };
    let starting = |options: Options| {
        let specs = |dir: &Path| {
            let go = dir.join("go").display().to_string();
            vec![spec(dir, &listening(&["plan.applied"]), &["--paused", &go])]
        };
        told(specs, options).0
    };
    let said = |f: &Fixture, what: &str| f.logs.lock().unwrap().iter().filter(|(_, l)| l.starts_with(what)).count();
    let f = starting(Options { events: 2, ..Options::default() });
    f.plugins.deliver(&event, Some(&f.vault));
    eventually("it's sending the first, to the plugin starting", || said(&f, "paused") == 1);
    for _ in 0..2 + more {
        f.plugins.deliver(&event, Some(&f.vault));
    }
    assert_eq!(said(&f, "dropped a plan.applied event: 2 were waiting"), more);
    // Let go of as it sends one: the rest go with it, and it isn't started again.
    let logs = f.logs.clone();
    drop(f.plugins);
    std::fs::write(f._dir.path().join("go"), "").unwrap();
    let lines = |start: &str| logs.lock().unwrap().iter().filter(|(_, l)| l.starts_with(start)).count();
    eventually("it hears the one being sent", || lines("event ") == 1);
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!((lines("event "), lines("paused")), (1, 1));

    // More than start, one by one, before it has stopped: each takes a handshake that never ends.
    let handshake = Duration::from_millis(300);
    let f = starting(Options { handshake, grace: Duration::from_millis(100), ..Options::default() });
    for _ in 0..40 {
        f.plugins.deliver(&event, Some(&f.vault));
    }
    f.plugins.shutdown();
    assert_eq!(said(&f, "it's stopping: "), 1);
}

/// For any plan applied, its `plan.applied` event says what it did, about the first drive it
/// wrote (by name), and each drive it wrote; a plan writing none is about no drive.
#[hegel::test(test_cases = 10)]
fn prop_a_plan_applied_is_about_the_drives_it_wrote(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use locallibrary::op::{Applied, Touched};
    let f = Fixture::echo();
    let device = locallibrary::Device::open(&f.drive).unwrap();
    let operation: String = tc.draw(gs::from_regex("[a-z]{1,8}").fullmatch(true));
    let writes: Vec<bool> = tc.draw(gs::vecs(gs::booleans()).max_size(3));
    let drives: Vec<Touched> = writes.iter().map(|&w| Touched::library(&device, w)).collect();
    let summary = vec![format!("{operation} once")];
    let destructive = tc.draw(gs::booleans());
    let event = Event::applied(&Applied { operation: &operation, summary: &summary, destructive, drives: &drives });
    let written: Vec<&str> = writes.iter().filter(|w| **w).map(|_| "USB").collect();
    assert_eq!((event.name, event.drive.as_deref()), (EventName::PlanApplied, written.first().copied()));
    let payload = json!({ "operation": operation, "summary": summary, "destructive": destructive, "drives": written });
    assert_eq!(event.payload, payload);
}

/// For any drive (with an id or not) and anything the sidecar says, a plugin is told of a drive
/// mounted, unmounted or changed, or a job finished, the drive by its id, else its name; of
/// anything else, nothing. Whether any plugin listens for each is as their manifests say.
#[hegel::test(test_cases = 10)]
fn prop_events_are_what_the_sidecar_says_about_drives_and_jobs(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let name: String = tc.draw(gs::from_regex("[A-Z]{1,6}").fullmatch(true));
    let id = tc.draw(gs::booleans()).then(uuid::Uuid::new_v4);
    let drive = MountedDrive { root: "/Volumes/X".into(), id, name: name.clone(), has_export: true };
    let named = Some(id.map_or(name, |id| id.to_string()));
    let changed = WatchEvent::Changed { drive: drive.clone(), changed: Vec::new() };
    let finished = JobEvent::Finished { id: json!(1), method: "sync.apply".into(), ok: true, kind: None };
    let started =
        JobEvent::Started { id: json!(1), method: "drives.list".into(), started: loclib_model::timestamp::now() };
    let said = [
        (Notice::Watch(WatchEvent::Attached(drive.clone())), vec![(EventName::DriveMounted, named.clone())]),
        (Notice::Watch(WatchEvent::Detached(drive.clone())), vec![(EventName::DriveUnmounted, named.clone())]),
        (Notice::Watch(changed), vec![(EventName::DriveChanged, named.clone())]),
        (Notice::Job(finished), vec![(EventName::JobFinished, None)]),
        (Notice::Job(started), Vec::new()),
    ];
    for (notice, expected) in said {
        let events: Vec<(EventName, Option<String>)> =
            Event::of(&notice).into_iter().map(|e| (e.name, e.drive)).collect();
        assert_eq!(events, expected);
    }
    let (f, _) = told(|dir| vec![spec(dir, &listening(&["job.finished"]), &[])], Options::default());
    assert!(f.plugins.listens(EventName::JobFinished) && !f.plugins.listens(EventName::DriveMounted));
}

/// For any drive whose path isn't text, which JSON can't carry, a plugin is told of it all the
/// same, by its name, with nothing more about it.
#[cfg(unix)]
#[hegel::test(test_cases = 1)]
fn prop_a_drive_whose_path_isnt_text_is_told_without_a_payload(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use std::os::unix::ffi::OsStrExt;
    let name: String = tc.draw(gs::from_regex("[A-Z]{1,6}").fullmatch(true));
    let root = PathBuf::from(std::ffi::OsStr::from_bytes(b"/Volumes/\xff"));
    let drive = MountedDrive { root, id: None, name: name.clone(), has_export: true };
    let events = Event::of(&Notice::Watch(WatchEvent::Attached(drive)));
    let told: Vec<_> = events.into_iter().map(|e| (e.name, e.drive, e.payload)).collect();
    assert_eq!(told, [(EventName::DriveMounted, Some(name), Value::Null)]);
}

/// A plugin's thread sending its events ends once none has come for a while, and a later event
/// starts it again: both are told, in order.
#[hegel::test(test_cases = 1)]
fn prop_events_after_a_quiet_while_are_told_all_the_same(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (f, _) = told(|dir| vec![spec(dir, &listening(&["plan.applied"]), &[])], Options::default());
    let n: u32 = tc.draw(gs::integers());
    for i in 0..2 {
        let event = Event { name: EventName::PlanApplied, drive: None, payload: json!({ "n": n, "i": i }) };
        f.plugins.deliver(&event, Some(&f.vault));
        eventually("it hears it", || heard(&f).len() == i + 1);
        if i == 0 {
            std::thread::sleep(Duration::from_millis(5500));
        }
    }
    let heard: Vec<Value> = heard(&f).into_iter().map(|(_, _, payload)| payload).collect();
    assert_eq!(heard, [json!({ "n": n, "i": 0 }), json!({ "n": n, "i": 1 })]);
}
