use std::path::PathBuf;

use super::*;

/// A write that came to `written` edits, with a warning, a backup and the counter it moved.
fn write(written: usize) -> CollectionWrite {
    CollectionWrite {
        written,
        tracks: written,
        count: Some((7, 8)),
        backup: Some(PathBuf::from("/store/collection/backups/master.db")),
        held: vec!["set hot cue A on 1 track(s) on x: changed in rekordbox since".into()],
        warnings: vec!["a track was gone".into()],
        ..Default::default()
    }
}

/// What a write or an undo of the collection came to is said however it came out: these are
/// what the CLI's own runs can't reach, a write rekordbox's collection takes (CI has no rekordbox
/// whose agent says Cloud Library Sync is off).
#[test]
fn what_a_write_came_to_is_said_however_it_came_out() {
    written(&write(2));
    let waiting = CollectionWrite { waiting: 1, why: Some("rekordbox is open".into()), ..Default::default() };
    written(&waiting);
    undone(&CollectionUndoReport { dropped: false, write: write(1) });
    undone(&CollectionUndoReport { dropped: true, write: CollectionWrite::default() });
}

/// What putting a backup of the collection back came to, which the CLI's own runs can't reach
/// either: the files put back, and the command that takes it back.
#[test]
fn what_a_restore_came_to_is_said() {
    restored(&CollectionRestoreReport { redo: "2026-12-16T133109.772Z".into(), files: vec![PathBuf::from("/a")] });
}
