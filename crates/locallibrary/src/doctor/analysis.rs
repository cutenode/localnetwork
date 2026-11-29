//! `doctor --fix-analysis`: moving each track's analysis files to rekordbox's folder for its audio
//! file, where players that read only export.pdb (an XDJ-RX3) look, on the drive alone. A drive
//! exported from a collection that isn't on this computer can't be exported again, and exporting
//! again would drop the history players have written since: this changes only where the analysis
//! is, and the two databases' paths to it.

use rustc_hash::{FxHashMap, FxHashSet};

use crate::Result;
use crate::command_line;
use crate::device::Device;
use crate::edit::Edit;
use crate::model::Track;
use crate::paths;
use crate::query::TrackSelector;

/// The edits that move the analysis of each track with [`super::Problem::AnalysisElsewhere`]: the
/// track pointed at its own audio file again, which moves its analysis where rekordbox puts it, as
/// any [`crate::edit::Edit::SetPath`] does. A track whose file isn't on the drive, or that shares it
/// with another row, can't be pointed: it's left as it is, with a line saying why, as is a row
/// only OneLibrary has elsewhere (the edit moves what the main database names). One whose `.DAT`
/// isn't there has nothing to move: doctor reports its analysis missing.
pub fn analysis_fixes(device: &Device) -> Result<(Vec<Edit>, Vec<String>)> {
    let dbs = super::Databases::read(device)?;
    let lib = dbs.primary();
    let elsewhere = |t: &&Track| {
        let dat = paths::key(&t.analyze_path);
        paths::analysis_elsewhere(&dat, &t.file_path) == Some(true) && device.path(&dat).is_file()
    };
    let mut rows: FxHashMap<String, usize> = FxHashMap::default();
    for t in &lib.tracks {
        *rows.entry(paths::file_key(&t.file_path)).or_default() += 1;
    }
    let (mut edits, mut left) = (Vec::new(), Vec::new());
    for t in lib.tracks.iter().filter(elsewhere) {
        if rows[&paths::file_key(&t.file_path)] > 1 {
            left.push(format!("{}: other rows share its file, so its analysis stays where it is", t.display_name()));
        } else if device.file_key(&paths::key(&t.file_path)).is_none() {
            left.push(format!("{}: its file isn't on the drive, so its analysis stays where it is", t.display_name()));
        } else {
            edits.push(Edit::SetPath {
                track: TrackSelector::paths([t.file_path.clone()]),
                path: t.file_path.clone(),
                file: None,
                shift_ms: 0,
            });
        }
    }
    if let (Some(_), Some(plus)) = (&dbs.pdb, &dbs.plus) {
        let moved: FxHashSet<String> =
            lib.tracks.iter().filter(elsewhere).map(|t| paths::file_key(&t.file_path)).collect();
        let rebuild = command_line::locallibrary(&[
            "convert",
            "--to",
            "onelibrary",
            "--replace",
            &device.root().to_string_lossy(),
        ]);
        for t in plus.tracks.iter().filter(elsewhere).filter(|t| !moved.contains(&paths::file_key(&t.file_path))) {
            left.push(format!(
                "{}: only OneLibrary names its analysis elsewhere; `{rebuild}` rebuilds OneLibrary from export.pdb",
                t.display_name()
            ));
        }
    }
    Ok((edits, left))
}
