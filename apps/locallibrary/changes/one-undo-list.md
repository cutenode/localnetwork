### Changed

- `undo --list [DRIVE]` lists every change kept, newest first, one line each with its id: each
  mounted drive's changes and art embedded in files on this computer (`--json`: `{changes: [{kind:
  "drive" | "art", id, ...}]}`). `undo ID` goes back to before that change on whichever drive holds
  it, and its plan names the later changes on that drive it takes back too: each file any of them
  touched (settings, cues, artwork, removed audio) is put back as it was before the change. Unless
  `--force`, it's refused when something else changed one of those files since, or an undo copy in
  between is gone (pruned or unreadable): forced, what the undo copies left hold goes back, with a
  warning. What a later change of locallibrary's wrote under a removed file's name (a new image, a
  track merged back) isn't something else's, for `undo` with no id too (but for a pack's or a
  collection export's, which aren't noted). It's always refused when a
  copy it needs is missing or damaged. `--drive DRIVE` says
  which drive, for one at a path locallibrary doesn't look at or with a copy plugged in that holds
  the change too. For an embed's id it puts those files back. `undo` with no id still takes back the
  last change. A vault or an embed that can't be read doesn't stop a drive's undo.
- `drive restore` only brings back a playlist or folder: `drive restore [EXPORT | DRIVE]
  --playlist P [--from ID]`, where `--from` takes a change's id (the drive as it was before it) or
  a snapshot's id prefix or label, in place of `--backup` and `--snapshot`. Putting a whole undo copy
  back is `undo ID`.
- `art unembed --from ID` picks an embed, in place of `--backup ID`.

### Removed

- `drive backups`, the sidecar's `drive.backups` and the plugin read of the same name: `undo
  --list` lists them.
- `art unembed --list`: `undo --list` lists embeds with the rest.
