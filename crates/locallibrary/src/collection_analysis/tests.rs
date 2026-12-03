use loclib_rekordbox_db::masterdb::write::{Target, VERSIONS};
use loclib_rekordbox_db::masterdb::{DEFAULT_KEY, files::Running};
use loclib_rekordbox_db::test_util::{ANALYSIS_DIR, UPDATE_COUNT, analysed, codec, plain, scratch_db};
use loclib_rekordbox_db::{Error, Refusal};

use super::*;
use crate::anlz::Beat;
use crate::cue_edit::CueStyle;

const TRACK: &str = "84935471";

fn closed() -> Option<Running> {
    Some(Running::default())
}

fn measured_version() -> Option<String> {
    Some(VERSIONS[0].into())
}

/// [`analysed`]'s collection, encrypted, in a temporary folder, with its track's `.DAT` and `.EXT`
/// (made as for a track without any, and listed) in the share folder, and an agent log saying sync
/// is off.
struct Lib {
    _dir: tempfile::TempDir,
    target: Target,
    share: PathBuf,
}

impl Lib {
    fn new() -> Lib {
        Lib::with("", |_, _, _| {})
    }

    /// [`Lib::new`], its collection changed by `sql` first, its `.DAT` and `.EXT` by `files`, which
    /// can give it a `.2EX` too.
    fn with(sql: &str, files: impl FnOnce(&mut Vec<u8>, &mut Vec<u8>, &mut Option<Vec<u8>>)) -> Lib {
        let (mut dat, mut ext) = anlz::new_analysis_files("/Users/dj/Music/one.mp3").unwrap();
        let mut two = None;
        files(&mut dat, &mut ext, &mut two);
        let mut listed = vec![("DAT", dat.as_slice()), ("EXT", ext.as_slice())];
        listed.extend(two.as_deref().map(|b| ("2EX", b)));
        let f = analysed(&listed);
        f.exec(sql);
        let dir = tempfile::tempdir().unwrap();
        let rekordbox = dir.path().join("rekordbox");
        std::fs::create_dir(&rekordbox).unwrap();
        let mut bytes = f.plain();
        bytes[18..20].copy_from_slice(&[2, 2]);
        std::fs::write(rekordbox.join("master.db"), codec(DEFAULT_KEY).encrypt(&bytes).unwrap()).unwrap();
        let log = dir.path().join("log.log");
        std::fs::write(
            &log,
            "  rekordboxAgent/3.1.4 (darwin_arm64; 27.0.0)\n[261126T012213.828-0600] I/sync mode: null => standalone\n",
        )
        .unwrap();
        let share = rekordbox.join("share").join(ANALYSIS_DIR);
        std::fs::create_dir_all(&share).unwrap();
        std::fs::write(share.join("ANLZ0000.DAT"), dat).unwrap();
        std::fs::write(share.join("ANLZ0000.EXT"), ext).unwrap();
        if let Some(two) = two {
            std::fs::write(share.join("ANLZ0000.2EX"), two).unwrap();
        }
        let target = Target {
            master_db: rekordbox.join("master.db"),
            key: DEFAULT_KEY.into(),
            backups: dir.path().join("backups"),
            agent_log: Some(log),
            work: None,
            running: closed,
            version: measured_version,
        };
        Lib { _dir: dir, target, share }
    }

    fn file(&self, name: &str) -> Vec<u8> {
        std::fs::read(self.share.join(name)).unwrap()
    }

    fn query<T: rusqlite::types::FromSql>(&self, sql: &str) -> T {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("plain.db");
        let mut bytes = plain(&self.target.master_db);
        bytes[18..20].copy_from_slice(&[1, 1]);
        std::fs::write(&path, bytes).unwrap();
        scratch_db(&path).query_row(sql, [], |r| r.get(0)).unwrap()
    }
}

/// 64 beats at 120.5 BPM from 1 s.
fn grid() -> Vec<Beat> {
    (0..64).map(|i| Beat { beat_number: (i % 4 + 1) as u16, bpm: 120.5, time_ms: 1000 + i * 498 }).collect()
}

