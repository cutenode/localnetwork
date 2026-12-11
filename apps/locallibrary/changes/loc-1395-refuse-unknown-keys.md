### Changed

- A key locallibrary doesn't know is refused, naming it, in an edit, a track selector, track
  details, a cue or My Tag change and an analysis, whether it comes in a sidecar request, a
  drive's edit journal or a plugin's answer. So is one in a provider's metadata, the store's
  files and a drive's records under `.locallibrary/`, naming the file. A drive's `state.json`
  still reads a newer locallibrary's.

### Fixed

- `art.get` and `art.path` name a key they don't take in `fields.path`.
- A wrong `master.db` key offers a retry with the key only where the request takes one:
  `collection.key` for `cues.plan`. Choosing a library's lead clone, and a job's step, no longer
  offer `allow_low_confidence`, which only the `sync.*` requests take.
