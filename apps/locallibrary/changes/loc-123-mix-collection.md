### Added

- **`mix --collection`.** A recording is matched against rekordbox's collection on this computer
  too, after the drives, or on its own with none mounted, so a set can name tracks you haven't
  exported yet. Their plays have the waveform, phrases, cover and cues rekordbox keeps.
  `mix.identify` and `mix.index` take `collection` for it, and its source in `sources` is
  `{"kind": "collection"}`. The TUI matches against the collection when it's open.