#[test]
fn a_grid_key_and_cues_are_saved_and_undone() {
    let lib = Lib::new();
    // Its first downbeat over a bar past the track's memory cue at 0.5 s, which would be its first cue.
    let later: Vec<Beat> = grid().into_iter().map(|b| Beat { time_ms: b.time_ms + 2000, ..b }).collect();
    let (dat, ext) = (lib.file("ANLZ0000.DAT"), lib.file("ANLZ0000.EXT"));
    let edit = CollectionAnalysis {
        analysis: NewAnalysis { beats: Some(later.clone()), ..NewAnalysis::default() },
        key: Some("Am".into()),
        cues: Some(AutoCues { style: CueStyle::FirstCue, overwrite: false }),
    };
    let saved = save(&lib.target, TRACK, &edit).unwrap();

    // The grid is in the .DAT, which the collection lists with its new hash.
    assert_eq!(anlz::beat_grid(&lib.file("ANLZ0000.DAT")).unwrap(), later);
    let files: Vec<&str> = saved.before.files.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(files, [format!("/{ANALYSIS_DIR}/ANLZ0000.DAT")]);
    assert_eq!(std::fs::read(&saved.before.files[0].backup).unwrap(), dat);
    let size: i64 = lib.query("SELECT Size FROM contentFile WHERE ID = 'f1'");
    assert_eq!(size, lib.file("ANLZ0000.DAT").len() as i64);
    // Its tempo and key, and AnalysisUpdated up by one.
    let row: String = lib
        .query(&format!("SELECT BPM || ' ' || KeyID || ' ' || AnalysisUpdated FROM djmdContent WHERE ID = '{TRACK}'"));
    assert_eq!(row, "12050 1 2");
    // The memory cue on the first downbeat joins the track's cues, as the cue writer writes them.
    let cues: String = lib.query(&format!(
        "SELECT group_concat(Kind || ':' || InMsec || ':' || IFNULL(Comment, ''), ' ') FROM \
         (SELECT * FROM djmdCue WHERE ContentID = '{TRACK}' ORDER BY Kind, InMsec)"
    ));
    assert_eq!(cues, "0:500: 0:3000:1.1Bars 1:1000:Drop 2:2000:Loop");
    assert_eq!(lib.query::<i64>(&format!("SELECT rb_cue_count FROM contentCue WHERE ContentID = '{TRACK}'")), 4);
    assert!(saved.count.0 == UPDATE_COUNT && saved.count.1 > UPDATE_COUNT);

    // Undo puts it all back, with new stamps.
    let undone = undo(&lib.target, &saved.before).unwrap();
    assert_eq!(lib.file("ANLZ0000.DAT"), dat);
    assert_eq!(lib.file("ANLZ0000.EXT"), ext);
    let row: String = lib
        .query(&format!("SELECT BPM || ' ' || KeyID || ' ' || AnalysisUpdated FROM djmdContent WHERE ID = '{TRACK}'"));
    assert_eq!(row, "12280 1 3");
    assert_eq!(lib.query::<i64>(&format!("SELECT count(*) FROM djmdCue WHERE ContentID = '{TRACK}'")), 3);
    assert!(undone.count.0 == saved.count.1 && undone.count.1 > saved.count.1);
    // And the undo undoes, as it left the track.
    undo(&lib.target, &undone.before).unwrap();
    assert_eq!(anlz::beat_grid(&lib.file("ANLZ0000.DAT")).unwrap(), later);
}

/// A save whose analysis file couldn't be renamed in is in master.db all the same: it's saved,
/// says so and names the file, and keeps what it replaced, so undo (which puts the file in first)
/// takes it back.
#[test]
fn a_save_whose_files_are_still_beside_theirs_can_be_undone() {
    let lib = Lib::new();
    let dat = lib.file("ANLZ0000.DAT");
    let edit = CollectionAnalysis {
        analysis: NewAnalysis { beats: Some(grid()), ..NewAnalysis::default() },
        ..CollectionAnalysis::default()
    };
    masterdb_write::FAIL_RENAMES.set(true);
    let saved = save(&lib.target, TRACK, &edit);
    masterdb_write::FAIL_RENAMES.set(false);
    let saved = saved.unwrap();
    assert_eq!(saved.pending, [lib.share.join("ANLZ0000.DAT")]);
    assert!(saved.warnings.iter().any(|w| w.contains("the next write puts them in")), "{:?}", saved.warnings);
    assert_eq!(saved.before.files.len(), 1);
    assert_eq!(lib.file("ANLZ0000.DAT"), dat);
    assert_eq!(lib.query::<i64>(&format!("SELECT BPM FROM djmdContent WHERE ID = '{TRACK}'")), 12050);

    undo(&lib.target, &saved.before).unwrap();
    assert_eq!(lib.file("ANLZ0000.DAT"), dat);
    assert_eq!(lib.query::<i64>(&format!("SELECT BPM FROM djmdContent WHERE ID = '{TRACK}'")), 12280);
    assert!(!lib.share.join("ANLZ0000.DAT.locallibrary-new").exists());
}

