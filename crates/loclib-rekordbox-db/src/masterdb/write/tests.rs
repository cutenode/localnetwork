use std::cell::Cell;
use std::sync::atomic::{AtomicUsize, Ordering};

use hegel::TestCase;
use hegel::generators as gs;
use loclib_model::analysis::{Cue, hot_cue_palette};

use super::*;
use crate::masterdb::{DEFAULT_KEY, open};
use crate::test_util::{ANALYSIS_DIR, Fixture, UPDATE_COUNT, analysed, codec, scratch_db, writable};

mod artwork;
mod props;
mod restore;

thread_local! {
    /// Run on the new file just before it's read back.
    pub(super) static BEFORE_READ_BACK: Cell<Option<fn(&Path)>> = const { Cell::new(None) };
    /// Whether the rename that swaps the new file in fails.
    pub(super) static SWAP_FAILS: Cell<bool> = const { Cell::new(false) };
}

/// Panics should a test's write be pointed anywhere but the temporary folder, or anywhere in
/// rekordbox's folders: tests write fixtures in temporary folders only. Links are followed, and
/// case doesn't matter where the filesystem ignores it.
pub(super) fn not_rekordboxs_own(path: &Path) {
    let real = |p: &Path| {
        let parent = || Some(p.parent()?.canonicalize().ok()?.join(p.file_name()?));
        p.canonicalize().ok().or_else(parent).unwrap_or_else(|| p.to_path_buf())
    };
    let fold = |p: PathBuf| {
        if cfg!(any(target_os = "macos", windows)) { p.to_string_lossy().to_lowercase().into() } else { p }
    };
    let path = fold(real(path));
    let temp = fold(real(&std::env::temp_dir()));
    assert!(path.starts_with(&temp), "a test tried to write {}, outside {}", path.display(), temp.display());
    let base = directories::BaseDirs::new();
    for theirs in base.iter().flat_map(|b| [b.home_dir().join("Library/Pioneer"), b.config_dir().join("Pioneer")]) {
        assert!(!path.starts_with(fold(real(&theirs))), "a test tried to write {}", path.display());
    }
}

fn closed() -> Option<Running> {
    Some(Running::default())
}

fn measured_version() -> Option<String> {
    Some("7.2.18".into())
}

/// An agent log whose last run says sync is off.
const STANDALONE: &str = "[261126T012213.000-0600] I/main \n###\n  rekordboxAgent/3.1.4 (darwin_arm64; 27.0.0)\n###\n\
                          [261126T012213.828-0600] I/sync mode: null => standalone\n";

/// A collection in a temporary folder of its own, with somewhere for backups and working copies,
/// and an agent log that says sync is off.
struct Lib {
    dir: tempfile::TempDir,
    target: Target,
}

impl Lib {
    /// `f`'s database as `master.db`, encrypted unless `plain`.
    fn new(f: &Fixture, plain: bool) -> Lib {
        let dir = tempfile::tempdir().unwrap();
        let rekordbox = dir.path().join("rekordbox");
        std::fs::create_dir(&rekordbox).unwrap();
        let mut bytes = f.plain();
        // rekordbox keeps master.db in WAL mode.
        bytes[18..20].copy_from_slice(&[2, 2]);
        let bytes = if plain { bytes } else { codec(DEFAULT_KEY).encrypt(&bytes).unwrap() };
        std::fs::write(rekordbox.join("master.db"), bytes).unwrap();
        let log = dir.path().join("log.log");
        std::fs::write(&log, STANDALONE).unwrap();
        std::fs::create_dir(dir.path().join("work")).unwrap();
        let target = Target {
            master_db: rekordbox.join("master.db"),
            key: DEFAULT_KEY.into(),
            backups: dir.path().join("backups"),
            agent_log: Some(log),
            work: Some(dir.path().join("work")),
            running: closed,
            version: measured_version,
        };
        Lib { dir, target }
    }

    fn bytes(&self) -> Vec<u8> {
        std::fs::read(&self.target.master_db).unwrap()
    }

    /// The database, decrypted, opened to look at.
    fn sql(&self) -> (tempfile::TempDir, Connection) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("plain.db");
        let mut plain = crate::test_util::plain(&self.target.master_db);
        plain[18..20].copy_from_slice(&[1, 1]);
        std::fs::write(&path, plain).unwrap();
        let conn = scratch_db(&path);
        (dir, conn)
    }

    fn query<T: rusqlite::types::FromSql>(&self, sql: &str) -> T {
        let (_dir, conn) = self.sql();
        conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }

    /// Track `track`'s `djmdCue` rows, every column, by `ID`.
    fn cue_rows(&self, track: &str) -> indexmap::IndexMap<String, Vec<(String, Value)>> {
        let (_dir, conn) = self.sql();
        let mut stmt = conn.prepare("SELECT * FROM djmdCue WHERE ContentID = ?1 ORDER BY ID").unwrap();
        let names: Vec<String> = stmt.column_names().map(|n| n.to_string()).collect();
        let rows = stmt.query_map([track], |r| {
            let row: Vec<(String, Value)> =
                names.iter().enumerate().map(|(i, n)| (n.clone(), r.get(i).unwrap())).collect();
            Ok((row[0].1.clone(), row))
        });
        rows.unwrap().map(Result::unwrap).map(|(id, row)| (crate::masterdb::text(&id), row)).collect()
    }

    /// Files left anywhere a write puts them but in `master.db`, its lock and the backups (when
    /// `backups`).
    fn leftovers(&self, backups: bool) -> Vec<String> {
        let mut out = Vec::new();
        let rekordbox = self.target.master_db.parent().unwrap();
        let lock = beside(&self.target.master_db, "locallibrary-lock");
        let wrote = beside(&self.target.master_db, "locallibrary-wrote");
        for dir in [rekordbox, &self.dir.path().join("work"), &self.target.backups] {
            for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                let keep = e.path() == self.target.master_db
                    || e.path() == lock
                    || e.path() == wrote
                    || (backups && dir == self.target.backups);
                if !keep {
                    out.push(e.path().display().to_string());
                }
            }
        }
        out
    }

    fn cues(&self, track: u32) -> Vec<Cue> {
        open(&self.target.master_db, DEFAULT_KEY).unwrap().cues.get(&track).cloned().unwrap_or_default()
    }

    /// Track `track`'s cues as the reader gives them, as a player passes them back.
    fn entries(&self, track: u32) -> Vec<CueEntry> {
        self.cues(track).iter().map(CueEntry::from).collect()
    }
}

/// The columns two versions of a row differ in.
fn differ(a: &[(String, Value)], b: &[(String, Value)]) -> Vec<String> {
    a.iter().zip(b).filter(|(x, y)| x != y).map(|(x, _)| x.0.clone()).collect()
}

fn hot(h: u8, ms: u32) -> CueEntry {
    CueEntry { hot_cue: Some(h), start_ms: ms, ..Default::default() }
}

const TRACK: &str = "84935471";

/// A track with no cues.
const EMPTY: &str = "205356547";

