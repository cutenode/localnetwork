### Changed

- **Prepare is a checklist.** Its rows are now steps in the order you'd run them the night before
  a set (drives, players, save, sync, pack, check, eject), then the ones that put a drive right
  (bring back a playlist, replay edits, fill the smart playlists, undo). Each says where it stands:
  how the drive stands against the vault and when it was last saved, whether its library's drives
  are identical, and how the last check went. Eject says whether a check passed. Under 100
  columns what a step does goes under it instead of being cut off.
- **One letter per job in `e`.** Prepare's `e` and the Drives view's `e` offer the same jobs in the
  same order, by the same letters: `a` pack, `s` save, `y` sync, `c` check, `e` eject, `b` bring
  back, `r` replay, `f` fill the smart playlists, `u` undo, `p` players. The letters that moved, old to
  new: sync `g` to `y`, pack `p` to `a`, eject `d` to `e`, replay `y` to `r`, check all `a` to
  `c`. So `e y` used to replay and now syncs, and `e a` used to check and now packs.
- **Eject in Prepare takes the library's drives.** Like the check, it ejects the open drive and its
  library's others plugged in, and it says ready only after a check of all of them found no
  problems with player models set. A write to one of them after the check (a sync, a pack, an edit)
  makes the check say "changed since the check" until it's run again.
- The smart playlists' rules, a smart playlist from the search, exporting a list and refreshing are
  no longer Prepare rows. They're in the palette (`:`), and `f5` still refreshes.