/// Undo leaves a tempo, key or cue changed in rekordbox since the save, as it leaves a file
/// analysed again: it writes nothing.
#[test]
fn undo_leaves_what_rekordbox_changed_since() {
    let changes = [
        "UPDATE djmdContent SET BPM = 12800 WHERE ID = '84935471'",
        "UPDATE djmdContent SET KeyID = '1' WHERE ID = '84935471'",
        "UPDATE djmdCue SET Comment = 'mine' WHERE ID = 'c1'",
    ];
    for change in changes {
        let lib = Lib::with("INSERT INTO djmdKey (ID, ScaleName, Seq) VALUES ('2', 'C#m', 2)", |_, _, _| {});
        let later: Vec<Beat> = grid().into_iter().map(|b| Beat { time_ms: b.time_ms + 2000, ..b }).collect();
        let edit = CollectionAnalysis {
            analysis: NewAnalysis { beats: Some(later), ..NewAnalysis::default() },
            key: Some("C#m".into()),
            cues: Some(AutoCues { style: CueStyle::FirstCue, overwrite: false }),
        };
        let saved = save(&lib.target, TRACK, &edit).unwrap();
        assert!(saved.before.track.is_some() && saved.before.cues.is_some());
        masterdb_write::write(&lib.target, |e| {
            e.conn().execute(change, []).unwrap();
            Ok(())
        })
        .unwrap();
        let before = std::fs::read(&lib.target.master_db).unwrap();
        let dat = lib.file("ANLZ0000.DAT");
        let e = undo(&lib.target, &saved.before).unwrap_err();
        assert!(matches!(&e, Error::Refused(Refusal::Odd(why)) if why.contains("aren't what the save left")), "{e}");
        assert_eq!(std::fs::read(&lib.target.master_db).unwrap(), before, "{change}");
        assert_eq!(lib.file("ANLZ0000.DAT"), dat, "{change}");
    }
}

/// Auto cues add the cue they place and leave every cue the track had as rekordbox stored it,
/// column for column: its ID and stamps, its colour, a loop's stored length and sub-millisecond
/// position, and an active loop.
#[test]
fn auto_cues_add_their_own_and_leave_the_others_as_stored() {
    let lib = Lib::with(
        "UPDATE djmdCue SET Color = 255, BeatLoopSize = 524289, CueMicrosec = 927, ActiveLoop = 1, \
             created_at = '2026-04-21 10:00:00.000 +00:00' WHERE ID = 'c3';
         UPDATE djmdCue SET Color = 255, CueMicrosec = 412 WHERE ID = 'c1';",
        |_, _, _| {},
    );
    let rows = |lib: &Lib| -> String {
        let names: String = lib.query("SELECT group_concat(name) FROM pragma_table_info('djmdCue')");
        let names = names.split(',').map(|n| format!("quote({n})")).collect::<Vec<_>>().join(" || '|' || ");
        lib.query(&format!(
            "SELECT group_concat({names}, char(10)) FROM (SELECT * FROM djmdCue WHERE ID IN ('c1', 'c2', 'c3') ORDER BY ID)"
        ))
    };
    let before = rows(&lib);
    // Its first downbeat over a bar past the memory cue at 0.5 s, so the style places its own.
    let later: Vec<Beat> = grid().into_iter().map(|b| Beat { time_ms: b.time_ms + 2000, ..b }).collect();
    let edit = CollectionAnalysis {
        analysis: NewAnalysis { beats: Some(later), ..NewAnalysis::default() },
        cues: Some(AutoCues { style: CueStyle::FirstCue, overwrite: false }),
        ..CollectionAnalysis::default()
    };
    save(&lib.target, TRACK, &edit).unwrap();
    assert_eq!(rows(&lib), before);
    let added: String = lib.query(&format!(
        "SELECT group_concat(Kind || ':' || InMsec || ':' || Comment) FROM djmdCue \
         WHERE ContentID = '{TRACK}' AND ID NOT IN ('c1', 'c2', 'c3')"
    ));
    assert_eq!(added, "0:3000:1.1Bars");
}

#[test]
fn what_cant_be_saved_changes_nothing() {
    let lib = Lib::new();
    let before = std::fs::read(&lib.target.master_db).unwrap();
    let dat = lib.file("ANLZ0000.DAT");
    let bad = [
        (
            "205356547",
            CollectionAnalysis {
                analysis: NewAnalysis { beats: Some(grid()), ..Default::default() },
                ..Default::default()
            },
        ),
        (TRACK, CollectionAnalysis { key: Some("H#m".into()), ..Default::default() }),
        (
            TRACK,
            CollectionAnalysis {
                analysis: NewAnalysis {
                    waveform: Some(analysis_edit::WaveSource::Base64("!!".into())),
                    ..Default::default()
                },
                ..Default::default()
            },
        ),
    ];
    for (track, edit) in bad {
        let e = save(&lib.target, track, &edit).unwrap_err();
        assert!(matches!(e, Error::Invalid(_)), "{e}");
    }
    assert_eq!(std::fs::read(&lib.target.master_db).unwrap(), before);
    assert_eq!(lib.file("ANLZ0000.DAT"), dat);
}

#[test]
fn rekordbox_open_is_a_refusal_that_waits() {
    fn open() -> Option<Running> {
        Some(Running { rekordbox: true, agent: false })
    }
    let mut lib = Lib::new();
    lib.target.running = open;
    let edit = CollectionAnalysis { key: Some("Am".into()), ..Default::default() };
    match save(&lib.target, TRACK, &edit).unwrap_err() {
        Error::Refused(r) => assert!(r.waits() && r == Refusal::RekordboxRunning),
        e => panic!("{e}"),
    }
}