/// New rows are laid out as rekordbox's newest are, and read back; the list follows them.
#[test]
fn cues_set_read_back_as_rekordbox_lays_them_out() {
    let lib = Lib::new(&writable(), false);
    let original = lib.bytes();
    let cues = [
        CueEntry { color: Some(22), comment: "Drop".into(), ..hot(0, 16_335) },
        CueEntry { end_ms: Some(118_100), color: Some(36), active_loop: true, ..hot(3, 110_383) },
        CueEntry { start_ms: 154, ..Default::default() },
        CueEntry { start_ms: 2000, end_ms: Some(4000), ..Default::default() },
        hot(8, 3000),
    ];
    let written = write(&lib.target, |e| e.set_cues(EMPTY, &cues)).unwrap();

    // What was there before comes back for undo: nothing.
    assert_eq!((written.value.rows.len(), written.value.content_cue), (0, None));
    // The backup is the file as it was, byte for byte, readable by its owner only.
    assert_eq!(std::fs::read(written.backup.as_ref().unwrap()).unwrap(), original);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!((mode(written.backup.as_ref().unwrap()), mode(&lib.target.backups)), (0o600, 0o700));
    }
    // Encrypted again with the same salt, and back in WAL mode.
    let now = lib.bytes();
    assert_eq!(now[..16], original[..16]);
    assert_eq!(crate::test_util::plain(&lib.target.master_db)[18..20], [2, 2]);
    assert_eq!(lib.leftovers(true), Vec::<String>::new());

    // The reader reads them back.
    let read = lib.cues(205356547);
    let summary: Vec<_> = read.iter().map(|c| (c.hot_cue, c.start_ms, c.end_ms, c.comment.as_str(), c.color)).collect();
    assert_eq!(
        summary,
        [
            (None, 154, None, "", None),
            (None, 2000, Some(4000), "", None),
            (Some(0), 16_335, None, "Drop", hot_cue_palette(22)),
            (Some(3), 110_383, Some(118_100), "", hot_cue_palette(36)),
            (Some(8), 3000, None, "", None),
        ]
    );

    // Stamps: the list first, then the track; the counter ends at the last.
    assert_eq!(written.count, (UPDATE_COUNT, UPDATE_COUNT + 2));
    assert_eq!(
        lib.query::<i64>("SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'"),
        UPDATE_COUNT + 2
    );
    assert_eq!(lib.query::<i64>("SELECT rb_local_usn FROM contentCue"), UPDATE_COUNT + 1);
    let track = format!("SELECT rb_local_usn || ' ' || CueUpdated FROM djmdContent WHERE ID = '{EMPTY}'");
    assert_eq!(lib.query::<String>(&track), format!("{} 2", UPDATE_COUNT + 2));
    let at: String = lib.query(&format!("SELECT updated_at FROM djmdContent WHERE ID = '{EMPTY}'"));
    assert!(chrono::DateTime::parse_from_str(&at, "%Y-%m-%d %H:%M:%S%.3f %:z").is_ok(), "{at}");
    assert_eq!(at.len(), "2026-11-26 07:24:06.375 +00:00".len(), "{at}");
    // Cue rows aren't stamped, as rekordbox leaves them.
    assert_eq!(lib.query::<i64>("SELECT count(*) FROM djmdCue WHERE rb_local_usn IS NOT NULL OR usn IS NOT NULL"), 0);

    // The rows, as rekordbox writes them.
    let (_d, conn) = lib.sql();
    let mut stmt = conn
        .prepare(
            "SELECT InMsec, InFrame, OutMsec, OutFrame, Kind, Color, ColorTableIndex, ActiveLoop, Comment, \
             ContentUUID, length(ID) <= 10 AND CAST(ID AS INTEGER) > 0, length(UUID) \
             FROM djmdCue WHERE ContentID = ?1 ORDER BY rowid",
        )
        .unwrap();
    type Row = (i64, i64, i64, i64, i64, i64, Option<i64>, Option<i64>, Option<String>, String, bool, i64);
    let rows: Vec<Row> = stmt
        .query_map([EMPTY], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
                r.get(7)?,
                r.get(8)?,
                r.get(9)?,
                r.get(10)?,
                r.get(11)?,
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let uuid = || "uuid-205356547".to_string();
    assert_eq!(
        rows,
        [
            (16_335, 2450, -1, 0, 1, -1, Some(22), None, Some("Drop".into()), uuid(), true, 36),
            (110_383, 16_557, 118_100, 17_715, 5, -1, Some(36), Some(1), None, uuid(), true, 36),
            (154, 23, -1, 0, 0, -1, None, None, None, uuid(), true, 36),
            (2000, 300, 4000, 600, 4, -1, None, None, None, uuid(), true, 36),
            (3000, 450, -1, 0, 10, -1, None, None, None, uuid(), true, 36),
        ]
    );

    // The list: one row, keyed by the track's UUID, the rows' columns that aren't NULL in
    // rekordbox's order and spelling.
    let (id, cues_json, count): (String, String, i64) = conn
        .query_row("SELECT ID, Cues, rb_cue_count FROM contentCue", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap();
    assert_eq!((id.as_str(), count), ("uuid-205356547", 5));
    let list: Vec<serde_json::Map<String, serde_json::Value>> = serde_json::from_str(&cues_json).unwrap();
    let keys: Vec<&str> = list[0].keys().map(String::as_str).collect();
    // serde_json's map sorts its keys, so the order is checked on the text.
    let order: Vec<usize> = [
        "\"ID\"",
        "\"ContentID\"",
        "\"ContentUUID\"",
        "\"InMsec\"",
        "\"InFrame\"",
        "\"InMpegFrame\"",
        "\"InMpegAbs\"",
        "\"OutMsec\"",
        "\"OutFrame\"",
        "\"OutMpegFrame\"",
        "\"OutMpegAbs\"",
        "\"Kind\"",
        "\"Color\"",
        "\"ColorTableIndex\"",
        "\"Comment\"",
        "\"UUID\"",
        "\"created_at\"",
        "\"updated_at\"",
    ]
    .iter()
    .map(|k| cues_json.find(k).unwrap())
    .collect();
    assert!(order.is_sorted(), "{cues_json}");
    assert_eq!(keys.len(), 18, "{keys:?}");
    assert_eq!(list[0]["InMsec"], 16_335);
    assert_eq!(list[0]["ContentID"], EMPTY);
    assert!(list[0]["ID"].is_string());
    assert_eq!(list[1]["ActiveLoop"], 1);
    assert!(!list[2].contains_key("ColorTableIndex") && !list[2].contains_key("Comment"));
    let created = list[0]["created_at"].as_str().unwrap();
    assert!(chrono::DateTime::parse_from_str(created, "%Y-%m-%dT%H:%M:%S%.3f%:z").is_ok(), "{created}");
    assert!(!created.contains(' '), "{created}");
}

/// [`writable`] with track [`TRACK`]'s cues as rekordbox leaves them: rows in its older shape (every
/// column filled: `Color` 255, a sub-millisecond `CueMicrosec`, MPEG seek columns, a loop's
/// `BeatLoopSize`, an empty `Comment`) and its newer one (NULLs), a memory loop kept as `Kind` 0,
/// and two first-bar memory cues a few ms apart from two analysis passes, both named. Its list is
/// from before the second pass.
fn kept() -> Fixture {
    let f = writable();
    f.exec(&format!(
        "UPDATE djmdCue SET Color = 255, ActiveLoop = 0, BeatLoopSize = 0, CueMicrosec = 0, InMpegFrame = 0,
             InMpegAbs = 0, OutMpegFrame = 0, OutMpegAbs = 0, InFrame = InMsec * 150 / 1000,
             OutFrame = max(OutMsec, 0) * 150 / 1000, UUID = 'cue-' || ID,
             created_at = '2026-01-02 03:04:05.678 +00:00', updated_at = '2026-01-02 03:04:05.679 +00:00'
             WHERE ContentID = '{TRACK}';
         UPDATE djmdCue SET CueMicrosec = 927 WHERE ID = 'c1';
         UPDATE djmdCue SET InMpegFrame = 12, InMpegAbs = 34 WHERE ID = 'c2';
         UPDATE djmdCue SET BeatLoopSize = 524289 WHERE ID = 'c3';
         INSERT INTO djmdCue (ID, ContentID, ContentUUID, UUID, InMsec, InFrame, InMpegFrame, InMpegAbs, OutMsec,
             OutFrame, OutMpegFrame, OutMpegAbs, Kind, Color, ColorTableIndex, ActiveLoop, Comment, BeatLoopSize,
             CueMicrosec, created_at, updated_at) VALUES
             ('c5', '{TRACK}', 'uuid-{TRACK}', 'cue-c5', 6000, 900, 0, 0, 9000, 1350, 0, 0, 0, -1, NULL, NULL, NULL,
                 NULL, NULL, '2026-02-03 01:02:03.004 +00:00', '2026-02-03 01:02:03.004 +00:00'),
             ('c6', '{TRACK}', 'uuid-{TRACK}', 'cue-c6', 15, 2, 0, 0, -1, 0, 0, 0, 0, 255, 0, 0, '1.1Bars', 0, 0,
                 '2026-01-02 03:04:05.678 +00:00', '2026-01-02 03:04:05.678 +00:00'),
             ('c7', '{TRACK}', 'uuid-{TRACK}', 'cue-c7', 24, 3, 0, 0, -1, 0, 0, 0, 0, -1, NULL, NULL, '1.1Bars', NULL,
                 NULL, '2026-03-04 05:06:07.080 +00:00', '2026-03-04 05:06:07.080 +00:00');
         INSERT INTO contentCue (ID, ContentID, Cues, rb_cue_count, UUID) VALUES
             ('uuid-{TRACK}', '{TRACK}', '[{{\"ID\":\"c6\",\"InMsec\":15}}]', 1, 'list-{TRACK}');"
    ));
    f
}

/// An edit writes only what it changes: a moved hot cue is the same row with its position and
/// what seeks to it changed, and every other row stays as stored, column for column (rekordbox's
/// leftovers, the old shape and the new, a loop kept as `Kind` 0). The list is made from the rows.
#[test]
fn an_edit_keeps_every_row_it_doesnt_change() {
    let lib = Lib::new(&kept(), false);
    let before = lib.cue_rows(TRACK);
    let mut cues = lib.entries(84935471);
    let a = cues.iter_mut().find(|c| c.hot_cue == Some(0)).unwrap();
    a.start_ms = 1500;
    let written = write(&lib.target, |e| e.set_cues(TRACK, &cues)).unwrap();
    let after = lib.cue_rows(TRACK);
    assert_eq!(after.keys().collect::<Vec<_>>(), before.keys().collect::<Vec<_>>());
    for (id, row) in &before {
        let changed = differ(row, &after[id]);
        let want: &[&str] = if id == "c1" { &["InMsec", "InFrame", "CueMicrosec", "updated_at"] } else { &[] };
        assert_eq!(changed, want, "{id}");
    }
    let moved = &after["c1"];
    let get = |name: &str| moved.iter().find(|(n, _)| n == name).unwrap().1.clone();
    assert_eq!((get("InMsec"), get("InFrame"), get("CueMicrosec")), (1500.into(), 225.into(), 0.into()));
    assert_eq!(written.value.rows.len(), 6);
    // The list follows the rows: both first bars named, the loop kept as Kind 0.
    let list: String = lib.query(&format!("SELECT Cues FROM contentCue WHERE ContentID = '{TRACK}'"));
    assert_eq!(list.matches("1.1Bars").count(), 2, "{list}");
    assert!(list.contains(r#""ID":"c5","ContentID":"84935471","ContentUUID":"uuid-84935471","InMsec":6000,"InFrame":900,"InMpegFrame":0,"InMpegAbs":0,"OutMsec":9000,"OutFrame":1350,"OutMpegFrame":0,"OutMpegAbs":0,"Kind":0,"Color":-1,"UUID":"cue-c5""#), "{list}");
}

/// Changing a cue in place writes the columns whose meaning changed, in the row's shape; a cue
/// added is one new row; a cue taken away is that row gone.
#[test]
fn cues_changed_in_place_added_and_taken_away() {
    let lib = Lib::new(&kept(), false);
    let before = lib.cue_rows(TRACK);
    let mut cues = lib.entries(84935471);
    let b = cues.iter_mut().find(|c| c.hot_cue == Some(1)).unwrap();
    b.end_ms = Some(3000);
    b.comment = String::new();
    let memory = cues.iter_mut().find(|c| c.start_ms == 500).unwrap();
    memory.comment = "Intro".into();
    let loop_kept_as_0 = cues.iter_mut().find(|c| c.start_ms == 6000).unwrap();
    loop_kept_as_0.end_ms = None;
    cues.retain(|c| c.start_ms != 15);
    cues.push(CueEntry { start_ms: 7000, ..Default::default() });
    write(&lib.target, |e| e.set_cues(TRACK, &cues)).unwrap();
    let after = lib.cue_rows(TRACK);
    let get = |id: &str, name: &str| after[id].iter().find(|(n, _)| n == name).unwrap().1.clone();

    // A loop of another length loses its loop size; an emptied name keeps the row's empty text.
    assert_eq!(differ(&before["c3"], &after["c3"]), ["OutMsec", "OutFrame", "Comment", "BeatLoopSize", "updated_at"]);
    assert_eq!((get("c3", "OutMsec"), get("c3", "OutFrame")), (3000.into(), 450.into()));
    assert_eq!((get("c3", "Comment"), get("c3", "BeatLoopSize")), (Value::Text(String::new()), 0.into()));
    // A memory cue renamed is the same row; its seek columns stay, since it didn't move.
    assert_eq!(differ(&before["c2"], &after["c2"]), ["Comment", "updated_at"]);
    // A loop that's a cue now: Kind 0 already, its end gone, its NULLs kept NULL.
    assert_eq!(differ(&before["c5"], &after["c5"]), ["OutMsec", "OutFrame", "updated_at"]);
    assert_eq!((get("c5", "OutMsec"), get("c5", "BeatLoopSize")), ((-1).into(), Value::Null));
    assert!(!after.contains_key("c6"));
    let new: Vec<_> = after.keys().filter(|id| !before.contains_key(*id)).collect();
    assert_eq!(new.len(), 1, "{new:?}");
    for id in ["c1", "c7"] {
        assert_eq!(differ(&before[id], &after[id]), Vec::<String>::new(), "{id}");
    }
}

/// A row of a hot cue past H (rekordbox's I is `Kind` 10) stays when the track's other cues are
/// edited; hot cues up to P can be given, and none past it.
#[test]
fn hot_cues_past_h_are_kept_and_go_up_to_p() {
    let f = writable();
    f.exec(&format!(
        "INSERT INTO djmdCue (ID, ContentID, ContentUUID, InMsec, OutMsec, Kind) VALUES ('i', '{TRACK}', 'uuid-{TRACK}', 7000, -1, 10)"
    ));
    let lib = Lib::new(&f, false);
    let before = lib.cue_rows(TRACK)["i"].clone();
    let mut cues = lib.entries(84935471);
    assert!(cues.iter().any(|c| c.hot_cue == Some(8)));
    cues.push(hot(15, 8000));
    write(&lib.target, |e| e.set_cues(TRACK, &cues)).unwrap();
    assert_eq!(lib.cue_rows(TRACK)["i"], before);
    assert_eq!(lib.query::<i64>("SELECT Kind FROM djmdCue WHERE InMsec = 8000"), 17);
    cues.push(hot(16, 9000));
    let e = write(&lib.target, |e| e.set_cues(TRACK, &cues)).unwrap_err();
    assert!(e.to_string().contains("past P"), "{e}");
}

/// A list made from rows in rekordbox's full shape is byte for byte what rekordbox 7.2.14 writes:
/// the order and spelling of every key a row can fill (seen on 62 real lists), an empty name and
/// NULLs left out, times in its list format.
#[test]
fn a_list_is_what_rekordbox_writes() {
    let f = writable();
    f.exec(
        "INSERT INTO djmdCue (ID, ContentID, ContentUUID, InMsec, InFrame, InMpegFrame, InMpegAbs, OutMsec, OutFrame,
             OutMpegFrame, OutMpegAbs, Kind, Color, ColorTableIndex, ActiveLoop, Comment, BeatLoopSize, CueMicrosec,
             UUID, created_at, updated_at) VALUES
             ('101', '4', 'uuid-4', 48, 7, 0, 0, -1, 0, 0, 0, 1, 255, 5, 0, '', 0, 0, 'cue-101',
                 '2026-01-02 03:04:05.678 +00:00', '2026-01-02 03:04:05.679 +00:00'),
             ('102', '4', 'uuid-4', 8048, 1207, 0, 0, 16048, 2407, 0, 0, 2, 255, 30, 0, 'build', 262145, 0, 'cue-102',
                 '2026-01-02 03:04:05.679 +00:00', '2026-01-02 03:04:05.679 +00:00'),
             ('103', '4', 'uuid-4', 100, 15, 0, 0, -1, 0, 0, 0, 0, -1, NULL, NULL, NULL, NULL, NULL, 'cue-103',
                 '2026-02-03 01:02:03.004 +00:00', '2026-02-03 01:02:03.004 +00:00');",
    );
    let lib = Lib::new(&f, false);
    let cues = lib.entries(4);
    write(&lib.target, |e| e.set_cues("4", &cues)).unwrap();
    let common = r#""ContentID":"4","ContentUUID":"uuid-4""#;
    let want = format!(
        r#"[{{"ID":"101",{common},"InMsec":48,"InFrame":7,"InMpegFrame":0,"InMpegAbs":0,"OutMsec":-1,"OutFrame":0,"OutMpegFrame":0,"OutMpegAbs":0,"Kind":1,"Color":255,"ColorTableIndex":5,"ActiveLoop":0,"BeatLoopSize":0,"CueMicrosec":0,"UUID":"cue-101","created_at":"2026-01-02T03:04:05.678+00:00","updated_at":"2026-01-02T03:04:05.679+00:00"}},{{"ID":"102",{common},"InMsec":8048,"InFrame":1207,"InMpegFrame":0,"InMpegAbs":0,"OutMsec":16048,"OutFrame":2407,"OutMpegFrame":0,"OutMpegAbs":0,"Kind":2,"Color":255,"ColorTableIndex":30,"ActiveLoop":0,"Comment":"build","BeatLoopSize":262145,"CueMicrosec":0,"UUID":"cue-102","created_at":"2026-01-02T03:04:05.679+00:00","updated_at":"2026-01-02T03:04:05.679+00:00"}},{{"ID":"103",{common},"InMsec":100,"InFrame":15,"InMpegFrame":0,"InMpegAbs":0,"OutMsec":-1,"OutFrame":0,"OutMpegFrame":0,"OutMpegAbs":0,"Kind":0,"Color":-1,"UUID":"cue-103","created_at":"2026-02-03T01:02:03.004+00:00","updated_at":"2026-02-03T01:02:03.004+00:00"}}]"#
    );
    assert_eq!(lib.query::<String>("SELECT Cues FROM contentCue WHERE ContentID = '4'"), want);
}

/// Undo moves forward: putting back what a write replaced is a new write with new stamps, and
/// the cues read as they did.
#[test]
fn undo_puts_the_old_cues_back_with_new_stamps() {
    let lib = Lib::new(&writable(), false);
    let original = lib.cues(84935471);
    let first = write(&lib.target, |e| e.set_cues(TRACK, &[hot(1, 5000)])).unwrap();
    assert_ne!(lib.cues(84935471), original);
    let undone = write(&lib.target, |e| e.restore_cues(&first.value)).unwrap();
    assert_eq!(lib.cues(84935471), original);
    assert!(undone.count.1 > first.count.1 && undone.count.0 == first.count.1);
    let ids = lib.query::<String>(&format!("SELECT group_concat(ID) FROM djmdCue WHERE ContentID = '{TRACK}'"));
    assert_eq!(ids, "c1,c2,c3");
    // And undoing the undo is the first write again.
    write(&lib.target, |e| e.restore_cues(&undone.value)).unwrap();
    assert_eq!(lib.cues(84935471).iter().map(|c| (c.hot_cue, c.start_ms)).collect::<Vec<_>>(), [(Some(1), 5000)]);
    assert_eq!(std::fs::read_dir(&lib.target.backups).unwrap().count(), 3);
}

/// A drawn run of writes, each a whole cue list for a drawn track, on a collection encrypted or
/// not, some row perhaps stamped past the count: each reads back through the collection's reader,
/// and the counter only ever rises, past every stamp in every table.
#[hegel::test(test_cases = 15)]
fn prop_writes_read_back_and_the_counter_only_rises(tc: TestCase) {
    let f = writable();
    if tc.draw(gs::booleans()) {
        let past = UPDATE_COUNT + tc.draw(gs::integers::<i64>().min_value(1).max_value(100));
        f.exec(&format!("UPDATE djmdPlaylist SET rb_local_usn = {past} WHERE ID = '11'"));
    }
    let lib = Lib::new(&f, tc.draw(gs::booleans()));
    let mut count = UPDATE_COUNT;
    for _ in 0..tc.draw(gs::integers::<usize>().min_value(1).max_value(3)) {
        let track = tc.draw(gs::sampled_from(vec!["84935471", "205356547", "4"]));
        let n = tc.draw(gs::integers::<usize>().max_value(5));
        let mut cues = Vec::new();
        let mut letters: Vec<u8> = (0..=LAST).collect();
        for _ in 0..n {
            let start = tc.draw(gs::integers::<u32>().max_value(600_000));
            let hot_cue = if tc.draw(gs::booleans()) && !letters.is_empty() {
                Some(letters.remove(tc.draw(gs::integers::<usize>().max_value(letters.len() - 1))))
            } else {
                None
            };
            let end =
                tc.draw(gs::booleans()).then(|| start + tc.draw(gs::integers::<u32>().min_value(1).max_value(9999)));
            let color = hot_cue.and_then(|_| {
                tc.draw(gs::booleans()).then(|| tc.draw(gs::integers::<u8>().min_value(1).max_value(62)))
            });
            let comment = tc.draw(gs::sampled_from(vec!["", "drop", "ü \"q\""])).to_string();
            let active_loop = end.is_some() && tc.draw(gs::booleans());
            cues.push(CueEntry { hot_cue, start_ms: start, end_ms: end, comment, color, active_loop });
        }
        let written = write(&lib.target, |e| e.set_cues(track, &cues)).unwrap();
        assert_eq!(written.count.0, count);
        assert!(written.count.1 > count);
        count = written.count.1;
        let (_dir, conn) = lib.sql();
        assert_eq!(Stamp::highest(&conn).unwrap(), count);

        let mut want: Vec<_> = cues
            .iter()
            .map(|c| (c.hot_cue, c.start_ms, c.end_ms, c.comment.clone(), c.color.and_then(hot_cue_palette)))
            .collect();
        let got: Vec<_> = lib
            .cues(track.parse().unwrap())
            .into_iter()
            .map(|c| (c.hot_cue, c.start_ms, c.end_ms, c.comment, c.color))
            .collect();
        // Same order for equal keys isn't promised: compare as sets of sorted lists.
        let mut got_sorted = got.clone();
        got_sorted.sort_by(|a, b| format!("{a:?}").cmp(&format!("{b:?}")));
        want.sort_by(|a, b| format!("{a:?}").cmp(&format!("{b:?}")));
        assert_eq!(got_sorted, want);
    }
    let mismatched = cue_list_mismatches(&lib.target.master_db, DEFAULT_KEY, false).unwrap();
    assert_eq!(mismatched, Vec::<String>::new());
}

/// The last hot cue a drawn write gives: P.
const LAST: u8 = 15;

fn wal(l: &Lib, end: &str, bytes: &[u8]) {
    std::fs::write(format!("{}{end}", l.target.master_db.display()), bytes).unwrap();
}

/// Each refusal leaves master.db as it was, byte for byte, and nothing behind; the ones that come
/// before the backup don't even make its folder.
#[test]
fn refusals_leave_master_db_untouched() {
    fn rekordbox() -> Option<Running> {
        Some(Running { rekordbox: true, agent: true })
    }
    fn agent() -> Option<Running> {
        Some(Running { rekordbox: false, agent: true })
    }
    fn unknown() -> Option<Running> {
        None
    }
    type Setup = fn(&mut Lib);
    type Expected = fn(&Refusal) -> bool;
    let odd = |r: &Refusal| matches!(r, Refusal::Odd(_));
    let cases: &[(&str, Setup, Expected, bool)] = &[
        ("rekordbox open", |l| l.target.running = rekordbox, |r| *r == Refusal::RekordboxRunning, false),
        ("agent running", |l| l.target.running = agent, |r| *r == Refusal::AgentRunning, false),
        ("programs can't be listed", |l| l.target.running = unknown, odd, false),
        ("a WAL with changes", |l| wal(l, "-wal", b"x"), |r| matches!(r, Refusal::Unsaved(_)), false),
        ("shared memory in use", |l| wal(l, "-shm", b"x"), |r| matches!(r, Refusal::Unsaved(_)), false),
        ("a journal", |l| wal(l, "-journal", b"x"), |r| matches!(r, Refusal::Unsaved(_)), false),
        ("no version", |l| l.target.version = || None, odd, false),
        ("a version not checked", |l| l.target.version = || Some("7.3.0".into()), odd, false),
        ("no agent log", |l| l.target.agent_log = None, |r| matches!(r, Refusal::CloudSync(_)), true),
        ("a log saying sync", |l| log(l, "  rekordboxAgent/3\nI/sync mode: standalone => cloud\n"), sync, true),
        ("a log saying nothing", |l| log(l, "  rekordboxAgent/3\nI/started\n"), sync, true),
        ("a last run saying nothing", |l| log(l, &format!("{STANDALONE}  rekordboxAgent/3\n")), sync, true),
        ("no run's start", |l| log(l, "I/sync mode: null => standalone\n"), sync, true),
        ("an old log", |l| aged(l, 11 * 60), sync, true),
    ];
    fn sync(r: &Refusal) -> bool {
        matches!(r, Refusal::CloudSync(_))
    }
    fn log(l: &mut Lib, text: &str) {
        std::fs::write(l.target.agent_log.as_ref().unwrap(), text).unwrap();
    }
    fn aged(l: &mut Lib, secs: u64) {
        let log = File::options().write(true).open(l.target.agent_log.as_ref().unwrap()).unwrap();
        log.set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(secs)).unwrap();
    }
    for (what, setup, expected, backed_up) in cases {
        let mut lib = Lib::new(&writable(), false);
        setup(&mut lib);
        let before = lib.bytes();
        let Err(e) = write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])) else { panic!("{what} was written") };
        let Error::Refused(why) = &e else { panic!("{what}: {e}") };
        assert!(expected(why), "{what}: {e}");
        assert_eq!(lib.bytes(), before, "{what}");
        let left: Vec<String> = lib.leftovers(false).into_iter().filter(|p| !p.contains("master.db-")).collect();
        assert_eq!(left, Vec::<String>::new(), "{what}");
        assert_eq!(lib.target.backups.exists(), *backed_up, "{what}");
        assert!(!e.to_string().is_empty());
    }
    // A log a few minutes older than master.db still speaks for it.
    let mut lib = Lib::new(&writable(), false);
    aged(&mut lib, 9 * 60);
    write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap();
}

