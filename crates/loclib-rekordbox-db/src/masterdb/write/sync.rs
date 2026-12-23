//! Whether Cloud Library Sync is on, told conservatively: anything that hints at it counts, and so
//! does not being able to tell.
//!
//! In a library sync was never on (rekordbox 7.2.18, agent 3.1.4, 15,814 rows), `usn` is NULL on
//! every row, `rb_local_synced` is 0, `cloudAgentRegistry` is empty, `agentRegistry` has no
//! `lastUpdateCount` (DJCrate #229 sees it once sync is on) nor a `lastSyncTime` holding a time,
//! and the agent's log says `sync mode: standalone => standalone` each time it starts.
//! `djmdCloudProperty` names a storage service (`SyncService` `Dropbox`) even then, so it says
//! nothing either way.
//!
//! In another library sync was never on (rekordbox 7, exact version not recorded, agent 3.3.0),
//! the agent's log says the same, and `cloudAgentRegistry` holds one row: `djmdSongTagList`, with
//! `[]` for its value, `usn` NULL and `rb_local_synced` 0. That row alone isn't taken as sync;
//! any other row there, or that row holding anything else, still is.
//!
//! The log speaks only for the agent's last run, and only while it's as new as the collection.
//! Each run starts the log with a banner (`rekordboxAgent/3.1.4 (darwin_arm64; 27.0.0)`) and then
//! says its sync mode; the agent logs while it runs, and closes `master.db` after rekordbox has,
//! as both quit. A log last written well before `master.db` is one the agent no longer writes (a
//! version that logs elsewhere, or a library brought from another computer). A write here isn't
//! rekordbox saving: while `master.db` is still what locallibrary's last write left, the time
//! rekordbox last saved it counts instead ([`own_write`]).

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::Connection;
use rustc_hash::FxHashSet;

use super::{Fingerprint, tables_with};
use crate::{Error, Result};

/// How much of the end of the agent's log is read first (it grows to tens of MB).
const LOG_TAIL: u64 = 4 << 20;

/// How much older than `master.db` the agent's log can be and still speak for it.
const LOG_LAG: Duration = Duration::from_secs(10 * 60);

/// Why Cloud Library Sync looks to be on in the database `conn` has open (a copy of `master`),
/// with the agent's log at `agent_log`; `None` when everything says it's off. A log that can't be
/// read, that doesn't say which mode the agent's last run is in, or that's older than `master`,
/// counts as on.
pub fn sync_on(conn: &Connection, agent_log: Option<&Path>, master: &Path) -> Result<Option<String>> {
    let sql = |e: rusqlite::Error| Error::OneLibrary(e.to_string());
    for table in tables_with(conn, "usn").map_err(sql)? {
        if any(conn, &format!("SELECT 1 FROM \"{table}\" WHERE usn IS NOT NULL LIMIT 1")).map_err(sql)? {
            return Ok(Some(on(&format!("rows in {table} carry the cloud's update numbers"))));
        }
    }
    for table in tables_with(conn, "rb_local_synced").map_err(sql)? {
        let synced = format!("SELECT 1 FROM \"{table}\" WHERE IFNULL(rb_local_synced, 0) != 0 LIMIT 1");
        if any(conn, &synced).map_err(sql)? {
            return Ok(Some(on(&format!("rows in {table} are marked synced"))));
        }
    }
    let registry = super::cues::columns(conn, "cloudAgentRegistry").map_err(sql)?;
    if !registry.is_empty() && any(conn, &cloud_agent_state(&registry)).map_err(sql)? {
        return Ok(Some(on("the cloud agent keeps state in cloudAgentRegistry")));
    }
    if tables_with(conn, "registry_id").map_err(sql)?.iter().any(|t| t == "agentRegistry") {
        if any(conn, "SELECT 1 FROM agentRegistry WHERE registry_id = 'lastUpdateCount'").map_err(sql)? {
            return Ok(Some(on("agentRegistry has a lastUpdateCount, which only a synced library has")));
        }
        let values: Vec<String> = super::cues::columns(conn, "agentRegistry")
            .map_err(sql)?
            .into_iter()
            .filter(|c| !["registry_id", "created_at", "updated_at"].contains(&c.as_str()))
            .map(|c| format!("\"{c}\" IS NOT NULL"))
            .collect();
        let synced =
            format!("SELECT 1 FROM agentRegistry WHERE registry_id = 'lastSyncTime' AND ({})", values.join(" OR "));
        if !values.is_empty() && any(conn, &synced).map_err(sql)? {
            return Ok(Some(on("agentRegistry has a time it last synced")));
        }
    }
    let Some(log) = agent_log else {
        return Ok(Some(unsure("rekordbox's agent hasn't left a log on this computer")));
    };
    let logged = std::fs::metadata(log).and_then(|m| m.modified()).ok();
    if let (Some(logged), Some(written)) = (logged, rekordbox_saved(master))
        && logged + LOG_LAG < written
    {
        return Ok(Some(unsure("rekordbox's agent hasn't run since rekordbox last saved its collection")));
    }
    Ok(match last_sync_mode(log) {
        Ok(Some(mode)) if mode == "standalone" => None,
        Ok(Some(mode)) => Some(on(&format!("rekordbox's agent last said its sync mode is {mode}"))),
        Ok(None) => Some(unsure("rekordbox's agent's log doesn't say which sync mode it's in")),
        Err(e) => Some(unsure(&format!("rekordbox's agent's log ({}) can't be read: {e}", log.display()))),
    })
}

