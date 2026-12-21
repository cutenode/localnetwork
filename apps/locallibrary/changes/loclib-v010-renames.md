### Changed

- The store is the vault: the `vault` commands, `--vault DIR`, `LOCALLIBRARY_VAULT`, the
  settings export's `vault` section, RPC `vault.*` and the vault's own files. The old names are
  gone, with no aliases.
- What a drive holds is an export, and library means only your whole library: the `export`
  commands (`export ls`, `rename`, `log`, `push`, `prune`), `--export NAME` (`-e`), `<export>`,
  `profile --no-vault`, and RPC `export.list` and `export.rename`. Export fields replace library
  ones in plans, reports and the RPC contract.
- The RPC reads of what a drive or a snapshot holds are `drive.contents` and `snapshot.contents`
  (they were `drive.library` and `snapshot.library`): `.export` names only writes.
- What `undo` keeps is an undo copy, on the drive (`.locallibrary/undo-copies/`) or, for art
  embedded on this computer, in the vault. Messages, plans and the RPC say undo copy; backup
  means only a full copy you can restore elsewhere. The edit `delete_unbacked` is
  `delete_without_undo_copy`, and `unbacked` and the undo plan's `unbacked_audio` are
  `without_undo_copy` and `audio_without_undo_copy`.
- The player's crate is the queue, in every label and in the saved player state.
- Plugin protocol 0.3.0: `vault:read`, the destination kind `vault`, the reads `vault.info`,
  `vault.copies`, `vault.history` (its `export` param), `export.list`, `drive.contents` and
  `snapshot.contents`, the edit `delete_without_undo_copy`, and `<vault>` in paths. Manifests
  ask for `^0.3`.
- Signing in and publishing aren't labelled alpha any more.
