### Added

- **Cue edits in rekordbox's collection.** `cues set`, `rename`, `colour`, `rm`, `auto` and `copy`
  take `collection` in place of a drive to edit the cues of rekordbox's collection on this
  computer (`master.db`). They're written only once rekordbox and its agent have both quit, over a
  backup kept in the vault (the latest 10 of each collection). Made while either runs, they wait in
  the vault, shown on the player's deck and counted in its status line, and are written together,
  in order, only when asked: `collection apply`, or from the player's palette, after showing every edit
  waiting. What's written is what the plan showed: a track whose cues rekordbox changed since is
  held back, never written over, and the rest is written. `collection staged` lists what waits and
  why a track is held, `collection drop` drops one edit, and `collection undo` (or `u` in the
  player) takes the latest back as a new change, leaving a track whose cue rows changed since. A
  copy places cues on the same beats of the target's own grid. Nothing is written while Cloud
  Library Sync is on, and the refusal says why, as soon as the edit is made (even while rekordbox
  runs). A cue the edit leaves as it is keeps its row, colour and loop length too.
- **`collection repair`** rewrites the cue lists rekordbox keeps for each track (`contentCue`) from
  its cue rows, showing what changes on each track, and can be undone. Lists rekordbox left stale
  are normal and harmless (it shows the rows); this is for tidying only. `--create-missing` gives a
  list to tracks with cues and none.
