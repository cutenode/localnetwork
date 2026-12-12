use super::*;
use serde_json::json;

#[test]
fn every_method_is_described_once_with_its_schemas() {
    let c = contract();
    let methods = c["methods"].as_array().unwrap();
    assert_eq!(methods.len(), registry().methods().count());
    let defs = c["$defs"].as_object().unwrap();
    // Two types with one name get a number from schemars: give one a `#[schemars(rename)]`.
    let numbered: Vec<&String> = defs.keys().filter(|k| k.ends_with(|c: char| c.is_ascii_digit())).collect();
    assert!(numbered.is_empty(), "types sharing a schema name: {numbered:?}");
    let mut missing = Vec::new();
    refs(c, &mut missing);
    missing.retain(|name| !defs.contains_key(name));
    assert!(missing.is_empty(), "undefined: {missing:?}");
    let sync = methods.iter().find(|m| m["name"] == "sync.apply").unwrap();
    assert_eq!(
        (&sync["kind"], &sync["pair"], &sync["operation"]),
        (&json!("apply"), &json!("sync.plan"), &json!("sync"))
    );
    let any_of = sync["params"]["anyOf"].as_array().unwrap();
    assert_eq!(any_of[0]["$ref"], "#/$defs/ApplyPlan");
    // A method is described by its name alone: there are no other names for it.
    assert!(methods.iter().all(|m| m.get("aliases").is_none()));
    // A plan's result is the plan and what every plan says.
    let plan = &methods.iter().find(|m| m["name"] == "edit.plan").unwrap()["result"];
    assert_eq!(plan["allOf"][1]["$ref"], "#/$defs/PlanFields", "{plan}");
}

#[test]
fn one_method_comes_with_only_what_it_uses() {
    let one = describe(Some("drive.adopt.apply")).unwrap();
    assert_eq!(one["methods"].as_array().unwrap().len(), 1);
    assert_eq!(one["methods"][0]["name"], "drive.adopt.apply");
    let defs = one["$defs"].as_object().unwrap();
    assert!(defs.contains_key("AdoptDrive") && !defs.contains_key("MixReport"), "{:?}", defs.keys());
    assert!(describe(Some("no.such")).is_none() && describe(Some("$/test.wait")).is_none());
    // A development build's name for it is no method.
    assert!(describe(Some("drive.adopt")).is_none());
}

/// One method described by its name is the contract's entry for it, with
/// exactly the definitions it uses, each as the contract has it; a name no method has
/// describes nothing.
#[hegel::test(test_cases = 60)]
fn prop_one_method_is_described_as_the_contract_has_it(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let all = contract()["methods"].as_array().unwrap();
    let m = &tc.draw(gs::sampled_from(&all[..]));
    let name = m["name"].as_str().unwrap();
    let one = describe(Some(name)).unwrap();
    assert_eq!(one["methods"], json!([m]), "{name}");
    assert_eq!(one["version"], env!("CARGO_PKG_VERSION"));
    let defs = one["$defs"].as_object().unwrap();
    let mut used = Vec::new();
    refs(&one, &mut used);
    let used: std::collections::BTreeSet<String> = used.into_iter().collect();
    let defined: std::collections::BTreeSet<String> = defs.keys().cloned().collect();
    assert_eq!(used, defined, "{name}: used and kept differ");
    for (k, d) in defs {
        assert_eq!(d, &contract()["$defs"][k], "{name}: {k}");
    }
    let typo = format!("{name}{}", tc.draw(gs::sampled_from(&[".x", "s", " ", "!"][..])));
    if registry().get(&typo).is_none() {
        assert!(describe(Some(&typo)).is_none(), "{typo}");
    }
}

/// The contract's files, emitted into any folder (made when it isn't there), are the files the
/// contract is: its JSON, read back, is the contract, and its types are declared from it.
#[hegel::test(test_cases = 5)]
fn prop_the_files_emitted_are_the_contract(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().join(tc.draw(gs::sampled_from(&["", "docs/rpc", "Ünïcödé"][..])));
    let written = emit(&folder).unwrap();
    let files = files();
    assert_eq!(written.len(), files.len());
    for (path, (name, text)) in written.iter().zip(&files) {
        assert_eq!(path, &folder.join(name));
        assert_eq!(&std::fs::read_to_string(path).unwrap(), text);
    }
    let json: Value = serde_json::from_str(&files[0].1).unwrap();
    assert_eq!(&json, contract());
    assert_eq!(files[1].1, typescript::declarations(contract()));
    let all = describe(None).unwrap();
    assert_eq!(all["methods"], contract()["methods"]);
    assert_eq!(all["version"], env!("CARGO_PKG_VERSION"));
}

