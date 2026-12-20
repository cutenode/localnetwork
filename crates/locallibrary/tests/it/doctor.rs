mod analysis;
mod checks;
pub(crate) mod sound;

use crate::common;

use std::fs;
use std::path::Path;

use locallibrary::device::{Device, LineageOp};
use locallibrary::doctor::{self, DoctorOptions, DuplicateReason, Problem, Section};
use locallibrary::progress::Ctx;
use locallibrary::{Error, paths, undo_copy};
use rekordbox_pdb::{NewTrack, PdbEditor};

const A1: &str = "/Contents/[a]pendics.shuffle/Framed And Defamed/01 A1 - It's In The Eyes.mp3";

fn write(root: &Path, key: &str, bytes: &[u8]) {
    let p = paths::to_fs(root, &paths::key(key));
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, bytes).unwrap();
}

/// The bigger fixture plus: a Sync Manager copy of track 1, a second "A2 - In Charge" in its own
/// playlist, files nothing uses, and a few missing files.
fn sick_drive(dir: &Path) -> std::path::PathBuf {
    let root = common::bigger_drive(dir, "Main");
    let original = fs::read(paths::to_fs(&root, &paths::key(A1))).unwrap();
    let copy = common::add_track(
        &root,
        NewTrack {
            artist: Some("[a]pendics.shuffle".into()),
            analyze_path: format!(
                "/{}/ANLZ0000.DAT",
                locallibrary::anlz::AnalysisFolder::of(&A1.replace("Eyes.mp3", "Eyes-1.mp3"))
            ),
            date_added: "2021-02-01".into(),
            // The original's file, so its bitrate (the fixture's track 1 has none).
            duration: 100,
            ..NewTrack::new("A1 (copy)", A1.replace("Eyes.mp3", "Eyes-1.mp3"))
        },
        &original,
    );
    let other = common::add_track(
        &root,
        NewTrack {
            artist: Some("[a]pendics.shuffle".into()),
            analyze_path: format!(
                "/{}/ANLZ0000.DAT",
                locallibrary::anlz::AnalysisFolder::of("/Contents/Elsewhere/In Charge.mp3")
            ),
            bitrate: 320,
            duration: 308,
            ..NewTrack::new("A2 - In Charge", "/Contents/Elsewhere/In Charge.mp3")
        },
        b"a different file",
    );
    let pdb = root.join(paths::EXPORT_PDB);
    let mut ed = PdbEditor::from_file(&pdb).unwrap();
    let set = ed.create_playlist("Set", 0, false).unwrap();
    ed.add_to_playlist(set, other, None).unwrap();
    // Artwork for the copy, present; and for track 5, missing.
    let art = ed.add_artwork("/PIONEER/Artwork/00001/a1.jpg").unwrap();
    ed.set_track_field(copy, "artwork_id", art).unwrap();
    let gone = ed.add_artwork("/PIONEER/Artwork/00001/a2.jpg").unwrap();
    ed.set_track_field(5, "artwork_id", gone).unwrap();
    ed.save(&pdb).unwrap();
    write(&root, "PIONEER/Artwork/00001/a1.jpg", b"jpeg");
    write(&root, "PIONEER/Artwork/00001/a1_m.jpg", b"jpeg");

    // Missing: track 3's audio, track 4's analysis.
    let lib = locallibrary::pdb::read_library(&pdb).unwrap();
    fs::remove_file(paths::to_fs(&root, &paths::key(&lib.track(3).unwrap().file_path))).unwrap();
    fs::remove_file(paths::to_fs(&root, &paths::key(&lib.track(4).unwrap().analyze_path))).unwrap();

    // Orphans, plus a cover image that isn't audio (never reported).
    write(&root, "Contents/Old/gone.mp3", b"old audio");
    write(&root, "Contents/Old/cover.jpg", b"jpeg");
    write(&root, "PIONEER/USBANLZ/P0FF/00000009/ANLZ0000.DAT", b"anlz");
    write(&root, "PIONEER/USBANLZ/P0FF/00000009/ANLZ0000.EXT", b"anlz");
    write(&root, "PIONEER/Artwork/00001/a99.jpg", b"jpeg");
    write(&root, "PIONEER/Artwork/00001/a99_m.jpg", b"jpeg");
    root
}

