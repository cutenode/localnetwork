use serde_json::json;

use super::*;
use crate::export_cmd::FormatArg;

// What build.rs checks of each manifest, included here as build.rs includes it.
#[path = "checked.rs"]
mod checked;

/// `a` with `b` merged in: objects key by key, lists one after the other.
fn merged(a: Value, b: Value) -> Value {
    match (a, b) {
        (Value::Object(mut a), Value::Object(b)) => {
            for (key, value) in b {
                let mine = a.remove(&key).unwrap_or(Value::Null);
                a.insert(key, if mine.is_null() { value } else { merged(mine, value) });
            }
            Value::Object(a)
        }
        (Value::Array(a), Value::Array(b)) => Value::Array([a, b].concat()),
        (_, b) => b,
    }
}

/// A built-in plugin's manifest with the id `id` and `more` (an object) merged in.
fn manifest(id: &str, more: Value) -> Manifest {
    let head = json!({ "id": id, "name": "Test", "version": "0.1.0", "protocol": "^0.3" });
    let m = Manifest::parse(&merged(head, more).to_string()).unwrap();
    m.validate().unwrap();
    m
}

/// A command `name` with `more` (an object) besides, as a manifest adds it.
fn command(name: &str, more: Value) -> Value {
    let c = merged(json!({ "name": name, "title": "T", "mode": "headless" }), more);
    json!({ "contributes": { "commands": [c] } })
}

/// An operation `name` with `more` (an object) besides, as a manifest adds it.
fn operation(name: &str, more: Value) -> Value {
    json!({ "contributes": { "operations": [merged(json!({ "name": name, "title": "T" }), more)] } })
}

/// `capabilities` as a manifest asks for them, each with a reason.
fn asking(capabilities: &[&str]) -> Value {
    let asked: Vec<Value> = capabilities.iter().map(|c| json!({ "capability": c, "reason": "R" })).collect();
    json!({ "capabilities": asked })
}

/// Why each of `manifests` is left out, if it is.
fn left_out(manifests: &[Manifest]) -> Vec<Option<String>> {
    check(&manifests.iter().collect::<Vec<_>>(), false)
}

/// Why the one plugin, or each of the plugins clashing with each other, is left out.
fn refused(manifests: &[Manifest]) -> String {
    let why = left_out(manifests);
    assert!(why.iter().all(|w| w == &why[0]), "{why:?}");
    why[0].clone().unwrap()
}

/// The manifests locallibrary links in.
fn shipped() -> impl Iterator<Item = Manifest> {
    BUILT_IN.iter().map(|(_, json, _)| shipped_manifest(json))
}

/// The plugins locallibrary links in are never left out (a clash is a build's mistake, caught
/// here before it ships).
#[test]
fn the_plugins_locallibrary_ships_are_accepted() {
    let manifests: Vec<Manifest> = shipped().collect();
    assert_eq!(left_out(&manifests), vec![None; BUILT_IN.len()]);
}

/// The manifests locallibrary links in are valid, their JSON Schemas included, which its build
/// checked (it never checks them as it runs), and each is its plugin's `locallibrary-plugin.json`
/// as written. As written, each fits crates/loclib-plugin/manifest.schema.json, so the schema an
/// editor checks them with never refuses one locallibrary takes.
#[test]
fn the_manifests_locallibrary_ships_are_valid() {
    let plugins = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugins");
    let schema = std::fs::read_to_string(plugins.join("../crates/loclib-plugin/manifest.schema.json")).unwrap();
    let schema = jsonschema::validator_for(&serde_json::from_str(&schema).unwrap()).unwrap();
    for ((id, json, _), m) in BUILT_IN.iter().zip(shipped()) {
        let problems: Vec<String> =
            schema.iter_errors(&serde_json::from_str(json).unwrap()).map(|e| e.to_string()).collect();
        assert!(problems.is_empty(), "the {id} plugin's manifest doesn't fit manifest.schema.json: {problems:?}");
        let at = |dir: std::path::PathBuf| dir.join("locallibrary-plugin.json");
        let file = [at(plugins.join(id)), at(plugins.join("accounts").join(id))].into_iter().find(|f| f.is_file());
        let file = file.unwrap();
        assert_eq!(*json, std::fs::read_to_string(&file).unwrap(), "the {id} plugin's manifest");
        // What a run reads is what the build checked.
        assert_eq!(checked::checked(&file), Ok(m), "the {id} plugin's manifest");
    }
}