#[test]
fn a_waveform_goes_into_both_files() {
    use base64::prelude::*;
    let lib = Lib::new();
    let (dat, ext) = (lib.file("ANLZ0000.DAT"), lib.file("ANLZ0000.EXT"));
    let bands = crate::anlz::Bands((0..320 * 150).map(|i| [(i % 200) as u8, 40, 90]).collect());
    let edit = CollectionAnalysis {
        analysis: NewAnalysis {
            waveform: Some(analysis_edit::WaveSource::Base64(BASE64_STANDARD.encode(bands.pack()))),
            ..NewAnalysis::default()
        },
        ..CollectionAnalysis::default()
    };
    let saved = save(&lib.target, TRACK, &edit).unwrap();
    assert_eq!(saved.before.files.len(), 2);
    assert!(lib.file("ANLZ0000.DAT") != dat && lib.file("ANLZ0000.EXT") != ext);
    assert!(anlz::has_section(&lib.file("ANLZ0000.EXT"), b"PWV5").unwrap());
    // No grid given: the tempo stays.
    assert_eq!(lib.query::<i64>(&format!("SELECT BPM FROM djmdContent WHERE ID = '{TRACK}'")), 12280);
    let sizes: i64 = lib.query("SELECT sum(Size) FROM contentFile");
    assert_eq!(sizes, (lib.file("ANLZ0000.DAT").len() + lib.file("ANLZ0000.EXT").len()) as i64);
}

/// A grid moved from under the collection's own cues (in djmdCue, not the analysis files) says so.
#[test]
fn a_moved_grid_warns_of_the_collections_cues() {
    let lib = Lib::new();
    let with = |beats: Vec<Beat>| CollectionAnalysis {
        analysis: NewAnalysis { beats: Some(beats), ..NewAnalysis::default() },
        ..CollectionAnalysis::default()
    };
    save(&lib.target, TRACK, &with(grid())).unwrap();
    let later: Vec<Beat> = grid().into_iter().map(|b| Beat { time_ms: b.time_ms + 10, ..b }).collect();
    let saved = save(&lib.target, TRACK, &with(later)).unwrap();
    // The hot cue at 1 s sat on the first beat of the old grid.
    assert!(saved.warnings.iter().any(|w| w.starts_with("1 cue(s) of")), "{:?}", saved.warnings);
}

/// A key is saved as the collection spells it: the spelling the track's key has, else the one most
/// of the collection's tracks have, else any; refused only when no spelling of it is there.
#[test]
fn a_key_is_saved_as_the_collection_spells_it() {
    // Camelot on two tracks, a note name on this one, and min/maj on none.
    let keys = "INSERT INTO djmdKey (ID, ScaleName, Seq) VALUES ('2', '8A', 2), ('3', '12A', 3), ('4', 'Dbm', 4),
                    ('5', 'C#min', 5), ('6', '1B', 6), ('7', '8B', 7), ('8', 'Cmaj', 8);
                UPDATE djmdContent SET KeyID = '2' WHERE ID = '205356547';
                UPDATE djmdContent SET KeyID = '3' WHERE ID = '4';";
    let key_id = |lib: &Lib| lib.query::<String>(&format!("SELECT KeyID FROM djmdContent WHERE ID = '{TRACK}'"));
    let set = |lib: &Lib, key: &str| {
        save(&lib.target, TRACK, &CollectionAnalysis { key: Some(key.into()), ..Default::default() })
    };

    let lib = Lib::with(keys, |_, _, _| {});
    // The track's key is a note name (Am): C#m and 12A are Dbm.
    for key in ["C#m", "12A", "c# minor"] {
        set(&lib, key).unwrap();
        assert_eq!(key_id(&lib), "4", "{key}");
    }
    // A key with no row in any spelling, and one that isn't a key.
    for key in ["Bbm", "H#m"] {
        let e = set(&lib, key).unwrap_err();
        assert!(matches!(&e, Error::Invalid(why) if why.contains(key)), "{key}: {e}");
    }
    assert_eq!(key_id(&lib), "4");
    // No note name for C major: the collection's most used spelling, Camelot, over Cmaj.
    set(&lib, "C").unwrap();
    assert_eq!(key_id(&lib), "7");

    // A Camelot track takes Camelot.
    let lib = Lib::with(&format!("{keys} UPDATE djmdContent SET KeyID = '6' WHERE ID = '{TRACK}';"), |_, _, _| {});
    set(&lib, "Dbm").unwrap();
    assert_eq!(key_id(&lib), "3");
    // A track whose key has no row takes the collection's most used spelling.
    let lib = Lib::with(&format!("{keys} UPDATE djmdContent SET KeyID = '0' WHERE ID = '{TRACK}';"), |_, _, _| {});
    set(&lib, "Dbm").unwrap();
    assert_eq!(key_id(&lib), "3");
}