#[test]
fn doctor_reports_duplicates_missing_files_and_orphans() {
    let dir = tempfile::tempdir().unwrap();
    let root = sick_drive(dir.path());
    // OneLibrary references the copy's artwork as b1.jpg: in use, though export.pdb doesn't know it.
    common::add_onelibrary(&root);
    assert!(root.join("PIONEER/Artwork/00001/b1.jpg").is_file());
    let before = common::library_files(&root);

    let d = Device::open_export(&root).unwrap();
    let r = doctor::run(&d, &DoctorOptions::default(), &Ctx::silent()).unwrap();
    assert_eq!(r.tracks, 14);

    let dups = r.duplicates.as_ref().unwrap();
    assert_eq!(dups.len(), 2, "{dups:#?}");
    let copy = dups.iter().find(|g| g.reasons == [DuplicateReason::SyncManagerCopy]).expect("copy found by name");
    assert_eq!(copy.tracks.len(), 2);
    // Track 1 is in a playlist, the copy isn't.
    assert_eq!(copy.keep, 1);
    let meta = dups.iter().find(|g| g.reasons == [DuplicateReason::SameMetadata]).unwrap();
    // Both in one playlist; the second has the higher bitrate.
    assert_eq!(meta.tracks.iter().map(|t| t.playlists).collect::<Vec<_>>(), [1, 1]);
    assert_eq!(meta.keep, 14);
    assert_eq!(meta.tracks[0].track.id, 14);

    let missing = r.missing.as_ref().unwrap();
    let has = |problem: Problem, id: u32| missing.iter().any(|m| m.problem == problem && m.track.id == id);
    assert!(has(Problem::MissingAudio, 3));
    assert!(has(Problem::MissingAnalysis, 4));
    assert!(has(Problem::MissingArtwork, 5));
    // The fixture's placeholder audio is smaller than export.pdb recorded, but it isn't audio that
    // stops early (it doesn't open at all, which only the audio section looks at).
    assert!(!missing.iter().any(|m| m.problem == Problem::Truncated));
    assert!(!missing.iter().any(|m| m.track.id >= 13));
    // A file both databases reference is reported once.
    assert_eq!(missing.iter().filter(|m| m.problem == Problem::MissingAudio).count(), 1);

    let mut orphans: Vec<&str> = r.orphans.as_ref().unwrap().iter().map(|o| o.path.as_str()).collect();
    orphans.sort();
    assert_eq!(
        orphans,
        [
            "Contents/Old/gone.mp3",
            "PIONEER/Artwork/00001/a99.jpg",
            "PIONEER/Artwork/00001/a99_m.jpg",
            "PIONEER/USBANLZ/P0FF/00000009/ANLZ0000.DAT",
            "PIONEER/USBANLZ/P0FF/00000009/ANLZ0000.EXT",
        ]
    );
    assert_eq!(r.unfiled.as_ref().unwrap().iter().map(|t| t.id).collect::<Vec<_>>(), [13]);
    assert!(r.drift.as_ref().unwrap().is_empty());
    assert!(r.large_files.as_ref().unwrap().is_empty());
    // A temporary folder isn't a volume.
    assert!(r.compatibility.is_none());

    // Read-only: nothing on the drive changed, and an unadopted drive got no state.
    assert_eq!(common::library_files(&root), before);
    assert!(!root.join(".locallibrary").exists());

    // Content hashing finds the copy by its audio too; sections can be picked.
    let only = DoctorOptions { hash_audio: true, only: vec![Section::Duplicates], ..Default::default() };
    let r = doctor::run(&d, &only, &Ctx::silent()).unwrap();
    assert!(r.missing.is_none() && r.orphans.is_none());
    let copy = r.duplicates.unwrap().into_iter().find(|g| g.keep == 1).unwrap();
    assert_eq!(copy.reasons, [DuplicateReason::SameAudio, DuplicateReason::SyncManagerCopy]);
    assert!(!root.join(".locallibrary").exists());
}

