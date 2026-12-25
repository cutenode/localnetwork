//! # locallibrary
//!
//! Tooling for rekordbox USB library exports ("device libraries"):
//!
//! * [`vault`]: a content-addressed, deduplicating home for library snapshots with history;
//!   [`retention`] prunes it and [`offsite`] copies it elsewhere.
//! * [`sync`]: incremental, crash-safe mirroring between drives and snapshots.
//! * [`compare`]: decide which of two drives holds the newer state of a library.
//! * [`merge`]: merge one library's tracks, analysis, artwork and playlists into another.
//! * [`import`]: read outside tracklists (M3U, CSV, rekordbox text and XML, plain text) and find
//!   their tracks in a library (the `loclib-tracklist` crate, re-exported).
//! * [`smart`]: rule-based playlists kept in the vault and written to drives as plain playlists.
//! * [`pack`]: drives for a set, holding only chosen playlists of another drive.
//! * how long a write to a drive will take, from what's measured on it: loclib-drive-speed's
//!   numbers, which [`api`] words for plans.
//! * [`settings`]: manage the player/mixer "My Settings" on every drive from one profile (the
//!   files themselves are [`loclib_mysettings`]'s).
//! * [`artwork`]: set and audit cover art on drives and in audio files.
//! * `atmosphere`: sign in with an Atmosphere account (AT Protocol OAuth) and keep the session.
//! * `publish`: the records locallibrary publishes to that account (My Settings, the profile,
//!   sets).
//! * [`keybinds`]: the keys set in the player (`keybinds.json`), and the record they're published
//!   as.
//! * [`cue_edit`]: set, rename, recolour, delete and copy hot cues, memory cues and loops.
//! * [`edit`]: edit playlists, folders and track details on a drive, in both databases.
//! * [`onelibrary`]: a drive's `exportLibrary.db`, the only database newer players (CDJ-3000X,
//!   OPUS-QUAD, XDJ-AZ...) read (reading and editing it is the loclib-rekordbox-db crate's).
//! * [`convert`]: build either database from the other.
//! * [`tags`]: read and edit My Tags in `exportExt.pdb` and OneLibrary.
//! * [`harmony`]: Camelot keys, harmonic matches and mix costs (from loclib-model, like the
//!   library [`model`] itself).
//! * [`profile`]: what a DJ's sets, collection and settings say about how they play, and the part
//!   of it they choose to show on a public profile.
//! * [`mix`]: find which library tracks a recorded DJ mix plays, when, and how (the fingerprints
//!   and the matcher are loclib-mixid's).
//! * [`query`]: the track filter and sort language, and track selectors.
//! * [`op`]: planned operations: what a change will do, confirmed and then applied exactly as
//!   planned.
//! * [`opener`]: hand an https address to the browser, or a file to the app that opens it.
//! * [`mod@format`]: format a drive the way players read it best.
//! * [`equipment`]: what each player, all-in-one system and mixer reads: databases, file systems,
//!   audio formats (the `loclib-equipment` crate's table), and the models a DJ plays on.
//! * [`flags`]: feature flags, the same ones Local Network's website has.
//! * [`fleet`]: every drive you own, mounted or not: roles, logbook, copies and recognition.
//! * [`watch`]: notice drives being plugged in, unplugged and changed, by polling cheaply.
//!
//! Every operation is exposed as a function taking plain data and returning serde-serialisable
//! reports, with progress and cancellation through [`progress::Ctx`], so the same API can back
//! the `locallibrary` CLI, a JSON-RPC sidecar, or native bindings for an Electron app.
//!
//! ## Features
//!
//! * `account` (default): the Atmosphere account and publishing to it (`atmosphere`, `publish`,
//!   and the `account_*` and `*_publish_*` functions in [`api`]). It brings an HTTP client, an
//!   async runtime, TLS and the system keychain, most of the library's dependencies. Without it
//!   everything else works, the profile document included; it just can't be published.

pub mod after_set;
pub mod analysis_edit;
pub mod anlz;
pub mod api;
pub mod artwork;
#[cfg(feature = "account")]
pub mod atmosphere;
pub mod audio_cache;
pub mod callback;
pub mod catalog;
pub mod check;
pub mod collection_analysis;
pub mod collection_export;
pub mod collection_write;
pub mod command_line;
mod commit;
pub mod compare;
pub mod convert;
pub mod cue_edit;
pub mod device;
pub mod doctor;
pub mod edit;
pub mod eject;
pub mod equipment;
pub mod error;
pub mod export;
pub mod export_write;
pub mod fields;
pub mod firmware;
pub mod flags;
pub mod fleet;
pub mod format;
pub mod fscheck;
pub mod fsutil;
pub mod hash;
pub mod import;
mod incoming;
pub mod keybinds;
pub mod keychain;
mod local_time;
pub mod merge;
pub mod mix;
mod net;
pub mod offsite;
pub mod onelibrary;
pub mod op;
pub mod opener;
pub mod pack;
pub mod paths;
pub mod pdb;
#[cfg(feature = "peers")]
pub mod peers;
#[cfg(feature = "account")]
pub mod personal_space;
pub mod player;
pub mod plays;
pub mod plugin;
pub mod prefix;
pub mod printable;
pub mod probe;
pub mod profile;
pub mod progress;
#[cfg(feature = "account")]
pub mod publish;
pub mod query;
pub mod recordings;
pub mod relocate;
pub mod retention;
pub mod schema;
pub mod scrub;
pub mod sets;
pub mod settings;
pub mod smart;
pub mod sound;
pub mod space;
mod staged;
pub mod sync;
pub mod tags;
pub mod tidy;
mod timeline;
mod track_files;
pub mod tree;
mod twins;
pub mod undo_copy;
pub mod upgrade;
pub mod vault;
pub mod view;
pub mod watch;
mod workers;
mod writing;