/// Every flag a plugin locallibrary ships names is in the repository's flags/catalog/, and the
/// plugins held back or paused by one name the ones decided for them: the destinations still
/// waiting on registered clients and their account plugins, the rekordbox backup going to staff
/// first, and MusicBrainz's lookups, which a kill switch pauses.
#[test]
fn the_flags_shipped_plugins_name_are_in_the_catalog() {
    let catalog = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../flags/catalog");
    let mut named: Vec<(String, Option<String>, Option<String>)> = Vec::new();
    for m in shipped() {
        for key in [&m.flag, &m.kill_switch].into_iter().flatten() {
            assert!(catalog.join(format!("{key}.json")).is_file(), "the {} plugin's {key} isn't in the catalog", m.id);
            assert!(locallibrary::flags::keys::ALL.contains(&key.as_str()), "{key}");
        }
        if m.flag.is_some() || m.kill_switch.is_some() {
            named.push((m.id.clone(), m.flag.clone(), m.kill_switch.clone()));
        }
    }
    let flag = |id: &str, key: &str| (id.to_string(), Some(key.to_string()), None);
    let paused = |id: &str| (id.to_string(), None, Some("pauseMusicbrainzLookups".to_string()));
    named.sort();
    assert_eq!(
        named,
        [
            flag("atmosphere", "atmosphereRecordingUploads"),
            paused("coverart"),
            flag("google-account", "youtubeDestination"),
            flag("mixcloud", "mixcloudDestination"),
            flag("mixcloud-account", "mixcloudDestination"),
            paused("musicbrainz"),
            flag("rekordbox-backup", "rekordboxBackup"),
            flag("soundcloud", "soundcloudDestination"),
            flag("soundcloud-account", "soundcloudDestination"),
            flag("youtube", "youtubeDestination"),
        ]
    );
}

/// A manifest locallibrary ships fails its build, naming the file and what's wrong: one that isn't
/// JSON, one `Manifest::validate` refuses (here, a default on a `directory` setting), one with a
/// key locallibrary doesn't know, and one naming a flag or kill switch flags/catalog/ hasn't got.
#[test]
fn a_manifest_locallibrary_ships_with_a_mistake_fails_the_build() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("locallibrary-plugin.json");
    let built = |manifest: &str| {
        std::fs::write(&file, manifest).unwrap();
        checked::checked(&file)
            .map(|m| m.id)
            .map_err(|e| e.strip_prefix(&format!("{}: ", file.display())).unwrap().to_owned())
    };
    let with = |rest: Value| {
        let m = merged(json!({ "id": "mine", "name": "Mine", "version": "0.1.0", "protocol": "^0.3" }), rest);
        m.to_string()
    };
    assert_eq!(built(&with(json!({}))), Ok("mine".into()));
    assert!(built("id = \"mine\"").unwrap_err().starts_with("expected value"));
    let folder =
        json!({ "contributes": { "settings": [{ "key": "to", "title": "To", "type": "directory", "default": "/" }] } });
    let refused = "contributes.settings[0].default: a directory setting has none: the user chooses the folder";
    assert_eq!(built(&with(folder)), Err(refused.into()));
    assert_eq!(built(&with(json!({ "colour": "red" }))), Err("colour: isn't a key locallibrary knows".into()));
    for at in ["flag", "kill_switch"] {
        let missing = format!("{at}: \"noSuchFlag\" isn't a flag in flags/catalog/");
        assert_eq!(built(&with(json!({ at: "noSuchFlag" }))), Err(missing));
    }
}

/// A command line needs the plugins read only when it names a place one locallibrary ships adds
/// to it (LOC-695): `collection backup` and `rekordbox-backup scheduled` do, `tracks search` and
/// `collection export` don't, and nor does a plugin's place named past `--`. A plugin's places
/// are its id, once it has commands or operations, and each one's own.
#[test]
fn only_a_plugins_place_needs_the_plugins_to_read_a_command_line() {
    let places = merged(command("fresh", json!({ "cli": "playlist fresh" })), operation("go", json!({})));
    assert_eq!(checked::claimed(&manifest("mine", places)), ["mine", "playlist fresh"]);
    assert_eq!(checked::claimed(&manifest("bare", json!({}))), Vec::<String>::new());
    let needed = |line: &str| needed_to_parse(&line.split(' ').map(OsString::from).collect::<Vec<_>>());
    for line in ["collection backup --dry-run", "rekordbox-backup scheduled", "--json playlist import list.m3u"] {
        assert!(needed(line), "{line}");
    }
    for line in ["tracks search daft", "collection export", "sets publish -- collection backup"] {
        assert!(!needed(line), "{line}");
    }
}

/// A manifest is JSON: one given for a run as TOML, as manifests once were, is refused naming the
/// file to write instead, and nothing is read from it.
#[test]
fn a_toml_manifest_is_refused_naming_the_json_one() {
    let dir = tempfile::tempdir().unwrap();
    let toml = dir.path().join("locallibrary-plugin.toml");
    std::fs::write(&toml, "id = \"mine\"\n").unwrap();
    let e = dev_manifest(&toml).unwrap_err().to_string();
    assert!(e.contains(&dir.path().join("locallibrary-plugin.json").display().to_string()), "{e}");
    assert!(e.contains("is JSON"), "{e}");
}

/// What the host says of the plugins locallibrary ships is their manifests as they are, so a
/// release needn't make them printable as it starts (see `Plugins::new`).
#[test]
fn the_manifests_locallibrary_ships_print_as_they_are() {
    let printed: Vec<Manifest> = host().unwrap().manifests().cloned().collect();
    assert_eq!(printed, shipped().collect::<Vec<_>>());
}