/// Where `s` (at `at`) describes an object that would take keys it doesn't name: one with
/// properties, or with none and no schema for other keys, that neither `additionalProperties`
/// nor `unevaluatedProperties` closes. A map's (`additionalProperties` a schema, or `true`) is
/// open on purpose. The parts of one `unevaluatedProperties` closes are read with it, so they
/// aren't looked at alone; `$ref`s are, as definitions of their own.
fn open_objects(s: &Value, at: String, out: &mut Vec<String>) {
    let Some(o) = s.as_object() else { return };
    let closes = |key: &str| o.get(key) == Some(&json!(false));
    let object = o.contains_key("properties")
        || (o.get("type") == Some(&json!("object")) && !o.contains_key("additionalProperties"));
    if object && !closes("additionalProperties") && !closes("unevaluatedProperties") {
        out.push(at.clone());
    }
    for (k, v) in o {
        match k.as_str() {
            "properties" => {
                v.as_object().into_iter().flatten().for_each(|(p, v)| open_objects(v, format!("{at}.{p}"), out))
            }
            "items" | "additionalProperties" => open_objects(v, format!("{at}/{k}"), out),
            "allOf" | "anyOf" | "oneOf" | "prefixItems" if !closes("unevaluatedProperties") => {
                for (i, v) in v.as_array().into_iter().flatten().enumerate() {
                    open_objects(v, format!("{at}/{k}/{i}"), out);
                }
            }
            _ => {}
        }
    }
}

/// The parts of requests that are read from elsewhere too, where a newer locallibrary's or a
/// plugin's keys must be left out rather than refused, so they take keys they don't have.
const READ_ELSEWHERE: [(&str, &str); 20] = [
    ("Edit", "a drive's edit journal, and a plugin's operation"),
    ("TrackSelector", "a drive's edit journal, in an edit"),
    ("TrackFields", "a drive's edit journal, in an edit"),
    ("AudioFile", "a drive's edit journal, and pack's record of transcodes"),
    ("HistoryListName", "a drive's edit journal, in an edit"),
    ("TagChange", "a drive's edit journal, in an edit"),
    ("CueChange", "a drive's edit journal, and cue edits staged in the store"),
    ("SetCue", "as a cue change"),
    ("UpdateCue", "as a cue change"),
    ("AutoCues", "as a cue change"),
    ("CueOp/oneOf/0", "a set cue (`SetCue`)"),
    ("CueOp/oneOf/1", "an updated cue (`UpdateCue`)"),
    ("CueOp/oneOf/4", "auto cues (`AutoCues`)"),
    ("Beat", "an analyzer's answer, the analysis overlay, and the journal"),
    ("Phrase", "an analyzer's answer, the analysis overlay, and the journal"),
    ("SongStructure", "an analyzer's answer, the analysis overlay, and the journal"),
    ("TrackMetadata", "a provider plugin's answer"),
    ("AccountId", "the store's accounts.json"),
    ("QueueExport", "a drive's record of a collection export"),
    ("Transcode", "a drive's record of a pack"),
];

/// Every method's params refuse keys they don't have, at every depth: each object a request is
/// made of is closed in the contract (`additionalProperties: false`), as serde reads it
/// (`#[serde(deny_unknown_fields)]`), so a misspelt or newer option is refused, not dropped. The
/// parts read from elsewhere too are left open ([`READ_ELSEWHERE`]).
#[test]
fn every_request_refuses_keys_it_doesnt_have() {
    let c = contract();
    let mut open = Vec::new();
    let mut todo = Vec::new();
    for m in c["methods"].as_array().unwrap() {
        open_objects(&m["params"], format!("{}", m["name"]), &mut open);
        refs(&m["params"], &mut todo);
    }
    let mut seen = std::collections::BTreeSet::new();
    while let Some(name) = todo.pop() {
        if seen.insert(name.clone()) {
            let def = &c["$defs"][&name];
            open_objects(def, name, &mut open);
            refs(def, &mut todo);
        }
    }
    assert!(seen.len() > 100, "{seen:?}");
    let elsewhere =
        |at: &str| READ_ELSEWHERE.iter().any(|(part, _)| at == *part || at.starts_with(&format!("{part}/")));
    open.retain(|at| !elsewhere(at));
    assert!(open.is_empty(), "requests that take keys they don't have: {open:#?}");
    // Each part left open is still one: the list doesn't outlive what it's about.
    let mut all = Vec::new();
    for name in &seen {
        open_objects(&c["$defs"][name], name.clone(), &mut all);
    }
    for (part, _) in READ_ELSEWHERE {
        assert!(all.iter().any(|at| at == part || at.starts_with(&format!("{part}/"))), "{part} is closed now");
    }
    let edit = c["methods"].as_array().unwrap().iter().find(|m| m["name"] == "edit.plan").unwrap();
    assert_eq!(edit["params"], json!({ "$ref": "#/$defs/EditRequest" }));
    let options = &c["$defs"]["WriteOptions"]["properties"]["overwrite_archive"];
    assert_eq!(&c["$defs"]["EditRequest"]["properties"]["overwrite_archive"], options);
}