/// A write here isn't rekordbox saving: the agent's log, as new as rekordbox last left the
/// collection, still speaks for it after one (setting a hot cue, then taking it back), until
/// rekordbox saves again.
#[test]
fn a_write_here_doesnt_make_the_log_old() {
    let lib = Lib::new(&writable(), false);
    let ago = |mins: u64| std::time::SystemTime::now() - std::time::Duration::from_secs(mins * 60);
    let touch = |path: &Path, at| File::options().write(true).open(path).unwrap().set_modified(at).unwrap();
    touch(lib.target.agent_log.as_ref().unwrap(), ago(60));
    touch(&lib.target.master_db, ago(61));
    write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap();
    write(&lib.target, |e| e.set_cues(TRACK, &[])).unwrap();
    write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 2)])).unwrap();
    // rekordbox saving it since (here, its time moving on) leaves the log old again.
    touch(&lib.target.master_db, std::time::SystemTime::now());
    let Err(Error::Refused(Refusal::CloudSync(why))) = write(&lib.target, |e| e.set_cues(TRACK, &[])) else {
        panic!("written over a collection rekordbox saved after its agent last ran")
    };
    assert!(why.contains("hasn't run since rekordbox last saved"), "{why}");
}

/// An empty WAL or shared memory file, which a clean close can leave, doesn't stop a write.
#[test]
fn empty_wal_files_are_no_changes() {
    let lib = Lib::new(&writable(), false);
    for end in ["-wal", "-shm"] {
        std::fs::write(format!("{}{end}", lib.target.master_db.display()), b"").unwrap();
    }
    write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap();
}

/// What in the database says sync is (or was) on refuses the write; the storage service rekordbox
/// names, and the `cloudAgentRegistry` row agent 3.3.0 writes, even without sync don't. Any other
/// row there, or that row holding more or marked synced, still refuses.
#[test]
fn cloud_library_sync_in_the_database_refuses() {
    let agent = |row: &str| format!("INSERT INTO cloudAgentRegistry {row}");
    for (what, sql) in [
        ("usn", "UPDATE djmdContent SET usn = 5 WHERE ID = '4'".to_string()),
        ("synced", "UPDATE djmdPlaylist SET rb_local_synced = 1 WHERE ID = '10'".to_string()),
        ("agent synced", agent("(ID, text_1, rb_local_synced) VALUES ('djmdSongTagList', '[]', 1)")),
        ("agent usn", agent("(ID, text_1, usn) VALUES ('djmdSongTagList', '[]', 3)")),
        ("agent other row", agent("(ID, text_1) VALUES ('djmdPlaylist', '[]')")),
        ("agent tags", agent("(ID, text_1) VALUES ('djmdSongTagList', '[\"7\"]')")),
        ("agent count", agent("(ID, int_1, text_1) VALUES ('djmdSongTagList', 2, '[]')")),
        ("agent text 0", agent("(ID, str_1, text_1) VALUES ('djmdSongTagList', 0, '[]')")),
        ("agent no value", agent("(ID) VALUES ('djmdSongTagList')")),
        ("last count", "INSERT INTO agentRegistry (registry_id, int_1) VALUES ('lastUpdateCount', 7)".to_string()),
        (
            "last synced",
            "INSERT INTO agentRegistry (registry_id, str_1) VALUES ('lastSyncTime', '2026-11-01')".to_string(),
        ),
    ] {
        let f = writable();
        f.exec(&sql);
        let lib = Lib::new(&f, false);
        let before = lib.bytes();
        let Err(e) = write(&lib.target, |e| e.set_cues(TRACK, &[])) else { panic!("{what}: written") };
        assert!(matches!(e, Error::Refused(Refusal::CloudSync(_))), "{what}: {e}");
        assert!(e.to_string().contains("Cloud Library Sync"), "{e}");
        assert_eq!(lib.bytes(), before, "{what}");
        assert_eq!(lib.leftovers(false), Vec::<String>::new(), "{what}");
    }
    // The agent's row: which value column holds its `[]` wasn't recorded, and a number may be 0.
    for row in
        ["(ID, text_1) VALUES ('djmdSongTagList', '[]')", "(ID, int_1, str_1) VALUES ('djmdSongTagList', 0, '[]')"]
    {
        let f = writable();
        f.exec(&format!(
            "INSERT INTO agentRegistry (registry_id) VALUES ('lastSyncTime');
             CREATE TABLE djmdCloudProperty (ID VARCHAR(255) PRIMARY KEY, Reserved1 TEXT, Reserved2 TEXT, {});
             INSERT INTO djmdCloudProperty (ID, Reserved1, Reserved2) VALUES ('1', 'SyncService', 'Dropbox');
             {};",
            crate::test_util::STATS,
            agent(row)
        ));
        write(&Lib::new(&f, false).target, |e| e.set_cues(TRACK, &[])).unwrap();
    }
}

static CALLS: AtomicUsize = AtomicUsize::new(0);

/// rekordbox starting while the edit is made stops the swap: nothing changes, nothing's left.
#[test]
fn a_failed_swap_leaves_nothing_behind() {
    fn starts_later() -> Option<Running> {
        Some(Running { rekordbox: CALLS.fetch_add(1, Ordering::SeqCst) > 0, agent: false })
    }
    let mut lib = Lib::new(&writable(), false);
    lib.target.running = starts_later;
    let before = lib.bytes();
    let e = write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::RekordboxRunning)), "{e}");
    assert_eq!(lib.bytes(), before);
    assert_eq!(lib.leftovers(false), Vec::<String>::new());
}

/// rekordbox starting as the new file is swapped in: the edit is written, the backup kept, and
/// the write says rekordbox may have the old collection open.
#[test]
fn rekordbox_starting_during_the_swap_is_told() {
    fn starts_during() -> Option<Running> {
        Some(Running { rekordbox: CALLS.fetch_add(1, Ordering::SeqCst) > 1, agent: false })
    }
    let mut lib = Lib::new(&writable(), false);
    lib.target.running = starts_during;
    let e = write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap_err();
    let Error::OpenedDuringSwap(backup) = &e else { panic!("{e}") };
    assert!(e.to_string().contains(&backup.display().to_string()), "{e}");
    assert!(backup.is_file());
    assert_eq!(lib.cues(84935471).len(), 1);
}

/// A rename that fails keeps the backup and the new file, and says where both are; the next write
/// removes the new file left and goes through.
#[test]
fn a_rename_that_fails_keeps_both_files() {
    let lib = Lib::new(&writable(), false);
    let before = lib.bytes();
    SWAP_FAILS.set(true);
    let e = write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap_err();
    SWAP_FAILS.set(false);
    let Error::SwapFailed { master_db, new, backup, .. } = &e else { panic!("{e}") };
    assert_eq!((master_db, new), (&lib.target.master_db, &beside(&lib.target.master_db, "locallibrary-new")));
    assert!(new.is_file() && backup.is_file(), "{e}");
    assert!(e.to_string().contains(&new.display().to_string()), "{e}");
    assert_eq!(lib.bytes(), before);
    write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap();
    assert!(!new.exists());
    assert_eq!(lib.cues(84935471).len(), 1);
}

/// master.db changing underneath (rekordbox saved) stops the swap, and the change stays.
#[test]
fn a_change_underneath_is_kept() {
    let lib = Lib::new(&writable(), false);
    let master = lib.target.master_db.clone();
    let e = write(&lib.target, |e| {
        let mut bytes = std::fs::read(&master).unwrap();
        bytes.extend_from_slice(&[0; 4096]);
        std::fs::write(&master, bytes).unwrap();
        e.set_cues(TRACK, &[hot(0, 1)])
    })
    .unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::Changed)), "{e}");
    assert_eq!(lib.bytes().len() % 4096, 0);
    assert_eq!(lib.leftovers(false), Vec::<String>::new());
}

/// A WAL rekordbox starts while the edit is made stops the swap: its changes would be lost.
#[test]
fn a_wal_that_appears_meanwhile_stops_the_swap() {
    let lib = Lib::new(&writable(), false);
    let before = lib.bytes();
    let e = write(&lib.target, |e| {
        wal(&lib, "-wal", b"x");
        e.set_cues(TRACK, &[hot(0, 1)])
    })
    .unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::Unsaved(_))), "{e}");
    assert_eq!(lib.bytes(), before);
    let wal = format!("{}-wal", lib.target.master_db.display());
    assert_eq!(lib.leftovers(false), [wal]);
}

/// An edit that fails changes nothing, and so does one given cues rekordbox can't hold.
#[test]
fn a_failed_edit_changes_nothing() {
    let lib = Lib::new(&writable(), false);
    let before = lib.bytes();
    let bad: &[&[CueEntry]] = &[
        &[hot(16, 1)],
        &[hot(0, 1), hot(0, 2)],
        &[CueEntry { end_ms: Some(5), ..hot(0, 10) }],
        &[CueEntry { color: Some(63), ..hot(0, 10) }],
        &[CueEntry { start_ms: 10, color: Some(3), ..Default::default() }],
    ];
    for cues in bad {
        let e = write(&lib.target, |e| e.set_cues(TRACK, cues)).unwrap_err();
        assert!(matches!(e, Error::Invalid(_)), "{e}");
    }
    let e = write(&lib.target, |e| e.set_cues("3", &[])).unwrap_err();
    assert!(matches!(e, Error::NotFound(_)), "a deleted track: {e}");
    let e = write(&lib.target, |e| {
        e.set_cues(TRACK, &[hot(0, 1)])?;
        Err::<(), _>(Error::Invalid("changed my mind".into()))
    })
    .unwrap_err();
    assert_eq!(e.to_string(), "changed my mind");
    assert_eq!(lib.bytes(), before);
    assert_eq!(lib.leftovers(false), Vec::<String>::new());
}

/// Lists that aren't the ones their rows make (another name, a cue added by a script) are made
/// to; with `create_missing`, tracks without a list get one. A list marked deleted isn't one.
#[test]
fn repair_makes_the_lists_agree() {
    let f = writable();
    // A list from before a script added c3 (and a count that agrees with it), and one for a
    // track with no cues left.
    let stale = r#"[{"ID":"c1","InMsec":1000,"OutMsec":-1,"Kind":1},{"ID":"c2","InMsec":500,"OutMsec":-1,"Kind":0}]"#;
    f.exec(&format!(
        "INSERT INTO contentCue (ID, ContentID, Cues, rb_cue_count) VALUES
             ('uuid-84935471', '84935471', '{stale}', 2), ('uuid-4', '4', '{stale}', 2);
         INSERT INTO contentCue (ID, ContentID, Cues, rb_cue_count, rb_local_deleted) VALUES ('gone', '205356547', '[]', 0, 1);
         INSERT INTO djmdCue (ID, ContentID, ContentUUID, InMsec, OutMsec, Kind) VALUES ('c9', '205356547', 'uuid-205356547', 9, -1, 0);"
    ));
    let lib = Lib::new(&f, false);
    let mut found = cue_list_mismatches(&lib.target.master_db, DEFAULT_KEY, false).unwrap();
    found.sort();
    assert_eq!(found, ["4", TRACK]);
    let all = cue_list_mismatches(&lib.target.master_db, DEFAULT_KEY, true).unwrap();
    assert_eq!(all.len(), 3, "{all:?}");

    let repaired = write(&lib.target, |e| e.repair_cue_lists(false)).unwrap();
    assert_eq!(repaired.value.len(), 2);
    assert!(repaired.value.iter().all(|b| b.content_cue.is_some()));
    assert_eq!(repaired.count.1, UPDATE_COUNT + 4);
    assert_eq!(cue_list_mismatches(&lib.target.master_db, DEFAULT_KEY, false).unwrap(), Vec::<String>::new());
    assert_eq!(lib.query::<String>("SELECT Cues || rb_cue_count FROM contentCue WHERE ContentID = '4'"), "[]0");
    assert_eq!(lib.query::<i64>(&format!("SELECT rb_cue_count FROM contentCue WHERE ContentID = '{TRACK}'")), 3);
    // The rows themselves are as they were.
    assert_eq!(lib.query::<i64>("SELECT count(*) FROM djmdCue"), 5);

    // A name that differs is a list that disagrees, though every cue is where the rows say.
    let f = writable();
    f.exec(&format!(
        "INSERT INTO contentCue (ID, ContentID, Cues, rb_cue_count) VALUES ('uuid-{TRACK}', '{TRACK}', '[]', 3)"
    ));
    let lib2 = Lib::new(&f, false);
    write(&lib2.target, |e| e.repair_cue_lists(false)).unwrap();
    let list: String = lib2.query(&format!("SELECT Cues FROM contentCue WHERE ContentID = '{TRACK}'"));
    write(&lib2.target, |e| {
        e.conn()
            .execute(
                &format!("UPDATE contentCue SET Cues = replace(Cues, 'Drop', 'Kick') WHERE ContentID = '{TRACK}'"),
                [],
            )
            .unwrap();
        assert_eq!(e.cue_list_mismatches(false)?, [TRACK]);
        e.repair_cue_lists(false)
    })
    .unwrap();
    assert_eq!(lib2.query::<String>(&format!("SELECT Cues FROM contentCue WHERE ContentID = '{TRACK}'")), list);

    // The deleted list isn't brought back: cues aren't written over it.
    let e = write(&lib.target, |e| e.repair_cue_lists(true)).unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::Odd(_))) && e.to_string().contains("marked deleted"), "{e}");
}