/// A plugin that's served is found by its id, and one with nothing to serve it isn't.
#[test]
fn only_plugins_with_a_crate_are_served_directly() {
    assert!(!serve_shipped("no-such-plugin"));
    let account = BUILT_IN.iter().find(|row| row.2.is_none()).unwrap();
    assert!(!serve_shipped(account.0));
}

/// Only account plugins ship without a crate to serve them, and every one does.
#[test]
fn only_account_plugins_ship_without_a_crate() {
    for ((_, _, serve), m) in BUILT_IN.iter().zip(shipped()) {
        assert_eq!(serve.is_none(), m.is_account_plugin(), "the {} plugin", m.id);
    }
}

/// Each account plugin locallibrary ships that signs in through Local Network's token exchange
/// names a service the exchange has.
#[test]
fn the_account_plugins_locallibrary_ships_use_services_the_token_exchange_has() {
    let file =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../web/src/lib/server/token-exchange/services.json");
    let services: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
    let exchanges: Vec<String> =
        shipped().flat_map(|m| m.contributes.account_types).filter_map(|t| t.token_exchange).collect();
    assert!(!exchanges.is_empty());
    for exchange in exchanges {
        let service = exchange.strip_prefix("https://localnetwork.computer/api/token-exchange/").unwrap_or(&exchange);
        assert!(services["services"].get(service).is_some(), "{exchange} isn't a service of the token exchange");
    }
}

/// Only the plugins that clash are left out, whatever order they come in: one clashing with
/// locallibrary (by a flag, after its command's place) clashes with no other plugin.
#[test]
fn only_plugins_that_clash_are_left_out() {
    let echo = manifest("echo", command("say", json!({ "cli": "say" })));
    let params = json!({ "type": "object", "properties": { "json": { "type": "boolean" } } });
    let flagged = manifest("flagged", command("say", json!({ "cli": "say", "params": params })));
    let why = "the flagged plugin's say has a param \"json\" for --json, a flag it has already".to_string();
    assert_eq!(left_out(&[flagged.clone(), echo.clone()]), [Some(why.clone()), None]);
    assert_eq!(left_out(&[echo.clone(), flagged]), [None, Some(why)]);
    let why = "the say plugin's id is the echo plugin's command already".to_string();
    let other = manifest("other", json!({}));
    assert_eq!(left_out(&[echo, other, manifest("say", json!({}))]), [Some(why.clone()), None, Some(why)]);
}

/// An account plugin `id` providing the type `kind`, its scopes (`read`, `write`) covering
/// requests to the hosts given.
fn account_plugin(id: &str, kind: &str, scopes: &[(&str, &str)]) -> Manifest {
    let scopes: serde_json::Map<String, Value> = scopes
        .iter()
        .map(|(scope, host)| {
            let requests = json!([{ "method": "GET", "url": format!("https://{host}/*") }]);
            (scope.to_string(), json!({ "title": "T", "requests": requests }))
        })
        .collect();
    let at = "https://accounts.example";
    let account_type = json!({
        "type": kind,
        "title": "T",
        "authorize_url": format!("{at}/authorize"),
        "token_url": format!("{at}/token"),
        "client_id": "c",
        "whoami": { "url": format!("{at}/me"), "subject": "/sub", "name": "/name" },
        "scopes": scopes,
    });
    manifest(id, json!({ "contributes": { "account_types": [account_type] } }))
}