/// A new grid moves the collection's phrases with it, by time, and undo puts them back.
#[test]
fn phrases_move_with_a_new_grid() {
    use anlz::{Mood, Phrase, PhraseKind, SongStructure};
    let phrase = |kind, start_beat, end_beat| Phrase { kind, start_beat, end_beat, fill_beat: None };
    let s = |p| SongStructure { mood: Mood::High, phrases: p };
    let theirs = s(vec![phrase(PhraseKind::Intro, 3, 17), phrase(PhraseKind::Chorus, 17, 65)]);
    let lib = Lib::with("", |_, ext, _| *ext = anlz::write_song_structure(ext, Some(&theirs)).unwrap());
    let with = |beats: Vec<Beat>| CollectionAnalysis {
        analysis: NewAnalysis { beats: Some(beats), ..NewAnalysis::default() },
        ..CollectionAnalysis::default()
    };
    let phrases = || anlz::song_structure(&lib.file("ANLZ0000.EXT")).unwrap();
    save(&lib.target, TRACK, &with(grid())).unwrap();
    assert_eq!(phrases().as_ref(), Some(&theirs));

    // Two beats shorter at the front: each phrase starts two beats earlier.
    let saved = save(&lib.target, TRACK, &with(grid()[2..].to_vec())).unwrap();
    assert_eq!(phrases(), Some(s(vec![phrase(PhraseKind::Intro, 1, 15), phrase(PhraseKind::Chorus, 15, 63)])));
    undo(&lib.target, &saved.before).unwrap();
    assert_eq!(phrases(), Some(theirs));
}

/// Cues that can't be placed (here the track's grid, kept, starts past its end) leave out the
/// cue step with a warning: the key, which doesn't depend on them, is still saved.
#[test]
fn cues_that_cant_be_placed_leave_the_rest_of_the_save() {
    let late: Vec<Beat> = grid().into_iter().map(|b| Beat { time_ms: b.time_ms + 330_000, ..b }).collect();
    let key = "INSERT INTO djmdKey (ID, ScaleName, Seq) VALUES ('2', 'C#m', 2);";
    let lib = Lib::with(key, |dat, _, _| *dat = anlz::write_beat_grid(dat, &late).unwrap());
    let edit = CollectionAnalysis {
        key: Some("C#m".into()),
        cues: Some(AutoCues { style: CueStyle::FirstCue, overwrite: false }),
        ..CollectionAnalysis::default()
    };
    let rows = |lib: &Lib| lib.query::<i64>(&format!("SELECT count(*) FROM djmdCue WHERE ContentID = '{TRACK}'"));
    let had = rows(&lib);
    let saved = save(&lib.target, TRACK, &edit).unwrap();
    assert!(saved.warnings.iter().any(|w| w.contains("cues weren't placed")), "{:?}", saved.warnings);
    assert!(saved.before.cues.is_none());
    assert_eq!(lib.query::<String>(&format!("SELECT KeyID FROM djmdContent WHERE ID = '{TRACK}'")), "2");
    assert_eq!(rows(&lib), had);
    // Cues alone are refused: nothing else would be saved.
    let alone = CollectionAnalysis { key: None, ..edit };
    assert!(matches!(save(&lib.target, TRACK, &alone), Err(Error::Invalid(_))));
}

/// A memory cue within a bar of the new grid's first downbeat is kept as the first cue (no second
/// one is added), and the save says which, as it's off the downbeat.
#[test]
fn a_first_cue_off_the_new_downbeat_is_named() {
    let lib = Lib::new();
    let edit = CollectionAnalysis {
        analysis: NewAnalysis { beats: Some(grid()), ..NewAnalysis::default() },
        cues: Some(AutoCues { style: CueStyle::FirstCue, overwrite: false }),
        ..CollectionAnalysis::default()
    };
    let saved = save(&lib.target, TRACK, &edit).unwrap();
    let said = "One More Time's memory cue at 0:00.500 is kept as its first cue, 500 ms from the grid's first downbeat at 0:01.000";
    assert!(saved.warnings.iter().any(|w| w == said), "{:?}", saved.warnings);
    assert!(saved.before.cues.is_none());
}

/// `bytes` with a section `tag` added at the end, its header `head` after the lengths.
fn with_section(bytes: &[u8], tag: &[u8; 4], head: &[u8], body: &[u8]) -> Vec<u8> {
    let mut out = bytes.to_vec();
    let header = 12 + head.len() as u32;
    out.extend_from_slice(tag);
    out.extend_from_slice(&header.to_be_bytes());
    out.extend_from_slice(&(header + body.len() as u32).to_be_bytes());
    out.extend_from_slice(head);
    out.extend_from_slice(body);
    let len = out.len() as u32;
    out[8..12].copy_from_slice(&len.to_be_bytes());
    out
}

/// The 3-band waveform's loudest column in each band.
fn peaks(two: &[u8]) -> [u8; 3] {
    let (bands, _) = anlz::TrackWaves::read(None, None, Some(two)).band_detail.unwrap();
    [0, 1, 2].map(|k| bands.0.iter().map(|c| c[k]).max().unwrap())
}