/// When rekordbox last saved `master`: when it was last written, unless locallibrary's write was
/// the last ([`own_write`]), when the time rekordbox last saved it before that counts. A write
/// here doesn't change whether sync is on, so it doesn't make the agent's log old: setting a hot
/// cue and then taking it back with `u` isn't refused for the first write.
/// A WAL beside `master` holding anything is rekordbox saving too, though `master` itself hasn't
/// changed yet: its time counts when it's later.
fn rekordbox_saved(master: &Path) -> Option<SystemTime> {
    let meta = std::fs::metadata(master).ok()?;
    let written = meta.modified().ok()?;
    // Size and time first, so a master.db rekordbox has saved since isn't read whole to hash.
    let noted = |own: &OwnWrite| {
        own.after.len == meta.len()
            && own.after.modified == Some(written)
            && Fingerprint::of(master).is_ok_and(|now| now == own.after)
    };
    let saved = match OwnWrite::read(master) {
        Some(own) if noted(&own) => own.saved,
        _ => written,
    };
    let wal = std::fs::metadata(format!("{}-wal", master.display()))
        .ok()
        .filter(|m| m.len() > 0)
        .and_then(|m| m.modified().ok());
    Some(wal.map_or(saved, |wal| wal.max(saved)))
}

/// What a write here left `master.db` as, and when rekordbox last saved it before, kept beside it
/// (`master.db.locallibrary-wrote`). One that can't be read, or that `master.db` no longer
/// matches (rekordbox saved since), says nothing: `master.db`'s own time counts.
struct OwnWrite {
    after: Fingerprint,
    saved: SystemTime,
}

impl OwnWrite {
    fn path(master: &Path) -> PathBuf {
        super::beside(master, "locallibrary-wrote")
    }

    fn read(master: &Path) -> Option<OwnWrite> {
        let text = std::fs::read_to_string(Self::path(master)).ok()?;
        let mut words = text.split_whitespace();
        let mut next = || words.next();
        let len = next()?.parse().ok()?;
        let modified = time(next()?.parse().ok()?)?;
        let hash = blake3::Hash::from_hex(next()?).ok()?;
        let saved = time(next()?.parse().ok()?)?;
        Some(OwnWrite { after: Fingerprint { len, modified: Some(modified), hash }, saved })
    }
}

/// Notes that a write here just made `master` (`before` it was what it was): from now until
/// rekordbox saves it, it's as old, to [`rekordbox_saved`], as rekordbox last left it. Nothing
/// noted (it can't be written, or times can't be told) only leaves the next write refused as
/// before.
pub(super) fn own_write(master: &Path, before: &Fingerprint) {
    let path = OwnWrite::path(master);
    let saved = match OwnWrite::read(master) {
        Some(own) if own.after == *before => Some(own.saved),
        _ => before.modified,
    };
    let noted = || {
        let after = Fingerprint::of(master).ok()?;
        let line = format!("{} {} {} {}\n", after.len, nanos(after.modified?)?, after.hash.to_hex(), nanos(saved?)?);
        Some(line)
    };
    match noted() {
        Some(line) => {
            let _ = std::fs::write(&path, line);
        }
        None => {
            let _ = std::fs::remove_file(&path);
        }
    }
}

fn nanos(t: SystemTime) -> Option<u128> {
    t.duration_since(UNIX_EPOCH).ok().map(|d| d.as_nanos())
}