/// For any account plugins providing `mock` (or a type named like an `account` command), listing
/// any of its scopes with requests to any host, and a plugin asking for any of those scopes,
/// reaching any of the hosts, in any order: an account plugin is left out exactly when its type
/// is named like an `account` command, and the plugin exactly when no account plugin kept
/// provides the type, none of those lists a scope it asks for, or one of them that does sends a
/// request of it to a host the plugin can't reach, saying which.
#[hegel::test(test_cases = 200)]
fn prop_only_plugins_whose_accounts_can_be_used_are_kept(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let commands = crate::Cli::command().find_subcommand("account").map(|a| a.get_subcommands().count()).unwrap_or(0);
    let hosts = ["a.example", "b.example"];
    let mut providers = Vec::new();
    for i in 0..tc.draw(gs::integers::<usize>().max_value(2)) {
        let kind = tc.draw(gs::sampled_from(vec!["mock", "mock", "status"]));
        let scopes: Vec<(&str, &str)> = ["read", "write"]
            .into_iter()
            .filter(|_| tc.draw(gs::booleans()))
            .map(|s| (s, tc.draw(gs::sampled_from(hosts.to_vec()))))
            .collect();
        providers.push((format!("mock-{i}"), kind, scopes));
    }
    let needs: Vec<&str> = ["read", "write"].into_iter().filter(|_| tc.draw(gs::booleans())).collect();
    let needs = if needs.is_empty() { vec!["read"] } else { needs };
    let reaches: Vec<&str> = hosts.into_iter().filter(|_| tc.draw(gs::booleans())).collect();
    let capabilities: Vec<String> = ["c.example"].iter().chain(&reaches).map(|h| format!("net:{h}")).collect();
    let capabilities: Vec<&str> = capabilities.iter().map(String::as_str).collect();
    let accounts = json!({ "accounts": [{ "type": "mock", "scopes": needs, "reason": "W" }] });
    let asker = manifest("asker", merged(asking(&capabilities), accounts));
    let mut all: Vec<Manifest> = providers.iter().map(|(id, kind, scopes)| account_plugin(id, kind, scopes)).collect();
    let at = tc.draw(gs::integers::<usize>().max_value(all.len()));
    all.insert(at, asker);

    // An `account` command: refused when locallibrary has `account status`.
    let clashes = |kind: &str| kind == "status" && commands > 0;
    let kept: Vec<_> = providers.iter().filter(|(_, kind, _)| *kind == "mock").collect();
    let ids: Vec<&str> = kept.iter().map(|(id, _, _)| id.as_str()).collect();
    let unmet = || {
        if kept.is_empty() {
            return Some("the asker plugin asks for mock accounts, which no account plugin provides".to_string());
        }
        for scope in &needs {
            let listed: Vec<&str> =
                kept.iter().flat_map(|(_, _, s)| s.iter().filter(|(n, _)| n == scope).map(|(_, h)| *h)).collect();
            if listed.is_empty() {
                let ids = ids.join(", ");
                return Some(format!(
                    "the asker plugin asks for mock's scope {scope:?}, which no account plugin providing mock lists ({ids})"
                ));
            }
            if let Some(host) = listed.into_iter().find(|h| !reaches.contains(h)) {
                return Some(format!(
                    "the asker plugin asks for mock's scope {scope:?}, whose requests go to {host}, which it has no net:{host} capability for"
                ));
            }
        }
        None
    };
    let mut expected: Vec<Option<String>> = providers
        .iter()
        .map(|(id, kind, _)| {
            clashes(kind)
                .then(|| format!("the {id} plugin's account type {kind:?} is named like the account {kind} command"))
        })
        .collect();
    expected.insert(at, unmet());
    assert_eq!(left_out(&all), expected);
}

/// Ids and places on the command line clash with locallibrary's commands, their aliases, the
/// sidecar's method namespaces and each other's.
#[test]
fn ids_and_places_that_clash_are_refused() {
    let echo = manifest("echo", command("say", json!({ "cli": "say" })));
    assert_eq!(check(&[&echo], false), [None]);
    assert_eq!(refused(&[manifest("eject", json!({}))]), "the eject plugin's id is a locallibrary command already");
    // `set` is an alias of `sets`.
    assert_eq!(refused(&[manifest("set", json!({}))]), "the set plugin's id is a locallibrary command already");
    assert_eq!(
        refused(&[manifest("events", json!({}))]),
        "the events plugin's id is the sidecar's events.* methods' too: its plans would be named like them"
    );
    // `import` isn't a command of locallibrary's, but a plugin's id would make it a top-level
    // verb; `export` is the vault's exports' group already.
    assert_eq!(
        refused(&[manifest("import", json!({}))]),
        "the import plugin's id is a verb, which would be a command of its own: what goes out or comes in is a noun's, like \"playlist import\""
    );
    assert_eq!(
        refused(&[manifest("export", json!({}))]),
        "the export plugin's id is the sidecar's export.* methods' too: its plans would be named like them"
    );
    assert_eq!(
        refused(&[echo.clone(), manifest("say", json!({}))]),
        "the say plugin's id is the echo plugin's command already"
    );
    assert_eq!(refused(&[echo.clone(), echo.clone()]), "the echo plugin's id is the echo plugin already");
    let place = |p: &str| manifest("other", operation("go", json!({ "cli": p })));
    let taken = |p: &str| format!("the other plugin's command \"{p}\" is a locallibrary command already");
    for p in ["status", "playlist new", "playlist ls"] {
        assert_eq!(refused(&[place(p)]), taken(p));
    }
    for (p, group) in [("status go", "status"), ("nope go", "nope")] {
        let e = format!("the other plugin's command \"{p}\" is in \"{group}\", which isn't a group of commands");
        assert_eq!(refused(&[place(p)]), e);
    }
    assert_eq!(check(&[&place("playlist fresh"), &echo], false), [None, None]);
    assert_eq!(
        refused(&[place("playlist fresh"), manifest("third", command("x", json!({ "cli": "playlist fresh" })))]),
        "the third plugin's command \"playlist fresh\" is the other plugin's command already"
    );
}

