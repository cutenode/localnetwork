### Changed

- **Analysing in the player writes what it works out.** Starting an analysis asks once whether to
  write what the analyzer works out to the tracks: `y` writes its grid, phrases, waveform, key and
  BPM where a track has none, as one edit with no second question (`u` takes it back), `n` only
  analyzes. A grid written sets the track's BPM and can be moved with `g`, which on an analyzer's
  grid now offers to write it first. With rekordbox's collection open, the key and BPM are written
  into its `master.db`, confirmed first; grids aren't written there yet. The palette's entries for
  writing over what tracks have lead with it: "overwrite the grid, phrases and waveform of …" and
  "overwrite keys and BPMs on the tracks: …".
