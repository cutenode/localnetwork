### Changed

- **Analysing from the palette runs on the track you mean.** "analyze the playing track: …" in
  the player analyses what's playing; in the library it's the selected track, or the marked ones
  ("analyze 3 marked tracks: …"), from the palette or a drive's `e` menu. Over the whole drive or collection, "analyze all unanalyzed tracks: …"
  does the tracks rekordbox hasn't analysed (no key or no BPM) and "reanalyze all tracks: …" does every one again, from the
  palette or a drive's `e` menu, the job saying which it's doing. Before, the palette always
  ran over every track, one at a time, which looked like it was picking songs at random.
- **What an analyzer works out shows in the Key and BPM columns** of a track that has none
  (after a `~`, as in `~8A`, as it isn't on the drive), and as the playing track's key, as soon as it's
  analysed.
- **The deck no longer names the analyzer** a track's grid and waveform came from
  ("grid and waveform from sound.tempo-key-loudness, not on the drive"): they're drawn as the
  drive's are, with a dim `~` beside them as in the Key and BPM columns.
