//! Lists the plugins locallibrary ships, gives `locallibrary` on Windows the 8 MiB main-thread
//! stack it has on Linux and macOS, says which commit it was built from, and puts a release
//! build's RPC contract together from `docs/rpc/`.

use std::path::{Path, PathBuf};
use std::process::Command;

#[path = "src/rpc/contract/docs.rs"]
#[expect(dead_code, reason = "a build reads docs/rpc; the test that writes it splits the contract")]
mod docs;

#[path = "src/plugins/checked.rs"]
mod checked;

use checked::{checked, claimed};

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    built_in();
    stack();
    contract_from_docs();
    version();
}

/// Sets `LOCALLIBRARY_VERSION`, what `--version` says: the package's version, and in a git checkout
/// the commit it was built from (`0.1.0 (680570e7f)`, the commit alone in `LOCALLIBRARY_COMMIT`), so
/// a bug report from a source build says which. It's worked out again when HEAD moves.
fn version() {
    let here = Path::new(env!("CARGO_MANIFEST_DIR"));
    let git = |args: &[&str]| {
        let out = Command::new("git").args(args).current_dir(here).output().ok().filter(|o| o.status.success())?;
        Some(String::from_utf8(out.stdout).ok()?.trim().to_string())
    };
    let package = std::env::var("CARGO_PKG_VERSION").unwrap();
    let Some(commit) = git(&["rev-parse", "--short=9", "HEAD"]) else {
        println!("cargo:rustc-env=LOCALLIBRARY_VERSION={package}");
        println!("cargo:rustc-env=LOCALLIBRARY_COMMIT=");
        return;
    };
    // HEAD names the branch, whose commit is in a file of its own or in packed-refs.
    let branch = git(&["symbolic-ref", "-q", "HEAD"]);
    for name in ["HEAD", "packed-refs"].into_iter().chain(branch.as_deref()) {
        if let Some(path) = git(&["rev-parse", "--path-format=absolute", "--git-path", name]).map(PathBuf::from)
            && path.exists()
        {
            println!("cargo:rerun-if-changed={}", path.display());
        }
    }
    println!("cargo:rustc-env=LOCALLIBRARY_VERSION={package} ({commit})");
    println!("cargo:rustc-env=LOCALLIBRARY_COMMIT={commit}");
}

/// Sets `contract_from_docs` for a release build of the features `docs/rpc/` describes (the
/// account and peers methods): it answers the contract kept there rather than building it (see
/// `src/rpc/contract.rs`), put together from its files into `OUT_DIR/contract.json`.
fn contract_from_docs() {
    println!("cargo:rustc-check-cfg=cfg(contract_from_docs)");
    let on = |name: &str| std::env::var_os(name).is_some();
    if on("CARGO_CFG_DEBUG_ASSERTIONS") || !on("CARGO_FEATURE_ACCOUNT") || !on("CARGO_FEATURE_PEERS") {
        return;
    }
    println!("cargo:rustc-cfg=contract_from_docs");
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("docs/rpc");
    println!("cargo:rerun-if-changed={}", dir.display());
    let files = docs::read(&dir).unwrap_or_else(|e| panic!("reading {}: {e}", dir.display()));
    let out = Path::new(&std::env::var_os("OUT_DIR").unwrap()).join("contract.json");
    std::fs::write(&out, docs::assemble(&files).to_string())
        .unwrap_or_else(|e| panic!("writing {}: {e}", out.display()));
}