/// Only a track's `BPM` (an integer) and `KeyID` (a key there is) are set through the write path,
/// stamped, and put back the same way, whatever they held.
#[test]
fn track_columns_are_set_stamped_and_put_back() {
    let f = writable();
    f.exec("INSERT INTO djmdKey (ID, ScaleName) VALUES ('2', 'Bm')");
    let lib = Lib::new(&f, false);
    let set = [("BPM", Value::Integer(12400)), ("KeyID", Value::Text("2".into()))];
    let first = write(&lib.target, |e| e.update_track(TRACK, &set)).unwrap();
    assert_eq!(first.value.values, [("BPM".to_string(), 12280.into()), ("KeyID".to_string(), "1".into())]);
    let row = format!("SELECT BPM || ' ' || KeyID || ' ' || rb_local_usn FROM djmdContent WHERE ID = '{TRACK}'");
    assert_eq!(lib.query::<String>(&row), format!("12400 2 {}", UPDATE_COUNT + 1));
    write(&lib.target, |e| e.restore_track(&first.value)).unwrap();
    assert_eq!(lib.query::<String>(&row), format!("12280 1 {}", UPDATE_COUNT + 2));
    // A key with no row (rekordbox leaves some) is put back as it was.
    let gone = TrackBefore { track_id: TRACK.into(), values: vec![("KeyID".into(), "0".into())] };
    write(&lib.target, |e| e.restore_track(&gone)).unwrap();
    for kept in ["ID", "uuid", "USN", "Created_At", "updated_at", "rb_local_usn", "rb_local_deleted", "Title", "Nope"] {
        let e = write(&lib.target, |e| e.update_track(TRACK, &[(kept, Value::Null)])).unwrap_err();
        assert!(matches!(e, Error::Invalid(_)), "{kept}: {e}");
        let back = TrackBefore { track_id: TRACK.into(), values: vec![(kept.into(), serde_json::Value::Null)] };
        let e = write(&lib.target, |e| e.restore_track(&back)).unwrap_err();
        assert!(matches!(e, Error::Invalid(_)), "{kept} put back: {e}");
    }
    let bad: [&[(&str, Value)]; 5] = [
        &[("BPM", Value::Text("fast".into()))],
        &[("BPM", Value::Real(128.5))],
        &[("BPM", Value::Integer(-5))],
        &[("KeyID", Value::Text("999999".into()))],
        &[("bpm", Value::Integer(1)), ("BPM", Value::Integer(2))],
    ];
    for values in bad {
        let e = write(&lib.target, |e| e.update_track(TRACK, values)).unwrap_err();
        assert!(matches!(e, Error::Invalid(_)), "{values:?}: {e}");
    }
}

/// A collection without a localUpdateCount isn't one this writes, and nothing's left of the try.
#[test]
fn no_update_count_is_refused() {
    let f = writable();
    f.exec("DELETE FROM agentRegistry WHERE registry_id = 'localUpdateCount'");
    let lib = Lib::new(&f, false);
    let before = lib.bytes();
    let e = write(&lib.target, |e| e.set_cues(TRACK, &[])).unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::Odd(_))), "{e}");
    assert_eq!(lib.bytes(), before);
    assert_eq!(lib.leftovers(false), Vec::<String>::new());
}

/// A hot cue from the model takes the palette code nearest its colour; a memory cue none.
#[test]
fn model_cues_become_entries() {
    let cue = |hot_cue, start_ms, end_ms, color| Cue {
        hot_cue,
        start_ms,
        end_ms,
        comment: String::new(),
        color,
        color_id: 0,
        loop_beats: None,
        active_loop: false,
    };
    let c = cue(Some(2), 10, Some(10), hot_cue_palette(36));
    assert_eq!(CueEntry::from(&c), CueEntry { color: Some(36), ..hot(2, 10) });
    let m = cue(None, 5, Some(9), Some([1, 2, 3]));
    assert_eq!(CueEntry::from(&m), CueEntry { start_ms: 5, end_ms: Some(9), ..Default::default() });
}

#[test]
fn rekordbox_and_its_agent_are_told_apart_by_name() {
    use super::super::files::{is_agent, is_rekordbox};
    use std::ffi::OsStr;
    for (name, agent, rekordbox) in [
        ("rekordboxAgent", true, false),
        ("rekordboxAgent.exe", true, false),
        ("rekordboxAgent Helper (Renderer)", true, false),
        ("rekordbox", false, true),
        ("rekordbox.exe", false, true),
        ("rekordbox Helper", false, true),
        ("Rekordbox 8", false, true),
        ("Finder", false, false),
    ] {
        assert_eq!((is_agent(OsStr::new(name)), is_rekordbox(OsStr::new(name))), (agent, rekordbox), "{name}");
    }
}

/// A counter some script left below a stamp is raised to it, even by an edit that stamps nothing,
/// and a count kept as text in `str_1` rises with `int_1`.
#[test]
fn the_counter_is_raised_past_every_stamp() {
    let f = writable();
    f.exec(&format!(
        "UPDATE djmdContent SET rb_local_usn = {} WHERE ID = '4';
         UPDATE agentRegistry SET int_1 = NULL, str_1 = '{UPDATE_COUNT}' WHERE registry_id = 'localUpdateCount';",
        UPDATE_COUNT + 50
    ));
    let lib = Lib::new(&f, false);
    let written = write(&lib.target, |_| Ok(())).unwrap();
    assert_eq!(written.count, (UPDATE_COUNT, UPDATE_COUNT + 50));
    let stored = "SELECT int_1 || ' ' || str_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'";
    assert_eq!(lib.query::<String>(stored), format!("{0} {0}", UPDATE_COUNT + 50));
    let written = write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap();
    assert_eq!(written.count, (UPDATE_COUNT + 50, UPDATE_COUNT + 52));

    // Text that isn't a number is no count.
    let f = writable();
    f.exec("UPDATE agentRegistry SET int_1 = NULL, str_1 = 'many' WHERE registry_id = 'localUpdateCount'");
    let lib = Lib::new(&f, false);
    let e = write(&lib.target, |e| e.set_cues(TRACK, &[])).unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::Odd(_))), "{e}");
}

/// Rows that already point nowhere (rekordbox leaves some) don't stop a write; an edit that would
/// leave a new one fails (SQLite enforces foreign keys on the working copy), and nothing changes.
#[test]
fn only_new_rows_pointing_nowhere_are_refused() {
    let f = writable();
    f.exec(
        "PRAGMA foreign_keys = OFF;
         CREATE TABLE pointer (ID VARCHAR(255) PRIMARY KEY, CueID VARCHAR(255) REFERENCES djmdCue (ID));
         INSERT INTO pointer VALUES ('old', 'gone');",
    );
    let lib = Lib::new(&f, false);
    write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap();
    let before = lib.bytes();
    let e = write(&lib.target, |e| {
        e.conn()
            .execute("INSERT INTO pointer VALUES ('new', 'also gone')", [])
            .map_err(|e| Error::Invalid(e.to_string()))
    })
    .unwrap_err();
    assert!(e.to_string().contains("FOREIGN KEY"), "{e}");
    assert_eq!(lib.bytes(), before);
    assert_eq!(lib.leftovers(true), Vec::<String>::new());
}

/// A hot cue bank list entry left pointing at a cue an edit took away stops the write; one that
/// pointed nowhere already doesn't.
#[test]
fn hot_cue_bank_lists_keep_their_cues() {
    let f = writable();
    f.exec(&format!(
        "CREATE TABLE djmdSongHotCueBanklist (ID VARCHAR(255) PRIMARY KEY, HotCueBanklistID VARCHAR(255),
             ContentID VARCHAR(255), CueID VARCHAR(255), {});
         INSERT INTO djmdSongHotCueBanklist (ID, ContentID, CueID) VALUES ('b1', '{TRACK}', 'c1'), ('b2', '4', 'gone');",
        crate::test_util::STATS
    ));
    let lib = Lib::new(&f, false);
    let mut cues = lib.entries(84935471);
    let moved = cues.iter_mut().find(|c| c.hot_cue == Some(0)).unwrap();
    moved.start_ms += 10;
    write(&lib.target, |e| e.set_cues(TRACK, &cues)).unwrap();
    let before = lib.bytes();
    let e = write(&lib.target, |e| e.set_cues(TRACK, &[])).unwrap_err();
    assert!(e.to_string().contains("djmdSongHotCueBanklist"), "{e}");
    assert_eq!(lib.bytes(), before);
}

/// This computer's collection is the one the environment names, with what finds rekordbox
/// running (which lists this process, so it can tell) and its version.
#[test]
fn this_computers_collection_is_the_one_the_environment_names() {
    let dir = tempfile::tempdir().unwrap();
    let master = dir.path().join("master.db");
    // SAFETY: nextest runs each test in a process of its own.
    unsafe { std::env::set_var(super::super::PATH_ENV, &master) };
    let target = Target::this_computer(dir.path().join("backups")).unwrap();
    assert_eq!(target.master_db, master);
    assert_eq!(target.key, resolve_key(None));
    assert_eq!((target.agent_log, target.work), (agent_log_path(), None));
    assert!((target.running)().is_some());
    let _ = (target.version)();
}

/// Without a folder of its own for working copies, a write uses the system's temporary folder.
#[test]
fn working_copies_go_in_the_systems_temporary_folder_by_default() {
    let mut lib = Lib::new(&writable(), false);
    lib.target.work = None;
    write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap();
    assert_eq!(lib.cues(84935471).len(), 1);
}

/// Only refusals that pass once rekordbox has quit, or another write is done, are worth trying
/// again.
#[test]
fn only_a_running_rekordbox_a_change_or_another_write_waits() {
    for waits in [Refusal::RekordboxRunning, Refusal::AgentRunning, Refusal::Changed, Refusal::Busy] {
        assert!(waits.waits(), "{waits}");
    }
    let path = PathBuf::from("master.db-wal");
    for not in [Refusal::Unsaved(path), Refusal::CloudSync("x".into()), Refusal::Odd("x".into())] {
        assert!(!not.waits(), "{not}");
    }
}

/// A collection with what rekordbox never makes, a `master.db` that isn't a file, a track without
/// a UUID or with two cue lists, tables laid out as no version checked lays them out: none is
/// written, none leaves anything, and none of it is worth waiting out.
#[test]
fn collections_a_write_cant_vouch_for_are_refused() {
    let odd = |e: &Error| matches!(e, Error::Refused(r @ Refusal::Odd(_)) if !r.waits());
    let cases: &[(&str, &str)] = &[
        ("a view", "CREATE VIEW tracks AS SELECT ID FROM djmdContent"),
        ("a trigger", "CREATE TRIGGER t AFTER UPDATE ON djmdContent BEGIN SELECT 1; END"),
        (
            "two lists",
            "INSERT INTO contentCue (ID, ContentID, Cues, rb_cue_count) VALUES ('a', '84935471', '[]', 0), ('b', '84935471', '[]', 0)",
        ),
        ("a column more", "ALTER TABLE djmdCue ADD COLUMN Lyrics TEXT"),
        ("no cue lists (rekordbox 6)", "DROP TABLE contentCue"),
        ("no CueUpdated", "ALTER TABLE djmdContent DROP COLUMN CueUpdated"),
    ];
    for (what, sql) in cases {
        let f = writable();
        f.exec(sql);
        let lib = Lib::new(&f, false);
        let before = lib.bytes();
        let e = write(&lib.target, |e| e.set_cues(TRACK, &[])).unwrap_err();
        assert!(odd(&e), "{what}: {e}");
        assert_eq!(lib.bytes(), before, "{what}");
        assert_eq!(lib.leftovers(false), Vec::<String>::new(), "{what}");
    }

    let mut lib = Lib::new(&writable(), false);
    lib.target.master_db = lib.dir.path().join("work");
    let e = write(&lib.target, |_| Ok(())).unwrap_err();
    assert!(odd(&e), "a folder: {e}");

    let f = writable();
    f.exec(&format!("UPDATE djmdContent SET UUID = NULL WHERE ID = '{TRACK}'"));
    let lib = Lib::new(&f, false);
    let before = lib.bytes();
    let e = write(&lib.target, |e| e.set_cues(TRACK, &[])).unwrap_err();
    assert!(matches!(e, Error::Invalid(_)), "no UUID: {e}");
    assert_eq!(lib.bytes(), before);
    assert_eq!(lib.leftovers(false), Vec::<String>::new());
}

/// What an edit does through `conn` is checked too: a stamp past the count, a cue list that no
/// longer follows its rows, a cue pointing at another track, a trigger made: none is written.
#[test]
fn what_an_edit_does_by_hand_is_checked() {
    let cases: &[(&str, &str, &str)] = &[
        ("a stamp past the count", "UPDATE djmdContent SET rb_local_usn = 999999 WHERE ID = '4'", "localUpdateCount"),
        ("a list changed", "UPDATE contentCue SET Cues = '[]'", "disagreeing"),
        ("a cue astray", "UPDATE djmdCue SET ContentUUID = 'uuid-4'", "another track's UUID"),
        ("a trigger", "CREATE TRIGGER t AFTER UPDATE ON djmdContent BEGIN SELECT 1; END", "trigger"),
    ];
    for (what, sql, says) in cases {
        let lib = Lib::new(&writable(), false);
        let before = lib.bytes();
        let e = write(&lib.target, |e| {
            e.set_cues(TRACK, &[hot(0, 1)])?;
            e.conn().execute_batch(sql).map_err(|e| Error::Invalid(e.to_string()))
        })
        .unwrap_err();
        assert!(matches!(e, Error::Refused(Refusal::Odd(_))) && e.to_string().contains(says), "{what}: {e}");
        assert_eq!(lib.bytes(), before, "{what}");
        assert_eq!(lib.leftovers(false), Vec::<String>::new(), "{what}");
    }
}

/// A WAL beside `master.db` that can't be looked at (its name is too long) stops a write.
#[cfg(unix)]
#[test]
fn a_wal_that_cant_be_looked_at_is_an_error() {
    let dir = tempfile::tempdir().unwrap();
    let master = dir.path().join("m".repeat(250));
    std::fs::write(&master, b"").unwrap();
    let e = alone(&master).unwrap_err();
    assert!(matches!(e, Error::Io { .. }), "{e}");
}

/// A `master.db` with another name (a hard link) isn't written: the rename would leave that name
/// on the old collection.
#[cfg(unix)]
#[test]
fn a_hard_linked_collection_is_refused() {
    let lib = Lib::new(&writable(), false);
    std::fs::hard_link(&lib.target.master_db, lib.dir.path().join("other.db")).unwrap();
    let e = write(&lib.target, |_| Ok(())).unwrap_err();
    assert!(e.to_string().contains("hard links"), "{e}");
}

/// The permissions `master.db` has are the new file's.
#[cfg(unix)]
#[test]
fn the_new_file_keeps_master_dbs_permissions() {
    use std::os::unix::fs::PermissionsExt;
    let lib = Lib::new(&writable(), false);
    std::fs::set_permissions(&lib.target.master_db, std::fs::Permissions::from_mode(0o640)).unwrap();
    write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap();
    assert_eq!(std::fs::metadata(&lib.target.master_db).unwrap().permissions().mode() & 0o777, 0o640);
}

/// A backup is the file as it was, under a name nothing has yet, or there's none; what's there
/// already is left alone.
#[test]
fn a_backup_is_whole_and_new_or_isnt_made() {
    let lib = Lib::new(&writable(), false);
    let master = &lib.target.master_db;
    let before = Fingerprint::of(master).unwrap();
    let to = lib.dir.path().join("backup.db");
    let other = Fingerprint { hash: blake3::hash(b""), ..before.clone() };
    let e = backup_as(master, &to, &other).unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::Changed)), "{e}");
    let e = unchanged(master, &other).unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::Changed)), "{e}");
    std::fs::write(&to, b"older").unwrap();
    let e = backup_as(master, &to, &before).unwrap_err();
    assert!(matches!(e, Error::Exists(_)), "{e}");
    assert_eq!(std::fs::read(&to).unwrap(), b"older");
    assert!(!beside(&to, "partial").exists());
    // A partial copy that's there already isn't this one's to remove.
    let to = lib.dir.path().join("next.db");
    std::fs::write(beside(&to, "partial"), b"someone else's").unwrap();
    assert!(matches!(backup_as(master, &to, &before), Err(Error::Io { .. })));
    assert_eq!(std::fs::read(beside(&to, "partial")).unwrap(), b"someone else's");
}

