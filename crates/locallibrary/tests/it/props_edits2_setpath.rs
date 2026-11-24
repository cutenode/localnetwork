//! A track's analysis files when it's pointed at another file: each one that names the old file
//! is rewritten to name the new one (its times moved with the audio), whatever state the others
//! are in, and they move to rekordbox's folder for the new file.

use crate::common;

use std::fs;

use hegel::generators as gs;
use hegel::{HealthCheck, TestCase};
use locallibrary::device::Device;
use locallibrary::edit::{self, Edit, EditOptions};
use locallibrary::progress::Ctx;
use locallibrary::query::TrackSelector;
use locallibrary::{anlz, paths};

/// An analysis file of no sections: one that names no audio file.
fn no_path() -> Vec<u8> {
    let mut f = b"PMAI".to_vec();
    f.extend(28u32.to_be_bytes());
    f.extend(28u32.to_be_bytes());
    f.extend([0; 16]);
    f
}

/// Pointing a track at a copy of its audio rewrites its `.DAT`, `.EXT` and `.2EX` to name the copy,
/// each drawn as it is, already naming the copy, not an analysis file, missing, a folder, or
/// naming no file. One already naming it, or naming none, is left; one that isn't an analysis file is left with a warning, or, when the
/// copy's times are later, refuses the edit (cues move everywhere or nowhere); a folder refuses it.
/// A refused edit leaves the drive as it was. With a `.DAT`, they all move to rekordbox's folder
/// for the copy, and none is left in the old one.
#[hegel::test(test_cases = 10, suppress_health_check = [HealthCheck::TooSlow])]
#[hegel::explicit_test_case(dat = 0u8, ext = 1u8, ex2 = 2u8, shift = false)]
#[hegel::explicit_test_case(dat = 0u8, ext = 4u8, ex2 = 0u8, shift = false)]
#[hegel::explicit_test_case(dat = 2u8, ext = 0u8, ex2 = 3u8, shift = true)]
#[hegel::explicit_test_case(dat = 0u8, ext = 3u8, ex2 = 1u8, shift = true)]
#[hegel::explicit_test_case(dat = 5u8, ext = 0u8, ex2 = 5u8, shift = false)]
fn pointing_a_track_rewrites_the_analysis_files_that_name_its_old_file(tc: TestCase) {
    let dat = tc.draw(gs::integers::<u8>().max_value(5));
    let ext = tc.draw(gs::integers::<u8>().max_value(5));
    let ex2 = tc.draw(gs::integers::<u8>().max_value(5));
    let shift = tc.draw(gs::booleans());
    let dir = tempfile::tempdir().unwrap();
    let root = common::demo_drive(dir.path(), "Main");
    let t = common::library(&root).tracks[0].clone();
    let new_path = format!("/Contents/Moved/{}", t.file_path.rsplit('/').next().unwrap());
    let new_file = paths::to_fs(&root, &paths::key(&new_path));
    fs::create_dir_all(new_file.parent().unwrap()).unwrap();
    fs::copy(paths::to_fs(&root, &paths::key(&t.file_path)), &new_file).unwrap();
    let stem = paths::key(&t.analyze_path).strip_suffix(".DAT").unwrap().to_string();
    let modes = [("DAT", dat), ("EXT", ext), ("2EX", ex2)];
    for (suffix, mode) in modes {
        let p = paths::to_fs(&root, &format!("{stem}.{suffix}"));
        match mode {
            1 => fs::write(&p, anlz::rewrite_path(&fs::read(&p).unwrap(), &new_path).unwrap()).unwrap(),
            2 => fs::write(&p, b"not an analysis file").unwrap(),
            3 => fs::remove_file(&p).unwrap(),
            4 => {
                fs::remove_file(&p).unwrap();
                fs::create_dir_all(p.join("inside")).unwrap();
            }
            // An analysis file that names no audio file.
            5 => fs::write(&p, no_path()).unwrap(),
            _ => {}
        }
    }
    let before = common::Before::take(&root);
    let shift_ms = if shift { 26 } else { 0 };
    let e = Edit::SetPath {
        track: TrackSelector::paths([t.file_path.clone()]),
        path: new_path.clone(),
        file: None,
        shift_ms,
    };
    let mut d = Device::open_export(&root).unwrap();
    let plan = edit::plan(&d, &[e], &EditOptions::default(), &Ctx::silent()).unwrap();
    let result = edit::apply(&plan, &mut d, &Ctx::silent());
    let folder = modes.iter().any(|(_, m)| *m == 4);
    let garbage = modes.iter().filter(|(_, m)| *m == 2).count();
    tc.note(&format!("{modes:?} shift {shift}: {result:?}"));
    if folder || (shift && garbage > 0) {
        let err = result.unwrap_err().to_string();
        assert!(folder || err.contains("its cues can't be moved"), "{err}");
        before.untouched(&root).unwrap();
        return;
    }
    let report = result.unwrap();
    let unrecognised = report.warnings.iter().filter(|w| w.contains("unrecognised analysis format")).count();
    assert_eq!(unrecognised, garbage, "{:?}", report.warnings);
    let now_stem = paths::key(&common::library(&root).track(t.id).unwrap().analyze_path);
    let now_stem = now_stem.strip_suffix(".DAT").unwrap().to_string();
    assert_eq!(now_stem != stem, dat != 3, "moved only with a .DAT: {now_stem}");
    for (suffix, mode) in modes {
        let key = format!("{now_stem}.{suffix}");
        let now = fs::read(paths::to_fs(&root, &key)).ok();
        let was = before.files.get(&format!("{stem}.{suffix}"));
        if now_stem != stem {
            assert!(!paths::to_fs(&root, &format!("{stem}.{suffix}")).exists(), "{stem}.{suffix} is left");
        }
        match mode {
            0 | 1 => assert_eq!(
                anlz::read_path(now.as_deref().unwrap()).unwrap().as_deref(),
                Some(new_path.as_str()),
                "{key}"
            ),
            3 => assert_eq!(now, None, "{key}"),
            _ => {}
        }
        if matches!(mode, 1 | 2 | 5) {
            assert_eq!(now.as_ref(), was, "{key} left as it was");
        }
    }
}

