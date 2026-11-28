### Fixed

- **Analysis follows a moved track.** `track relocate`, `track upgrade` and `pack --transcode` move a
  track's analysis to rekordbox's folder for its new file, where an XDJ-RX3 looks, so it keeps its
  waveform, beat grid and cues there. `check` and `doctor` name tracks an older version left with
  their analysis elsewhere, and `doctor --fix-analysis` moves it on the drive alone: no collection
  is needed, and the history players wrote stays. They also name tracks rekordbox exported
  without analysis, which no player shows a waveform for until rekordbox analyses them.
- **Commands `check` and `doctor` suggest run as written.** The fix for two databases that differ
  names the drive and both directions (`convert --to onelibrary --replace <drive>`, or
  `--to device-library`), and a drive's name is quoted so a shell gives it back as it is. The same
  quoting now goes for every other command a hint names with a drive in it: undo after an edit or
  an export, `refresh`, `pull`, `drive adopt`, `drive speed`, `provision` and `plays lists`.