/// Another write of the collection holding its lock refuses this one, which is worth trying
/// again; what a write that didn't finish left (its new file, a partial backup) goes with the next.
#[test]
fn writes_take_turns_and_clear_what_an_unfinished_one_left() {
    let lib = Lib::new(&writable(), false);
    let lock = File::create(beside(&lib.target.master_db, "locallibrary-lock")).unwrap();
    lock.try_lock().unwrap();
    let before = lib.bytes();
    let e = write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap_err();
    assert!(matches!(&e, Error::Refused(r) if *r == Refusal::Busy && r.waits()), "{e}");
    assert_eq!(lib.bytes(), before);
    drop(lock);

    let new = beside(&lib.target.master_db, "locallibrary-new");
    std::fs::write(&new, b"a killed write's").unwrap();
    std::fs::create_dir(&lib.target.backups).unwrap();
    let partial = lib.target.backups.join("master.2026-11-26T072406.375Z.db.partial");
    std::fs::write(&partial, b"half").unwrap();
    let other = lib.target.backups.join("notes.txt");
    std::fs::write(&other, b"mine").unwrap();
    write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap();
    assert!(!new.exists() && !partial.exists() && other.exists());
}

/// Only filesystems that replace a file in one rename take a write; a system rekordbox doesn't
/// run on says nothing, and the folder tests use is fine.
#[test]
fn only_filesystems_that_swap_in_one_step_are_written() {
    for fs in ["apfs", "hfs", "NTFS", "ReFS"] {
        assert!(swaps_in_one_step(Some(fs)), "{fs}");
    }
    for fs in ["msdos", "exfat", "exFAT", "FAT32", "smbfs", "nfs", "webdav", ""] {
        assert!(!swaps_in_one_step(Some(fs)), "{fs}");
    }
    assert!(swaps_in_one_step(None));
    let dir = tempfile::tempdir().unwrap();
    let x = dir.path().join("x");
    std::fs::write(&x, b"").unwrap();
    replaced_in_one_step(&x, filesystem(&x).unwrap()).unwrap();
    let e = replaced_in_one_step(&x, Some("exfat".into())).unwrap_err();
    assert!(matches!(&e, Error::Refused(Refusal::Odd(_))) && e.to_string().contains("exfat drive"), "{e}");
}

/// A version is one of those checked by its first three numbers.
#[test]
fn versions_checked_go_by_their_first_three_numbers() {
    for (version, is) in [
        (Some("7.2.14"), true),
        (Some("7.2.14.0323"), true),
        (Some(" 7.2.18 "), true),
        (Some("7.2.1"), false),
        (Some("7.2.15"), false),
        (Some("6.8.5"), false),
        (None, false),
    ] {
        assert_eq!(measured(version), is, "{version:?}");
    }
}

/// [`writable`] with an index SQLite's quick check passes and its integrity check doesn't: it says
/// it indexes one column and holds another's values.
fn misindexed() -> Fixture {
    let f = writable();
    f.exec(
        "CREATE INDEX by_title ON djmdContent (Title);
         PRAGMA writable_schema = ON;
         UPDATE sqlite_master SET sql = 'CREATE INDEX by_title ON djmdContent (FolderPath)' WHERE name = 'by_title';
         PRAGMA writable_schema = OFF;",
    );
    f
}

/// A collection SQLite finds damaged isn't written, and no backup of it is kept.
#[test]
fn a_damaged_collection_isnt_written() {
    let lib = Lib::new(&misindexed(), false);
    let before = lib.bytes();
    let e = write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap_err();
    assert!(e.to_string().contains("damaged"), "{e}");
    assert_eq!(lib.bytes(), before);
    assert_eq!(lib.leftovers(false), Vec::<String>::new());
    assert_eq!(std::fs::read_dir(&lib.target.backups).unwrap().count(), 0);
}

/// The file written is read back whole, with the count the edit ended at.
#[test]
fn the_file_written_is_read_back_whole_with_its_count() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("new.db");
    std::fs::write(&path, writable().plain()).unwrap();
    read_back(&path, DEFAULT_KEY, dir.path(), UPDATE_COUNT, &path, false).unwrap();
    let e = read_back(&path, DEFAULT_KEY, dir.path(), UPDATE_COUNT + 1, &path, false).unwrap_err();
    assert!(e.to_string().contains("localUpdateCount"), "{e}");
    let damaged = dir.path().join("misindexed.db");
    std::fs::write(&damaged, misindexed().plain()).unwrap();
    let e = read_back(&damaged, DEFAULT_KEY, dir.path(), UPDATE_COUNT, &damaged, false).unwrap_err();
    assert!(e.to_string().contains("damaged"), "{e}");
}

/// A new file that doesn't read back (cut short), or reads back as something other than the
/// edited copy, isn't swapped in, and isn't left.
#[test]
fn a_new_file_that_doesnt_read_back_isnt_swapped_in() {
    fn cut_short(path: &Path) {
        let file = File::options().write(true).open(path).unwrap();
        file.set_len(file.metadata().unwrap().len() / 2).unwrap();
    }
    fn the_old_one(path: &Path) {
        std::fs::copy(path.with_file_name("master.db"), path).unwrap();
    }
    for (hook, says) in [(cut_short as fn(&Path), ""), (the_old_one, "doesn't hold what the edited copy does")] {
        let lib = Lib::new(&writable(), false);
        let before = lib.bytes();
        BEFORE_READ_BACK.set(Some(hook));
        // A change that takes no stamp, so the old file has the count the new one should.
        let e = write(&lib.target, |e| {
            e.conn()
                .execute("UPDATE djmdContent SET Title = 'x' WHERE ID = '4'", [])
                .map_err(|e| Error::Invalid(e.to_string()))
        })
        .unwrap_err();
        BEFORE_READ_BACK.set(None);
        assert!(e.to_string().contains(says), "{e}");
        assert_eq!(lib.bytes(), before);
        assert_eq!(lib.leftovers(false), Vec::<String>::new());
    }
}

/// A plain (decrypted) collection's working copy has a WAL; what an edit changes by hand, with
/// no stamp, is in the file written all the same.
#[test]
fn a_plain_collections_changes_are_all_written() {
    let lib = Lib::new(&writable(), true);
    write(&lib.target, |e| {
        e.conn()
            .execute("UPDATE djmdContent SET Title = 'renamed' WHERE ID = '4'", [])
            .map_err(|e| Error::Invalid(e.to_string()))
    })
    .unwrap();
    assert_eq!(lib.query::<String>("SELECT Title FROM djmdContent WHERE ID = '4'"), "renamed");
}

/// An edit can see its time and the lists that disagree; one that stamps nothing leaves the count;
/// a cue row put back whose id is taken gets a new one; and SQL that fails says so.
#[test]
fn edits_see_their_time_and_put_rows_back_under_free_ids() {
    let lib = Lib::new(&writable(), false);
    let looked = write(&lib.target, |e| {
        assert_eq!(e.now().len(), "2026-11-26 07:24:06.375 +00:00".len(), "{}", e.now());
        e.cue_list_mismatches(true)
    })
    .unwrap();
    assert_eq!(looked.value, [TRACK]);
    assert_eq!(looked.count, (UPDATE_COUNT, UPDATE_COUNT));

    let first = write(&lib.target, |e| e.set_cues(TRACK, &[hot(0, 1)])).unwrap();
    let mut twice = first.value.clone();
    twice.rows.push(twice.rows[0].clone());
    write(&lib.target, |e| e.restore_cues(&twice)).unwrap();
    let ids = format!("SELECT count(DISTINCT ID) FROM djmdCue WHERE ContentID = '{TRACK}'");
    assert_eq!(lib.query::<i64>(&ids), 4);

    let before = lib.bytes();
    let e = write(&lib.target, |e| {
        e.conn().execute_batch("ALTER TABLE djmdContent RENAME TO gone").unwrap();
        e.update_track(TRACK, &[])
    })
    .unwrap_err();
    assert!(e.to_string().contains("djmdContent"), "{e}");
    assert_eq!(lib.bytes(), before);
}

/// The guard panics for a path outside the temporary folder, under rekordbox's, or reached
/// through a link to one.
#[test]
#[should_panic(expected = "a test tried to write")]
fn the_test_guard_stops_writes_outside_the_temporary_folder() {
    let home = directories::BaseDirs::new().unwrap().home_dir().to_path_buf();
    not_rekordboxs_own(&home.join("Library/Pioneer/rekordbox/master.db"));
}

#[cfg(unix)]
#[test]
#[should_panic(expected = "a test tried to write")]
fn the_test_guard_follows_links() {
    let dir = tempfile::tempdir().unwrap();
    let home = directories::BaseDirs::new().unwrap().home_dir().to_path_buf();
    std::os::unix::fs::symlink(home, dir.path().join("away")).unwrap();
    not_rekordboxs_own(&dir.path().join("away/master.db"));
}

/// An edit that changes nothing writes nothing: no swap, and no backup kept.
#[test]
fn an_edit_that_changes_nothing_writes_nothing() {
    let lib = Lib::new(&writable(), false);
    let before = lib.bytes();
    let written = write(&lib.target, |e| e.cue_list_mismatches(false)).unwrap();
    assert_eq!((written.backup, written.count), (None, (UPDATE_COUNT, UPDATE_COUNT)));
    assert_eq!(lib.bytes(), before);
    assert_eq!(lib.leftovers(false), Vec::<String>::new());
    assert_eq!(std::fs::read_dir(&lib.target.backups).unwrap().count(), 0);
}

/// A track's rows and list read without a write are what an edit sees of them.
#[test]
fn cues_read_without_a_write_are_what_an_edit_sees() {
    let lib = Lib::new(&kept(), false);
    let read = cue_rows_at(&lib.target.master_db, DEFAULT_KEY, &[TRACK, "4"]).unwrap();
    assert_eq!(read.iter().map(|b| (b.track_id.as_str(), b.rows.len())).collect::<Vec<_>>(), [(TRACK, 6), ("4", 0)]);
    assert!(read[0].content_cue.is_some() && read[1].content_cue.is_none());
    let seen = write(&lib.target, |e| e.cues_before(TRACK)).unwrap();
    assert_eq!(seen.value, read[0]);
}

/// A repair of the tracks named makes each one's list from its rows, and is undone by putting
/// the lists back: the text and count they had, or no list where there was none.
#[test]
fn a_repair_of_tracks_named_is_undone_by_putting_their_lists_back() {
    let lib = Lib::new(&kept(), false);
    let list = format!("SELECT Cues || ' ' || rb_cue_count FROM contentCue WHERE ContentID = '{TRACK}'");
    let stale = lib.query::<String>(&list);
    let repaired = write(&lib.target, |e| {
        let made = e.cue_list_of(TRACK)?;
        let before = e.repair_cue_lists_of(&[TRACK, "4"])?;
        assert_eq!(e.cue_list_of(TRACK)?, made);
        Ok((made, before))
    })
    .unwrap();
    let (made, before) = repaired.value;
    assert_eq!(lib.query::<String>(&list), format!("{made} 6"));
    assert_eq!(lib.query::<i64>("SELECT count(*) FROM contentCue WHERE ContentID = '4'"), 1);
    let undone =
        write(&lib.target, |e| before.iter().map(|b| e.restore_cue_list(b)).collect::<Result<Vec<_>>>()).unwrap();
    assert_eq!(lib.query::<String>(&list), stale);
    assert_eq!(lib.query::<i64>("SELECT count(*) FROM contentCue WHERE ContentID = '4'"), 0);
    assert!(undone.count.1 > repaired.count.1);
    // A list gone since is made again as it was.
    write(&lib.target, |e| {
        e.conn().execute(&format!("DELETE FROM contentCue WHERE ContentID = '{TRACK}'"), []).unwrap();
        e.restore_cue_list(&undone.value[0])
    })
    .unwrap();
    assert_eq!(lib.query::<String>(&list), format!("{made} 6"));
}

/// The edited copy isn't written when it's damaged, points somewhere new at nothing, counts below
/// a stamp, lost a track it edited, or has a cue list disagreeing with its rows.
#[test]
fn the_edited_copy_is_checked_before_its_written() {
    let f = writable();
    let none = FxHashSet::default();
    let count = (UPDATE_COUNT, UPDATE_COUNT);
    let before = dangling(&f.conn).unwrap();
    check(&f.conn, count, &before, &none, &none).unwrap();
    let e = check(&f.conn, (UPDATE_COUNT, UPDATE_COUNT + 1), &before, &none, &none).unwrap_err();
    assert!(e.contains("localUpdateCount"), "{e}");
    let gone: FxHashSet<String> = ["gone".to_string()].into_iter().collect();
    let e = check(&f.conn, count, &before, &gone, &none).unwrap_err();
    assert!(e.contains("no track gone"), "{e}");
    f.exec(&format!(
        "INSERT INTO contentCue (ID, ContentID, Cues, rb_cue_count) VALUES ('uuid-{TRACK}', '{TRACK}', '[]', 9)"
    ));
    let track: FxHashSet<String> = [TRACK.to_string()].into_iter().collect();
    let e = check(&f.conn, count, &before, &none, &track).unwrap_err();
    assert!(e.contains("contentCue disagreeing"), "{e}");
    f.exec(
        "PRAGMA foreign_keys = OFF;
         CREATE TABLE pointer (ID VARCHAR(255) PRIMARY KEY, CueID VARCHAR(255) REFERENCES djmdCue (ID));
         INSERT INTO pointer VALUES ('p', 'gone');",
    );
    let e = check(&f.conn, count, &before, &none, &none).unwrap_err();
    assert!(e.contains("pointing at"), "{e}");

    // Opened again, so SQLite reads the schema the fixture rewrote.
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("misindexed.db");
    std::fs::write(&path, misindexed().plain()).unwrap();
    let e = check(&scratch_db(&path), count, &before, &none, &none).unwrap_err();
    assert!(e.contains("damaged"), "{e}");
}

/// A loop made active and a hot cue given another colour are the same rows, with only that
/// column (and the time) changed.
#[test]
fn a_loop_made_active_and_a_colour_changed_stay_in_their_rows() {
    let lib = Lib::new(&kept(), false);
    let before = lib.cue_rows(TRACK);
    let mut cues = lib.entries(84935471);
    cues.iter_mut().find(|c| c.hot_cue == Some(1)).unwrap().active_loop = true;
    cues.iter_mut().find(|c| c.hot_cue == Some(0)).unwrap().color = Some(5);
    write(&lib.target, |e| e.set_cues(TRACK, &cues)).unwrap();
    let after = lib.cue_rows(TRACK);
    let get = |id: &str, name: &str| after[id].iter().find(|(n, _)| n == name).unwrap().1.clone();
    assert_eq!(differ(&before["c3"], &after["c3"]), ["ActiveLoop", "updated_at"]);
    assert_eq!(differ(&before["c1"], &after["c1"]), ["ColorTableIndex", "updated_at"]);
    assert_eq!((get("c3", "ActiveLoop"), get("c1", "ColorTableIndex")), (1.into(), 5.into()));
}

/// [`analysed`], encrypted, with [`TRACK`]'s `.DAT` and `.EXT` in the share folder; and that
/// folder.
fn analysed_lib() -> (Lib, PathBuf) {
    let lib = Lib::new(&analysed(&[("DAT", b"dat"), ("EXT", b"ext")]), false);
    let dir = lib.target.master_db.parent().unwrap().join("share").join(ANALYSIS_DIR);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("ANLZ0000.DAT"), b"dat").unwrap();
    std::fs::write(dir.join("ANLZ0000.EXT"), b"ext").unwrap();
    (lib, dir)
}

