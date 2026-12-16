//! `doctor --fix-analysis` on drawn drives: tracks whose analysis is in rekordbox's folder for
//! their file, elsewhere, elsewhere with the file or the `.DAT` gone, elsewhere for two rows of one
//! file, or elsewhere only in OneLibrary. Only the tracks it can point at their own file move, and
//! each one left says why.

use crate::common;

use std::collections::BTreeSet;
use std::fs;

use hegel::TestCase;
use hegel::generators as gs;
use locallibrary::anlz::{self, AnalysisFolder};
use locallibrary::command_line;
use locallibrary::device::Device;
use locallibrary::doctor;
use locallibrary::edit::{self, Edit, EditOptions};
use locallibrary::paths;
use locallibrary::progress::Ctx;
use rekordbox_pdb::NewTrack;

/// Where a drawn track's analysis is.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    /// In rekordbox's folder for its file.
    InPlace,
    /// Elsewhere, and it can move.
    Elsewhere,
    /// Elsewhere, its audio file gone from the drive.
    FileGone,
    /// Elsewhere, its `.DAT` gone: nothing to move.
    DatGone,
    /// Elsewhere, for two rows of one file.
    Shared,
    /// In place in export.pdb, elsewhere in OneLibrary.
    OnlyOneLibrary,
}

/// On the twelve-track drive with drawn tracks added, the fix moves exactly the analysis of the
/// tracks it can point at their own file, and says why of each it leaves. Applied, each moved
/// track's analysis is in rekordbox's folder for its file and names it, and the fix has nothing
/// more to move.
#[hegel::test(test_cases = 6)]
fn prop_analysis_moves_only_where_its_track_can_be_pointed_at_its_own_file(tc: TestCase) {
    let kinds = [Kind::InPlace, Kind::Elsewhere, Kind::FileGone, Kind::DatGone, Kind::Shared, Kind::OnlyOneLibrary];
    let drawn = tc.draw(gs::vecs(gs::sampled_from(kinds.to_vec())).min_size(1).max_size(5));
    let plus = drawn.contains(&Kind::OnlyOneLibrary) || tc.draw(gs::booleans());
    let dir = tempfile::tempdir().unwrap();
    let root = common::bigger_drive(dir.path(), "Main");
    let elsewhere = |n: usize| format!("/PIONEER/USBANLZ/P0EE/{:08X}/ANLZ0000.DAT", n + 1);
    let in_place = |file: &str| format!("/{}/ANLZ0000.DAT", AnalysisFolder::of(file));

    let (mut moved, mut left, mut plus_elsewhere) = (BTreeSet::new(), BTreeSet::new(), Vec::new());
    for (n, kind) in drawn.iter().enumerate() {
        let (title, file) = (format!("Drawn {n}"), format!("/Contents/Drawn/{n}.mp3"));
        let analysis = match kind {
            Kind::InPlace | Kind::OnlyOneLibrary => in_place(&file),
            _ => elsewhere(n),
        };
        common::add_track(&root, NewTrack { analyze_path: analysis.clone(), ..NewTrack::new(&title, &file) }, b"audio");
        match kind {
            Kind::InPlace => {}
            Kind::Elsewhere => {
                moved.insert(file);
            }
            Kind::FileGone => {
                fs::remove_file(paths::to_fs(&root, &paths::key(&file))).unwrap();
                left.insert(format!("{title}: its file isn't on the drive, so its analysis stays where it is"));
            }
            Kind::DatGone => fs::remove_file(paths::to_fs(&root, &paths::key(&analysis))).unwrap(),
            Kind::Shared => {
                let twin = format!("{title} again");
                let again = NewTrack { analyze_path: elsewhere(n + 100), ..NewTrack::new(&twin, &file) };
                common::add_track(&root, again, b"audio");
                for t in [title, twin] {
                    left.insert(format!("{t}: other rows share its file, so its analysis stays where it is"));
                }
            }
            Kind::OnlyOneLibrary => plus_elsewhere.push((title, file, elsewhere(n))),
        }
    }
    if plus {
        common::add_onelibrary(&root);
        let mut one = locallibrary::onelibrary::open_root(&root).unwrap();
        let rows = one.library().unwrap();
        for (_, file, dat) in &plus_elsewhere {
            let row = rows.tracks.iter().find(|t| &t.file_path == file).unwrap().id;
            one.set_track_analysis(row, dat).unwrap();
            let at = paths::to_fs(&root, &paths::key(dat));
            fs::create_dir_all(at.parent().unwrap()).unwrap();
            fs::write(at, b"anlz").unwrap();
        }
        fs::write(root.join(paths::LIBRARY_PLUS_DB), one.to_encrypted().unwrap()).unwrap();
    }

    // What the fix says of the drawn tracks, leaving out the drive's own.
    let said = |d: &Device| {
        let (edits, lines) = doctor::analysis_fixes(d).unwrap();
        let files: BTreeSet<String> = edits
            .iter()
            .map(|e| match e {
                Edit::SetPath { path, file: None, shift_ms: 0, .. } => path.clone(),
                other => panic!("only paths set again: {other:?}"),
            })
            .filter(|p| p.starts_with("/Contents/Drawn/"))
            .collect();
        let lines: BTreeSet<String> = lines.into_iter().filter(|l| l.starts_with("Drawn ")).collect();
        (edits, files, lines)
    };
    let mut d = Device::open_export(&root).unwrap();
    let drive = d.root().to_string_lossy().into_owned();
    let rebuild = command_line::locallibrary(&["convert", "--to", "onelibrary", "--replace", &drive]);
    for (title, ..) in &plus_elsewhere {
        let why =
            format!("only OneLibrary names its analysis elsewhere; `{rebuild}` rebuilds OneLibrary from export.pdb");
        left.insert(format!("{title}: {why}"));
    }
    let (edits, files, lines) = said(&d);
    assert_eq!(files, moved, "{drawn:?}");
    assert_eq!(lines, left, "{drawn:?}");

    // Applied, each moved track's analysis is in rekordbox's folder for its file and names it, and
    // a second look moves nothing of them and leaves the same.
    let plan = edit::plan(&d, &edits, &EditOptions::default(), &Ctx::silent()).unwrap();
    edit::apply(&plan, &mut d, &Ctx::silent()).unwrap();
    let lib = locallibrary::pdb::read_library(&root.join(paths::EXPORT_PDB)).unwrap();
    for file in &moved {
        let t = lib.tracks.iter().find(|t| &t.file_path == file).unwrap();
        assert_eq!(paths::analysis_elsewhere(&paths::key(&t.analyze_path), file), Some(false), "{drawn:?}");
        let dat = fs::read(paths::to_fs(&root, &paths::key(&t.analyze_path))).unwrap();
        assert_eq!(anlz::read_path(&dat).unwrap().as_deref(), Some(file.as_str()));
    }
    let (_, files, lines) = said(&Device::open_export(&root).unwrap());
    assert!(files.is_empty(), "{files:?}");
    assert_eq!(lines, left, "{drawn:?}");
}
