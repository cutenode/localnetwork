# My Settings

`locallibrary settings schema` lists all 46 settings with their values. They fall into three groups:
player (quantize, sync, auto cue, jog mode, tempo range, hot cue auto load, beat jump, vinyl
speed adjust...), display (language, LCD/jog/pad brightness, time mode, waveform colour and
position, key format...), and mixer (channel and cross fader curves, headphones, talk over, MIDI,
beat FX quantize...).

```bash
locallibrary settings import                        # start from rekordbox's own My Settings on this computer
locallibrary settings import REKORDBOX              # ...or from a drive
locallibrary settings set quantize=off jog_mode=cdj crossfader_curve=constant-power
locallibrary settings set --drive SD language=japanese
locallibrary settings show SD                       # current values and drift from the profile
locallibrary settings apply                         # every mounted drive but archive and retired ones
locallibrary settings apply Home                    # each of the export's drives plugged in
locallibrary settings publish                       # put the profile on your Atmosphere account...
locallibrary settings import --from-handle dj.example.com   # ...and bring it back on another computer, or start from someone else's
locallibrary settings import --from-account         # the account this computer is signed in to
locallibrary settings unpublish                     # take it off the account again
```

`settings publish` writes the profile's base (not the per-drive overrides) to your
[Atmosphere account](account.md#publishing), where any computer can import it with `--from-handle`
without signing in (`--from-account` imports from the account that computer is signed in to).
Importing sets the values it brings and keeps the rest of the base, and the per-drive overrides;
with `--from-handle` or `--from-account`, `--replace` makes the published settings the whole base.
`settings unpublish` takes them off the account again.

`apply`, `import` and `publish` show what they'd change and ask first (`--dry-run` stops there).
`apply` backs each drive's settings files up before writing them, so `locallibrary undo` takes
them back. My Settings are each drive's own: library sync and edits never touch settings files,
so per-drive overrides survive a sync, and `settings apply` writes each drive.

The profile only enforces the keys it contains, so a partial profile leaves everything else
alone. `apply` patches individual bytes in the existing `*SETTING.DAT` files and recomputes their
checksums, so bytes this tool doesn't understand (including anything newer firmware adds) are
preserved. `settings show` lists such bytes: rekordbox 7.2 writes one more display setting
(`DEVSETTING.DAT` data byte 15) and five more mixer settings (`DJMMYSETTING.DAT` bytes 25-29)
than rekordbox 6. Profiles don't manage them until their meaning is known.

## Taking your settings to another computer

`settings export` writes everything set here to one JSON file: the settings profile (base and
per-drive overrides), the players `check` uses, your profile's preferences, the player's
preferences (theme, colours, icons, columns, sort, visualiser, shuffle, repeat, quantize, single play, auto cue, how keys and waveforms look, the end of track warning, cover art and whether it's in half blocks, the hint settings, the palette's recent commands),
the largest fingerprint index `mix` keeps (`vault index-limit`), whether `pull` makes copy-on-write copies of rekordbox's collection (`vault copy-on-write`), whether the player saves files' covers there (`vault collection-covers`), each plugin's own settings
(not a folder, a file or a secret, which belong to this computer, nor which of its services and
schedules are on, or the
[capabilities you agreed to on their own](plugins.md#capabilities-you-agree-to-on-their-own)), and
the keys you set in the player (its `keybinds.json`, see
[Your own keys](player.md#your-own-keys)). Plugins' secrets stay in the keychain, and where the player was (the drive, list and
queue, its panels and layout, the volume and output) stays on this computer. `settings import FILE` brings it back, here or on another
computer:

```bash
locallibrary settings export settings.json   # or with no file, print it
locallibrary settings import settings.json   # adds what's missing here
locallibrary settings import settings.json --replace
```

Importing adds the values this computer doesn't have and skips the ones it has already. Where a
value differs, the one here stays and the plan lists it; `--replace` takes the file's instead (for
a list, like the tracks your profile hides, the file's whole list). Lists otherwise get the names
they lack. A plugin's settings come in by the same rule as they went out, so its folders, files and
switches for services, schedules and capabilities here stay as they are. Of a plugin that
isn't installed here, only its switches and numbers come in, since text could name a folder. The player's keys
go action by action: an action's keys are one value. Close the player before
importing: it saves what it remembers when it quits.
[`settings-export.schema.json`](settings-export.schema.json) describes the file, and
[`keybinds.schema.json`](keybinds.schema.json) its `keybinds` section, which is `keybinds.json`
without `updatedAt`.