/// Pointing a track at another file is planned exactly when the track's export.pdb row holds the
/// new path and file name beside its other details (a title as long as it holds, less `room`
/// characters, takes most of it), and then made; refused, it names the path and the drive is as
/// it was.
#[hegel::test(test_cases = 8, suppress_health_check = [HealthCheck::TooSlow])]
#[hegel::explicit_test_case(room = 0usize, folder = 120usize)]
#[hegel::explicit_test_case(room = 300usize, folder = 1usize)]
fn prop_a_track_is_pointed_only_at_a_path_its_export_pdb_row_holds(tc: TestCase) {
    let room = tc.draw(gs::integers::<usize>().max_value(300));
    let folder = tc.draw(gs::integers::<usize>().min_value(1).max_value(120));
    let dir = tempfile::tempdir().unwrap();
    let root = common::demo_drive(dir.path(), "Main");
    let t = common::library(&root).tracks[0].clone();
    let titled = |n: usize| Edit::EditTracks {
        tracks: TrackSelector::paths([t.file_path.clone()]),
        fields: edit::TrackFields { title: Some("x".repeat(n)), ..Default::default() },
    };
    let mut d = Device::open_export(&root).unwrap();
    let planned = |n: usize| edit::plan(&d, &[titled(n)], &EditOptions::default(), &Ctx::silent());
    // The longest title the row holds: one longer than a page is refused.
    let (mut longest, mut over) = (1, 4096);
    while over - longest > 1 {
        let mid = (longest + over) / 2;
        if planned(mid).is_ok() { longest = mid } else { over = mid }
    }
    let title = longest.saturating_sub(room).max(1);
    let plan = planned(title).unwrap();
    edit::apply(&plan, &mut d, &Ctx::silent()).unwrap();
    let name = t.file_path.rsplit('/').next().unwrap();
    let new_path = format!("/Contents/{}/{name}", "f".repeat(folder));
    let new_file = paths::to_fs(&root, &paths::key(&new_path));
    fs::create_dir_all(new_file.parent().unwrap()).unwrap();
    fs::copy(paths::to_fs(&root, &paths::key(&t.file_path)), &new_file).unwrap();
    // What export.pdb's editor holds in the row.
    let db = rekordbox_pdb::Database::from_bytes(fs::read(root.join(paths::EXPORT_PDB)).unwrap()).unwrap();
    let row = db.tracks.iter().find(|r| r.id == t.id).unwrap();
    let fits = db.check_track_strings(row, &[("file_path", &new_path), ("filename", name)]).is_ok();
    let before = common::Before::take(&root);
    let pointed = Edit::SetPath {
        track: TrackSelector::paths([t.file_path.clone()]),
        path: new_path.clone(),
        file: None,
        shift_ms: 0,
    };
    match edit::plan(&d, &[pointed], &EditOptions::default(), &Ctx::silent()) {
        Ok(plan) => {
            assert!(fits, "{title} and {} characters planned", new_path.len());
            edit::apply(&plan, &mut d, &Ctx::silent()).unwrap();
            assert_eq!(common::library(&root).track(t.id).unwrap().file_path, new_path);
        }
        Err(e) => {
            assert!(!fits, "{e}");
            assert!(e.to_string().contains("the audio file's path is too long for export.pdb"), "{e}");
            before.untouched(&root).unwrap();
        }
    }
}