/// Writes `built_in.rs` to `OUT_DIR`, the table `plugins.rs` includes, in alphabetical order of id
/// (the order `plugin list` shows them in): each plugin's id, its manifest, and how it serves.
/// Every folder in the repository's `plugins/` but `accounts/` is a plugin crate,
/// `locallibrary-plugin-<id>`, exporting `MANIFEST` and `serve`. Cargo only links a crate this one
/// depends on, so a folder without a dependency here, or a dependency without a folder, fails the
/// build saying what to change. Every folder in `plugins/accounts/` is an account plugin, its
/// `locallibrary-plugin.json` alone, which nothing serves: a folder without one fails the build
/// too. So does a manifest that isn't valid (see [`checked()`]): locallibrary never checks its own
/// plugins' manifests as it runs.
fn built_in() {
    let here = Path::new(env!("CARGO_MANIFEST_DIR"));
    let dir = here.join("../../plugins");
    let manifest_only = dir.join("accounts");
    let manifest = here.join("Cargo.toml");
    // Cargo looks through a directory and everything in it for changes: a plugin's folder added
    // or removed reruns this, an account plugin's too.
    println!("cargo:rerun-if-changed={}", dir.display());
    println!("cargo:rerun-if-changed={}", manifest.display());
    // A flag a manifest names, removed from the catalog.
    println!("cargo:rerun-if-changed={}", here.join("../../flags/catalog").display());

    let ids: Vec<String> =
        folders(&dir).into_iter().filter(|(_, path)| *path != manifest_only).map(|(id, _)| id).collect();
    let cargo: toml::Table = toml::from_str(&std::fs::read_to_string(&manifest).unwrap()).unwrap();
    let dependencies = cargo["dependencies"].as_table().unwrap();
    let mut wrong = Vec::new();
    for id in &ids {
        if !dependencies.contains_key(&format!("locallibrary-plugin-{id}")) {
            wrong.push(format!(
                "plugins/{id}/ isn't a dependency of locallibrary: from the repository's root, run `cargo add -p locallibrary --path plugins/{id}`"
            ));
        }
    }
    for name in dependencies.keys() {
        if let Some(id) = name.strip_prefix("locallibrary-plugin-")
            && !ids.iter().any(|i| i == id)
        {
            wrong.push(format!("{name} has no folder in plugins/: run `cargo remove -p locallibrary {name}`"));
        }
    }
    let mut table: Vec<(String, String)> = Vec::new();
    let mut places: Vec<String> = Vec::new();
    for id in ids {
        let krate = format!("locallibrary_plugin_{}", id.replace('-', "_"));
        match checked(&dir.join(&id).join(MANIFEST)) {
            Ok(m) => places.extend(claimed(&m)),
            Err(e) => wrong.push(e),
        }
        let row = format!("    ({id:?}, {krate}::MANIFEST, Some({krate}::serve)),\n");
        table.push((id, row));
    }
    for (id, path) in folders(&manifest_only) {
        let file = path.join(MANIFEST);
        match file.is_file() {
            true => {
                wrong.extend(checked(&file).err());
                let row = format!("    ({id:?}, include_str!({:?}), None),\n", file.display().to_string());
                table.push((id, row));
            }
            false => wrong
                .push(format!("plugins/accounts/{id}/ has no {MANIFEST}: an account plugin is that manifest alone")),
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    table.sort();

    let table: String = table.into_iter().map(|(_, row)| row).collect();
    let out = Path::new(&std::env::var_os("OUT_DIR").unwrap()).join("built_in.rs");
    std::fs::write(&out, format!("&[\n{table}]\n")).unwrap_or_else(|e| panic!("writing {}: {e}", out.display()));

    places.sort();
    places.dedup();
    let out = Path::new(&std::env::var_os("OUT_DIR").unwrap()).join("built_in_places.rs");
    std::fs::write(&out, format!("&{places:?}\n")).unwrap_or_else(|e| panic!("writing {}: {e}", out.display()));
}

/// A plugin's manifest, in its folder.
const MANIFEST: &str = "locallibrary-plugin.json";

/// The folders in `dir`, each with its name.
fn folders(dir: &Path) -> Vec<(String, PathBuf)> {
    let entries = std::fs::read_dir(dir).unwrap_or_else(|e| panic!("reading {}: {e}", dir.display()));
    let paths = entries.map(|entry| entry.unwrap().path()).filter(|path| path.is_dir());
    let named = |path: PathBuf| {
        let name = path.file_name().unwrap().to_str().expect("a plugin's folder is named in UTF-8").to_owned();
        (name, path)
    };
    paths.map(named).collect()
}

/// A Windows executable's main thread gets the stack its linker reserves: 1 MiB with MSVC's, 2 MiB
/// with MinGW's. clap's derive builds the whole command tree in a few long functions, and without
/// optimisations every temporary in them gets its own stack slot. A debug build needs about 1.4 MiB
/// just to parse its command line (measured on macOS, arm64), so on Windows it overflowed before
/// doing anything.
fn stack() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    const STACK: u32 = 8 << 20;
    match std::env::var("CARGO_CFG_TARGET_ENV").as_deref() {
        Ok("msvc") => println!("cargo:rustc-link-arg-bins=/STACK:{STACK}"),
        // MinGW's linkers (GNU ld, and lld for the gnullvm targets) through the C compiler.
        _ => println!("cargo:rustc-link-arg-bins=-Wl,--stack,{STACK}"),
    }
}
