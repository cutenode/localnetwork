//! What build.rs checks of each manifest locallibrary ships, and the places on the command line
//! it adds. build.rs includes this file, and so do the tests, so a manifest that would fail the
//! build is tested without building one.

use std::path::Path;

use loclib_plugin::Manifest;

/// Where `m` adds to the command line: its id, when it has commands or operations, and each
/// one's own place (`playlist import`). `plugins.rs` reads the command line without the plugins
/// unless it names one of these.
pub fn claimed(m: &Manifest) -> Vec<String> {
    let c = &m.contributes;
    let own = c.commands.iter().map(|x| &x.cli).chain(c.operations.iter().map(|x| &x.cli));
    let has_any = !c.commands.is_empty() || !c.operations.is_empty();
    let id = has_any.then(|| m.id.clone());
    id.into_iter().chain(own.flatten().cloned()).collect()
}

/// The manifest at `path`, or what's wrong with it: it doesn't parse, [`Manifest::validate`]
/// refuses it, it has a key locallibrary doesn't know (a mistake in a plugin it ships, where
/// another's is left out), or its `flag` or `kill_switch` isn't a flag in the repository's
/// `flags/catalog/`.
pub fn checked(path: &Path) -> Result<Manifest, String> {
    println!("cargo:rerun-if-changed={}", path.display());
    let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("reading {}: {e}", path.display()));
    let wrong = |problem: String| format!("{}: {problem}", path.display());
    let m = Manifest::parse(&text).map_err(|e| wrong(e.to_string()))?;
    m.validate().map_err(|e| wrong(e.to_string()))?;
    if let Some(key) = m.unknown().first() {
        return Err(wrong(format!("{key}: isn't a key locallibrary knows")));
    }
    let catalog = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../flags/catalog");
    let keys = [("flag", m.flag.as_deref()), ("kill_switch", m.kill_switch.as_deref())];
    let missing = keys.into_iter().find_map(|(at, key)| {
        let key = key.filter(|key| !catalog.join(format!("{key}.json")).is_file())?;
        Some(format!("{at}: {key:?} isn't a flag in flags/catalog/"))
    });
    match missing {
        Some(problem) => Err(wrong(problem)),
        None => Ok(m),
    }
}
