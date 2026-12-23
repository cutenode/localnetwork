//! What more than one fuzz target needs.

use std::ffi::OsStr;
use std::fs::{File, Permissions};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

use loclib_rekordbox_db::scratch;

/// Runs this process's one sweep of decrypted copies' folders ([`scratch::sweep`]) over a temporary
/// folder of its own, holding a folder of each kind a sweep meets: one an ended process left, which
/// it removes, and one in use and one being made, which it keeps. Targets that make
/// [`scratch::Folder`]s call it from `fuzz_target!`'s `init`, before their first input.
///
/// A sweep of the shared temporary folder would make the coverage differ between runs of one
/// commit: `cargo fuzz coverage` replays a corpus as several processes at once, and whether one's
/// sweep found the others' folders came down to timing.
///
/// # Safety
///
/// It sets `TMPDIR` for the sweep, so no other thread may be running: libFuzzer calls `init`
/// before it starts any.
pub unsafe fn sweep_once() {
    let shared = std::env::var_os("TMPDIR");
    let own = tempfile::tempdir().expect("a temporary folder");
    // SAFETY: the caller has no other thread running.
    unsafe { set_tmpdir(Some(own.path().as_os_str())) };
    let (abandoned, _) = folder(own.path(), ".lock");
    let (in_use, lock) = folder(own.path(), ".lock");
    lock.try_lock().expect("the folder's lock");
    let (being_made, _) = folder(own.path(), ".lock-making");
    scratch::sweep();
    // SAFETY: as above.
    unsafe { set_tmpdir(shared.as_deref()) };
    assert!(
        !abandoned.exists() && in_use.exists() && being_made.exists(),
        "the sweep removes the abandoned folder and keeps the others"
    );
}

/// Points [`std::env::temp_dir`] at `dir`, or at the default for `None`.
///
/// # Safety
///
/// No other thread may be running.
unsafe fn set_tmpdir(dir: Option<&OsStr>) {
    // SAFETY: the caller has no other thread running.
    unsafe {
        match dir {
            Some(dir) => std::env::set_var("TMPDIR", dir),
            None => std::env::remove_var("TMPDIR"),
        }
    }
}

/// A folder in `root`, named and private as [`scratch::folder`] makes one, holding an empty `file`.
fn folder(root: &Path, file: &str) -> (PathBuf, File) {
    let dir = tempfile::Builder::new()
        .prefix(scratch::PREFIX)
        .permissions(Permissions::from_mode(0o700))
        .tempdir_in(root)
        .expect("a folder")
        .keep();
    let file = File::create(dir.join(file)).expect("its file");
    (dir, file)
}
