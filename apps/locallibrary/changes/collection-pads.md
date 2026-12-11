### Added

- **Hot cues on rekordbox's collection from the pads.** In the player, setting or deleting a hot
  cue on a collection track (the pads, `del` then a pad, or "set a hot cue here") is a cue edit
  of `master.db`, as `cues set collection` is: written at once with rekordbox and its agent closed,
  over a backup, or kept in the store to write later while either runs. The open collection shows
  it on that track, even when another track plays by the time it's written. `u` takes it back. One
  refused (Cloud Library Sync on, say) is taken back off the deck, saying why.

### Changed

- **A write refused over Cloud Library Sync says whether sync is on or can't be told.** When
  rekordbox ran since its agent last did, the refusal used to say sync "looks to be on" and named
  the agent's log file; it now says it can't tell whether sync is off, and to open rekordbox, then
  quit it and its agent, and try again.
