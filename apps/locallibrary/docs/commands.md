# Commands

## First run

```bash
locallibrary setup
```

`setup` walks through the first run in a terminal. It finds the mounted rekordbox drives, asks
which are copies of your library (`setup DRIVE...` names them) and what to call the export (the
one they're in already, else "My export"), and marks each drive as a copy under its volume name
(a drive the vault knew before it was erased gets its identity back). It asks which one rekordbox
exports to (the primary) and what the others are for (backup, set or archive), and starts your
export: the primary is saved in the vault, then the other drives where they hold the same
export. Run again, it saves them in the export they're in rather than starting another, and
keeps their roles. Then, if you like, it imports the primary's My Settings into your profile, sets
the Device Name players show and your contact details on the drives (archive drives are kept as
they are), and remembers the player models you play on for `check` and `prep`. Last, it offers to
save drives into the vault as they're plugged in from then on, syncing the other copies plugged in
(`watch --install`, see
[Saving drives as they're plugged in](vault.md#saving-drives-as-theyre-plugged-in)). Each change
shows its plan and asks first. It ends with the commands you'll use most.

Without a terminal (or with `--json`) it asks nothing: pass `--yes` and `--export NAME`, and the
rest as flags (a drive is its mount path, volume name or name; `--name DRIVE=NAME` gives a drive
a name other than its volume's; `--watch` installs `watch`). It takes every mounted rekordbox
drive but those of another export in the vault (name the drives to choose), and won't move a
primary out of the export it's in:

```bash
locallibrary --yes setup --export Home --primary /Volumes/REKORDBOX --role SD=set \
  --player-name SD="SAM SD" --contact sam@example.com --players CDJ-3000,CDJ-2000NXS2
```

Until there's a vault, commands other than `setup`, the player and `rpc` start with a one-line tip
about `setup` on stderr (not with `--json` or `-q`). Commands that only read never make a vault:
they answer as if it were empty, and the ones about the vault itself (`vault info`, `vault verify`,
`export log`, `drive log`, `sets show`) say there's none.

## Commands

Your drives are copies of an export, and most commands take the export: give its name (`Home`), and
many need nothing when one export is plugged in. An export's name means its lead clone, the newest
of its drives plugged in (its primary when they're identical, or when which is newer can't be told).
A drive is a mount path, its name (its volume name unless you gave it another) or an id prefix, and
a drive's name wins over an export's; a bare word is a name, never a folder in the working directory,
which you give by its path (`./NAME`; a drive's name that's also a folder there is refused). Commands about one
particular drive take a drive, not an export: the `drive` commands (but `drive restore`), `export
push`'s target, `provision`, `settings show` and `settings set --drive`. Every command accepts
`--json` for machine-readable output (it never prompts; commands that change something need `--yes`
to apply changes), `--yes` to skip confirmations, `--overwrite-archive` to write to an archive or
retired drive (writes to them are refused otherwise), and `--vault DIR` (or `LOCALLIBRARY_VAULT`) to
choose the vault. `locallibrary --help` lists the commands by what they're for, with common tasks;
`locallibrary help COMMAND` (or `COMMAND --help`) says more about one, with examples.

Commands that read an export (`tracks`, `playlist ls`, `doctor`, `tags`, `art missing`, `edits
list`) read each export plugged in once, from its lead clone, when given none, and each rekordbox
drive of no export; those that read what each drive keeps for itself (`drive info`, `drive
space`, `settings show`, `plays lists`) read every mounted rekordbox drive. Each
comes under its name, and one on its own is printed as if it were named. `tracks --format tsv` or
`csv` puts them in one listing with an `drive` column, even when only one is mounted, as `--json`
keeps its shape too (see JSON). One that can't be read is left out with an line on stderr, and the
exit status is 5; when none can be, the first one's error is the command's. `export export`,
`export import`, `playlist export`, `plays export`, `drive restore`, `drive verify`, `drive recordings`, `mix`, `mix
export`, `sets export` and `doctor --fix-orphans` given no drive take the only mounted rekordbox
drive, or, when the mounted drives that belong to an export all belong to one, its lead clone
(`refresh` first looks for the drive rekordbox exported over recorded edits on). When that can't be
told, the error lists the mounted drives (name, mount path, role, export) and the exit status is 2
(with `--json`, the error's kind is `usage`). A name that matches no mounted drive gets the drives
that are mounted in its error, and, for an drive you own that isn't plugged in, when and where it was last seen. `sync`
with no drives syncs every export plugged in. `check`, `eject`, `pull` and `prep` with no drives
take the mounted drives of one export, and given an export's name (as `sync` is), its mounted
drives (archive and retired drives are left out unless named); `pull --export` names the export an
drive is pulled into, so it doesn't go with an export's name.

Every command that changes an export on a drive (but `watch`, which you opt into) shows its plan
first and asks, then makes exactly the change it showed: if the drive changed in between (rekordbox exported again, another command wrote to it), nothing is
written and it says to plan again. A change to an export (an edit to its playlists, tracks, My Tags,
cues or artwork, `clean`, `convert`, `merge` into it, `smart apply`, `edits replay`, `drive restore
--playlist`, `doctor --fix-orphans`, `undo`) is made on its lead clone, then copied onto its other
drives plugged in, all in one plan, which ends "then copied onto BACKUP and SD". A drive that's
newer than the lead, holds audio intact that the lead lost, diverged from it or back from a set is
left alone, with a warning (`sync` sorts it out), and archive and retired drives aren't written.
Naming one of the export's drives does the same from that drive. My Settings aren't part of the
export: `settings apply Home` writes each of its drives.

**Everyday**

| | |
| --- | --- |
| `locallibrary setup` | The first run: say which drives hold your library and what to call it, choose their roles, start it, import My Settings, set what players show, remember your player models and save drives as they're plugged in, see [First run](#first-run) |
| `locallibrary refresh [<export> \| <drive>] [--sync] [--skip STEP] [--then 'PLUGIN.OPERATION KEY=VALUE...']` | rekordbox just exported to a drive: its demo samples out, your recorded edits, rule-based playlists, player name and My Settings back, the plugins' operations `--then` names run, then saved in the vault (`--sync`: and copied onto its export's other drives), one plan, see [After rekordbox exports](editing.md#after-rekordbox-exports) |
| `locallibrary prep [<export> \| <drive>...] [--players MODEL,...] [--no-eject]` | The night before a set: save the drives in the vault, copy the newest export onto the others, check them for the players, eject them, one plan (the player's `g` in Prepare), see [The night before a set](sets.md#the-night-before-a-set) |
| `locallibrary status [--all]` | Each export with its drives, plugged in or not: whether those plugged in are identical and saved, where each stands against the export's latest snapshot (up to date / behind the vault or another clone / has new changes / back from a set / diverged / damaged: audio missing or cut short that the vault holds intact, which `drive verify --repair` puts back / blank), settings drift, roles, write protection, low space and copies; drives of no export last. `--all` adds the exports and drives with none plugged in, see [Your library's drives](drives.md#your-librarys-drives) |
| `locallibrary sync [<export> \| <a> <b> ...] [--allow-guess]` | Copy the newest drive over the others, all at once (refuses if any diverged or hold different exports, except a drive [back from a set](drives.md#back-from-a-set); `--allow-guess` goes with a low-confidence verdict on which is newer); a drive missing audio or holding it cut short, with nothing else changed, is copied onto, never from; with no drives, every export plugged in, each from its newest drive, with one question; it copies byte for byte, so for a drive in a form the players play use `pack --transcode` |
| `locallibrary sync --from <source> <target>` | Copy one drive onto another, overwriting the target's export whichever is newer |
| `locallibrary pull [<export> \| <drive>] [-m MSG] [--label L]` | Snapshot a drive into the vault (with an export, or no drive, every mounted drive of one export), see [The vault](vault.md) |
| `locallibrary check [<export> \| <drive>...] [--players MODEL,...] [--audio] [--verbose]` | Check the drives you're taking to a set, down to tracks a player won't load (`--audio`: and audio files cut short; tracks too loud or clipped, once `analyze` or `doctor --analyze` has measured them; what plugins' checks find); exit status 4 on problems, see [Before a set](sets.md#before-a-set) |
| `locallibrary eject [<export> \| <drive>...]` | Unmount drives and power them off (experimental on Linux and Windows), see [Setting up and handing over](drives.md#setting-up-and-handing-over) |
| `locallibrary undo [<export> \| <drive>] [--dry-run]` | Take back the last change locallibrary made to an export or drive (run again, the one before), after a plan of the files, playlists (in both databases), history lists and recorded edits that change; refused if the drive changed since, unless `--force` |
| `locallibrary undo --list [<drive>]` | Every change kept, newest first, each with its id: every mounted drive's, and art embedded in files on this computer. Marks the changes `undo ID` needs `--force` for, and the undo copies that redo an undo |
| `locallibrary undo <ID> [--drive DRIVE] [--dry-run]` | Go back to before that change (its id, or any part of it from the start that no other change shares): each file it or a later change touched is put back as it was, and the plan names the later changes. Refused when an undo copy made since is gone (pruned or unreadable), unless `--force`: what the undo copies left hold goes back, and what only the gone one held stays as it is. `--drive` says which drive, for one at a path locallibrary doesn't look at, or with a copy plugged in that holds the change too. Art embedded on this computer: its files put back, as `art unembed --from ID` does. It prints the `undo ID` that redoes it |
| `locallibrary` / `locallibrary tui [<export>]` | Interactive player, see [Player](player.md) |

**Drives**

| | |
| --- | --- |
| `locallibrary drive [<drive>]` | With no drive, the mounted drives (`drive ls`); with one, its details (`drive info`) |
| `locallibrary drive ls [--all] [--known [--retired]]` | Mounted rekordbox drives, under their export (`--all`: every volume, for picking a blank target; `--known`: every drive locallibrary has seen, mounted or not) |
| `locallibrary drive info [<drive>]` | Export summary, space, settings files, history, interrupted operations |
| `locallibrary drive adopt <drive> [--name N \| --as KNOWN]` | Give a drive a stable identity, under its volume name unless `--name` (`--as`: give back a known drive's identity) |
| `locallibrary drive rename\|forget\|role\|retire\|log\|recognise\|reidentify\|player\|contact\|groups` | The drives you own, see [Your library's drives](drives.md#your-librarys-drives) |
| `locallibrary drive disks` | External disks, their partition table and file system, and which players can read them |
| `locallibrary drive format <drive> [--fs fat32\|exfat\|hfs+] [--check-capacity]` | Erase a drive and format it for players (experimental on Linux and Windows, see [Platforms](install.md#platforms)), see [Formatting a drive](drives.md#formatting-a-drive) |
| `locallibrary drive verify [<drive>] [--from PLUGIN:DESTINATION] [--repair]` / `drive fsck <drive> [--repair]` | Re-read every file against a known-good copy (`--from`: also a plugin's copy of the vault) and rewrite damaged ones; the OS's file-system check (`fsck`: experimental on Linux and Windows), see [Health](drives.md#health) |
| `locallibrary drive space [<drive>]` / `drive tidy <drive>` / `drive recordings [<drive>]` | What's using a drive and when it fills; remove OS clutter; copy off set recordings, see [Space](drives.md#space) |
| `locallibrary drive speed <drive> [--measure]` | How fast a drive writes, which plans estimate their time from, see [Speed](drives.md#speed) |
| `locallibrary drive firmware <drive> [file.UPD] [--remove]` | Stage a player or mixer firmware update, see [Setting up and handing over](drives.md#setting-up-and-handing-over) |
| `locallibrary drive restore [<export> \| <drive>] --playlist P [--from ID] [--dry-run]` | Bring back one playlist or folder from a snapshot (its id prefix or label), or from the drive as it was before a change (its id in `undo --list`), see [Bringing back a playlist](editing.md#bringing-back-a-playlist) |
| `locallibrary provision <target>` | Set up a new drive in one step, see [Setting up and handing over](drives.md#setting-up-and-handing-over) |
| `locallibrary doctor [<export>] [--hash-audio] [--by-sound] [--audio] [--analyze] [--only SECTION,...]` | Health report: duplicates with a suggested keeper (`--by-sound`: also the same recording in another file or encoding), missing or cut-short files, orphaned files, tracks in no playlist, database drift, files over 4 GB, how players read the drive, what plugins' checks find (`--audio`: audio files cut short or that don't decode; `--analyze`: tempos and keys an analysis of the audio disagrees with, and tracks too loud, clipped or far from the library's level); `--fix-orphans` deletes orphans after an undo copy; `--fix-tempo` doubles or halves the beat grids of tempos that are half or double; `--fix-analysis` moves analysis to rekordbox's folder for its track's file |
| `locallibrary analysis bench [<export> \| <drive>] [--keys PATH] [--tempos DIR] [--audio DIR]` | Score rekordbox's stored keys and tempos, and the analyzers `doctor --analyze` runs for key and bpm (see [Roles](plugins.md#roles)), against the GiantSteps datasets (`--keys`, `--tempos` or both), see [Checking the analysis](drives.md#checking-the-analysis) |
| `locallibrary watch [--pull] [--sync-group] [--once] [--install \| --uninstall]` | Pull drives into the vault as they're plugged in, so their history lists outlive rekordbox's import, and sync the rest of their group; `--install` runs that whenever you log in (`--no-sync-group`: only pull), see [Saving drives as they're plugged in](vault.md#saving-drives-as-theyre-plugged-in) |

**Export and vault**

| | |
| --- | --- |
| `locallibrary tracks [<export>] [-s WORDS] [-p PLAYLIST] [-f FILTER] [--sort KEYS] [--columns C,...] [--format table\|tsv\|csv]` | List, search, filter and sort tracks (`-s`: words to find, as free text in the filter), see [Filters](editing.md#filters) and [Output](#output) |
| `locallibrary export [<export>]` | With no export, the exports in the vault (`export ls`); with one, its snapshots (`export log`) |
| `locallibrary export ls\|rename` | The exports in the vault, their latest snapshot and drives; rename one |
| `locallibrary export log [<export>] [-n N]` | Snapshot history, with labels and the snapshots saved beside the latest |
| `locallibrary export push <drive> [--snapshot ID]` | Write the latest (or any) snapshot onto a drive |
| `locallibrary export prune [--keep-last N] ...` | Remove old snapshots (as `vault prune`), see [Pruning old snapshots](vault.md#pruning-old-snapshots) |
| `locallibrary vault [info\|gc\|verify\|label\|unlabel\|prune]` | Vault size, garbage collection, integrity check, snapshot labels, removing old snapshots |
| `locallibrary vault index-limit [MIB\|default]` | The largest fingerprint index `mix` keeps for a drive (512 MiB unless set), see [Mixes](sets.md#mixes) |
| `locallibrary vault copy-on-write [on\|off]` | Whether `pull` makes copy-on-write copies of rekordbox's collection (off unless set), see [Off-site copies](vault.md#off-site-copies) |
| `locallibrary vault collection-covers [on\|off]` | Whether the player saves a file's cover in rekordbox's collection when it lists none (on unless turned off), see [Cover art](player.md) |
| `locallibrary vault serve` / `vault fetch <code>` | Copy snapshots between computers over the network: one serves its vault, the other fetches what it lacks, see [From another computer](vault.md#from-another-computer) |
| `locallibrary vault copy <dir>` / `vault copies` | Copy the vault somewhere else (a NAS, another disk, a cloud-synced folder), only what's new; where copies were made, see [Off-site copies](vault.md#off-site-copies) |
| `locallibrary vault browse <snapshot> [--to DIR] [--keep]` / `vault views` / `vault unbrowse [DIR]` | Open a past version of a drive as a folder of read-only links into the vault (macOS and Linux), see [Browsing a snapshot](vault.md#browsing-a-snapshot) |
| `locallibrary vault copy --to PLUGIN:DESTINATION [--dry-run]` / `vault restore --from PLUGIN:DESTINATION [--export L]... [--dry-run]` | Copy the vault to a plugin's vault destination, and bring back what a copy there has that this vault lacks (nothing here is replaced), see [Plugins](plugins.md) |
| `locallibrary diff <a> <b> [--playlist P]` | Playlist entries added, removed and moved between exports (an export's newest drive plugged in, else its latest snapshot), drives or `snapshot:<id>`s |
| `locallibrary diff <a> <b> --summary` | Which drive is newer, the evidence, and the differences (in both databases) |
| `locallibrary collection [info\|tracks\|playlists\|diff [<export>]]` | rekordbox's own collection on this computer (`master.db`), and what a drive lacks against it, see [rekordbox's collection](other-software.md#rekordboxs-collection) |
| `locallibrary cues set collection --track ID ...` / `collection staged\|apply\|drop ID\|undo\|repair\|restore [ID] [--dry-run]` | Edit the collection's cues, written once rekordbox and its agent have quit over a backup; list what waits, write it, drop one, take the latest back, rewrite its cue lists from the rows, put a write's backups back whole, see [Editing its cues](other-software.md#editing-its-cues) |
| `locallibrary collection export <drive or folder> [--playlist P]...` | Write the collection to a drive or folder as rekordbox's Export does, Cloud Export Sync tracks included, see [Exporting it without rekordbox](other-software.md#exporting-it-without-rekordbox) |
| `locallibrary collection export <drive or folder> --from PLUGIN:SOURCE --folder FOLDER...` | Build it from a plugin's library source instead, copying only audio files in the folders you give it, see [Library sources](plugins.md#library-sources) |
| `locallibrary library export [<export>] -o FILE` / `playlist export [<export>] PLAYLIST -o FILE` | The whole library, or a playlist or folder of it, as M3U8, CSV or text (`--split`: a file per playlist) |
| `locallibrary library export [<export>] --format traktor\|serato\|engine\|rekordbox -o PATH [--option KEY=VALUE]... [--dry-run]` | The export for other DJ software (the interop plugin's), written on this computer: a folder, or for `rekordbox` an XML file to import into rekordbox (`playlist export [<export>] PLAYLIST... --format rekordbox`: just those playlists or folders and their tracks), see [Other DJ software](other-software.md#other-dj-software) |
| `locallibrary library export [<export>] --format FORMAT -o PATH [--option KEY=VALUE]... [--dry-run] [--replace]` | A format a plugin adds; overwriting a file is asked about first unless `--replace`, see [Plugins](plugins.md) |
| `locallibrary library import FILE [<export>] [--format FORMAT] [--option KEY=VALUE]... [--dry-run]` | Read another program's file with a plugin's importer: keys, BPMs, cues and My Tags added to the tracks it finds where they have none, plays kept as histories, see [Plugins](plugins.md#import-formats) |
| `locallibrary help export` | Every `export` and `import` there is, each under its noun |
| `locallibrary analyze [<export> \| collection] [--plugin ID] [--analyzer NAME] [--track ID]... [--apply key,bpm\|grid,phrases,waveform [--overwrite] [--min-confidence N] [--dry-run]]` | Run plugins' analyzers on an export's tracks, or on rekordbox's collection on this computer (`collection`, where `--apply` writes keys and BPMs to `master.db` over an backup, with rekordbox closed), once each; `track` shows what they worked out as `PLUGIN.FIELD` (`sound.bpm`); `--apply` then writes the analyzer's keys and BPMs to the tracks, or its beat grids, phrases and waveforms into their analysis files, as an edit, see [Plugins](plugins.md) |

**Editing**

| | |
| --- | --- |
| `locallibrary playlist [<export>]` | An export's playlist tree (`playlist ls`) |
| `locallibrary playlist ...` | Create, rename, move, delete, fill, sort, order for mixing and import playlists, see [Editing playlists and tracks](editing.md#editing-playlists-and-tracks) |
| `locallibrary track ...` | Show a track's details and where it's filed (`track [<export>] --query ...`), rate, colour and edit tracks, delete them, replace duplicates, find missing files (`track relocate`, see [Missing files](editing.md#missing-files)), swap MP3s for lossless files of their recording (`track upgrade`, see [Upgrading to lossless](editing.md#upgrading-to-lossless)), find harmonic matches, find their tags online (`track fetch`, see [Providers](plugins.md#providers)); `track show` prints plugins' panels after a track's details (see [Panels](plugins.md#panels)) |
| `locallibrary tags ...` | My Tags: list, `add`/`untag` tracks, `rename`, `delete` a tag, see [My Tags](editing.md#my-tags) |
| `locallibrary cues ...` | Hot cues, memory cues and loops: list, set, rename, recolour, delete, copy, place from the grid and phrases (`auto`), see [Cues](editing.md#cues) |
| `locallibrary art [<export>] ...` | Tracks without artwork (`art missing`), and setting it, from a file or online (`art fetch`), see [Cover art](editing.md#cover-art) |
| `locallibrary edits [list\|replay\|clear] [<export>]` | The edits made to an export; make them again after rekordbox exports over them |
| `locallibrary smart ...` | Rule-based playlists kept in the vault and written to drives, see [Rule-based playlists](editing.md#rule-based-playlists) |
| `locallibrary merge <source> <target>` | Add the source's missing tracks and playlists to the target export (`--history`: and its history playlists) |
| `locallibrary pack <export> <drive> --playlist P` | A drive for a set holding only some playlists, with `--transcode` as copies its players play, see [Drives for a set](editing.md#drives-for-a-set) |
| `locallibrary convert [<export>] --to onelibrary\|device-library` | Build OneLibrary from `export.pdb` or the reverse; one the drive has gains what it lacks (`--replace` rebuilds it), see [Convert](editing.md#convert) |
| `locallibrary clean [<export>]` | Remove rekordbox's bundled demo tracks (which pile up with every export) with their files, analysis and playlist entries: the demos plugin's, see [Clean](editing.md#clean). `undo` brings back the tracks, not their files, which the next export does |
| `locallibrary settings [<drive>] ...` | The settings profile, or a drive's settings; `settings export [FILE]` and `settings import FILE` take what's set here (the player's preferences and plugins' own settings included) to another computer, see [Settings](settings.md) |

**Plays and players**

| | |
| --- | --- |
| `locallibrary plays [<drive>]` | The histories players recorded on a drive, with their ids and dates (`plays lists`), see [History and play counts](sets.md#history-and-play-counts) |
| `locallibrary plays lists [<drive> [LIST]] [--all] [--delete]` | Histories players recorded (`--all`: every one the vault kept); one history's tracks; `--delete` once archived |
| `locallibrary plays export [<drive>] <LIST> -o FILE` | Write a history as text, CSV or M3U8 |
| `locallibrary plays export [<drive>] <LIST> --format FORMAT -o PATH [--option KEY=VALUE]... [--dry-run]` | A history in a format a plugin adds for an export, see [Plugins](plugins.md#export-formats). `traktor`, `serato` and `engine` need `--option include_history=true` (it goes as a playlist); `rekordbox` takes none |
| `locallibrary plays import FILE.csv [--drive D] [--name N]` | Keep a log from Beat Link Trigger's Playlist Writer as a history, with the time each track played |
| `locallibrary plays stats [<export\|drive\|snapshot:ID>] [--since SNAPSHOT\|DATE]` | Most played, never played, and what was played since a snapshot or a date |
| `locallibrary sets [list] [--venue V] [--kind K] [--since D] [--until D]` | Your sets, newest first, see [Sets](sets.md#sets) |
| `locallibrary sets suggest [--dismiss SESSION]` | The sets your histories suggest, each with the command that declares it |
| `locallibrary sets new\|show\|edit\|delete ...` | Declare a set from histories or a recording, show it, change its details and tracklist, delete it (and its record and recording's on your Atmosphere account when they're published) |
| `locallibrary sets export <SET> [--format text\|mixcloud\|cue\|youtube\|1001\|chapters\|csv\|m3u8] [-o FILE]` | A set's tracklist for Mixcloud, a CUE sheet, YouTube chapters, 1001Tracklists, podcast apps' chapters, a spreadsheet, or a playlist file |
| `locallibrary sets export <SET> --format FORMAT -o PATH [--drive DRIVE] [--option KEY=VALUE]... [--dry-run] [--replace]` | A set in a format a plugin adds for sets, see [Plugins](plugins.md#export-formats) |
| `locallibrary sets played <QUERY>` / `sets playlist <SET> [<export>]` | When and where you played a track; a playlist of a set's tracks in an export |
| `locallibrary sets publish <SET>` | Publish a set on your Atmosphere account, see [Publishing](account.md#publishing) |
| `locallibrary sets publish <SET> --to PLUGIN:DESTINATION [--dry-run]` | Publish a set with its recording at a plugin's set destination: the plugin's dry run is shown and you're always asked; the link it answers becomes the set's, see [Plugins](plugins.md); `--to atmosphere:recording` uploads the recording to your own Atmosphere account, see [Sets](sets.md#sets) |
| `locallibrary sets share <SET> --performer SPACE_URI [--stop]` | Show a set to your managers before you publish it: a copy in your backstage, see [Personal space](account.md#personal-space) |
| `locallibrary mix <recording>... [--drive DRIVE] [--collection] [--html PATH] [--open]` | Which of your mounted drives' tracks a recorded set plays (or one drive's, with `--drive`, and your rekordbox collection's, with `--collection`), when, at what speed and in what key, as a tracklist and an interactive report, see [Mixes](sets.md#mixes) |
| `locallibrary mix export <recording>... -o PATH [--drive DRIVE] [--collection] [--replace]` | The report as data, for Local Network, see [Mixes](sets.md#mixes) |
| `locallibrary mix export <recording> --format FORMAT -o PATH [--drive DRIVE] [--collection] [--option KEY=VALUE]... [--dry-run]` | A mix's tracklist in a format a plugin adds for mixes (its report kept in the vault). `--dry-run` lists what would be written to `-o` and writes none of it: no report is saved and no vault made, though a vault there already keeps the fingerprints identifying makes. See [Plugins](plugins.md#export-formats) |
| `locallibrary profile [<export>...]` | What your sets, collection and settings say about how you play, and what a public profile would show, see [DJ profile](sets.md#dj-profile) |
| `locallibrary profile export [<export>...] [-o FILE] [--replace]` | What a public profile would show, as JSON: printed, or written to a file |
| `locallibrary players [show\|set\|clear\|models]` | The player models `check` uses when none are given, and what each model reads, see [Before a set](sets.md#before-a-set) |

**Other**

| | |
| --- | --- |
| `locallibrary account` | Your accounts: the DJ account, then those plugins use, with the plugins that have access to each, see [Accounts](plugins.md#accounts) |
| `locallibrary account [login\|logout\|status]` | Sign in with your Atmosphere account as the DJ account (the one you use for Bluesky and other AT Protocol apps), see [Atmosphere account](account.md) |
| `locallibrary account flags [--refresh]` | Which feature flags are on for you, see [Feature flags](account.md#feature-flags) |
| `locallibrary personal-space [on\|off [sets\|settings\|history\|playlists\|prep]...\|sync [--keep here\|personal-space]]` | Keep your sets, private settings, play history, playlists and tracks' cues in your personal space on your Atmosphere account, so they follow you to another computer, see [Personal space](account.md#personal-space) |
| `locallibrary account <TYPE> sign-in [--with PLUGIN] [--for PLUGIN] [--scope NAME]...` | Sign in to an account of a type (`google`) in the browser, or with the keys its service gives you (`archive`, read from stdin), through an account plugin, giving the plugin `--for` names access to it, see [Accounts](plugins.md#accounts) |
| `locallibrary account <TYPE>:<NAME> [status\|sign-out\|restore]` | One of those accounts, sign out of it (removing every plugin's access to it), or give plugins back the access they had before; `sign-in --restore` or `--reset` decides that as you sign in, see [Accounts](plugins.md#accounts) |
| `locallibrary account [<TYPE>:<NAME>] --restore-automatically on\|off` | Automatically Restore Access: signing in to the account, or to any without a setting of its own, gives plugins back their access without asking |
| `locallibrary plugin access <PLUGIN> [--give ACCOUNT [--scope S] \| --default ACCOUNT \| --take-away ACCOUNT]` | A plugin's access to your accounts: give it access to one, make one its default for its type, or take its access away, see [Accounts](plugins.md#accounts) |
| `locallibrary plugin [list\|info ID\|settings ID [KEY [VALUE \| --reset \| --secret]]\|roles [ROLE [PLUGIN.ANALYZER \| --reset]]\|checks [PLUGIN.CHECK [--on\|--off] [--blocking\|--no-blocking] [--reset]] [--timeout SECS]\|providers [--auto-pick SCORE \| --reset]]` | The plugins locallibrary has, what each may do and adds, their settings (`--secret` reads a secret one from stdin, kept in the keychain; `services.NAME on` turns a service on), which analyzer each role (a track's key, tempo, level, and the beat grid, phrases and waveform drawn and written) is read from, which of their checks run with `check` and `doctor` and which guards stop changes they find something about, and the providers `art fetch` and `track fetch` ask, with the score one's candidate is chosen for you at; the commands and operations they add are `locallibrary ID NAME` or where the plugin puts them (`--choose PARAM=VALUE` answers what one asks), see [Plugins](plugins.md#roles) |
| `locallibrary plugin install at://ACCOUNT/software.release.version/KEY` / `plugin remove ID` | Install a plugin locallibrary doesn't ship from its release's link, once you agree to what it asks for (nobody has reviewed it, and it runs as you), or remove one you installed (`LOCALLIBRARY_INSTALLED_PLUGINS` is the folder they're kept in), see [Installing one](plugins.md#installing-one) |
| `locallibrary --dev-plugin MANIFEST[:PROGRAM] ...` / `plugin try MANIFEST [PROGRAM] [-- PROGRAM ARGS...]` | Run a plugin locallibrary doesn't ship for this run only (`LOCALLIBRARY_DEV_PLUGINS`; an account plugin has no program), or try whether it would run: its manifest by a third party's rules and its handshake, exit status 4 when it wouldn't, see [Writing one](plugins.md#writing-one) |
| `locallibrary bug [--title T] [-m TEXT] [--no-browser]` | Report a bug, with this version and system filled in: posted from your Atmosphere account to userinput.app, or on GitHub's bug report form, see [Reporting a bug](account.md#reporting-a-bug) |
| `locallibrary completions SHELL [--static]` | Shell completion for bash, zsh, fish, elvish or PowerShell, see [Shell completion and man pages](install.md#shell-completion-and-man-pages) |
| `locallibrary man [-o DIR]` | Man pages for every command (not in `--help`) |
| `locallibrary rpc` | JSON-RPC server for GUIs (not in `--help`), see [Building a GUI](sidecar.md) |

`set` is a spelling of `sets`.

### Output

What a command reports (lists, plans, the problems a check finds, results) goes to stdout, so it
can be piped or redirected; progress bars, questions and errors go to stderr. With `--json`,
stdout holds only the JSON. Long listings (`tracks`, `playlist ls`, `doctor`, `diff`, `export
log`, `plays lists`, `plays stats`, `profile`...) go through a pager on macOS and Linux when stdout
is a terminal:
`$PAGER`, else `less` (with `LESS=FRX` unless `LESS` is set, so a listing that fits on the
screen is just printed); `--no-pager`, `PAGER=` or `PAGER=cat` turn it off. Output piped into
`head` stops quietly.

- `tracks` prints a header row; `--columns id,artist,title,bpm,key,rating,time,path...` picks
  the columns and `--format tsv` or `--format csv` writes every value whole for other programs
  (a header row, no count). Names are cut to fit by the columns the terminal shows them in,
  wide characters taking two.
- Lists capped at "... and N more" (`doctor`'s duplicates and files, `drive verify`'s damaged
  files, `diff`'s entries, `plays stats`'s never played) show everything with `--all`.
- `-q`/`--quiet` leaves out progress bars and tips (what to run next, how to undo); warnings and
  results still print.
- `--color auto|always|never`, given before the command (`NO_COLOR` turns colour off too), and
  `--ascii` for `v x * -> ...` instead of ✓ ✗ ★ →, which is the default when the locale
  (`LC_ALL`, `LC_CTYPE`, `LANG`) isn't UTF-8.
- Progress bars count in decimal units (GB, as plans do) and show the time left.

### Exit status

| | |
| --- | --- |
| 0 | Done, nothing to do, or a dry run |
| 1 | An error (`--json` prints `{"error": {"kind", "reason", "fields", "actions", "message"}, "outcome": "error"}`), or a `personal-space sync` left in conflict (`"outcome": "conflict"`) |
| 2 | Usage: an unknown command or option, a missing argument (no drive given where several could be meant, no tracks, no `--keep-*` to prune with), or a value that can't be read (a filter, a sort order, a `--dev-plugin`) |
| 3 | Not applied: the question was answered no, or there was no terminal to ask on and no `--yes` |
| 4 | Problems found: `doctor`, `check`, `prep`, `drive verify` (and `drive verify --repair` when files stay wrong), `drive fsck`, `vault verify`, `drive firmware` checks |
| 5 | Some failed: some of several drives (`sync`, `settings apply`, `smart apply`, `art auto`, a read of every export or drive mounted), recordings, embedded files, a vault copy's snapshots, the tracks `analyze` ran on (1 when every one failed), or a `provision`, `refresh`, `prep` or `pull` (of every drive) that stopped part way |
| 130 | Cancelled with Ctrl-C (`"outcome": "cancelled"`) |

### JSON

With `--json`, every command prints one JSON document on stdout, and every document (each line of
`watch --json` too) has `"schema": 2`, the version of these shapes (raised only by a change that
would break a script). An object has it as a key; a list is printed as `{"schema": 2, "result":
[...]}`. `locallibrary --json --version` prints `{"schema", "version", "commit", "protocol"}`, the
last being the sidecar's. A command
that writes prints the same envelope whatever it does:

```json
{ "schema": 2, "plan": { ... }, "report": { ... }, "applied": true, "outcome": "applied" }
```

`plan` is what it planned (the same object the sidecar's `*.plan` returns, with `clones` when it's
copied onto other drives of the export: each `{name, root}`, and `left_alone` saying why one isn't;
`untouched_clones` when it moves the drive to another export and copies onto none; `replaces` when
a sync, push or provision makes a drive a drive of another export, which `--yes` alone leaves
`not_confirmed` until `--erase NAME` gives the name;
`{"summary": [...]}` for a change made in one step, such as `drive role`; `null` for one that
doesn't ask, such as `pull` or a new file `library export` writes), and `report` what applying it did
(`null` when it wasn't applied; a list, one entry per drive, for `sync` with several drives and
`smart apply`). `outcome` is `applied`, `nothing_to_do`, `dry_run`, `declined`, `not_confirmed`,
`problems`, `partial` or `conflict`. A check (`doctor`, `check`, `drive verify` without `--repair`, `drive
fsck`, `vault verify`, `plugin check`) prints its report with `outcome` added, `nothing_to_do` when
it found nothing (`drive fsck` still says `applied`); `drive verify --repair` prints the
check as the plan and the repair as the report. Reads print what they read: an object (`status` is
always `{mounted, offline, duplicates, exports}`, `export log` is `{exports: {<name>:
[snapshots]}}`) or an list. The shape depends only on the command line: an read given an drive or
export prints what it read, and one given none prints an list, one `{"drive", "root", "result",
"error"}` for each export or drive mounted, even when only one is (an export under its name, with
its lead clone's `root`; each of `doctor`'s reports with its `outcome`); `error` is the error, as
below, for an drive that couldn't be read, and `null` otherwise. An error is `{"schema": 2, "error":
{"kind", "reason", "fields", "actions", "message"}, "outcome": "error"}` (`"cancelled"` after
Ctrl-C), with the sidecar's error kinds (`not_found`, `conflict`, `stale_plan`...; `usage`, with exit
status 2, for an command line that doesn't say enough, such as which drive or tracks, or that can't
be read, such as an filter, an sort order or an `--dev-plugin`; `invalid` for one asking for something
that can't be done) and the sidecar's `reason`, `fields` and `actions` (see [Building an GUI](sidecar.md)); without `--json`, the actions are printed as
`hint:` lines with the command to type.

Every instant is RFC 3339 in UTC to the millisecond (`2026-12-16T12:34:56.789Z`), in the sidecar's
answers too. A file's modification time (`mtime`, `mtime_before`) is the exception: whole unix
seconds. Dates (`date`, `release_date`) are `YYYY-MM-DD`.

`sync` and `export push` accept `--dry-run`, `--verify` (compare audio by content hash rather than
size + modification time), `--keep-extra` (don't delete audio and other files the source lacks;
database files it lacks still go, and the drive still compares as holding the source's export),
`--delete-first` (free space before copying when the target is nearly full; the drive holds no
export until the new databases are in) and `--eject` (eject
the drives afterwards). A sync or push that makes a drive a drive of another export keeps an undo
copy first, says which playlists the drive loses, and asks for the drive's name typed, as `drive
format` does. So does `provision` onto a drive of another export. `--yes` doesn't skip typing it.
In a script, `--erase NAME` gives it, for one such drive at a time.

### Typical workflows

**One export on several drives**

```bash
locallibrary pull -m "after Friday's export"   # keep history (optional but recommended)
locallibrary sync                              # the newest drive is copied onto the others
locallibrary status                            # the export and its drives at a glance
```

**A drive went missing / got corrupted**

```bash
locallibrary export log                       # pick a snapshot
locallibrary export push /Volumes/NEW -e Home --snapshot 3f9a2c
```

**Rekordbox exported to the wrong drive, and both changed**

```bash
locallibrary diff REKORDBOX BACKUP --summary   # "both changed since they were last in sync (2026-09-30 21:04)"
locallibrary merge BACKUP REKORDBOX --history  # keep both sets of new tracks
locallibrary sync Home                         # then make them identical again
```

The merge plan lists tracks both drives have whose details or My Tags differ: REKORDBOX's stay,
and the sync copies them to BACKUP. It also lists tracks only BACKUP's OneLibrary has, which merge
doesn't bring across. A merge that leaves some of BACKUP out (`--only`, `--playlists none`, history
lists without `--history`, those OneLibrary-only tracks) leaves the drives diverged, and so does
undoing it.

**A new drive**

```bash
locallibrary drive format /Volumes/NEW --label SPARE   # MBR + FAT32; type the name to confirm
locallibrary provision /Volumes/SPARE --like Home      # another copy of the export
```

**B2B: bring a friend's tracks into your library**

```bash
locallibrary merge "Friend's USB" Home --folder "Sam" --only "Sets/Saturday"
locallibrary undo Home                 # changed your mind
locallibrary playlist delete Home Sam --with-tracks   # after the set: the folder and the tracks only it used
```

**A drive for tonight**

```bash
locallibrary pack Home /Volumes/TONIGHT --playlist "Sets/2026/Friday" --playlist Classics --transcode
locallibrary check REKORDBOX /Volumes/TONIGHT --players CDJ-3000X,CDJ-2000NXS2
```