/// On files laid out as rekordbox 7 writes them, a waveform keeps rekordbox's colour overview
/// (`PWV4`, which can't be worked out) and its 3-band gains (`PWVC`), writing the 3-band waveforms
/// at the levels rekordbox's had so the gains still fit; the rest is worked out from it.
#[test]
fn a_waveform_keeps_what_cant_be_worked_out_consistent() {
    use base64::prelude::*;
    let theirs = crate::anlz::Bands(vec![[200, 120, 60]; 320 * 150]);
    let pwvc = with_section(&[], b"PWVC", &[0, 0], &[0, 0x50, 0, 0x6e, 0, 0xa0])[..].to_vec();
    let lib = Lib::with("", |_, ext, two| {
        let rgb = vec![7u8; 1200 * 6];
        *ext = anlz::write_waveform(ext, b"PWV4", &rgb).unwrap();
        let mut b = ext.clone();
        for tag in [b"PWV7", b"PWV6"] {
            b = anlz::write_waveform(&b, tag, &anlz::waveform_from_bands(tag, &theirs).unwrap().unwrap()).unwrap();
        }
        *two = Some(with_section(&b, b"PWVC", &[0, 0], &pwvc[14..]));
    });
    let (ext, two) = (lib.file("ANLZ0000.EXT"), lib.file("ANLZ0000.2EX"));
    let ours = crate::anlz::Bands((0..320 * 150).map(|i| [(i % 100) as u8, 40, 90]).collect());
    let edit = CollectionAnalysis {
        analysis: NewAnalysis {
            waveform: Some(analysis_edit::WaveSource::Base64(BASE64_STANDARD.encode(ours.pack()))),
            ..NewAnalysis::default()
        },
        ..CollectionAnalysis::default()
    };
    let saved = save(&lib.target, TRACK, &edit).unwrap();
    let (ext_now, two_now) = (lib.file("ANLZ0000.EXT"), lib.file("ANLZ0000.2EX"));
    // rekordbox's colour overview and gains as they were; the colour detail is ours.
    let pwv4 = |b: &[u8]| anlz::waveform_entries(b, b"PWV4").unwrap();
    assert_eq!(pwv4(&ext_now), pwv4(&ext));
    assert_ne!(anlz::waveform_entries(&ext_now, b"PWV5").unwrap(), anlz::waveform_entries(&ext, b"PWV5").unwrap());
    assert!(two_now.windows(pwvc.len()).any(|w| w == pwvc));
    // The 3-band waveforms are ours, at rekordbox's levels.
    assert_ne!(two_now, two);
    assert_eq!(peaks(&two_now), peaks(&two));
    for tag in ["PWV4", "PWVC"] {
        assert!(saved.warnings.iter().any(|w| w.contains(tag)), "{tag}: {:?}", saved.warnings);
    }

    // Gains with no 3-band detail to take levels from: refused, as nothing would fit them.
    let lib = Lib::with("", |_, ext, two| *two = Some(with_section(ext, b"PWVC", &[0, 0], &pwvc[14..])));
    let e = save(&lib.target, TRACK, &edit).unwrap_err();
    assert!(matches!(&e, Error::Invalid(why) if why.contains("(PWVC)")), "{e}");
}

/// What isn't in the collection, or has no analysis files there to write into, can't be saved; nor
/// can a waveform given other than as bands.
#[test]
fn a_track_without_files_or_bands_cant_be_saved() {
    let lib = Lib::new();
    let e = save(&lib.target, "1", &CollectionAnalysis { key: Some("Am".into()), ..Default::default() }).unwrap_err();
    assert!(matches!(e, Error::NotFound(_)), "{e}");
    let staged = CollectionAnalysis {
        analysis: NewAnalysis {
            waveform: Some(analysis_edit::WaveSource::Blob("wave.bands".into())),
            ..Default::default()
        },
        ..Default::default()
    };
    let e = save(&lib.target, TRACK, &staged).unwrap_err();
    assert!(matches!(e, Error::Invalid(_)), "{e}");

    // Its .DAT gone from the share folder: neither a grid nor cues placed on one.
    std::fs::remove_file(lib.share.join("ANLZ0000.DAT")).unwrap();
    let before = std::fs::read(&lib.target.master_db).unwrap();
    let grid = CollectionAnalysis {
        analysis: NewAnalysis { beats: Some(grid()), ..Default::default() },
        ..Default::default()
    };
    let cues = CollectionAnalysis {
        cues: Some(AutoCues { style: CueStyle::FirstCue, overwrite: false }),
        ..Default::default()
    };
    for edit in [grid, cues] {
        let e = save(&lib.target, TRACK, &edit).unwrap_err();
        assert!(matches!(&e, Error::Invalid(why) if why.contains(".DAT") || why.contains("analysis files")), "{e}");
    }
    assert_eq!(std::fs::read(&lib.target.master_db).unwrap(), before);
}