fn time(nanos: u128) -> Option<SystemTime> {
    let secs = u64::try_from(nanos / 1_000_000_000).ok()?;
    UNIX_EPOCH.checked_add(Duration::new(secs, (nanos % 1_000_000_000) as u32))
}

/// A refusal where something says sync is on: `why`.
fn on(why: &str) -> String {
    format!("Cloud Library Sync is on ({why}). locallibrary doesn't write a synced collection yet")
}

/// A refusal where nothing says sync is off (`why`), and what makes the agent say.
fn unsure(why: &str) -> String {
    format!(
        "can't tell whether Cloud Library Sync is off: {why}. Open rekordbox, then quit it and its agent \
         (its menu bar icon), and try again"
    )
}

/// [`sync_on`] for the `master.db` at `path` (under `key`), read from a decrypted copy in a
/// private scratch folder removed afterwards: for saying writes are off before one is tried.
pub fn sync_on_at(path: &Path, key: &str, agent_log: Option<&Path>) -> Result<Option<String>> {
    let dir = crate::scratch::folder()?;
    let (db, _) = super::super::open_copy(path, key, &dir, false)?;
    sync_on(&db.conn, agent_log, path)
}

/// Columns every rekordbox table has besides its values. `usn` and `rb_local_synced` are checked on
/// every table before `cloudAgentRegistry` is.
const STATS: [&str; 9] = [
    "uuid",
    "rb_data_status",
    "rb_local_data_status",
    "rb_local_deleted",
    "rb_local_synced",
    "usn",
    "rb_local_usn",
    "created_at",
    "updated_at",
];

/// SQL finding a `cloudAgentRegistry` row (with these lowercase `columns`) other than the one
/// agent 3.3.0 writes without sync: `djmdSongTagList`, each value column NULL, `[]` or 0, at least
/// one of them `[]`. Which column holds the `[]` wasn't recorded, so any may.
fn cloud_agent_state(columns: &FxHashSet<String>) -> String {
    let values: Vec<&String> = columns.iter().filter(|c| *c != "id" && !STATS.contains(&c.as_str())).collect();
    let empty = |c: &&String| format!("(typeof(\"{c}\") = 'text' AND \"{c}\" = '[]')");
    // With no value column there's no `[]` to find, so every row counts.
    let one: Vec<String> = values.iter().map(empty).chain(["0".to_string()]).collect();
    let mut harmless = vec!["ID IS 'djmdSongTagList'".to_string(), format!("({})", one.join(" OR "))];
    harmless.extend(
        values
            .iter()
            .map(|c| format!("(\"{c}\" IS NULL OR {} OR (typeof(\"{c}\") = 'integer' AND \"{c}\" = 0))", empty(c))),
    );
    format!("SELECT 1 FROM cloudAgentRegistry WHERE NOT ({}) LIMIT 1", harmless.join(" AND "))
}

fn any(conn: &Connection, sql: &str) -> rusqlite::Result<bool> {
    conn.prepare(sql)?.exists([])
}

/// The sync mode the agent's last run records in its log at `path` (see [`last_run`]). The end of
/// the log is read first, then the whole of it. `None` when its last run says none, or no run's
/// start is in it.
fn last_sync_mode(path: &Path) -> std::io::Result<Option<String>> {
    let mut file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();
    let from = len.saturating_sub(LOG_TAIL);
    file.seek(SeekFrom::Start(from))?;
    let mut tail = Vec::new();
    file.read_to_end(&mut tail)?;
    if let Some(said) = last_run(&tail) {
        return Ok(said);
    }
    if from == 0 {
        return Ok(None);
    }
    Ok(last_run(&std::fs::read(path)?).flatten())
}

/// The mode the last run of the agent in `log` says it's in: its lines say
/// `[261126T012213.824-0600] I/sync mode: standalone => standalone` (what it was, what it is now)
/// after the banner the run starts with (`  rekordboxAgent/3.1.4 (darwin_arm64; 27.0.0)`).
/// `Some(None)` when that run says none; `None` when `log` holds no run's start.
fn last_run(log: &[u8]) -> Option<Option<String>> {
    let text = String::from_utf8_lossy(log);
    let mut mode = None;
    for line in text.lines().rev() {
        if mode.is_none()
            && let Some((_, said)) = line.split_once("sync mode:")
        {
            mode = Some(said.rsplit("=>").next().unwrap_or(said).trim().to_string());
        }
        if line.trim_start().starts_with("rekordboxAgent/") {
            return Some(mode);
        }
    }
    None
}

#[cfg(test)]
mod tests;