/// The files in `dir`, by name, with what they hold.
fn files_in(dir: &Path) -> Vec<(String, Vec<u8>)> {
    let mut out: Vec<(String, Vec<u8>)> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap())
        .map(|e| (e.file_name().to_string_lossy().into_owned(), std::fs::read(e.path()).unwrap_or_default()))
        .collect();
    out.sort();
    out
}

fn named(files: &[(&str, &[u8])]) -> Vec<(String, Vec<u8>)> {
    files.iter().map(|(n, b)| (n.to_string(), b.to_vec())).collect()
}

#[test]
fn analysis_files_are_backed_up_replaced_and_listed() {
    let (lib, dir) = analysed_lib();
    let written = write(&lib.target, |e| {
        assert_eq!(e.read_analysis_file(TRACK, "ext")?, Some(b"ext".to_vec()));
        assert_eq!(e.read_analysis_file(TRACK, "2EX")?, None);
        let ext = e.replace_analysis_file(TRACK, "EXT", b"new ext")?;
        let dat = e.replace_analysis_file(TRACK, "DAT", b"dat")?;
        Ok((ext, dat))
    })
    .unwrap();
    let (ext, dat) = written.value;
    // A file holding the bytes already isn't replaced.
    assert_eq!(dat, None);
    let ext = ext.unwrap();
    assert_eq!(ext.path, "/PIONEER/USBANLZ/P016/0000875E/ANLZ0000.EXT");
    assert_eq!(ext.md5, share::md5_hex(b"ext"));
    // The backup sits beside master.db's, holding what the file held.
    assert_eq!(ext.backup, PathBuf::from(format!("{}.share{}", written.backup.unwrap().display(), ext.path)));
    assert_eq!(std::fs::read(&ext.backup).unwrap(), b"ext");
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"new ext")]));

    // The file's row has its new hash and size, then the track is stamped, its AnalysisUpdated up
    // by one; the counter ends at the last stamp.
    assert_eq!(written.count, (UPDATE_COUNT, UPDATE_COUNT + 2));
    let row = lib.query::<String>("SELECT Hash || ' ' || Size || ' ' || rb_local_usn FROM contentFile WHERE ID = 'f2'");
    assert_eq!(row, format!("{} 7 {}", share::md5_hex(b"new ext"), UPDATE_COUNT + 1));
    assert_eq!(lib.query::<i64>("SELECT rb_local_usn FROM contentFile WHERE ID = 'f1'"), 74001);
    let track = format!("SELECT AnalysisUpdated || ' ' || rb_local_usn FROM djmdContent WHERE ID = '{TRACK}'");
    assert_eq!(lib.query::<String>(&track), format!("2 {}", UPDATE_COUNT + 2));
    // The reader doesn't take the file to be still syncing.
    let c = open(&lib.target.master_db, DEFAULT_KEY).unwrap();
    assert!(!c.still_syncing(&ext.path));

    // Undo puts the old bytes back as a new change.
    let undone = write(&lib.target, |e| e.restore_analysis_file(&ext)).unwrap();
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"ext")]));
    assert_eq!(undone.count, (UPDATE_COUNT + 2, UPDATE_COUNT + 4));
    assert_eq!(lib.query::<String>(&track), format!("3 {}", UPDATE_COUNT + 4));
    let hash = lib.query::<String>("SELECT Hash FROM contentFile WHERE ID = 'f2'");
    assert_eq!(hash, share::md5_hex(b"ext"));
    assert_eq!(std::fs::read(&undone.value.unwrap().backup).unwrap(), b"new ext");
}

/// A write refused at the last moment leaves the files as they were, and nothing beside them or
/// in the backups.
#[test]
fn a_refused_write_leaves_the_files() {
    fn starts_later() -> Option<Running> {
        Some(Running { rekordbox: SHARE_CALLS.fetch_add(1, Ordering::SeqCst) > 0, agent: false })
    }
    static SHARE_CALLS: AtomicUsize = AtomicUsize::new(0);
    let (mut lib, dir) = analysed_lib();
    lib.target.running = starts_later;
    let before = lib.bytes();
    let e = write(&lib.target, |e| e.replace_analysis_file(TRACK, "EXT", b"new")).unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::RekordboxRunning)), "{e}");
    assert_eq!(lib.bytes(), before);
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"ext")]));
    assert_eq!(std::fs::read_dir(&lib.target.backups).unwrap().count(), 0);
    assert!(!lib.target.master_db.with_file_name("master.db.locallibrary-pending").exists());
}

/// A file changed underneath (rekordbox analysed it again) stops the swap, and the change stays.
#[test]
fn a_file_changed_underneath_is_kept() {
    let (lib, dir) = analysed_lib();
    let before = lib.bytes();
    let e = write(&lib.target, |e| {
        let replaced = e.replace_analysis_file(TRACK, "EXT", b"new");
        std::fs::write(dir.join("ANLZ0000.EXT"), b"rekordbox's").unwrap();
        replaced
    })
    .unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::Changed)), "{e}");
    assert_eq!(lib.bytes(), before);
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"rekordbox's")]));
    assert_eq!(std::fs::read_dir(&lib.target.backups).unwrap().count(), 0);
}

/// Only a track's own analysis files, that are there and listed as rekordbox lists them, are
/// replaced.
#[test]
fn analysis_files_that_cant_be_replaced() {
    let (lib, dir) = analysed_lib();
    std::fs::write(dir.join("ANLZ0000.3EX"), b"3ex").unwrap();
    let before = lib.bytes();
    let invalid: &[(&str, &str)] = &[
        // No analysis path: rekordbox hasn't analysed it.
        ("205356547", "DAT"),
        // Not a file replaced here.
        (TRACK, "3EX"),
        (TRACK, "../x"),
        // Not there.
        (TRACK, "2EX"),
    ];
    for (track, ext) in invalid {
        let e = write(&lib.target, |e| e.replace_analysis_file(track, ext, b"x")).unwrap_err();
        assert!(matches!(e, Error::Invalid(_)), "{track} {ext}: {e}");
    }
    let e = write(&lib.target, |e| {
        e.replace_analysis_file(TRACK, "EXT", b"x")?;
        e.replace_analysis_file(TRACK, "ext", b"y")
    })
    .unwrap_err();
    assert!(matches!(e, Error::Invalid(_)), "twice: {e}");
    // A file without its contentFile row.
    let e = write(&lib.target, |e| {
        e.conn().execute("DELETE FROM contentFile WHERE ID = 'f2'", []).unwrap();
        e.replace_analysis_file(TRACK, "EXT", b"x")
    })
    .unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::Odd(_))), "{e}");
    // A .3EX there isn't replaced, whatever it holds.
    let e = write(&lib.target, |e| e.replace_analysis_file(TRACK, "3EX", b"x")).unwrap_err();
    assert!(e.to_string().contains("isn't an analysis file"), "{e}");
    // A path out of the share folder's PIONEER/USBANLZ, or not a .DAT, though its row lists it as
    // rekordbox lists one: a file there is left as it is.
    let artwork = lib.target.master_db.parent().unwrap().join("share/PIONEER/Artwork/0000875E");
    std::fs::create_dir_all(&artwork).unwrap();
    std::fs::write(artwork.join("ANLZ0000.DAT"), b"dat").unwrap();
    for path in [
        "/PIONEER/USBANLZ/../../x.DAT",
        "/PIONEER/USBANLZ/../USBANLZ/P016/0000875E/ANLZ0000.DAT",
        "/PIONEER/Artwork/0000875E/ANLZ0000.DAT",
        "/PIONEER/USBANLZ/P016/0000875E/ANLZ0000.EXT",
    ] {
        let e = write(&lib.target, |e| {
            let sql = format!(
                "UPDATE djmdContent SET AnalysisDataPath = '{path}' WHERE ID = '{TRACK}';
                 UPDATE contentFile SET Path = '{path}' WHERE ID = 'f1';"
            );
            e.conn().execute_batch(&sql).unwrap();
            e.replace_analysis_file(TRACK, "DAT", b"x")
        })
        .unwrap_err();
        let outside = matches!(&e, Error::Refused(Refusal::Odd(why)) if why.contains("isn't a .DAT in the share"));
        assert!(outside, "{path}: {e}");
    }
    assert_eq!(std::fs::read(artwork.join("ANLZ0000.DAT")).unwrap(), b"dat");
    assert_eq!(lib.bytes(), before);
    let files = [("ANLZ0000.3EX", &b"3ex"[..]), ("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"ext")];
    assert_eq!(files_in(&dir), named(&files));
    assert_eq!(std::fs::read_dir(&lib.target.backups).unwrap().count(), 0);
}

/// Undo puts back only a backup from the collection's own backups folder, into the file it was
/// taken from: not after rekordbox has analysed the track again into other files.
#[test]
fn undo_takes_only_its_own_backups_into_the_same_file() {
    let (lib, dir) = analysed_lib();
    let ext = write(&lib.target, |e| e.replace_analysis_file(TRACK, "EXT", b"new ext")).unwrap().value.unwrap();
    let before = lib.bytes();

    let elsewhere = lib.target.master_db.parent().unwrap().join("elsewhere.EXT");
    std::fs::write(&elsewhere, b"ext").unwrap();
    let forged = FileBefore { backup: elsewhere, ..ext.clone() };
    let e = write(&lib.target, |e| e.restore_analysis_file(&forged)).unwrap_err();
    assert!(matches!(e, Error::Invalid(_)), "{e}");

    let moved = format!(
        "UPDATE djmdContent SET AnalysisDataPath = '/PIONEER/USBANLZ/P099/X/ANLZ0000.DAT' WHERE ID = '{TRACK}'"
    );
    let e = write(&lib.target, |e| {
        e.conn().execute(&moved, []).unwrap();
        e.restore_analysis_file(&ext)
    })
    .unwrap_err();
    assert!(matches!(e, Error::Invalid(_)), "{e}");

    // A backup that no longer holds what was backed up.
    std::fs::write(&ext.backup, b"not ext").unwrap();
    let e = write(&lib.target, |e| e.restore_analysis_file(&ext)).unwrap_err();
    assert!(matches!(e, Error::Invalid(_)), "{e}");

    assert_eq!(lib.bytes(), before);
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"new ext")]));
}

/// What isn't a plain file in the share folder where a track's analysis file goes, or can't be
/// looked at, is refused, and left as it is.
#[cfg(unix)]
#[test]
fn analysis_files_that_arent_plain_files_in_the_share_folder() {
    let (lib, dir) = analysed_lib();
    let before = lib.bytes();
    let odd = |e: Error| assert!(matches!(e, Error::Refused(Refusal::Odd(_))), "{e}");
    // A folder where a file would be.
    std::fs::create_dir(dir.join("ANLZ0000.2EX")).unwrap();
    odd(write(&lib.target, |e| e.read_analysis_file(TRACK, "2EX")).unwrap_err());
    odd(write(&lib.target, |e| e.replace_analysis_file(TRACK, "2EX", b"x")).unwrap_err());

    // A file reached through a link out of the share folder.
    let usbanlz = lib.target.master_db.parent().unwrap().join("share/PIONEER/USBANLZ");
    let elsewhere = lib.dir.path().join("P016");
    std::fs::rename(usbanlz.join("P016"), &elsewhere).unwrap();
    std::os::unix::fs::symlink(&elsewhere, usbanlz.join("P016")).unwrap();
    odd(write(&lib.target, |e| e.replace_analysis_file(TRACK, "EXT", b"x")).unwrap_err());
    assert_eq!(std::fs::read(elsewhere.join("0000875E/ANLZ0000.EXT")).unwrap(), b"ext");

    // A file where a folder would be: the path can't be looked at.
    std::fs::remove_file(usbanlz.join("P016")).unwrap();
    std::fs::write(usbanlz.join("P016"), b"").unwrap();
    let io = |e: Error| assert!(matches!(e, Error::Io { .. }), "{e}");
    io(write(&lib.target, |e| e.read_analysis_file(TRACK, "EXT")).unwrap_err());
    io(write(&lib.target, |e| e.replace_analysis_file(TRACK, "EXT", b"x")).unwrap_err());
    assert_eq!(lib.bytes(), before);
    assert_eq!(std::fs::read_dir(&lib.target.backups).unwrap().count(), 0);
}

/// An edited copy whose `contentFile` row disagrees with the file written, or a new file that
/// doesn't read back, refuses the write: the files stay, and nothing is left beside them.
#[test]
fn files_that_dont_agree_with_their_rows_are_refused() {
    let (lib, dir) = analysed_lib();
    let before = lib.bytes();
    let e = write(&lib.target, |e| {
        let replaced = e.replace_analysis_file(TRACK, "EXT", b"new ext");
        e.conn().execute("UPDATE contentFile SET Size = 1 WHERE ID = 'f2'", []).unwrap();
        replaced
    })
    .unwrap_err();
    assert!(e.to_string().contains("contentFile row disagreeing"), "{e}");
    let e = write(&lib.target, |e| {
        let replaced = e.replace_analysis_file(TRACK, "EXT", b"new ext");
        std::fs::write(dir.join("ANLZ0000.EXT.locallibrary-new"), b"other").unwrap();
        replaced
    })
    .unwrap_err();
    assert!(e.to_string().contains("doesn't read back"), "{e}");
    assert_eq!(lib.bytes(), before);
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"ext")]));
    assert!(!lib.target.master_db.with_file_name("master.db.locallibrary-pending").exists());
}

/// A collection without `contentFile` (as an older rekordbox's) has its files replaced without
/// rows to give their hashes.
#[test]
fn files_are_replaced_in_a_collection_without_their_rows() {
    let (lib, dir) = analysed_lib();
    let written = write(&lib.target, |e| {
        e.conn().execute_batch("DROP TABLE contentFile").unwrap();
        e.replace_analysis_file(TRACK, "EXT", b"new ext")
    })
    .unwrap();
    assert!(written.value.is_some());
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"new ext")]));
    let track = format!("SELECT AnalysisUpdated FROM djmdContent WHERE ID = '{TRACK}'");
    assert_eq!(lib.query::<String>(&track), "2");
}

/// A new file left beside one (by a crash, or another write) refuses the write, and stays.
#[test]
fn a_new_file_there_already_is_left_alone() {
    let (lib, dir) = analysed_lib();
    let before = lib.bytes();
    std::fs::write(dir.join("ANLZ0000.EXT.locallibrary-new"), b"theirs").unwrap();
    let e = write(&lib.target, |e| e.replace_analysis_file(TRACK, "EXT", b"new")).unwrap_err();
    let said = matches!(&e, Error::Refused(Refusal::Odd(why)) if why.contains("no write of locallibrary's lists it"));
    assert!(said, "{e}");
    assert_eq!(lib.bytes(), before);
    assert_eq!(
        files_in(&dir),
        named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"ext"), ("ANLZ0000.EXT.locallibrary-new", b"theirs")])
    );
    assert_eq!(std::fs::read_dir(&lib.target.backups).unwrap().count(), 0);
}

/// Each file is listed beside master.db before its new bytes are written, so a write stopped in
/// between leaves only a list, which the next write clears.
#[test]
fn a_file_is_listed_before_its_new_bytes_are_written() {
    thread_local! {
        static SEEN: std::cell::RefCell<Option<(String, bool)>> = const { std::cell::RefCell::new(None) };
    }
    fn look(new: &Path) {
        let share = new.ancestors().find(|d| d.ends_with("share")).unwrap();
        let list = std::fs::read_to_string(share.with_file_name("master.db.locallibrary-pending")).unwrap_or_default();
        SEEN.set(Some((list, new.exists())));
    }
    let (lib, dir) = analysed_lib();
    share::BEFORE_NEW.set(Some(look));
    let written = write(&lib.target, |e| e.replace_analysis_file(TRACK, "EXT", b"new ext"));
    share::BEFORE_NEW.set(None);
    written.unwrap();
    let (list, written_already) = SEEN.take().unwrap();
    assert!(list.contains("ANLZ0000.EXT") && !written_already, "{list}");

    // Stopped right there: the list, and no new bytes. master.db never had them, so they go.
    let listed = lib.target.master_db.with_file_name("master.db.locallibrary-pending");
    let (path, old) = (format!("/{ANALYSIS_DIR}/ANLZ0000.DAT"), share::md5_hex(b"dat"));
    let entry = serde_json::json!({ "files": [{ "track_id": TRACK, "path": path, "old_md5": old, "md5": "beef" }] });
    std::fs::write(&listed, entry.to_string()).unwrap();
    write(&lib.target, |_| Ok(())).unwrap();
    assert!(!listed.exists());
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"new ext")]));
}

