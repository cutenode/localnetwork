### Fixed

- Writing hot cues to rekordbox's collection is no longer refused as "Cloud Library Sync is on"
  when it's off: rekordbox's agent 3.3.0 keeps a row in `cloudAgentRegistry` even without sync.
- A message too long for the status line gets rows of its own above it, so it no longer covers
  the deck's "mixes into" panel or the view above the strip.
