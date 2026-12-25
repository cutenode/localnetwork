# Drives

## Your library's drives

Each drive holds a copy of an export: it's a clone of it. `status` shows each export with its
drives under it, those not plugged in too, where each stands against the export's latest
snapshot, and the drives of no export last:

```text
Home  3 of 4 clones plugged in · not identical · changes not saved
  REKORDBOX  primary  up to date
  BACKUP     backup   up to date
  SD         set      back from a set: 2 new sessions (locallibrary pull SD)
  Spare      backup   not plugged in · up to date
No export
  LOOSE               not in the vault (locallibrary pull LOOSE)
  STICK               blank (locallibrary provision STICK --like REKORDBOX)
```

A clone behind another one plugged in says so (`behind REKORDBOX (locallibrary sync --export
Home)`). A blank drive, one with no rekordbox export, gives the `provision` command that makes it
a copy: `--like` the primary of the first export plugged in, or `--export` the vault's first
export when none of its drives is. `status` lists a blank drive once it has a `PIONEER` folder or
was adopted; `drive ls --all` lists every volume. `pull` on a blank drive fails with the same
command as its hint.

`status --all` adds the exports with none of their drives plugged in, and drives of no export
that aren't plugged in; `drive ls` groups the mounted drives the same way. A drive's name is its
volume name unless you gave it another (`setup --name`, `drive rename`), and it matters less than
the export's: most commands take the export's name and mean its lead clone (see
[Commands](commands.md#commands)).

- `drive rename <drive> <name> [--label]` (`--label` changes the volume label too; experimental on
  Linux and Windows, see [Platforms](install.md#platforms)), `drive forget <drive>`,
  `drive retire <drive> [--undo]`, `drive ls --known` (every registered drive).
- **Roles:** `drive role <drive> primary|backup|set|archive`. An export has one primary: a primary that joins an export which has one becomes a backup.
  Archive and retired drives are never written to (by a sync, an edit, a format or anything else)
  unless `--overwrite-archive` is given (`--force` also does for push); locallibrary still keeps
  its own notes in their `.locallibrary/` (the file index, what it last saw). `locallibrary sync`
  with no drives syncs each export's drives plugged in (`drive groups`); it, a change copied onto
  an export's other drives, `smart apply` and `settings apply` leave archive and retired drives
  out. With no vault, `drive groups` still groups the mounted drives by the export id each
  holds, unnamed and without roles (the vault keeps names and roles). A sync copies a drive byte
  for byte, so it never transcodes: for a drive in a form the players play, use `pack
  --transcode` (see [Drives for a set](editing.md#drives-for-a-set)).
- **Logbook:** `drive log <drive>`: data written by sync, push and repair, clean ejects, the last
  check of its files and of its file system, and problems found.
- **A drive that lost its identity** (erased elsewhere, or cleaned of `.locallibrary/`) is matched
  to the drive it was by its contents or its disk's serial number (on macOS, a USB disk's, from the
  IORegistry): `drive recognise <drive>`,
  then `drive adopt <drive> --as <name>` gives it back its id, name, export and history.
- **Copies:** copying a drive in Finder or with a cloning tool copies its identity file, so two
  drives claim one identity. `status` says so, and which is the original when the disk serial
  number recorded with the identity tells. `drive reidentify <path>` gives the copy its own, named
  `<name> (copy)` unless `--name`, after showing the plan and asking. It's refused when nothing
  shows the drive is a copy (no other drive mounted has its identity, and it's on the disk
  recorded with it) unless `--force`; a role stays with the original.

### Health

```bash
locallibrary drive verify REKORDBOX               # re-read every file and compare it with a known-good copy
locallibrary drive verify REKORDBOX --repair      # rewrite what's damaged or missing (from the vault, or --against another drive)
locallibrary drive fsck REKORDBOX [--repair]      # the operating system's own file-system check
locallibrary drive format disk4 --check-capacity  # catch a fake-capacity stick before using it
```

- `drive verify` reads every byte under `PIONEER/` and `Contents/`, bypassing the hash cache (which
  would vouch for a damaged file by its size and modification time), and compares each file with the
  best reference there is: a stored snapshot of exactly this state, the drive's own hash records
  when the file's size and modification time haven't changed, or an older snapshot holding the same
  version of the file. A file a player or rekordbox rewrote has a new modification time and counts
  as unverified, not damaged. So does a file only a scan (`check`, `status`) has read, since
  nothing says it was right then; `drive verify` takes what it reads as the reference next time. `exportLibrary.db` and its WAL are compared by the export they hold,
  as its bytes change with the drive's name and colour, or when a player checkpoints it, and any
  damage stops it decrypting. Unreadable files are reported too, with the tracks and playlists
  affected. `--repair` checks each file again, copies a good copy with every byte verified (keeping
  the modification time), and reads it back. A file that is still wrong after that means the flash
  itself is failing: replace the drive.
- `drive fsck` runs `diskutil verifyVolume`/`repairVolume` on macOS (no administrator rights; the
  drive is unmounted while it runs), `fsck.vfat`/`fsck.exfat` on Linux as root (the drive is
  unmounted with `udisksctl` first and mounted again afterwards; if it can't be unmounted, nothing
  runs), and `chkdsk` on Windows from an elevated prompt (`--repair` dismounts the drive while it
  runs). FAT's "dirty" flag isn't used: macOS clears the clean bit as soon as it mounts a volume,
  and repairs a dirty volume before mounting it. Only the macOS path has run; on Linux and Windows
  `fsck` is experimental (see [Platforms](install.md#platforms)).
- `--check-capacity` writes a 1 MiB pattern to about 256 regions across the disk, highest first,
  then reads them back from the device (f3probe's approach). A fake stick wraps writes past its
  real size onto what it already holds, so regions come back holding other regions' data, and the
  format stops. The first megabyte (partition table and boot sector) is wiped before the test
  writes anything, so a test that stops part way leaves a disk that no longer mounts and has to
  be formatted. It only runs as part of a format (it overwrites data), needs administrator rights
  on a real disk, and isn't available on Windows yet. On Linux it's experimental: it has only run
  on macOS disk images.
- `status` flags write-protected drives (players can't save history or cues to them) and drives
  with less than 200 MB free, and sync plans warn before leaving less.

### Space

```bash
locallibrary drive space REKORDBOX                  # what's using the drive, its growth, whether it fits on the others
locallibrary drive tidy REKORDBOX [--empty-trash]   # remove ._*, .DS_Store, Spotlight's index...
locallibrary drive recordings SD --copy-to ~/Music/Sets --tracklist latest [--delete]
```

- `drive space` sorts every file on the volume: audio, analysis, artwork, databases, settings,
  locallibrary's undo copies, recordings made on the player, OS clutter, trash, and audio outside
  the export (players list it when browsing folders, with no analysis). From the export's
  snapshots it fits a growth rate ("grows about 2.1 GB a month; full around March 2027"), and it
  checks whether the export still fits on the other drives of its export.
- `drive tidy` removes AppleDouble `._*` files (only real ones, by their magic number; other devices
  list them as broken tracks), `.DS_Store`, `Thumbs.db`, `.TemporaryItems`, `.Spotlight-V100`,
  `.fseventsd`, and the `.locallibrary-tmp-*` and part-written files a cut-off write left (up to a whole track each).
  `--empty-trash` also deletes what's in the Finder or Explorer trash, for good. `System Volume
  Information` and locallibrary's own folder are left alone. Every write already removes the
  `._*` files in `PIONEER/` and `Contents/`: macOS makes one beside each file a write creates on
  a FAT or exFAT drive.
- On macOS, a command that writes drives, run from a terminal, runs as a launchd job so macOS
  writes no `._*` files at all. macOS adds them because the installed `locallibrary` carries a
  `com.apple.provenance` attribute, which its writes pass to every file they make. The job runs a
  copy of `locallibrary` that launchd wrote, in
  `~/Library/Application Support/locallibrary-launchd/bin/`, which has no such attribute, so by
  design macOS doesn't attribute that copy's writes to the app that installed locallibrary. This
  relies on behaviour Apple doesn't document. The copy is made again whenever it isn't the
  installed binary's exact bytes. Output, prompts, the exit status and Ctrl-C work as before. When
  launchd or the copy fails, the command writes from the terminal itself and says so, and the
  write removes the `._*` files it made, as above. `LOCALLIBRARY_LAUNCHD_JOB=1` does that on
  purpose.
- `drive recordings` lists the WAV files MASTER REC writes on the XDJ-AZ (`ALPHATHETA REC`) and
  OPUS-QUAD (`PIONEER REC`), with their length. `--copy-to` copies them (verified), names them by
  when they started, writes a tracklist from a history list next to them (`--tracklist latest`, or
  a list's name), and with `--delete` frees the drive.

### Setting up and handing over

```bash
locallibrary provision /Volumes/NEW --like Home --role backup --player-name "BACKUP 2" --eject
locallibrary provision disk4 --format --check-capacity --name Spare   # erase and test it, then the latest snapshot
locallibrary eject                                                    # your library's drives; or: locallibrary sync --eject
locallibrary drive firmware REKORDBOX ~/Downloads/CDJ3000Xv150.UPD [--replace]  # afterwards: --remove
```

- `provision` is one plan: format, give it an identity (under its volume name, or `--name`), make it
  another copy of an export from `--like` (an export's name or a drive) or write the latest
  snapshot (of `--export`, else the one export plugged in, else the vault's only one), write
  the settings profile, set the role and player name, read everything back, eject.
  It stops at the first step that fails, and says which. Onto a drive of another export, it keeps
  an undo copy first, says which playlists the drive loses, and asks for the drive's name typed.
- `eject` unmounts a drive and powers it off (`diskutil eject`, `udisksctl`, Explorer's Eject),
  which takes the disk's other volumes too: it names them first. It's refused while a
  locallibrary operation is writing to the drive, and for a disk that also holds the vault or
  locallibrary itself. Only `diskutil` has run; on Linux and Windows it's experimental (see
  [Platforms](install.md#platforms)).
- `drive firmware` checks an update file's name against the model it's for (CDJ-3000X, CDJ-3000,
  XDJ-AZ, OPUS-QUAD, DJM-A9, DJM-V10) and the drive's partition scheme and file system against that
  model's rules (every model needs MBR; the DJM-A9 and DJM-V10 take FAT32 only; the CDJ-3000 and
  DJM-A9 want one update file on the drive; the CDJ-3000X takes exFAT too), then copies it to the
  drive's root. It never downloads firmware.

### What players show

```bash
locallibrary drive player BACKUP                                # the name and colour players show
locallibrary drive player BACKUP --name "BACKUP B" --color 6
locallibrary drive contact REKORDBOX "sam@example.com" --playlist
```

- Players show the Device Name set in rekordbox, not the volume label (a CDJ-3000 shows "NO
  DEVICE NAME" until one is set). rekordbox keeps it, with a background colour code, in
  OneLibrary's `property` table and in its own record of the device
  (`PIONEER/DeviceLibBackup/rbDevLibBaInfo_*.json`, never copied between drives). `drive player`
  sets OneLibrary's, which the newer players read; where players reading `export.pdb` find the
  name isn't documented. Sync, push and pack keep each drive's own name and colour (a run that
  was cut off leaves them for the one that finishes it), and OneLibrary's fingerprint leaves them
  out, so drives with different names still compare as identical. rekordbox's next export writes
  rekordbox's values again; `drive player` remembers its own on the drive (in `.locallibrary/`),
  and `locallibrary refresh` puts them back. Undoing `drive player` remembers the ones it puts
  back instead.
- `drive contact` writes `IF FOUND.txt` in the drive's root and, with `--playlist`, a top-level
  playlist named after the contact, the first thing a player shows. The playlist is a recorded
  edit, so `edits replay` puts it back after rekordbox's next export.

### Back from a set

Players write to the drive: a history list each time it goes in, memory cues, and on the CDJ-3000X
playlist edits and TAG LIST playlists. If the primary got a new export in the meantime, both
drives changed since they were last in sync, and a plain sync has to refuse. `sync` looks at what
each drive changed since the last state both held, which must be in the vault (pull before
sets). When one drive's changes are only things players do (new history lists, rewritten analysis
files of tracks that were already there, player state files, TAG LIST playlists), it saves that
drive as a snapshot, so its history lists and cues stay in the vault, copies the newer export
over it, and saves the result as the newest snapshot. Any other change still counts, and the sync
refuses as before. On a drive with both databases it looks at both, since a CDJ-3000X writes
only to OneLibrary: its playlist edits count as changes of the drive's own.

### Speed

```bash
locallibrary drive speed REKORDBOX             # how fast it writes, as last measured
locallibrary drive speed REKORDBOX --measure   # measure it now
```

A plan that writes more than 64 MB or 256 files to an external drive says how long it'll take:

```text
about 7 min, mostly making files (drive writes ~151 MB/s, 12 ms a file)
```

- **The sum:** bytes over the drive's sustained rate, plus files times what a file costs to make,
  plus folders times what a folder costs. The port isn't in it: on the drives we've timed it was
  never the limit, and most of an export went on making files.
- **Measuring:** the first big write to a drive, and one after the result goes stale, times it for
  about 20 seconds before showing the plan: up to 2 GB of scratch data (never more than the write
  itself, or half the free space), then small files and folders. It's all in `.locallibrary/` and
  removed after, and a test cut off leaves it for the next one to remove. The plan says it ran a
  test. The result stays on the drive in `.locallibrary/speed.json`, unless the drive had no
  `.locallibrary/` and you say no, which leaves it as it was (so the next plan tests it again). A
  dry run, and `--json` without `--yes`, write nothing: they say what's known, or that the drive
  hasn't been measured.
- **Going stale:** a result counts as stale after 90 days, once the drive's capacity has been
  written since (flash slows with wear: a card fell from 47 to 16 MB/s over 320 GB of rewrites), or
  on a port of another speed. A write of a gigabyte or more from this computer corrects the rate
  afterwards.
- **"At least":** many sticks take the first gigabytes in a fast mode and then drop. A rate that
  fell during the test is the rate past it. One that stayed flat only vouches for what the test
  wrote, so a longer write gets "at least" until a real write has shown more.
- **The port:** when the rate comes near what the port can carry (USB 2.0 tops out around 42 MB/s),
  the plan says a faster port may help. macOS and Linux tell the link speed; Windows doesn't, so it
  has no such hint.

What it can't see: reading a slow source when packing or syncing from another drive, downloads and
transcoding (the plan says when there are any), and the clones a write is copied onto afterwards.
Every file is charged the same, though a file costs a little more to make in a very full folder.

## Formatting a drive

```bash
locallibrary drive disks                          # what's connected, and how players will get on with it
locallibrary drive format BACKUP --dry-run        # the plan: what gets erased, what gets created
locallibrary drive format BACKUP                  # ...then type the drive's name to confirm
locallibrary drive format disk4 --fs exfat        # a disk with no mounted volume: disk4 / /dev/sdb / PhysicalDrive2
locallibrary drive format disk4 --yes --erase disk4       # in a script: the name is given, not typed
```

A drive to format is named by its path (`./NAME` for a folder here), the disk's identifier, or
the name of a drive locallibrary adopted; never by a volume label, which an unrelated disk could
carry while the drive you meant isn't plugged in. The confirmation asks for that adopted name, or
the disk's identifier when the disk holds no adopted drive (on Linux, which doesn't mount the new
volume, always the disk's identifier). `--yes` doesn't skip typing it (for
`drive format`, `provision --format`, and a `sync`, `export push` or `provision` that makes a
drive a drive of another export): without a terminal, `--erase NAME` gives it, and a name
that doesn't match erases nothing.

The whole disk is repartitioned: one MBR partition from 1 MiB to the end, holding FAT32 with the
cluster size Windows and macOS would choose (32 KB above 32 GB). That's what AlphaTheta's own
documentation points to (checked October 2026 against the operating manuals, the AlphaTheta
Help Center and the rekordbox 7 manual), and how AlphaTheta's SanDisk DJ drives ship:

| | FAT32 (default) | exFAT (`--fs exfat`) | HFS+ (`--fs hfs+`) |
| --- | --- | --- | --- |
| CDJ / XDJ / OPUS / OMNIS | every model | CDJ-3000 (firmware 1.20+), CDJ-3000X, CDJ-1500X, OPUS-QUAD, OMNIS-DUO, XDJ-AZ, XDJ-AN, XDJ-XZ (1.23+), XDJ-RX3 (1.11+) | every model |
| Not readable on | | CDJ-2000NXS2 and earlier, CDJ-900NXS, XDJ-1000MK2, XDJ-700, XDJ-RX2, XDJ-RR | |
| DJM-V10 / DJM-A9 (settings, firmware) | yes | no | no |
| Player firmware updates | yes | CDJ-3000X only | no |
| rekordbox can export to it from | Windows and Mac | Windows and Mac (rekordbox 6.6.2+) | Mac only |
| Largest file | 4 GB | no limit | no limit |

- **MBR, not GPT.** The Help Center pages for the CDJ-3000, CDJ-3000X, CDJ-2000NXS2, XDJ-XZ,
  XDJ-RX3, XDJ-AZ, OPUS-QUAD and OMNIS-DUO all say the GUID partition map isn't supported (macOS
  Disk Utility uses it by default). Players read the first partition, unless another holds a
  rekordbox library (the NXS2, NXS, XDJ-XZ, OPUS-QUAD and OMNIS-DUO manuals give that one priority).
  The drive gets exactly one, so there's no doubt which. MBR tops out at 2 TiB, so larger drives are
  refused.
- **Cluster size** has no official guidance and no measured effect on loading or browsing. It
  decides how much space small files take: rekordbox writes three analysis files per track, so
  exFAT's default 128 KB clusters use about 0.5 MB per track where `--cluster-size 32K` uses
  about 0.1 MB. locallibrary never makes FAT32 clusters larger than 32 KB: many FAT
  implementations can't handle larger ones.
- **HFS+** is created non-journaled and case-insensitive (case-sensitive HFS+ may not be
  recognised). Users report players mounting it more slowly than FAT32.
- **Players show the Device Name set in rekordbox**, not the volume label.

How each OS does it (only macOS's has run; Linux and Windows are experimental, see
[Platforms](install.md#platforms)):

- **macOS**: `diskutil eraseDisk ... MBR` (no administrator rights needed). A non-default
  `--cluster-size` re-creates the file system with `newfs_msdos`/`newfs_exfat`, which needs `sudo`.
- **Linux** (never run): `sfdisk` and `mkfs.vfat` (dosfstools), `mkfs.exfat` (exfatprogs) or
  `mkfs.hfsplus` (hfsprogs), as root. The new volume isn't mounted: reconnect the drive.
- **Windows** (never run, nor compiled): the Storage cmdlets (`Clear-Disk`, `Initialize-Disk
  -PartitionStyle MBR`, `New-Partition`, `Format-Volume`) from an elevated terminal. Windows won't
  create FAT32 above 32 GB, so locallibrary writes the FAT32 structures itself (the writer is
  checked in tests against an independent FAT implementation, the `fatfs` crate). HFS+ isn't
  available.

Only external or removable, physical, writable disks can be formatted; the system disk, the disk
holding the vault (the one `--vault` names, even when it can't be opened) and the one holding
locallibrary itself are refused, and so is an archive or retired drive unless `--overwrite-archive`
is given. Under `sudo`, the default vault is root's on most systems, so `format` and `provision` ask
for `--vault` unless the default one is yours. The plan lists every volume that will be erased, the
drive and role it was, and whether a rekordbox library on it is safely in the vault (`locallibrary
pull` it first if not). Just before erasing, the disk is looked up again and must still be the one
planned. On macOS and Windows, a drive locallibrary knew keeps its name and id, so `locallibrary
sync REKORDBOX BACKUP` works right after.

## Doctor

`locallibrary doctor` (or `doctor Home`) reports problems in an export and changes nothing
(`--hash-audio` keeps the hashes it makes in a named drive's `.locallibrary/` file index):
duplicates (several rows for one file, Sync Manager's `Name-1.mp3` copies, the same
artist/title/length, with `--hash-audio` identical audio, and with `--by-sound` the same recording
in another file or encoding) with a suggested keeper and what decided it, missing or cut-short
audio, missing analysis and artwork, orphaned files, tracks in no playlist, drift between the two
databases, files of 4 GB or more, and how players read the drive. `track dedupe` replaces the
duplicates and `track relocate` finds missing audio (see [Editing](editing.md#missing-files));
`--fix-orphans` deletes audio under `Contents/`, analysis under `PIONEER/USBANLZ/`
and images under `PIONEER/Artwork/` that no track in either database uses, after backing them up.
Analysis outside rekordbox's folder for its track's file (one an older version moved) is listed
too: an XDJ-RX3 looks only there, so it shows that track with no waveform, beat grid or cues.
`--fix-analysis` moves it there and points both databases at it, changing nothing else, so it
works on a drive exported from a collection on another computer and keeps the history players
wrote. `track relocate`, `track upgrade` and `pack --transcode` move a track's analysis with its file.
A track exported without analysis is listed as not analysed (not a problem by itself): no player
shows its waveform until rekordbox analyses it and it's exported again, and `pull` first keeps the
drive's history, which an export replaces.
Files other than audio under `Contents/` are never touched. `--audio` adds audio files that don't
open, are cut short or don't decode at the end (see [Before a set](sets.md#before-a-set)). `--only
duplicates,unfiled` runs just those sections, `--all` lists every group and file instead of the
first few, and `--fix-orphans --dry-run` shows what it would delete.

`--by-sound` fingerprints every track's audio the first time (the vault keeps the prints, as
`mix` does, so later runs decode only new files) and compares tracks whose lengths are within 2
seconds: two are one recording when their fingerprints line up at one offset over at least 80% of
each. A FLAC, an MP3 made from it and a 48 kHz copy all do; an extended mix and its radio edit share
most of their audio but not their length, so they never count as copies, and nor does an edit with
a stretch cut out, which lines up only in part.

`--analyze` (or `--only analysis`) runs the sound plugin (or the analyzer chosen for each role,
see [Roles](plugins.md#roles)) on every track the first time (the vault keeps the results, so
later runs decode only new files and those that failed), which estimates its tempo and key with
[stratum-dsp](https://github.com/HLLMR/stratum-dsp) and its loudness (EBU R 128), then lists:

- stored tempos the estimate doesn't agree with (within 4%): half, double, 2/3 or 3/2 of it, or
  different, and which of the two the library's other tempos make likelier. `--fix-tempo` fixes
  those that are half or double (see below);
- stored keys the estimate doesn't agree with: a fifth away, the relative or parallel key, or
  unrelated;
- tracks whose true peak is over 0 dBTP, that have runs of three or more samples at full scale, or
  whose integrated loudness is more than 6 LU from the library's median.

Treat the estimates as a second opinion: on the GiantSteps datasets rekordbox gets about 72% of
keys right and about 75% of tempos within 4%, and stratum-dsp's own figures are similar. Where
they disagree, listen. Ordering a set (`playlist order`) uses what was analysed already: a key the
analysis heard a fifth away, or as its relative or parallel, counts as less sure (and one it heard
as unrelated, least sure), so a clash it causes weighs less. None of this counts as a problem for
doctor's exit status.

`--fix-tempo` runs the same analysis, then doubles the beat grid of each track whose stored tempo
is half what it heard (a beat halfway between each two) and halves it where it's double (every
other beat, from a downbeat), setting the BPM from the new grid. It's an edit like any other: the
plan lists it (`--dry-run` stops there), the drive keeps an undo copy first and `locallibrary undo`
takes it back. It leaves out tracks the library's other tempos favour the stored tempo for, tracks
with no grid, and grids at another tempo than the stored one. Only the `.DAT`'s grid (`PQTZ`) is
rescaled: the `.EXT`'s extended grid (`PQT2`) isn't decoded, so the edit takes it out, as any new
grid does, and the plan says so.

### Checking the analysis

```bash
locallibrary analysis bench GIANTSTEPS --keys giantsteps-key-dataset/annotations/key \
  --tempos giantsteps-tempo-dataset/annotations_v2/tempo
locallibrary analysis bench --keys giantsteps-mtg-key-dataset/annotations/annotations.txt --audio audio/
```

`analysis bench` scores rekordbox's stored keys and tempos on a drive, and the analyzers doctor runs
for key and bpm (the sound plugin's unless another is chosen, see [Roles](plugins.md#roles)), each
under its own name (`sound.tempo-key-loudness`), on the same audio (or the files in `--audio`),
analysed afresh every run and kept nowhere, against the annotations
of the [GiantSteps Key](https://github.com/GiantSteps/giantsteps-key-dataset),
[GiantSteps MTG Key](https://github.com/GiantSteps/giantsteps-mtg-key-dataset) (its tracks with one
key at confidence 2) and [GiantSteps Tempo](https://github.com/GiantSteps/giantsteps-tempo-dataset)
datasets (`annotations_v2` holds the revised tempos). Clone them and run their download scripts
for the audio; to score rekordbox, import the audio into rekordbox and export it to a drive. Tracks
match annotations by file name up to the first dot (`1004923.LOFI.mp3` and `1004923.LOFI.key`).
Keys get MIREX's weighted score (1 for the right key, 0.5 a fifth away, 0.3 the relative key, 0.2
the parallel one) and the share of each mistake; tempos get Accuracy1 (within 4%) and Accuracy2
(also double, half, triple or a third), and the share of each octave mistake. Fifths count in
either direction, as MIREX has scored them since 2017; weighted scores published before then,
such as the 2015 GiantSteps paper's, counted only a fifth above, so don't compare them directly.
The files in `--audio` are on no drive, so an analyzer gets each with no export to read: one that
reads the export as it analyses fails on them, and the file is listed with the error.