/// The next write finishes a stopped one only while rekordbox is still closed, checked right
/// before it renames anything.
#[test]
fn a_stopped_write_is_finished_only_while_rekordbox_is_closed() {
    fn starts_later() -> Option<Running> {
        Some(Running { rekordbox: RESUME_CALLS.fetch_add(1, Ordering::SeqCst) > 0, agent: false })
    }
    static RESUME_CALLS: AtomicUsize = AtomicUsize::new(0);
    let (mut lib, dir) = analysed_lib();
    share::FAIL_RENAMES.set(true);
    let result = write(&lib.target, |e| e.replace_analysis_file(TRACK, "EXT", b"new ext"));
    share::FAIL_RENAMES.set(false);
    assert!(matches!(result, Err(Error::PartlyWritten { .. })));
    lib.target.running = starts_later;
    let before = lib.bytes();
    let e = write(&lib.target, |e| e.replace_analysis_file(TRACK, "DAT", b"new dat")).unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::RekordboxRunning)), "{e}");
    assert_eq!(lib.bytes(), before);
    let left = [("ANLZ0000.DAT", &b"dat"[..]), ("ANLZ0000.EXT", b"ext"), ("ANLZ0000.EXT.locallibrary-new", b"new ext")];
    assert_eq!(files_in(&dir), named(&left));
    assert!(lib.target.master_db.with_file_name("master.db.locallibrary-pending").is_file());
}

/// A file that can't be renamed in once master.db has been swapped in fails the write saying
/// master.db was written: its new bytes stay beside it, listed beside master.db, and master.db's
/// backup and the files' backups are kept. The next write puts the file in before its own edit.
#[test]
fn a_file_that_cant_be_swapped_in_is_put_in_by_the_next_write() {
    let (lib, dir) = analysed_lib();
    share::FAIL_RENAMES.set(true);
    let result = write(&lib.target, |e| {
        e.replace_analysis_file(TRACK, "EXT", b"new ext")?;
        e.replace_analysis_file(TRACK, "DAT", b"new dat")
    });
    share::FAIL_RENAMES.set(false);
    let e = result.unwrap_err();
    let Error::PartlyWritten { backup, share_backup, pending, .. } = &e else { panic!("{e}") };
    assert!(e.to_string().contains("was written"), "{e}");
    assert_eq!(pending, &[dir.join("ANLZ0000.EXT"), dir.join("ANLZ0000.DAT")]);
    assert_eq!(std::fs::read(share_backup.join(ANALYSIS_DIR).join("ANLZ0000.EXT")).unwrap(), b"ext");
    assert!(backup.is_file());
    assert_eq!(
        files_in(&dir),
        named(&[
            ("ANLZ0000.DAT", b"dat"),
            ("ANLZ0000.DAT.locallibrary-new", b"new dat"),
            ("ANLZ0000.EXT", b"ext"),
            ("ANLZ0000.EXT.locallibrary-new", b"new ext"),
        ])
    );
    let listed = lib.target.master_db.with_file_name("master.db.locallibrary-pending");
    assert!(listed.is_file());

    // The next write, of anything, puts them in first.
    write(&lib.target, |e| e.replace_analysis_file(TRACK, "DAT", b"newer dat")).unwrap();
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"newer dat"), ("ANLZ0000.EXT", b"new ext")]));
    assert!(!listed.exists());
}

/// A file changed after its write stopped short (master.db in, the file not) has no copy of what
/// it holds now: the next write refuses to rename the new bytes over it, and leaves it all.
#[test]
fn a_file_changed_before_the_next_write_puts_it_in_is_kept() {
    let (lib, dir) = analysed_lib();
    share::FAIL_RENAMES.set(true);
    let result = write(&lib.target, |e| e.replace_analysis_file(TRACK, "EXT", b"new ext"));
    share::FAIL_RENAMES.set(false);
    assert!(matches!(result, Err(Error::PartlyWritten { .. })));
    std::fs::write(dir.join("ANLZ0000.EXT"), b"theirs").unwrap();
    let before = lib.bytes();
    let e = write(&lib.target, |e| e.replace_analysis_file(TRACK, "DAT", b"new dat")).unwrap_err();
    assert!(matches!(&e, Error::Refused(Refusal::Odd(why)) if why.contains("don't agree")), "{e}");
    assert_eq!(lib.bytes(), before);
    assert_eq!(
        files_in(&dir),
        named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"theirs"), ("ANLZ0000.EXT.locallibrary-new", b"new ext")])
    );
    assert!(lib.target.master_db.with_file_name("master.db.locallibrary-pending").is_file());
}

/// Two files replaced in one write stamp the track once: `AnalysisUpdated` up by one, and the
/// track's stamp the write's last.
#[test]
fn files_replaced_together_count_as_one_analysis() {
    let (lib, _dir) = analysed_lib();
    let written = write(&lib.target, |e| {
        e.replace_analysis_file(TRACK, "EXT", b"new ext")?;
        e.replace_analysis_file(TRACK, "DAT", b"new dat")
    })
    .unwrap();
    assert_eq!(written.count, (UPDATE_COUNT, UPDATE_COUNT + 3));
    let track = format!("SELECT AnalysisUpdated || ' ' || rb_local_usn FROM djmdContent WHERE ID = '{TRACK}'");
    assert_eq!(lib.query::<String>(&track), format!("2 {}", UPDATE_COUNT + 3));
}

/// A test's write to rekordbox's own collection panics before anything is read or written,
/// in core's and the app's tests too, which go around this crate's own check.
#[test]
fn a_test_never_writes_rekordboxs_own_collection() {
    let lib = Lib::new(&writable(), false);
    let pioneer = lib.dir.path().join("Pioneer");
    let own = crate::masterdb::Place { master_db: lib.target.master_db.clone(), pioneer };
    crate::masterdb::tests::PLACES.set(Some(vec![own]));
    // SAFETY: nextest runs each test in a process of its own.
    unsafe { std::env::remove_var(crate::masterdb::PATH_ENV) };
    let before = lib.bytes();
    let wrote = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| write(&lib.target, |_| Ok(()))));
    assert!(wrote.is_err());
    assert_eq!(lib.bytes(), before);
    assert!(!lib.target.backups.exists());
}

/// master.db that can't be renamed over keeps the analysis files' new bytes beside them and their
/// list, with both backups, since master.db may be the new one after all: the next write, finding
/// master.db the old one, clears them before its own edit.
#[test]
fn a_master_db_that_cant_be_swapped_keeps_the_files_for_the_next_write() {
    let (lib, dir) = analysed_lib();
    let before = lib.bytes();
    SWAP_FAILS.set(true);
    let e = write(&lib.target, |e| e.replace_analysis_file(TRACK, "EXT", b"new ext")).unwrap_err();
    SWAP_FAILS.set(false);
    let Error::SwapFailed { backup, .. } = &e else { panic!("{e}") };
    assert_eq!(lib.bytes(), before);
    assert!(PathBuf::from(format!("{}.share", backup.display())).join(ANALYSIS_DIR).join("ANLZ0000.EXT").is_file());
    let listed = lib.target.master_db.with_file_name("master.db.locallibrary-pending");
    assert!(listed.is_file());
    assert_eq!(
        files_in(&dir),
        named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"ext"), ("ANLZ0000.EXT.locallibrary-new", b"new ext")])
    );

    // master.db is still the old one: the next write clears them, then makes its own edit.
    write(&lib.target, |e| e.replace_analysis_file(TRACK, "DAT", b"new dat")).unwrap();
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"new dat"), ("ANLZ0000.EXT", b"ext")]));
    assert!(!listed.exists());
}

/// What a write killed before its swap leaves (new files beside the old ones, and their list) is
/// cleared by the next one, master.db never having listed them; a list that neither master.db
/// nor the files agree with refuses writes until someone looks.
#[test]
fn what_a_killed_write_left_is_cleared_or_refused() {
    let (lib, dir) = analysed_lib();
    let listed = lib.target.master_db.with_file_name("master.db.locallibrary-pending");
    let left = |md5: &str| {
        std::fs::write(dir.join("ANLZ0000.EXT.locallibrary-new"), b"new ext").unwrap();
        let (path, old) = (format!("/{ANALYSIS_DIR}/ANLZ0000.EXT"), share::md5_hex(b"ext"));
        let entry = serde_json::json!({ "files": [{ "track_id": TRACK, "path": path, "old_md5": old, "md5": md5 }] });
        std::fs::write(&listed, entry.to_string()).unwrap();
    };
    left(&share::md5_hex(b"new ext"));
    write(&lib.target, |e| e.replace_analysis_file(TRACK, "DAT", b"new dat")).unwrap();
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"new dat"), ("ANLZ0000.EXT", b"ext")]));
    assert!(!listed.exists());

    let before = lib.bytes();
    left("0123456789abcdef0123456789abcdef");
    let e = write(&lib.target, |e| e.replace_analysis_file(TRACK, "DAT", b"newer dat")).unwrap_err();
    assert!(matches!(&e, Error::Refused(Refusal::Odd(why)) if why.contains("locallibrary-pending")), "{e}");
    assert_eq!(lib.bytes(), before);
    assert!(listed.exists() && dir.join("ANLZ0000.EXT.locallibrary-new").exists());
}

/// A file that can't be replaced where it is (read-only) is refused before master.db is swapped.
#[cfg(unix)]
#[test]
fn a_read_only_file_is_refused_before_the_swap() {
    use std::os::unix::fs::PermissionsExt;
    let (lib, dir) = analysed_lib();
    let before = lib.bytes();
    let ext = dir.join("ANLZ0000.EXT");
    let e = write(&lib.target, |e| {
        let replaced = e.replace_analysis_file(TRACK, "EXT", b"new ext");
        std::fs::set_permissions(&ext, std::fs::Permissions::from_mode(0o444)).unwrap();
        replaced
    })
    .unwrap_err();
    std::fs::set_permissions(&ext, std::fs::Permissions::from_mode(0o644)).unwrap();
    assert!(matches!(&e, Error::Refused(Refusal::Odd(why)) if why.contains("read-only")), "{e}");
    assert_eq!(lib.bytes(), before);
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"ext")]));
    assert!(!lib.target.master_db.with_file_name("master.db.locallibrary-pending").exists());
}

/// A file that isn't what its contentFile row lists (half synced, or changed outside rekordbox),
/// or whose row says it's somewhere else on this computer, isn't replaced.
#[test]
fn a_file_its_row_doesnt_list_is_refused() {
    let (lib, dir) = analysed_lib();
    let before = lib.bytes();
    let other = lib.target.master_db.parent().unwrap().join("other.EXT");
    std::fs::write(&other, b"ext").unwrap();
    let here = dir.join("ANLZ0000.EXT");
    let odd = [
        "UPDATE contentFile SET Hash = 'd41d8cd98f00b204e9800998ecf8427e' WHERE ID = 'f2'".to_string(),
        "UPDATE contentFile SET Size = 4 WHERE ID = 'f2'".to_string(),
        format!("UPDATE contentFile SET rb_local_path = '{}' WHERE ID = 'f2'", other.display()),
        format!("UPDATE contentFile SET rb_local_path = '{}' WHERE ID = 'f2'", dir.join("gone.EXT").display()),
    ];
    for sql in &odd {
        let e = write(&lib.target, |e| {
            e.conn().execute(sql, []).unwrap();
            e.replace_analysis_file(TRACK, "EXT", b"new")
        })
        .unwrap_err();
        assert!(matches!(&e, Error::Refused(Refusal::Odd(why)) if why.contains("ANLZ0000.EXT")), "{sql}: {e}");
    }
    assert_eq!(lib.bytes(), before);
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"ext")]));
    assert_eq!(std::fs::read_dir(&lib.target.backups).unwrap().count(), 0);

    // Its own path, as rekordbox gives it, is fine.
    let sql = format!("UPDATE contentFile SET rb_local_path = '{}' WHERE ID = 'f2'", here.display());
    write(&lib.target, |e| {
        e.conn().execute(&sql, []).unwrap();
        e.replace_analysis_file(TRACK, "EXT", b"new")
    })
    .unwrap();
    assert_eq!(std::fs::read(&here).unwrap(), b"new");
}

/// Undo leaves a file rekordbox analysed again since the save, which keeps its path and row and
/// gets new bytes and a new hash: putting the backup back would throw that analysis away.
#[test]
fn undo_leaves_a_file_analysed_again_in_place() {
    let (lib, dir) = analysed_lib();
    let ext = write(&lib.target, |e| e.replace_analysis_file(TRACK, "EXT", b"new ext")).unwrap().value.unwrap();
    assert_eq!(ext.after_md5, share::md5_hex(b"new ext"));
    // rekordbox analyses it again: the file and its row change, the path doesn't.
    std::fs::write(dir.join("ANLZ0000.EXT"), b"rekordbox's").unwrap();
    let again =
        format!("UPDATE contentFile SET Hash = '{}', Size = 11 WHERE ID = 'f2'", share::md5_hex(b"rekordbox's"));
    let e = write(&lib.target, |e| {
        e.conn().execute(&again, []).unwrap();
        e.restore_analysis_file(&ext)
    })
    .unwrap_err();
    assert!(matches!(&e, Error::Refused(Refusal::Odd(why)) if why.contains("analysed it again")), "{e}");
    assert_eq!(std::fs::read(dir.join("ANLZ0000.EXT")).unwrap(), b"rekordbox's");
}

/// Analysis paths that name a file only by Windows rewriting them (a trailing dot or space) are
/// refused, and so is one file named twice in one write by two tracks spelling it in other cases.
#[test]
fn analysis_paths_windows_rewrites_or_case_folds_together() {
    let (lib, dir) = analysed_lib();
    let before = lib.bytes();
    for odd in ["/PIONEER/USBANLZ/P016./0000875E/ANLZ0000.DAT", "/PIONEER/USBANLZ/P016/0000875E /ANLZ0000.DAT"] {
        let e = write(&lib.target, |e| {
            let sql = format!("UPDATE djmdContent SET AnalysisDataPath = '{odd}' WHERE ID = '{TRACK}'");
            e.conn().execute(&sql, []).unwrap();
            e.read_analysis_file(TRACK, "DAT")
        })
        .unwrap_err();
        assert!(matches!(e, Error::Refused(Refusal::Odd(_))), "{odd}: {e}");
    }
    let e = write(&lib.target, |e| {
        let folded = format!("/{}/ANLZ0000.DAT", ANALYSIS_DIR.to_lowercase());
        let sql = format!("UPDATE djmdContent SET AnalysisDataPath = '{folded}' WHERE ID = '205356547'");
        e.conn().execute(&sql, []).unwrap();
        e.replace_analysis_file(TRACK, "EXT", b"x")?;
        e.replace_analysis_file("205356547", "EXT", b"y")
    })
    .unwrap_err();
    assert!(matches!(&e, Error::Invalid(why) if why.contains("twice")), "{e}");
    assert_eq!(lib.bytes(), before);
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"ext")]));
}

/// Reading a track's analysis file doesn't follow a folder linked out of the share folder.
#[cfg(unix)]
#[test]
fn analysis_files_are_read_only_from_the_share_folder() {
    let (lib, dir) = analysed_lib();
    let outside = lib.target.master_db.parent().unwrap().join("outside");
    std::fs::create_dir(&outside).unwrap();
    std::fs::write(outside.join("ANLZ0000.DAT"), b"not rekordbox's").unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
    std::os::unix::fs::symlink(&outside, &dir).unwrap();
    let e = write(&lib.target, |e| e.read_analysis_file(TRACK, "DAT")).unwrap_err();
    assert!(matches!(e, Error::Refused(Refusal::Odd(_))), "{e}");
}