#[test]
fn orphans_are_removed_after_an_undo_copy_and_can_be_restored() {
    let dir = tempfile::tempdir().unwrap();
    let root = sick_drive(dir.path());
    let mut d = Device::open_export(&root).unwrap();

    let plan = doctor::plan_orphans(&d, &Ctx::silent()).unwrap();
    assert_eq!(plan.files.len(), 5);
    assert_eq!(plan.bytes, 9 + 4 + 4 + 4 + 4);
    assert!(plan.fits && plan.needed_bytes > 0);

    let report = doctor::apply_orphans(&plan, &mut d, &Ctx::silent()).unwrap();
    assert_eq!(report.files_deleted, 5);
    assert!(!root.join("Contents/Old/gone.mp3").exists());
    assert!(!root.join("PIONEER/USBANLZ/P0FF").exists(), "empty folders pruned");
    assert!(root.join("Contents/Old/cover.jpg").is_file());
    assert!(root.join("PIONEER/Artwork/00001/a1_m.jpg").is_file());
    assert_eq!(d.library().unwrap().tracks.len(), 14);
    let d = Device::open_export(&root).unwrap();
    assert_eq!(d.state().unwrap().head().unwrap().op, LineageOp::Edit);
    assert!(doctor::plan_orphans(&d, &Ctx::silent()).unwrap().is_noop());

    let mut d = Device::open_export(&root).unwrap();
    // Forced: track 3's audio was missing before (sick_drive) and isn't in the undo copy.
    undo_copy::restore(&mut d, report.undo_copy.as_deref(), true).unwrap();
    assert_eq!(fs::read(root.join("Contents/Old/gone.mp3")).unwrap(), b"old audio");
    assert!(root.join("PIONEER/USBANLZ/P0FF/00000009/ANLZ0000.EXT").is_file());
}

#[test]
fn orphans_are_left_alone_when_a_database_is_unreadable_or_an_operation_was_interrupted() {
    let dir = tempfile::tempdir().unwrap();
    let root = sick_drive(dir.path());
    let mut d = Device::open_export(&root).unwrap();
    d.begin(LineageOp::Sync, "sync from Backup", None).unwrap();
    assert!(doctor::plan_orphans(&d, &Ctx::silent()).is_err_and(|e| matches!(e.inner(), Error::Conflict(_))));
    let r = doctor::run(&d, &DoctorOptions::default(), &Ctx::silent()).unwrap();
    assert!(r.warnings.iter().any(|w| w.contains("interrupted")));
    d.finish(None, &Ctx::silent()).unwrap();

    // OneLibrary can't be read: what it references is unknown.
    fs::write(root.join(paths::LIBRARY_PLUS_DB), b"not sqlcipher").unwrap();
    let d = Device::open_export(&root).unwrap();
    assert!(matches!(doctor::plan_orphans(&d, &Ctx::silent()), Err(Error::OneLibrary(_))));
    let r = doctor::run(&d, &DoctorOptions::default(), &Ctx::silent()).unwrap();
    assert!(r.orphans.is_none());
    assert!(r.drift.unwrap().error.is_some());
    assert!(r.missing.is_some());
}

#[cfg(unix)]
#[test]
fn files_over_4_gib() {
    let dir = tempfile::tempdir().unwrap();
    let root = common::bigger_drive(dir.path(), "Main");
    let big = "/Contents/Mixes/Five hours.wav";
    let analyze_path = format!("/{}/ANLZ0000.DAT", locallibrary::anlz::AnalysisFolder::of(big));
    let id = common::add_track(&root, NewTrack { analyze_path, ..NewTrack::new("Five hours", big) }, b"");
    // A sparse file: export.pdb's 32-bit size field holds the size modulo 4 GiB.
    let size = doctor::FAT32_MAX_FILE + 1000;
    locallibrary::testing::sparse(&paths::to_fs(&root, &paths::key(big)), size).unwrap();
    let pdb = root.join(paths::EXPORT_PDB);
    let mut ed = PdbEditor::from_file(&pdb).unwrap();
    ed.set_track_field(id, "file_size", 1000).unwrap();
    ed.save(&pdb).unwrap();

    let d = Device::open_export(&root).unwrap();
    let r = doctor::run(&d, &DoctorOptions::default(), &Ctx::silent()).unwrap();
    let large = r.large_files.unwrap();
    assert_eq!(large.len(), 1);
    assert_eq!((large[0].size, large[0].track.as_ref().map(|t| t.id)), (size, Some(id)));
    assert!(!r.missing.unwrap().iter().any(|m| m.track.id == id), "the wrapped size matches");
}