/// A save that changes nothing says so and writes nothing (no backup, master.db as it was), and
/// undoing it changes nothing either; a tempo, key or cues the track has already aren't written
/// again.
#[test]
fn a_save_that_changes_nothing_is_empty() {
    let lib = Lib::new();
    let saved = save(&lib.target, TRACK, &CollectionAnalysis::default()).unwrap();
    assert!(saved.before.is_empty() && saved.backup.is_none());
    let undone = undo(&lib.target, &saved.before).unwrap();
    assert!(undone.before.is_empty());

    // The first downbeat over a bar past the track's memory cue at 0.5 s, which would be its first cue.
    let later: Vec<Beat> = grid().into_iter().map(|b| Beat { time_ms: b.time_ms + 2000, ..b }).collect();
    let cues = CollectionAnalysis {
        analysis: NewAnalysis { beats: Some(later), ..NewAnalysis::default() },
        // The key the track has already: only its tempo changes.
        key: Some("Am".into()),
        cues: Some(AutoCues { style: CueStyle::FirstCue, overwrite: false }),
    };
    let first = save(&lib.target, TRACK, &cues).unwrap();
    assert!(!first.before.is_empty() && first.before.cues.is_some());
    let set: Vec<&str> = first.before.track.iter().flat_map(|t| &t.values).map(|(n, _)| n.as_str()).collect();
    assert_eq!(set, ["BPM"]);
    let master = std::fs::read(&lib.target.master_db).unwrap();
    let again = save(&lib.target, TRACK, &cues).unwrap();
    assert!(again.before.is_empty() && again.backup.is_none(), "{:?}", again.before);
    assert_eq!(std::fs::read(&lib.target.master_db).unwrap(), master);
}

/// Cues for a track whose files have no beat grid place nothing, and the save changes nothing.
#[test]
fn cues_on_a_track_without_a_grid_place_nothing() {
    let lib = Lib::new();
    let edit = CollectionAnalysis {
        cues: Some(AutoCues { style: CueStyle::FirstCue, overwrite: false }),
        ..Default::default()
    };
    let saved = save(&lib.target, TRACK, &edit).unwrap();
    assert!(saved.before.is_empty() && saved.warnings.is_empty(), "{:?}", saved.warnings);
}

/// Any save to a track with a grid (and, at times, phrases): a drawn grid, a key in any spelling
/// the collection has or none, and auto cues of any style, overwriting or not. Saving it again
/// writes nothing, and undoing it puts back the track's files byte for byte, its tempo, key and
/// files' rows, and every cue row as it was but its stamps.
#[hegel::test(test_cases = 25)]
fn prop_a_save_undone_puts_the_track_back_and_a_second_save_writes_nothing(tc: hegel::TestCase) {
    use anlz::{Mood, Phrase, PhraseKind, SongStructure};
    use hegel::generators as gs;
    let phrases = tc.draw(gs::booleans());
    let keys = "INSERT INTO djmdKey (ID, ScaleName, Seq) VALUES ('2', '8A', 2), ('3', '12A', 3), ('4', 'Dbm', 4);";
    let lib = Lib::with(keys, |dat, ext, _| {
        *dat = anlz::write_beat_grid(dat, &grid()).unwrap();
        if phrases {
            let p = |kind, start_beat, end_beat| Phrase { kind, start_beat, end_beat, fill_beat: None };
            let s = SongStructure {
                mood: Mood::High,
                phrases: vec![p(PhraseKind::Intro, 1, 17), p(PhraseKind::Chorus, 17, 49)],
            };
            *ext = anlz::write_song_structure(ext, Some(&s)).unwrap();
        }
    });
    let first = tc.draw(gs::integers::<u32>().max_value(3000));
    let bpm = tc.draw(gs::sampled_from(vec![87.0, 120.5, 128.0, 174.0]));
    let count = tc.draw(gs::integers::<u32>().min_value(8).max_value(128));
    let beats = (0..count)
        .map(|i| Beat {
            beat_number: (i % 4 + 1) as u16,
            bpm,
            time_ms: first + (f64::from(i) * 60_000.0 / bpm).round() as u32,
        })
        .collect();
    let key = tc.draw(gs::sampled_from(vec![None, Some("Am"), Some("8A"), Some("12A"), Some("C#m"), Some("Dbm")]));
    let cues = tc.draw(gs::booleans()).then(|| AutoCues {
        style: tc.draw(gs::sampled_from(CueStyle::ALL.to_vec())),
        overwrite: tc.draw(gs::booleans()),
    });
    let edit = CollectionAnalysis {
        analysis: NewAnalysis { beats: Some(beats), ..NewAnalysis::default() },
        key: key.map(String::from),
        cues,
    };
    let names: String = lib.query("SELECT group_concat(name) FROM pragma_table_info('djmdCue')");
    let columns: Vec<String> = names
        .split(',')
        .filter(|n| !["usn", "rb_local_usn", "created_at", "updated_at"].contains(n))
        .map(|n| format!("quote({n})"))
        .collect();
    let state = |lib: &Lib| -> (Vec<u8>, Vec<u8>, String, String, String) {
        let cue_rows = lib.query(&format!(
            "SELECT IFNULL(group_concat({}, char(10)), '') FROM (SELECT * FROM djmdCue WHERE ContentID = '{TRACK}' ORDER BY ID)",
            columns.join(" || '|' || ")
        ));
        let track = lib.query(&format!("SELECT BPM || ' ' || KeyID FROM djmdContent WHERE ID = '{TRACK}'"));
        let files = lib.query("SELECT group_concat(ID || ':' || Hash || ':' || Size, ' ') FROM contentFile");
        (lib.file("ANLZ0000.DAT"), lib.file("ANLZ0000.EXT"), track, files, cue_rows)
    };
    let before = state(&lib);

    let saved = save(&lib.target, TRACK, &edit).unwrap();
    let master = std::fs::read(&lib.target.master_db).unwrap();
    let again = save(&lib.target, TRACK, &edit).unwrap();
    assert!(again.before.is_empty() && again.backup.is_none(), "{:?}", again.before);
    assert_eq!(std::fs::read(&lib.target.master_db).unwrap(), master);

    undo(&lib.target, &saved.before).unwrap();
    assert_eq!(state(&lib), before);
}