/// A plugin's commands and operations are one command line's commands, whose params mustn't be
/// named like the flags every such command has.
#[test]
fn commands_and_params_that_clash_are_refused() {
    let twice = "the p plugin has two commands called";
    let both = manifest("p", merged(command("go", json!({})), operation("go", json!({}))));
    assert_eq!(refused(&[both]), format!("{twice} \"go\" (a command and an operation)"));
    assert_eq!(
        refused(&[manifest("p", command("help", json!({})))]),
        format!("{twice} \"help\" (a command and an operation)")
    );
    let with = |properties: Value| {
        manifest("p", operation("go", json!({ "params": { "type": "object", "properties": properties } })))
    };
    assert_eq!(check(&[&with(json!({ "name": { "type": "string" } }))], false), [None]);
    for (property, flag) in [
        (json!({ "json": { "type": "boolean" } }), "json"),
        (json!({ "dry_run": { "type": "boolean" } }), "dry-run"),
        (json!({ "params": { "type": "string" } }), "params"),
        (json!({ "vault": { "type": "string" } }), "vault"),
        (json!({ "from": { "type": "string", "x-cli": { "flag": "yes" } } }), "yes"),
        (json!({ "a_b": { "type": "string" }, "c": { "type": "string", "x-cli": { "flag": "a-b" } } }), "a-b"),
    ] {
        let e = refused(&[with(property.clone())]);
        assert!(e.ends_with(&format!("for --{flag}, a flag it has already")), "{property}: {e}");
    }
}

/// An export format is one `library export --format` takes: never one locallibrary has (or its alias),
/// nor another plugin's.
#[test]
fn import_formats_and_set_formats_that_clash_are_refused() {
    let importer = |id: &str, format: &str| {
        let importer = json!({ "format": format, "title": "T", "provides": ["tags"] });
        manifest(id, json!({ "contributes": { "importers": [importer] } }))
    };
    // An import format is named apart from export formats.
    assert_eq!(check(&[&importer("a", "csv")], false), [None]);
    assert_eq!(
        refused(&[importer("a", "nml"), importer("b", "nml")]),
        "the b plugin's import format \"nml\" is the a plugin's already"
    );
    let set = |format: &str| {
        let exporter = json!({ "format": format, "title": "T", "extension": "txt", "source": "set" });
        manifest("a", merged(asking(&["sets:read"]), json!({ "contributes": { "exporters": [exporter] } })))
    };
    assert_eq!(
        refused(&[set("mixcloud")]),
        "the a plugin's export format \"mixcloud\" is a locallibrary format already"
    );
    assert_eq!(check(&[&set("m3u")], false), [None], "export's own formats are a drive's");
}

#[test]
fn formats_that_clash_are_refused() {
    let exporter = |id: &str, format: &str| {
        let exporter = json!({ "format": format, "title": "T", "extension": "txt" });
        manifest(id, json!({ "contributes": { "exporters": [exporter] } }))
    };
    assert_eq!(check(&[&exporter("a", "plain")], false), [None]);
    for format in ["csv", "m3u", "txt"] {
        let e = refused(&[exporter("a", format)]);
        assert_eq!(e, format!("the a plugin's export format \"{format}\" is a locallibrary format already"));
    }
    assert_eq!(
        refused(&[exporter("a", "plain"), exporter("b", "plain")]),
        "the b plugin's export format \"plain\" is the a plugin's already"
    );
}

/// Capabilities are said in plain words, a server by its name, each in words of its own.
#[test]
fn capabilities_are_said_plainly() {
    let m = manifest("p", asking(&["library:read", "net:musicbrainz.org", "exec:ffmpeg"]));
    let said: Vec<String> = CapabilityInfo::all(&m).into_iter().map(|g| g.means).collect();
    let plainly = ["read your exports' tracks and playlists", "talk to musicbrainz.org", "run ffmpeg on this computer"];
    assert_eq!(said, plainly);
    assert!(CapabilityInfo::all(&m).iter().all(|c| c.reason == "R"), "each says why, as its manifest does");
    let mut all: Vec<String> = Capability::NAMED.iter().map(means).collect();
    all.sort();
    all.dedup();
    assert_eq!(all.len(), Capability::NAMED.len());
}

/// What one drawn plugin is: its manifest's JSON, what it claims (its id and places on the
/// command line, its export formats, its import formats) as `(name, whose, what)`, and why it's
/// left out on its own.
struct Planned {
    manifest: Value,
    places: Vec<(String, String, String)>,
    formats: Vec<(String, String, String)>,
    imports: Vec<(String, String, String)>,
    alone: Option<String>,
}

impl Planned {
    /// A plugin `id` that clashes with nothing: a command and an operation (at places of their
    /// own or not) whose params' flags are their own, an export format and an import format.
    fn clean(tc: &hegel::TestCase, id: &str, i: usize) -> Planned {
        use hegel::generators as gs;
        let mut p = Planned {
            manifest: json!({ "id": id, "name": "P", "version": "0.1.0", "protocol": "^0.3" }),
            places: vec![(id.into(), format!("the {id} plugin"), format!("the {id} plugin's id"))],
            formats: Vec::new(),
            imports: Vec::new(),
            alone: None,
        };
        for (list, name) in [("commands", "run"), ("operations", "change")] {
            let mut c = json!({ "name": name, "title": "T" });
            if list == "commands" {
                c["mode"] = json!("headless");
            }
            let params: Value = (0..tc.draw(gs::integers::<usize>().max_value(2)))
                .map(|j| (format!("p_{j}"), json!({ "type": "string" })))
                .collect::<serde_json::Map<_, _>>()
                .into();
            c["params"] = json!({ "type": "object", "properties": params });
            if tc.draw(gs::booleans()) {
                let place = match tc.draw(gs::booleans()) {
                    true => format!("{name}-of-{i}"),
                    false => format!("playlist {name}-of-{i}"),
                };
                p.claim_place(&place);
                c["cli"] = json!(place);
            }
            p.manifest["contributes"][list] = json!([c]);
        }
        if tc.draw(gs::booleans()) {
            p.add_format(&format!("fmt-of-{i}"), "drive");
        }
        if tc.draw(gs::booleans()) {
            p.add_import(&format!("imp-of-{i}"));
        }
        p
    }