/// A track exported without analysis is reported as such, and isn't a problem by itself. Moving
/// analysis to rekordbox's folder leaves a track it can't point at its own file, saying why: one
/// whose file isn't on the drive, one whose file another row shares, and one only OneLibrary names
/// elsewhere. One whose `.DAT` is gone has nothing to move, and no edit.
#[test]
fn analysis_that_cant_be_moved_is_left_saying_why() {
    let dir = tempfile::tempdir().unwrap();
    let root = common::bigger_drive(dir.path(), "Main");
    let elsewhere = |title: &str, n: u32, path: &str| NewTrack {
        analyze_path: format!("/PIONEER/USBANLZ/P0EE/{n:08X}/ANLZ0000.DAT"),
        ..NewTrack::new(title, path)
    };
    common::add_track(&root, elsewhere("Gone", 1, "/Contents/X/Gone.mp3"), b"audio");
    fs::remove_file(root.join("Contents/X/Gone.mp3")).unwrap();
    common::add_track(&root, elsewhere("Twin", 2, "/Contents/X/Twin.mp3"), b"audio");
    common::add_track(&root, elsewhere("Twin again", 3, "/Contents/X/Twin.mp3"), b"audio");
    let bare = common::add_track(&root, NewTrack::new("Bare", "/Contents/X/Bare.mp3"), b"audio");
    common::add_track(&root, elsewhere("Lost", 4, "/Contents/X/Lost.mp3"), b"audio");
    fs::remove_file(paths::to_fs(&root, "PIONEER/USBANLZ/P0EE/00000004/ANLZ0000.DAT")).unwrap();
    // In rekordbox's folder in export.pdb; OneLibrary names a place elsewhere.
    let placed = "/Contents/X/Placed.mp3";
    let in_place = format!("/{}/ANLZ0000.DAT", locallibrary::anlz::AnalysisFolder::of(placed));
    common::add_track(&root, NewTrack { analyze_path: in_place, ..NewTrack::new("Placed", placed) }, b"audio");
    common::add_onelibrary(&root);
    let mut one = locallibrary::onelibrary::open_root(&root).unwrap();
    let plus = one.library().unwrap();
    let row = plus.tracks.iter().find(|t| t.file_path == placed).unwrap().id;
    one.set_track_analysis(row, "/PIONEER/USBANLZ/P0EE/00000005/ANLZ0000.DAT").unwrap();
    let unknown = one.set_track_analysis(u32::MAX, "/PIONEER/USBANLZ/P0EE/00000005/ANLZ0000.DAT");
    assert!(matches!(unknown, Err(loclib_rekordbox_db::Error::NotFound(_))), "{unknown:?}");
    fs::write(root.join(paths::LIBRARY_PLUS_DB), one.to_encrypted().unwrap()).unwrap();
    let dat = paths::to_fs(&root, "PIONEER/USBANLZ/P0EE/00000005/ANLZ0000.DAT");
    fs::create_dir_all(dat.parent().unwrap()).unwrap();
    fs::write(dat, b"anlz").unwrap();

    let d = Device::open_export(&root).unwrap();
    let (edits, left) = doctor::analysis_fixes(&d).unwrap();
    let named = |title: &str| edits.iter().any(|e| format!("{e:?}").contains(&format!("/Contents/X/{title}.mp3")));
    assert!(!named("Gone") && !named("Twin") && !named("Lost") && !named("Placed"), "{edits:?}");
    assert!(left.iter().any(|l| l.contains("Gone") && l.contains("its file isn't on the drive")), "{left:?}");
    assert!(left.iter().any(|l| l.contains("Twin") && l.contains("other rows share its file")), "{left:?}");
    let rebuild = "only OneLibrary names its analysis elsewhere; `locallibrary convert --to onelibrary --replace";
    assert!(left.iter().any(|l| l.contains("Placed") && l.contains(rebuild)), "{left:?}");
    assert!(!left.iter().any(|l| l.contains("Lost")), "{left:?}");

    let opts = DoctorOptions { only: vec![Section::Missing], ..Default::default() };
    let r = doctor::run(&d, &opts, &Ctx::silent()).unwrap();
    let missing = r.missing.as_ref().unwrap();
    assert!(missing.iter().any(|m| m.problem == Problem::NotAnalysed && m.track.id == bare));
    let mut only_unanalysed = r.clone();
    only_unanalysed.missing = Some(missing.iter().filter(|m| m.problem == Problem::NotAnalysed).cloned().collect());
    assert!(!only_unanalysed.has_problems(), "not analysed alone isn't a problem");
}