/// A save or undo the collection can't take writes nothing, whatever grid it brings; one whose
/// cues can't be placed saves the rest and says so; one whose files couldn't be renamed in is saved,
/// pending, and undone.
#[hegel::test(test_cases = 5)]
fn prop_a_save_refused_writes_nothing_and_a_partial_one_is_saved(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let shift = tc.draw(gs::integers::<u32>().max_value(2000));
    let beats: Vec<Beat> = grid().into_iter().map(|b| Beat { time_ms: b.time_ms + shift, ..b }).collect();
    for kind in 0..7 {
        save_refused_or_partial(&beats, kind);
    }
}

/// One case of [`prop_a_save_refused_writes_nothing_and_a_partial_one_is_saved`].
fn save_refused_or_partial(beats: &[Beat], kind: u8) {
    let lib = Lib::new();
    let grid = || NewAnalysis { beats: Some(beats.to_vec()), ..NewAnalysis::default() };
    let cues = Some(AutoCues { style: CueStyle::FirstCue, overwrite: false });
    if matches!(kind, 3 | 4) {
        std::fs::remove_file(lib.share.join("ANLZ0000.DAT")).unwrap();
    }
    let (track, edit) = match kind {
        0 => (TRACK, CollectionAnalysis { analysis: grid(), key: Some("H#m".into()), ..CollectionAnalysis::default() }),
        1 => (TRACK, CollectionAnalysis { analysis: grid(), key: Some("C".into()), ..CollectionAnalysis::default() }),
        2 => ("999", CollectionAnalysis { analysis: grid(), ..CollectionAnalysis::default() }),
        3 => (TRACK, CollectionAnalysis { cues, ..CollectionAnalysis::default() }),
        4 => (TRACK, CollectionAnalysis { key: Some("8A".into()), cues, ..CollectionAnalysis::default() }),
        _ => (TRACK, CollectionAnalysis { analysis: grid(), ..CollectionAnalysis::default() }),
    };
    let master = std::fs::read(&lib.target.master_db).unwrap();
    let files = |lib: &Lib| std::fs::read_dir(&lib.share).unwrap().flatten().count();
    let before = files(&lib);
    match kind {
        0..=3 => {
            let e = save(&lib.target, track, &edit).unwrap_err();
            assert!(matches!(e, Error::Invalid(_) | Error::NotFound(_)), "kind {kind}: {e}");
            assert_eq!(std::fs::read(&lib.target.master_db).unwrap(), master, "kind {kind}");
        }
        4 => {
            let saved = save(&lib.target, track, &edit).unwrap();
            assert!(saved.warnings.iter().any(|w| w.contains("weren't placed")), "{:?}", saved.warnings);
            assert!(saved.before.cues.is_none());
        }
        5 => {
            let saved = save(&lib.target, track, &edit).unwrap();
            masterdb_write::write(&lib.target, |e| {
                e.conn().execute(&format!("UPDATE djmdContent SET BPM = 1 WHERE ID = '{TRACK}'"), []).unwrap();
                Ok(())
            })
            .unwrap();
            let master = std::fs::read(&lib.target.master_db).unwrap();
            assert!(matches!(undo(&lib.target, &saved.before), Err(Error::Refused(Refusal::Odd(_)))));
            assert_eq!(std::fs::read(&lib.target.master_db).unwrap(), master);
        }
        _ => {
            let dat = lib.file("ANLZ0000.DAT");
            masterdb_write::FAIL_RENAMES.set(true);
            let saved = save(&lib.target, track, &edit);
            masterdb_write::FAIL_RENAMES.set(false);
            let saved = saved.unwrap();
            assert_eq!(saved.pending.len(), 1);
            undo(&lib.target, &saved.before).unwrap();
            assert_eq!(lib.file("ANLZ0000.DAT"), dat);
        }
    }
    assert_eq!(files(&lib), before, "kind {kind}: files left in the share folder");
}
