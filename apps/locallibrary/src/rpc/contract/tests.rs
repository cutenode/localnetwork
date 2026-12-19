use super::*;
use serde_json::json;

// docs/rpc's files: the contract split up and put back together, as build.rs does for a release
// build, which includes the file too.
#[path = "docs.rs"]
mod docs;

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

/// docs/rpc holds the contract's files, no more and no less, and they put together the contract
/// itself, keys in the same order, as a release build answers it. When a method or a type
/// changes, write them again:
/// `LOCALLIBRARY_BLESS=1 cargo test -p locallibrary --test unit contract_in_docs`.
#[test]
#[cfg_attr(
    not(all(feature = "account", feature = "peers")),
    ignore = "docs/rpc describes the default build, which has the account and peers methods"
)]
fn the_contract_in_docs_is_current() {
    let made = docs::split(contract());
    // Compared as text, for the order of methods and keys, but not printed: it's 600 KB.
    let text = |v: &Value| serde_json::to_string(v).unwrap();
    let same = text(&docs::assemble(&made)) == text(contract());
    assert!(same, "the files put back together aren't the contract: methods or types out of order of name?");
    let folded: std::collections::BTreeSet<String> = made.keys().map(|p| p.to_string_lossy().to_lowercase()).collect();
    assert_eq!(folded.len(), made.len(), "files whose names differ only in case, one file on macOS and Windows");
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("docs/rpc");
    let kept = docs::read(&dir).unwrap_or_default();
    let stale: std::collections::BTreeSet<_> =
        made.keys().chain(kept.keys()).filter(|p| made.get(*p) != kept.get(*p)).collect();
    if stale.is_empty() {
        return;
    }
    assert!(
        std::env::var_os("LOCALLIBRARY_BLESS").is_some_and(|v| v == "1"),
        "docs/rpc is out of date, the RPC contract changed: {stale:?}. Write it again with \
         `LOCALLIBRARY_BLESS=1 cargo test -p locallibrary --test unit contract_in_docs`"
    );
    for p in stale {
        let path = dir.join(p);
        match made.get(p) {
            Some(text) => {
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(&path, text).unwrap();
            }
            None => std::fs::remove_file(&path).unwrap(),
        }
    }
}

/// Any contract, its methods and types named anything (`$/`, dots, non-ASCII, names apart only
/// in case), split into docs/rpc's files and put back together, is the same contract to the byte.
/// Written to a folder, a stray `.DS_Store` beside them, its files read back the same, unless two
/// differ only in case, which macOS keeps as one (`the_contract_in_docs_is_current` refuses those).
#[hegel::test(test_cases = 100)]
fn prop_a_split_contract_comes_back_whole(tc: hegel::TestCase) {
    use hegel::generators as gs;
    // `$/` is the only piece a file's name can't hold, so two names never share a file.
    let method = || -> String {
        tc.draw(gs::vecs(gs::sampled_from(&["a", "b", "B", "$/", ".", "-", "plan"][..])).min_size(1).max_size(4))
            .concat()
    };
    let schema = || -> String {
        tc.draw(gs::vecs(gs::sampled_from(&["A", "a", "Plan", "é", "_", "0"][..])).min_size(1).max_size(3)).concat()
    };
    let mut names: Vec<String> = (0..tc.draw(gs::integers::<usize>().max_value(6))).map(|_| method()).collect();
    names.sort();
    names.dedup();
    let methods: Vec<Value> = names.iter().map(|n| json!({ "name": n, "kind": "read", "params": {} })).collect();
    let mut types = serde_json::Map::new();
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(6)) {
        let name = schema();
        types.insert(name.clone(), json!({ "type": "string", "description": name }));
    }
    types.sort_keys();
    let contract =
        json!({ "title": "t", "methods": methods, "notifications": {}, "error": { "type": "null" }, "$defs": types });

    let files = docs::split(&contract);
    let text = |v: &Value| serde_json::to_string(v).unwrap();
    assert_eq!(text(&docs::assemble(&files)), text(&contract));

    let folded: std::collections::BTreeSet<String> = files.keys().map(|p| p.to_string_lossy().to_lowercase()).collect();
    if folded.len() < files.len() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    for folder in ["methods", "types"] {
        std::fs::create_dir(dir.path().join(folder)).unwrap();
    }
    for (path, text) in &files {
        std::fs::write(dir.path().join(path), text).unwrap();
    }
    if tc.draw(gs::booleans()) {
        std::fs::write(dir.path().join("methods/.DS_Store"), "").unwrap();
    }
    assert_eq!(docs::read(dir.path()).unwrap(), files);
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

/// Every method's params refuse keys they don't have, at every depth: each object a request is
/// made of is closed in the contract (`additionalProperties: false`), as serde reads it
/// (`#[serde(deny_unknown_fields)]`), so a misspelled or newer option is refused, not dropped, the
/// parts also read from a drive, the vault or a plugin included.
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
    assert!(open.is_empty(), "requests that take keys they don't have: {open:#?}");
    let edit = c["methods"].as_array().unwrap().iter().find(|m| m["name"] == "edit.plan").unwrap();
    assert_eq!(edit["params"], json!({ "$ref": "#/$defs/EditRequest" }));
    let options = &c["$defs"]["WriteOptions"]["properties"]["overwrite_archive"];
    assert_eq!(&c["$defs"]["EditRequest"]["properties"]["overwrite_archive"], options);
}