/// Hooks for tests: what a failed write leaves behind, tests that share a process, big files
/// that take no room, and the parsers of what a server or another computer sends, for the fuzz
/// targets.
#[doc(hidden)]
pub mod testing {
    use crate::callback::CallbackQuery;
    use crate::hash::Hash;
    use crate::vault::Snapshot;

    pub use crate::catalog::wire::Request as PeerRequest;
    pub use crate::plugin::net::challenge::{Challenge, challenges, insufficient_scope};

    /// Whether `bytes` read as the catalog another computer answers `hello` with.
    pub fn peer_catalog(bytes: &[u8]) -> bool {
        crate::catalog::wire::catalog(bytes).is_ok()
    }

    /// A snapshot's manifest as it came, once it reads and is the snapshot `id`; otherwise why not.
    pub fn peer_snapshot(id: &Hash, bytes: &[u8]) -> Result<Snapshot, String> {
        crate::catalog::checked(id, bytes)
    }

    /// The id a snapshot's content hashes to.
    pub fn snapshot_id(snapshot: &Snapshot) -> Hash {
        snapshot.compute_id()
    }

    /// The query of the HTTP request whose head `bytes` holds (see [`CallbackQuery`]): `None` when it
    /// isn't a request, and `Some(None)` for one that isn't a sign-in's.
    pub fn callback_request(bytes: &[u8]) -> Option<Option<CallbackQuery>> {
        CallbackQuery::from_request(bytes)
    }

    /// Write every copy as to a drive with no clones, for tests whose drives share one disk. Holds
    /// for the process.
    pub fn no_reflinks() {
        crate::fsutil::NO_REFLINKS.store(true, std::sync::atomic::Ordering::Relaxed);
    }

    pub use crate::commit::{fail_after_swap, fail_before_swap};

    /// Make the file at `path` (made if missing) `len` bytes long without taking the room: sparse,
    /// as `set_len` makes it on Unix, and on Windows once it's marked sparse (NTFS and ReFS; FAT
    /// can't), where `set_len` alone reserves it all. Tests make tracks of 4 GiB and more this
    /// way, and the Windows runners' 10 GB drive held only two of them otherwise.
    pub fn sparse(path: &std::path::Path, len: u64) -> std::io::Result<()> {
        let f = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(path)?;
        #[cfg(windows)]
        {
            use std::os::windows::io::AsRawHandle;
            use windows_sys::Win32::System::{IO::DeviceIoControl, Ioctl::FSCTL_SET_SPARSE};
            let mut returned = 0;
            // SAFETY: an open file's handle, no buffers, and a place for the byte count.
            let ok = unsafe {
                DeviceIoControl(
                    f.as_raw_handle(),
                    FSCTL_SET_SPARSE,
                    std::ptr::null(),
                    0,
                    std::ptr::null_mut(),
                    0,
                    &mut returned,
                    std::ptr::null_mut(),
                )
            };
            if ok == 0 {
                return Err(std::io::Error::last_os_error());
            }
        }
        f.set_len(len)
    }

    /// Drive lookups on this thread consult the vault at `root` (`None`: the one
    /// [`crate::api::set_vault_root`] named), as `set_vault_root` would make them do for the whole
    /// process, which it can only do once: tests sharing a process each name their own vault.
    pub fn vault_root_on_this_thread(root: Option<std::path::PathBuf>) {
        crate::api::THREAD_VAULT_ROOT.with(|r| *r.borrow_mut() = root);
    }

    /// Drives on this thread are looked for only in the subfolders of `folders` (`None`: as
    /// `$LOCALLIBRARY_VOLUMES` says), as that variable would make them for the whole process.
    pub fn volumes_on_this_thread(folders: Option<Vec<std::path::PathBuf>>) {
        crate::device::THREAD_VOLUMES.with(|v| *v.borrow_mut() = folders);
    }

