//! The contract as `docs/rpc/` keeps it: a file for each method (`methods/<name>.json`) and each
//! type (`types/<Name>.json`), and `contract.json` with the rest. Two branches that each add a
//! method add files of their own, so they merge without a conflict and without regenerating. A
//! release build puts the files together again (build.rs includes this file too), and
//! `the_contract_in_docs_is_current` keeps them equal to what the registry makes.

use std::path::{Path, PathBuf};

use indexmap::IndexMap;
use serde_json::Value;

const CONTRACT: &str = "contract.json";
const METHODS: &str = "methods";
const TYPES: &str = "types";

/// The files in `docs/rpc/`, by path inside it.
pub type Files = IndexMap<PathBuf, String>;

/// The contract's files. `contract.json` keeps `methods` and `$defs`, empty, where they go.
pub fn split(contract: &Value) -> Files {
    let text = |v: &Value| serde_json::to_string_pretty(v).expect("serializable") + "\n";
    let mut rest = contract.clone();
    let mut files = Files::new();
    for m in rest["methods"].as_array_mut().map(std::mem::take).unwrap_or_default() {
        // `$/cancel`'s `/` can't be in a file's name; the name inside the file is what counts.
        let name: String = m["name"]
            .as_str()
            .unwrap_or_default()
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || "._-".contains(c) { c } else { '_' })
            .collect();
        files.insert(Path::new(METHODS).join(format!("{name}.json")), text(&m));
    }
    for (name, schema) in rest["$defs"].as_object_mut().map(std::mem::take).unwrap_or_default() {
        files.insert(Path::new(TYPES).join(format!("{name}.json")), text(&schema));
    }
    files.insert(CONTRACT.into(), text(&rest));
    files
}

/// The contract `files` make: the methods in order of name, and the types too.
pub fn assemble(files: &Files) -> Value {
    let parse = |path: &Path, text: &str| {
        serde_json::from_str::<Value>(text).unwrap_or_else(|e| panic!("docs/rpc/{}: {e}", path.display()))
    };
    let mut contract = parse(Path::new(CONTRACT), &files[Path::new(CONTRACT)]);
    let mut methods = Vec::new();
    let mut types = serde_json::Map::new();
    for (path, text) in files {
        let folder = path.parent().and_then(Path::to_str);
        let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
        match folder {
            Some(METHODS) => methods.push(parse(path, text)),
            Some(TYPES) => {
                types.insert(name.into(), parse(path, text));
            }
            _ => {}
        }
    }
    methods.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    types.sort_keys();
    contract["methods"] = methods.into();
    contract["$defs"] = types.into();
    contract
}

/// The contract's files in `dir`: `contract.json`, and the JSON in `methods/` and `types/` (not
/// what else lands there, a Finder's `.DS_Store`).
pub fn read(dir: &Path) -> std::io::Result<Files> {
    let mut files = Files::new();
    files.insert(CONTRACT.into(), std::fs::read_to_string(dir.join(CONTRACT))?);
    for folder in [METHODS, TYPES] {
        for entry in std::fs::read_dir(dir.join(folder))? {
            let path = Path::new(folder).join(entry?.file_name());
            if path.extension().is_some_and(|e| e == "json") {
                files.insert(path.clone(), std::fs::read_to_string(dir.join(&path))?);
            }
        }
    }
    Ok(files)
}
