### Added

- Feature flags decide what's on before it has been checked for real: `atmospherePublishing` for
  publishing to an Atmosphere account and importing published settings,
  `atmosphereRecordingUploads` for `sets publish --to atmosphere:recording`, and `exportExtPdb`
  for writing `exportExt.pdb` in `collection export`. While publishing or uploads are off, their
  commands say they aren't available yet, and the player keeps your keys on this computer without
  an error; while `exportExtPdb` is off, an export leaves the file out and its plan says it
  removes the drive's old one.
  The kill switches `pauseExperimentalDiskCommands` (formatting, `drive fsck --repair` and
  `drive rename --label` on Linux and Windows) and `pauseLocallibraryBugReports` (`locallibrary
  bug` opens GitHub's form) let Local Network pause those without a new version.
- A plugin request whose account session ended, a refused refresh included, offers "Sign in again
  as NAME" for the account the plugin used.