    fn id(&self) -> String {
        self.manifest["id"].as_str().unwrap().to_string()
    }

    fn claim_place(&mut self, place: &str) {
        let id = self.id();
        self.places.push((
            place.into(),
            format!("the {id} plugin's command"),
            format!("the {id} plugin's command {place:?}"),
        ));
    }

    /// An exporter of `source` (`drive`, `set` or `mix`).
    fn add_format(&mut self, format: &str, source: &str) {
        let id = self.id();
        let exporter = json!({ "format": format, "title": "T", "extension": "txt", "source": source });
        if source != "drive" {
            self.manifest["capabilities"] = json!([{ "capability": "sets:read", "reason": "R" }]);
        }
        let exporters = self.manifest["contributes"]["exporters"].as_array().cloned().unwrap_or_default();
        self.manifest["contributes"]["exporters"] = json!([exporters, vec![exporter]].concat());
        self.formats.push((
            format.into(),
            format!("the {id} plugin's"),
            format!("the {id} plugin's export format {format:?}"),
        ));
    }

    fn add_import(&mut self, format: &str) {
        let id = self.id();
        let importer = json!({ "format": format, "title": "T", "provides": ["tags"] });
        let importers = self.manifest["contributes"]["importers"].as_array().cloned().unwrap_or_default();
        self.manifest["contributes"]["importers"] = json!([importers, vec![importer]].concat());
        self.imports.push((
            format.into(),
            format!("the {id} plugin's"),
            format!("the {id} plugin's import format {format:?}"),
        ));
    }

    /// A command placed at `place`, its first.
    fn place(&mut self, place: &str) {
        self.manifest["contributes"]["commands"][0]["cli"] = json!(place);
        self.places.retain(|(_, whose, _)| !whose.ends_with("command"));
        if let Some(op) = self.manifest["contributes"]["operations"][0]["cli"].as_str().map(String::from) {
            self.claim_place(&op);
        }
        self.claim_place(place);
        self.places.sort_by_key(|(_, whose, _)| !whose.ends_with("plugin"));
    }
}

/// The names locallibrary's command line has: its commands (and their aliases), and those in
/// its groups as `group name`; and the groups.
fn command_line() -> (Vec<String>, Vec<String>) {
    let cli = crate::Cli::command();
    let mut names = vec!["help".to_string()];
    let mut groups = Vec::new();
    for c in cli.get_subcommands() {
        names.extend(std::iter::once(c.get_name()).chain(c.get_all_aliases()).map(String::from));
        if c.has_subcommands() {
            groups.push(c.get_name().to_string());
            for s in c.get_subcommands() {
                names.extend(
                    std::iter::once(s.get_name()).chain(s.get_all_aliases()).map(|n| format!("{} {n}", c.get_name())),
                );
            }
        }
    }
    (names, groups)
}