/// Moving several tracks' analysis in one plan, one track's can go where another's leaves: one
/// track's analysis is in the folder the other's file hashes to. Built both ways round, so one of
/// the two plans moves the first out before the second in, whichever order the database lists
/// them. Both end up where their rows say, each recording its own file, and nothing either names
/// is deleted. Only the rows' analysis paths change: a file name rekordbox stored its own way stays.
#[test]
fn analysis_moved_into_a_place_another_leaves_is_kept() {
    use locallibrary::anlz::{self, AnalysisFolder};
    use locallibrary::edit::{self, EditOptions};
    let at = |path: &str| format!("/{}/ANLZ0000.DAT", AnalysisFolder::of(path));
    for leaving_first in [true, false] {
        let dir = tempfile::tempdir().unwrap();
        let root = common::bigger_drive(dir.path(), "Main");
        let (leaving, arriving) = ("/Contents/X/Leaving.mp3", "/Contents/X/Arriving.mp3");
        let elsewhere = "/PIONEER/USBANLZ/P0EE/00000009/ANLZ0000.DAT".to_string();
        let tracks = [
            (leaving, NewTrack { analyze_path: at(arriving), ..NewTrack::new("Leaving", leaving) }),
            (arriving, NewTrack { analyze_path: elsewhere, ..NewTrack::new("Arriving", arriving) }),
        ];
        let order: Vec<_> =
            if leaving_first { tracks.into_iter().collect() } else { tracks.into_iter().rev().collect() };
        let ids: Vec<(u32, &str)> =
            order.into_iter().map(|(path, t)| (common::add_track(&root, t, path.as_bytes()), path)).collect();
        let pdb = root.join(paths::EXPORT_PDB);
        let mut ed = PdbEditor::from_file(&pdb).unwrap();
        ed.set_track_strings(ids[0].0, &[("filename", "as rekordbox named it.mp3")]).unwrap();
        ed.save(&pdb).unwrap();

        let mut d = Device::open_export(&root).unwrap();
        let (edits, _) = doctor::analysis_fixes(&d).unwrap();
        let plan = edit::plan(&d, &edits, &EditOptions::default(), &Ctx::silent()).unwrap();
        edit::apply(&plan, &mut d, &Ctx::silent()).unwrap();
        let lib = locallibrary::pdb::read_library(&pdb).unwrap();
        for &(id, path) in &ids {
            let t = lib.track(id).unwrap();
            assert_eq!(
                paths::analysis_elsewhere(&paths::key(&t.analyze_path), path),
                Some(false),
                "{}",
                t.analyze_path
            );
            let dat = fs::read(paths::to_fs(&root, &paths::key(&t.analyze_path)))
                .unwrap_or_else(|e| panic!("leaving first {leaving_first}: {}: {e}", t.analyze_path));
            assert_eq!(anlz::read_path(&dat).unwrap().as_deref(), Some(path));
        }
        let rows = rekordbox_pdb::Database::from_file(&pdb).unwrap();
        let row = rows.tracks.iter().find(|t| t.id == ids[0].0).unwrap();
        assert_eq!(row.filename(), "as rekordbox named it.mp3");
    }
}