/// A backup of a file that doesn't read back as what the file held stops the swap: it would be
/// all that could put the file back.
#[test]
fn a_backup_that_doesnt_read_back_stops_the_write() {
    let (lib, dir) = analysed_lib();
    let before = lib.bytes();
    let e = write(&lib.target, |e| {
        let replaced = e.replace_analysis_file(TRACK, "EXT", b"new")?.unwrap();
        std::fs::write(&replaced.backup, b"exx").unwrap();
        Ok(replaced)
    })
    .unwrap_err();
    assert!(matches!(&e, Error::Refused(Refusal::Odd(why)) if why.contains("backup")), "{e}");
    assert_eq!(lib.bytes(), before);
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"dat"), ("ANLZ0000.EXT", b"ext")]));
    assert_eq!(std::fs::read_dir(&lib.target.backups).unwrap().count(), 0);
}

/// A list left beside master.db whose file is in already (renamed, its new bytes gone) is cleared;
/// one naming a path out of the share folder, or in a collection with no contentFile rows to tell
/// by, refuses the write.
#[test]
fn a_list_left_is_cleared_when_in_and_refused_when_it_cant_be_told() {
    let (lib, dir) = analysed_lib();
    let listed = lib.target.master_db.with_file_name("master.db.locallibrary-pending");
    let list = |path: &str, md5: &str| {
        let entry = serde_json::json!({ "files": [{ "track_id": TRACK, "path": path, "old_md5": md5, "md5": md5 }] });
        std::fs::write(&listed, entry.to_string()).unwrap();
    };
    let ext = format!("/{ANALYSIS_DIR}/ANLZ0000.EXT");
    list(&ext, &share::md5_hex(b"ext"));
    write(&lib.target, |e| e.replace_analysis_file(TRACK, "DAT", b"new dat")).unwrap();
    assert!(!listed.exists());
    assert_eq!(files_in(&dir), named(&[("ANLZ0000.DAT", b"new dat"), ("ANLZ0000.EXT", b"ext")]));

    let before = lib.bytes();
    list("/PIONEER/USBANLZ/../../x.EXT", &share::md5_hex(b"ext"));
    let e = write(&lib.target, |e| e.replace_analysis_file(TRACK, "DAT", b"newer")).unwrap_err();
    assert!(matches!(&e, Error::Refused(Refusal::Odd(why)) if why.contains("x.EXT")), "{e}");
    assert_eq!(lib.bytes(), before);

    let plain = Lib::new(&writable(), false);
    let listed = plain.target.master_db.with_file_name("master.db.locallibrary-pending");
    std::fs::write(&listed, serde_json::json!({ "files": [] }).to_string()).unwrap();
    let e = write(&plain.target, |_| Ok(())).unwrap_err();
    assert!(matches!(&e, Error::Refused(Refusal::Odd(why)) if why.contains("no contentFile")), "{e}");
}

/// A file that can't be opened to write where it is (here a folder now) is refused before
/// master.db is swapped.
#[test]
fn a_file_that_cant_be_opened_is_refused_before_the_swap() {
    let (lib, dir) = analysed_lib();
    let before = lib.bytes();
    let ext = dir.join("ANLZ0000.EXT");
    let e = write(&lib.target, |e| {
        let replaced = e.replace_analysis_file(TRACK, "EXT", b"new ext");
        std::fs::remove_file(&ext).unwrap();
        std::fs::create_dir(&ext).unwrap();
        replaced
    })
    .unwrap_err();
    assert!(matches!(&e, Error::Refused(Refusal::Odd(why)) if why.contains("opened to write")), "{e}");
    assert_eq!(lib.bytes(), before);
}

thread_local! {
    /// How many times a property's write has asked whether rekordbox runs.
    static ASKED: Cell<usize> = const { Cell::new(0) };
}

/// Closed, until the write's last check before the swap (its second question).
fn opens_before_the_swap() -> Option<Running> {
    ASKED.set(ASKED.get() + 1);
    Some(Running { rekordbox: ASKED.get() > 1, agent: false })
}

/// Whatever stops a write of analysis files (a file changed underneath, a row that disagrees, new
/// bytes no write lists, rekordbox starting, a file or master.db that can't be renamed over), the
/// next write leaves each file whole and as master.db lists it: the new bytes once master.db took
/// them, the old ones otherwise, nothing of a write's left beside them, and no list. A write that
/// went in is undone file by file.
#[hegel::test(test_cases = 15)]
fn prop_a_stopped_analysis_write_ends_whole_after_the_next_write(tc: TestCase) {
    let exts = tc.draw(gs::sampled_from(vec![vec!["DAT"], vec!["EXT"], vec!["DAT", "EXT"], vec!["EXT", "DAT"]]));
    let new: Vec<Vec<u8>> =
        exts.iter().map(|_| tc.draw(gs::vecs(gs::integers::<u8>()).min_size(1).max_size(8))).collect();
    for stop in 0..=6 {
        stopped_write_ends_whole(&exts, &new, stop);
    }
}

/// One case of [`prop_a_stopped_analysis_write_ends_whole_after_the_next_write`]: `new` written to
/// `exts`, stopped as `stop` says (0 not at all).
fn stopped_write_ends_whole(exts: &[&str], new: &[Vec<u8>], stop: u8) {
    let (mut lib, dir) = analysed_lib();
    let old = |ext: &str| if ext == "DAT" { b"dat".to_vec() } else { b"ext".to_vec() };
    let foreign = dir.join("ANLZ0000.EXT.locallibrary-new");
    if stop == 3 {
        std::fs::write(&foreign, b"theirs").unwrap();
    }
    ASKED.set(0);
    if stop == 4 {
        lib.target.running = opens_before_the_swap;
    }
    share::FAIL_RENAMES.set(stop == 5);
    SWAP_FAILS.set(stop == 6);
    let master_before = lib.bytes();
    let result = write(&lib.target, |e| {
        let mut replaced = Vec::new();
        for (ext, bytes) in exts.iter().zip(new) {
            replaced.extend(e.replace_analysis_file(TRACK, ext, bytes)?);
        }
        if let Some(first) = replaced.first() {
            let file = dir.join(first.path.rsplit('/').next().unwrap());
            match stop {
                1 => std::fs::write(file, b"rekordbox's").unwrap(),
                2 => {
                    e.conn().execute("UPDATE contentFile SET Size = 1 WHERE ContentID = ?1", [TRACK]).unwrap();
                }
                _ => {}
            }
        }
        Ok(replaced)
    });
    share::FAIL_RENAMES.set(false);
    SWAP_FAILS.set(false);
    lib.target.running = closed;
    let went_in = matches!(result, Ok(_) | Err(Error::PartlyWritten { .. }));
    if !went_in && !matches!(result, Err(Error::SwapFailed { .. })) {
        assert_eq!(lib.bytes(), master_before, "{result:?}");
    }

    // The next write finishes or clears what this one left.
    write(&lib.target, |_| Ok(())).unwrap();
    assert!(!lib.target.master_db.with_file_name("master.db.locallibrary-pending").exists());
    let changed_underneath = stop == 1 && !went_in;
    for (i, ext) in ["DAT", "EXT"].into_iter().enumerate() {
        let held = std::fs::read(dir.join(format!("ANLZ0000.{ext}"))).unwrap();
        let given = exts.iter().position(|x| *x == ext).map(|j| &new[j]);
        let want = match given {
            Some(bytes) if went_in => bytes.clone(),
            _ => old(ext),
        };
        if !(changed_underneath && held == b"rekordbox's") {
            assert_eq!(held, want, "{ext} after {result:?}");
            let listed = lib.query::<String>(&format!("SELECT Hash FROM contentFile WHERE ID = 'f{}'", i + 1));
            assert_eq!(listed, share::md5_hex(&held), "{ext}'s row");
        }
        let beside = dir.join(format!("ANLZ0000.{ext}.locallibrary-new"));
        assert_eq!(beside.exists(), stop == 3 && ext == "EXT", "{ext}: new bytes left beside it");
    }
    if stop == 3 {
        assert_eq!(std::fs::read(&foreign).unwrap(), b"theirs");
    }

    // A write that went in whole is undone file by file.
    if let Ok(written) = result {
        for before in &written.value {
            write(&lib.target, |e| e.restore_analysis_file(before)).unwrap();
        }
        for ext in ["DAT", "EXT"] {
            assert_eq!(std::fs::read(dir.join(format!("ANLZ0000.{ext}"))).unwrap(), old(ext));
        }
    }
}

/// Every way a write of an analysis file, or its undo, is refused leaves master.db, the share
/// folder and the backups as they were, and lists nothing.
#[hegel::test(test_cases = 5)]
fn prop_a_refused_analysis_write_leaves_everything_as_it_was(tc: TestCase) {
    let ext = tc.draw(gs::sampled_from(vec!["DAT", "EXT"]));
    let bytes = tc.draw(gs::vecs(gs::integers::<u8>()).min_size(4).max_size(8));
    for kind in 0..20 {
        refused_write_leaves_everything(ext, &bytes, kind);
    }
}

/// One case of [`prop_a_refused_analysis_write_leaves_everything_as_it_was`]: refusal `kind` of
/// writing `bytes` to the track's `ext`. From 17 on, it's what an earlier write left listed that's
/// refused.
fn refused_write_leaves_everything(ext: &str, bytes: &[u8], kind: u8) {
    // The read-only check runs on Windows too, where this test can't make a file read-only alike.
    if kind == 15 && !cfg!(unix) {
        return;
    }
    let (lib, dir) = match kind {
        // A collection without contentFile, with the files there all the same.
        19 => {
            let lib = Lib::new(&writable(), false);
            let dir = lib.target.master_db.parent().unwrap().join("share").join(ANALYSIS_DIR);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("ANLZ0000.DAT"), b"dat").unwrap();
            std::fs::write(dir.join("ANLZ0000.EXT"), b"ext").unwrap();
            (lib, dir)
        }
        _ => analysed_lib(),
    };
    let file = dir.join(format!("ANLZ0000.{ext}"));
    let path = format!("/{ANALYSIS_DIR}/ANLZ0000.{ext}");
    let row = if ext == "DAT" { "f1" } else { "f2" };
    let listed = lib.target.master_db.with_file_name("master.db.locallibrary-pending");
    let sql = |e: &mut Edit<'_>, sql: &str| e.conn().execute_batch(sql).unwrap();
    // Undo's refusals start from a write that went in.
    let before = (11..=14)
        .contains(&kind)
        .then(|| write(&lib.target, |e| e.replace_analysis_file(TRACK, ext, bytes)).unwrap().value.unwrap());
    match kind {
        3 => std::fs::remove_file(&file).unwrap(),
        4 => {
            std::fs::remove_file(&file).unwrap();
            std::fs::create_dir(&file).unwrap();
        }
        12 => std::fs::write(&file, b"rekordbox's").unwrap(),
        14 => std::fs::write(&before.as_ref().unwrap().backup, b"tampered").unwrap(),
        15 => {
            let mut readonly = std::fs::metadata(&file).unwrap().permissions();
            readonly.set_readonly(true);
            std::fs::set_permissions(&file, readonly).unwrap();
        }
        17 => {
            let entry =
                serde_json::json!({ "files": [{ "track_id": TRACK, "path": path, "old_md5": "a", "md5": "b" }] });
            std::fs::write(&listed, entry.to_string()).unwrap();
            // New bytes beside it that the list doesn't name.
            std::fs::write(PathBuf::from(format!("{}.locallibrary-new", file.display())), b"other").unwrap();
        }
        18 => std::fs::write(&listed, b"not a list").unwrap(),
        19 => std::fs::write(&listed, serde_json::json!({ "files": [] }).to_string()).unwrap(),
        _ => {}
    }
    let master = lib.bytes();
    let files = files_in(&dir);
    let backups = || walk(&lib.target.backups).len();
    let backups_before = backups();
    let result = write(&lib.target, |e| match kind {
        0 => e.replace_analysis_file(TRACK, "3EX", bytes),
        1 => e.replace_analysis_file("205356547", ext, bytes),
        2 => {
            let at = format!("UPDATE djmdContent SET AnalysisDataPath = '/PIONEER/Artwork/x.DAT' WHERE ID = '{TRACK}'");
            sql(e, &at);
            e.replace_analysis_file(TRACK, ext, bytes)
        }
        5 => {
            e.replace_analysis_file(TRACK, ext, bytes)?;
            e.replace_analysis_file(TRACK, &ext.to_lowercase(), bytes)
        }
        6 => {
            let twice = format!(
                "INSERT INTO contentFile (ID, ContentID, Path, Hash, Size) SELECT 'f9', ContentID, Path, Hash, Size FROM \
                 contentFile WHERE ID = '{row}'"
            );
            sql(e, &twice);
            e.replace_analysis_file(TRACK, ext, bytes)
        }
        7 => {
            sql(e, &format!("UPDATE contentFile SET Size = 99 WHERE ID = '{row}'"));
            e.replace_analysis_file(TRACK, ext, bytes)
        }
        8 => {
            sql(e, &format!("UPDATE contentFile SET rb_local_path = '/elsewhere{path}' WHERE ID = '{row}'"));
            e.replace_analysis_file(TRACK, ext, bytes)
        }
        9 => {
            let replaced = e.replace_analysis_file(TRACK, ext, bytes);
            std::fs::write(PathBuf::from(format!("{}.locallibrary-new", file.display())), b"other").unwrap();
            replaced
        }
        10 => {
            let replaced = e.replace_analysis_file(TRACK, ext, bytes);
            let backup = walk(&lib.target.backups).into_iter().find(|p| p.ends_with(format!("ANLZ0000.{ext}")));
            std::fs::write(backup.unwrap(), b"other").unwrap();
            replaced
        }
        11 => {
            let moved = format!(
                "UPDATE djmdContent SET AnalysisDataPath = '/{ANALYSIS_DIR}/ANLZ0001.DAT' WHERE ID = '{TRACK}'"
            );
            sql(e, &moved);
            e.restore_analysis_file(before.as_ref().unwrap())
        }
        12 | 14 => e.restore_analysis_file(before.as_ref().unwrap()),
        13 => {
            let mut outside = before.clone().unwrap();
            outside.backup = lib.dir.path().join("work");
            e.restore_analysis_file(&outside)
        }
        16 => {
            let replaced = e.replace_analysis_file(TRACK, ext, bytes);
            std::fs::remove_file(&file).unwrap();
            std::fs::create_dir(&file).unwrap();
            replaced
        }
        17..=19 => Ok(None),
        _ => e.replace_analysis_file(TRACK, ext, bytes),
    });
    if kind == 15 {
        let mut writable = std::fs::metadata(&file).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        writable.set_readonly(false);
        std::fs::set_permissions(&file, writable).unwrap();
    }
    assert!(result.is_err(), "kind {kind}: {result:?}");
    assert_eq!(lib.bytes(), master, "kind {kind}");
    let mut now = files_in(&dir);
    if kind == 16 {
        // What stood in for the file is put back as it was: a test's folder, now.
        now.retain(|(name, _)| !name.ends_with(ext));
        let mut was = files.clone();
        was.retain(|(name, _)| !name.ends_with(ext));
        assert_eq!(now, was, "kind {kind}");
    } else {
        assert_eq!(now, files, "kind {kind}");
    }
    assert_eq!(backups(), backups_before, "kind {kind}");
    assert_eq!(listed.exists(), kind >= 17, "kind {kind}");
}

/// Every file under `dir`, none when it isn't there.
fn walk(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    entries.flatten().flat_map(|e| if e.path().is_dir() { walk(&e.path()) } else { vec![e.path()] }).collect()
}
