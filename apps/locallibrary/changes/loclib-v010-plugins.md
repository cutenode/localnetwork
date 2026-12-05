### Changed

- A plugin's manifest is `locallibrary-plugin.json`, plain JSON with a `$schema` for editors. A `locallibrary-plugin.toml` is refused, naming the file to write instead.
- Every capability, account and `net` limit in a manifest carries a `reason`, which `plugin list`, `plugin info`, `plugin check` and the `--dev-plugin` warning show.
- locallibrary's own plugin manifests are checked when it's built, and no longer as it runs. Commands that don't name a plugin's place on the command line read it without loading the plugins.
- A plugin locallibrary doesn't ship follows the same rules as one it does: it may have places of its own on the command line, use Local Network's token exchange (which signs in only the account types its server lists), write `computer.localnetwork.*` records through a plan you confirm, and ask for `library:delete-without-undo-copy`.
- `library:delete-without-undo-copy` and the new `collection:sign-in` are agreed to on their own, with a `capabilities.<name>` switch among the plugin's settings, and until then only what needs one fails. `plugin list`, `plugin info`, `plugin check` and the `--dev-plugin` warning show them apart from the rest. rekordbox-backup strips sign-in tokens from its collection backups unless you agree to `collection:sign-in`, and its `credentials` setting is gone. demos keeps an undo copy of the demo tracks' files until you agree to `library:delete-without-undo-copy`.
- Providers' candidates are suggestions: none is picked for you unless you set `plugin providers --auto-pick`, which no longer defaults to 0.9.
- `collection export --grant` is `--folder`, and `plugins.source.plan`'s `grants` is `folders`.
- `sets publish SET --upload` is `sets publish SET --to atmosphere:recording`: a new atmosphere plugin uploads the recording to your own account and writes its recording record, which you confirm. `--max-mib` is its `max_mib` setting. It waits on the `atmosphereRecordingUploads` flag. Plugins that write records may upload a file for one to link to (`atmosphere/upload_blob`). A plugin's records and uploads, the plans of a set destination of a plugin that writes records, and teal plays wait on `atmospherePublishing` as locallibrary's own records do. A set destination of such a plugin says your session doesn't allow publishing, or that publishing isn't open yet, before the plugin starts, not at its upload.
- The plugin protocol is at 0.3.0. Its versioning rule is written down: additions raise the patch, breaking changes the minor before 1.0, and a host refuses a plugin built for a newer minor.
- `plugin check` warns of each key a manifest has that locallibrary doesn't know (`unknown_keys` with `--json`): it's left out, so a slip like `capability` for `capabilities` no longer passes unseen. A plugin with such a key runs, where it failed saying it describes itself otherwise than its manifest.

### Added

- A manifest may name a feature flag: `flag` leaves the plugin out while it's off, `kill_switch` while it's on. The YouTube, Mixcloud and SoundCloud destinations and their account plugins wait on `youtubeDestination`, `mixcloudDestination` and `soundcloudDestination`, rekordbox-backup on `rekordboxBackup`, and `pauseMusicbrainzLookups` pauses the MusicBrainz and cover art plugins. An account plugin left out signs nobody in, and a schedule of a plugin left out can't be turned on. A running `watch`, sidecar or player asks again once the answer is an hour old, and `plugin check` runs a plugin whatever its flags say. `plugin list` says what the flags cache last knew, without asking.
- `exec:<program>` capabilities say which programs a plugin runs: youtube declares `exec:ffprobe` and `exec:ffmpeg`.
- A plugin's `net/fetch` may send a file below a folder you chose in one of its `directory` settings, however big, as well as one in its scratch folder. A `directory` setting has no default, so that folder is always one you chose.
- `events:collection` and the events `collection.changed`, `rekordbox.started` and `rekordbox.quit` in the protocol.
- Schedules: a plugin's command run every 1 to 24 hours by this computer's own scheduler (launchd, a systemd user timer or Task Scheduler) once you turn it on with `schedules.<name>` among its settings, so it runs with nothing open. rekordbox-backup's `schedule` service is now its `backup` schedule, and `every_days` defaults to 7.

### Fixed

- `watch --install`'s agent runs the version installed after `brew upgrade`, as schedules do: it starts Homebrew's `opt/locallibrary` link, not the version's own folder the upgrade removes, and on macOS it makes the copy drive writes run from again when that's out of date.
