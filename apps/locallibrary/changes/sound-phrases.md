### Added

- **Phrases for tracks rekordbox never analysed.** The sound plugin works out a track's phrases
  (intro, up, down, chorus and outro, or verses and a bridge) and their mood from its audio, on
  its own beat grid. The player draws them, marked `~` beside the strip and before the mood, for
  a track whose analysis files have no phrases; rekordbox's always win. They aren't written to
  tracks: `analyze --apply phrases` refuses, saying why, as they start within a bar of
  rekordbox's only about half the time. Analysing a track takes about 255 ms longer, and tracks
  are analysed again.
- An analyzer's manifest can say which of its beat grid, phrases and waveform are only shown
  (`shown_only`, each with a reason): locallibrary draws them but never writes them to a track.