    #[cfg(feature = "account")]
    /// Whether publishing is open, answered for this thread (`None`: ask, as
    /// [`crate::atmosphere::publishing::availability`] does), so a sign-in test doesn't depend on
    /// the real DNS record.
    pub fn publishing_on_this_thread(answer: Option<crate::atmosphere::publishing::Availability>) {
        crate::atmosphere::publishing::THREAD_ANSWER.with(|a| a.set(answer));
    }

    /// Readers on this thread find the analyzers' fields with roles in `offered` (`None`: what
    /// [`crate::fields::roles::set_offered`] said), as `set_offered` would have them for the
    /// whole process, which it can only do once.
    pub fn roles_on_this_thread(offered: Option<crate::fields::roles::Offered>) {
        crate::fields::roles::THREAD_OFFERED.with(|o| *o.borrow_mut() = offered);
    }

    /// The access token of the account `subject` that the account plugin `with` signed in to in
    /// `vault`, refreshed as a plugin's request has it, without a plugin to make one.
    pub fn account_token(
        plugins: &crate::plugin::Plugins,
        vault: &crate::vault::Vault,
        with: &str,
        subject: &str,
    ) -> crate::Result<String> {
        plugins.account_token(vault, with, subject)
    }

    /// The next sign-in on this thread at `listener`'s port listens for the browser with it, in
    /// place of binding the port again: a test that held the port till then knows no other program
    /// took it between.
    pub fn listen_on_this_thread(listener: std::net::TcpListener) {
        crate::callback::THREAD_LISTENERS.with_borrow_mut(|handed| handed.push(listener));
    }

    /// Plugins started from this thread are refused as from an elevated process (`Some(true)`),
    /// or not (`Some(false)`), whatever this process is (`None`: as it is).
    pub fn elevated_on_this_thread(elevated: Option<bool>) {
        crate::plugin::THREAD_ELEVATED.with(|e| e.set(elevated));
    }

    /// Plans on this thread warn as they would on `os` (`linux`, `windows`; `None`: this one)
    /// about what hasn't been tested there (see [`crate::format::untested_here`]).
    pub fn os_on_this_thread(os: Option<&'static str>) {
        crate::format::THREAD_OS.with(|o| o.set(os));
    }

    /// The vault at `root` holds the website's answer about feature flags as if it had just
    /// given it: the flags in `on` on for everyone, the rest off. Flag checks then ask nothing
    /// for a while ([`crate::flags::RETRY_AFTER_FAILURE`]).
    pub fn flags_answered(root: &std::path::Path, on: &[&str]) {
        use crate::flags::{CACHE_FILE, Cache, Flag, Gates};
        let gates = Gates { enabled: true, signed_out: true, everyone: true, percentage: 0, targeted: false };
        let now = loclib_model::timestamp::now();
        let flags = on.iter().map(|key| Flag { key: key.to_string(), gates }).collect();
        let cache = Cache { did: None, fetched_at: Some(now), last_attempt_at: Some(now), flags };
        crate::fsutil::write_json_atomic(&root.join(CACHE_FILE), &cache).expect("the vault folder takes the answer");
    }

    /// Local Network's directory and website are both at `url` for requests from this thread
    /// (`None`: where `$LOCALLIBRARY_HAPPYVIEW_URL` and `$LOCALLIBRARY_WEBSITE_URL` say), as those
    /// variables would have them for the whole process: one stand-in server for each test.
    #[cfg(feature = "account")]
    pub fn directory_on_this_thread(url: Option<String>) {
        crate::atmosphere::directory::THREAD_DIRECTORY.with(|d| *d.borrow_mut() = url);
    }

    /// The system's keychain can't be used from this thread (`true`), as on a Linux without a
    /// Secret Service, or it's as the system says.
    #[cfg(feature = "account")]
    pub fn no_keychain_on_this_thread(yes: bool) {
        crate::atmosphere::session_store::NO_KEYCHAIN.set(yes);
    }

    /// Making a file read-only on this thread keeps nothing (`true`), as on FAT, exFAT and some
    /// network shares, or it's as the disk does it.
    pub fn no_read_only_on_this_thread(yes: bool) {
        crate::fsutil::KEEPS_NO_READ_ONLY.set(yes);
    }

    /// Sealing an undo copy on this thread fails (`true`), as on a failing disk, or works.
    pub fn fail_undo_copy_seal(yes: bool) {
        crate::undo_copy::FAIL_SEAL.set(yes);
    }
}

pub use loclib_model::{harmony, identity, model, theme, tokens};

/// A mutex's guard, though a thread panicked holding it: what it guards is left whole by every
/// change made under it.
pub(crate) fn lock<T>(m: &std::sync::Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

pub use device::{Device, DeviceInfo};
pub use error::{Error, Result};
pub use hash::Hash;
pub use local_time::local_time;
pub use model::{Library, Playlist, Track};
pub use progress::{CancelToken, Ctx, Event, Progress};
pub use vault::Vault;
