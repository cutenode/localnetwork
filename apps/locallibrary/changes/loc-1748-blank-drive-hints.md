### Changed

- **A blank drive says it's blank.** `status`, `drive ls`, `drive info` and the terminal player's
  Drives view call a drive with no rekordbox export blank, with the `provision` command that puts
  your library on it, names filled in. It shows "no My Settings yet" instead of settings that
  differ, and `pull` on it fails with that command as a hint.
- **Status hints run as typed.** Each names its drive (`locallibrary pull CAMPFIRE`,
  `locallibrary export push "SANDISK USB"`).
- **A clone behind another plugged in says so.** `status` says `behind CAMPFIRE` and offers
  `locallibrary sync --export Campfire`, where it used to say up to date or behind the vault.
