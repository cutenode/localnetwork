### Added

- A personal space on your Atmosphere account (off until you turn it on): `personal-space on` keeps your sets, notes and all, your private settings, your play history, your playlists and your tracks' cues, loops, ratings and My Tags there, and `personal-space sync` brings each computer up to date with it. Your drives' My Settings overrides find the same drive on another computer, even under a new name. If your account's server doesn't support spaces yet, everything stays on this computer.
- `sets share <set> --project <at-uri>` shows a set to your project's managers before you publish
  it, as a copy in the project's backstage, and `--stop` takes it out.

### Changed

- `settings export` and `settings import` carry only a plugin's own settings: a folder or a file
  you gave it, its schedules and services, the capabilities you agreed to and its keys in the
  player stay on the computer they were set on, and importing leaves this computer's as they are.
  Of a plugin that isn't there, only switches and numbers come in.