/// Of any plugins, exactly those that clash are left out, each saying with what: locallibrary's
/// commands, groups, flags, formats and the sidecar's namespaces on its own, and another plugin
/// claiming the same id, place or format (both are left out, the later named as clashing with
/// the earlier). The others are kept.
#[hegel::test(test_cases = 200)]
fn prop_plugins_that_clash_are_left_out_saying_why(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (commands, groups) = command_line();
    // Those a plugin's id could be: the sidecar's own names (`version`) are namespaces too.
    let namespaces: Vec<&str> = crate::rpc::namespaces()
        .into_iter()
        .filter(|n| n.starts_with(|c: char| c.is_ascii_lowercase()))
        .filter(|n| n.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_'))
        .collect();
    let cli = crate::Cli::command();
    let globals: Vec<String> =
        cli.get_arguments().filter(|a| a.is_global_set()).filter_map(|a| a.get_long()).map(String::from).collect();
    let flags = [globals, ["help", "version", "params", "dry-run"].map(String::from).to_vec()].concat();
    fn names<F: ValueEnum>() -> Vec<String> {
        let values = F::value_variants().iter().filter_map(ValueEnum::to_possible_value);
        let names = values.flat_map(|v| v.get_name_and_aliases().map(String::from).collect::<Vec<_>>());
        // Those a format's name can be (not `1001`).
        names.filter(|n| n.starts_with(|c: char| c.is_ascii_lowercase())).collect()
    }
    // A drive exporter's against `export`'s, a set exporter's against `sets export`'s.
    let formats = [("drive", names::<FormatArg>()), ("set", names::<crate::sets_cmd::FormatArg>())];
    let top: Vec<&String> = commands.iter().filter(|c| !c.contains(' ') && !namespaces.contains(&c.as_str())).collect();
    // A place starting with `export` or `import` is refused by the manifest's own check, before
    // any clash (loclib-plugin's tests cover it).
    let places: Vec<String> = commands
        .iter()
        .filter(|c| !c.split(' ').next().is_some_and(|w| crate::help::IO_VERBS.contains(&w)))
        .cloned()
        .collect();
    let ungrouped: Vec<String> = places.iter().filter(|c| !c.contains(' ') && !groups.contains(c)).cloned().collect();

    let n = tc.draw(gs::integers::<usize>().min_value(1).max_value(5));
    let mut plugins: Vec<Planned> = (0..n).map(|i| Planned::clean(&tc, &format!("plug-{i}"), i)).collect();
    // Each plugin clashes in one way at most, so which way says why is plain.
    let mut free: Vec<usize> = (0..n).collect();
    while !free.is_empty() && tc.draw(gs::booleans()) {
        let i = free.remove(tc.draw(gs::integers::<usize>().max_value(free.len() - 1)));
        let p = &mut plugins[i];
        let id = p.id();
        let kind = tc.draw(gs::integers::<u8>().max_value(if free.is_empty() { 6 } else { 10 }));
        match kind {
            0 => {
                let ns = tc.draw(gs::sampled_from(namespaces.clone()));
                p.manifest["id"] = json!(ns);
                p.alone = Some(format!(
                    "the {ns} plugin's id is the sidecar's {ns}.* methods' too: its plans would be named like them"
                ));
            }
            1 => {
                let name = tc.draw(gs::sampled_from(top.clone())).clone();
                p.manifest["id"] = json!(name);
                p.alone = Some(format!("the {name} plugin's id is a locallibrary command already"));
            }
            2 => {
                let place = tc.draw(gs::sampled_from(places.clone()));
                p.place(&place);
                p.alone = Some(format!("the {id} plugin's command {place:?} is a locallibrary command already"));
            }
            3 => {
                let group = match tc.draw(gs::booleans()) {
                    true => tc.draw(gs::sampled_from(ungrouped.clone())),
                    false => "nogroup".into(),
                };
                let place = format!("{group} go");
                p.place(&place);
                p.alone = Some(format!(
                    "the {id} plugin's command {place:?} is in {group:?}, which isn't a group of commands"
                ));
            }
            4 => {
                let name = tc.draw(gs::sampled_from(&["change", "help"][..]));
                p.manifest["contributes"]["commands"][0]["name"] = json!(name);
                p.alone =
                    Some(format!("the {id} plugin has two commands called {name:?} (a command and an operation)"));
            }
            5 => {
                let flag = tc.draw(gs::sampled_from(flags.clone()));
                let (param, schema) = match flag.contains('-') || tc.draw(gs::booleans()) {
                    true => ("given".to_string(), json!({ "type": "string", "x-cli": { "flag": flag } })),
                    false => (flag.clone(), json!({ "type": "string" })),
                };
                let list = tc.draw(gs::sampled_from(&["commands", "operations"][..]));
                let c = &mut p.manifest["contributes"][list][0];
                let name = c["name"].as_str().unwrap().to_string();
                let mut properties = serde_json::Map::new();
                properties.insert("p_0".into(), json!({ "type": "string" }));
                properties.insert(param.clone(), schema);
                c["params"]["properties"] = properties.into();
                p.alone =
                    Some(format!("the {id} plugin's {name} has a param {param:?} for --{flag}, a flag it has already"));
            }
            6 => {
                let (source, theirs) = tc.draw(gs::sampled_from(formats.to_vec()));
                let format = tc.draw(gs::sampled_from(theirs));
                p.add_format(&format, source);
                p.alone = Some(format!("the {id} plugin's export format {format:?} is a locallibrary format already"));
            }
            // Clashing with another plugin, one not clashing yet.
            _ => {
                let j = free.remove(tc.draw(gs::integers::<usize>().max_value(free.len() - 1)));
                let other = plugins[j].id();
                let p = &mut plugins[i];
                match kind {
                    7 => {
                        p.manifest["id"] = json!(other);
                        p.places[0] =
                            (other.clone(), format!("the {other} plugin"), format!("the {other} plugin's id"));
                        let rest = p.places.split_off(1);
                        p.places.extend(
                            rest.into_iter().map(|(name, whose, what)| {
                                (name, whose.replace(&id, &other), what.replace(&id, &other))
                            }),
                        );
                        for claims in [&mut p.formats, &mut p.imports] {
                            *claims = claims
                                .drain(..)
                                .map(|(n, w, x)| (n, w.replace(&id, &other), x.replace(&id, &other)))
                                .collect();
                        }
                    }
                    8 => p.place(&other),
                    9 => {
                        // Whatever each writes out: formats are each plugin's alone.
                        let format = format!("shared-{i}-{j}");
                        p.add_format(&format, tc.draw(gs::sampled_from(vec!["drive", "set", "mix"])));
                        plugins[j].add_format(&format, "drive");
                    }
                    _ => {
                        let format = format!("shared-{i}-{j}");
                        p.add_import(&format);
                        plugins[j].add_import(&format);
                    }
                }
            }
        }
    }

    // Who's left out: on its own, else by the first name it claims that a plugin before it
    // claims too, else by the first name an earlier one claims that a later one claims too.
    let mut expected: Vec<Option<String>> = plugins.iter().map(|p| p.alone.clone()).collect();
    type Claims = fn(&Planned) -> Vec<(String, String, String)>;
    let kinds: [Claims; 3] = [|p| p.places.clone(), |p| p.formats.clone(), |p| p.imports.clone()];
    for claims in kinds {
        let mut first: Vec<(String, usize, String)> = Vec::new();
        for (i, p) in plugins.iter().enumerate().filter(|(_, p)| p.alone.is_none()) {
            for (name, whose, what) in claims(p) {
                match first.iter().find(|(n, _, _)| *n == name) {
                    Some((_, earlier, theirs)) => {
                        let why = format!("{what} is {theirs} already");
                        expected[*earlier].get_or_insert_with(|| why.clone());
                        expected[i].get_or_insert(why);
                    }
                    None => first.push((name, i, whose)),
                }
            }
        }
    }
    let manifests: Vec<Manifest> = plugins
        .iter()
        .map(|p| {
            let m: Manifest = serde_json::from_value(p.manifest.clone()).unwrap();
            m.validate().unwrap_or_else(|e| panic!("{e}: {}", p.manifest));
            m
        })
        .collect();
    tc.note(&format!("{:#?}", plugins.iter().map(|p| &p.manifest).collect::<Vec<_>>()));
    assert_eq!(left_out(&manifests), expected);
}

/// For any id, a plugin locallibrary doesn't ship runs beside those it does only with an id of
/// its own: one of theirs is refused, naming it; one nothing of locallibrary's has runs; one a
/// locallibrary command has clashes, as any plugin's would, and so does one the sidecar names
/// methods after.
#[hegel::test(test_cases = 50)]
fn prop_a_plugin_locallibrary_doesnt_ship_needs_an_id_of_its_own(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let shipped: Vec<&str> = BUILT_IN.iter().map(|row| row.0).collect();
    let id = match tc.draw(gs::integers::<u8>().max_value(2)) {
        0 => tc.draw(gs::sampled_from(shipped.clone())).to_string(),
        1 => format!("dev-{}", tc.draw(gs::from_regex("[a-z]{1,8}").fullmatch(true))),
        _ => tc.draw(gs::sampled_from(vec!["status", "sync", "plugin"])).to_string(),
    };
    let m = manifest(&id, command("hello", json!({})));
    let expected = match (shipped.contains(&id.as_str()), id.starts_with("dev-")) {
        (true, _) => Some(format!(
            "the {id} plugin is one locallibrary ships: another can't take its id, or its settings and access to your accounts"
        )),
        (false, true) => None,
        (false, false) if matches!(id.as_str(), "plugin" | "status") => {
            Some(format!("the {id} plugin's id is a locallibrary command already"))
        }
        (false, false) => Some(format!(
            "the {id} plugin's id is the sidecar's {id}.* methods' too: its plans would be named like them"
        )),
    };
    assert_eq!(unfit_beside_shipped(&m), expected);
}

/// Every built-in plugin's manifest, under an id of its own, is one a plugin locallibrary doesn't
/// ship may have (ADR 0011), but for the account plugins that name Local Network's token exchange,
/// which waits for a reviewed registry. The atmosphere plugin's runs beside the built-in one too,
/// so a plugin of your own can publish recordings in its place (docs/plugins.md, "Replacing a
/// built-in plugin").
#[test]
fn a_built_in_plugin_can_be_replaced_by_one_of_your_own() {
    let launch = Launch { program: "my-plugin".into(), args: Vec::new(), env_remove: Vec::new() };
    let renamed = |json: &str| {
        let mut m: Value = serde_json::from_str(json).unwrap();
        m["id"] = format!("my-{}", m["id"].as_str().unwrap()).into();
        Manifest::parse(&m.to_string()).unwrap()
    };
    for &(id, json, _) in BUILT_IN {
        let m = renamed(json);
        let uses_token_exchange = m.contributes.account_types.iter().any(|t| t.token_exchange.is_some());
        let spec = PluginSpec::third_party(m, launch.clone());
        assert_eq!(spec.is_err(), uses_token_exchange, "{id}: {:?}", spec.err());
    }
    let atmosphere = BUILT_IN.iter().find(|row| row.0 == "atmosphere").expect("locallibrary ships it");
    assert_eq!(unfit_beside_shipped(&renamed(atmosphere.1)), None);
}
