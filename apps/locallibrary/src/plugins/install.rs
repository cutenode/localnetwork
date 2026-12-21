//! The plugins installed on this computer from a release's direct link (`plugin install`, ADR
//! 0008): each one's folder in [`folder`], named by its id, holds its install record ([`Record`])
//! and the program it runs (an account plugin has none). They're this computer's, outside the
//! vault: a plugin keeps its settings and access to your accounts in the vault under its id, as
//! any plugin does.

use std::path::{Path, PathBuf};

use locallibrary::{Error, Result, fsutil};
use loclib_plugin::Manifest;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The folder installed plugins are kept in, instead of [`folder`]'s default.
pub const FOLDER_ENV: &str = "LOCALLIBRARY_INSTALLED_PLUGINS";

/// A plugin's install record, in its folder.
const RECORD: &str = "install.json";

/// Its program, in its folder.
const PROGRAM: &str = if cfg!(windows) { "program.exe" } else { "program" };

/// What was installed: the release, its program's CID (none for an account plugin) and the
/// manifest it was installed with, which is what the user agreed to.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Record {
    /// The release's direct link.
    pub release: String,
    pub program: Option<String>,
    pub manifest: Value,
}

/// An installed plugin: its manifest, the program it runs, and where it came from.
pub struct Installed {
    pub manifest: Manifest,
    pub program: PathBuf,
    pub release: String,
}

/// [`FOLDER_ENV`]'s, else one beside the vault's default (`~/Library/Application
/// Support/locallibrary-plugins` on macOS). The unit tests' is none, so they never read the plugins
/// installed on the computer they run on.
pub fn folder() -> PathBuf {
    if let Some(dir) = std::env::var_os(FOLDER_ENV).filter(|v| !v.is_empty()) {
        return dir.into();
    }
    if cfg!(test) {
        return PathBuf::new();
    }
    directories::ProjectDirs::from("", "", "locallibrary-plugins")
        .map_or_else(|| PathBuf::from(".locallibrary-plugins"), |d| d.data_dir().to_path_buf())
}

/// Every installed plugin by its id, in the order of their ids: its plugin, or why it can't be
/// read.
pub fn all() -> Vec<(String, std::result::Result<Installed, String>)> {
    let Ok(entries) = std::fs::read_dir(folder()) else { return Vec::new() };
    let mut ids: Vec<String> =
        entries.flatten().filter(|e| e.path().is_dir()).filter_map(|e| e.file_name().into_string().ok()).collect();
    ids.sort();
    ids.into_iter().map(|id| (id.clone(), read(&folder().join(&id)).map_err(|e| e.to_string()))).collect()
}

/// The plugin installed in `dir`.
fn read(dir: &Path) -> Result<Installed> {
    let record: Record = fsutil::read_json(&dir.join(RECORD))?;
    let manifest = Manifest::parse(&record.manifest.to_string())
        .map_err(|e| Error::Parse { path: dir.join(RECORD), message: e.to_string() })?;
    Ok(Installed { manifest, program: dir.join(PROGRAM), release: record.release })
}

#[cfg(feature = "account")]
/// Installs the plugin `id` as `record` says, running `program`: in place of the one installed
/// with its id, if one is.
pub fn write(id: &str, record: &Record, program: Option<&[u8]>) -> Result<()> {
    let dir = folder().join(id);
    if let Some(bytes) = program {
        let path = dir.join(PROGRAM);
        fsutil::replace(fsutil::stage_program(&path, bytes)?.into_temp_path(), &path)?;
    }
    fsutil::write_json_atomic(&dir.join(RECORD), record)
}

#[cfg(feature = "account")]
/// Removes the plugin `id`, one [`all`] lists: only those, so an id naming another folder (`..`)
/// is never given.
pub fn remove(id: &str) -> Result<()> {
    let dir = folder().join(id);
    std::fs::remove_dir_all(&dir).map_err(|source| Error::Io { path: dir, source })
}
