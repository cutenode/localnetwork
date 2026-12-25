# How it works

```text
rekordbox ──Export──▶ USB A ──locallibrary sync──▶ USB B, USB C ...
                        │
                    locallibrary pull              locallibrary export push ──▶ any drive, any snapshot
                        ▼
                 vault (history, deduplicated)
```

## The code

```text
crates/loclib-progress/     progress events and cooperative cancellation, shared by every long-running operation
crates/loclib-model/        the library model (tracks, playlists, the differences between exports and
                            between their playlists, entry by entry), Camelot keys, harmonic matches, mix
                            costs and the set planner, a track's decoded analysis, path keys
crates/loclib-equipment/    what each player, all-in-one system and mixer reads (databases, file systems, audio
                            formats, sample rates, bit depths), with the manual each value comes from;
                            equipment.json is the table for other languages
crates/loclib-capacity/     the fake-capacity probe (f3probe's idea): distinct patterns written across a whole
                            disk, highest first, read back from the device, and how much really keeps data
crates/loclib-drive-speed/  how long a write to a drive will take: a short timed test of its rate and its
                            file and folder costs, kept on the drive, the sum from them, and real writes
                            correcting the rate (core's api/drive_speed.rs reaches drives for it and words it)
crates/loclib-format/       finding disks and formatting them: what diskutil, lsblk and PowerShell say about
                            each disk, their erase and mkfs commands, and FAT32 written directly at any size
                            up to 2 TiB with a chosen cluster size (Windows' own tools stop at 32 GB)
crates/loclib-disk/         checking and repairing a drive's file system (diskutil, fsck with udisks, chkdsk)
                            and ejecting it, with the system's own tools
crates/loclib-mysettings/   My Settings files (MYSETTING.DAT and the rest): every setting's schema, decoding
                            and byte-level patching
crates/loclib-sqlcipher/    SQLCipher 4 page encryption and SQLite WAL replay, in memory and pure Rust: how
                            exportLibrary.db and master.db are decrypted and written
crates/loclib-rekordbox-db/ rekordbox's SQLite databases: OneLibrary (exportLibrary.db), its passphrase and the
                            keys derived from it, kept between runs, read, edited and re-encrypted through a
                            working copy; and the collection (master.db), decrypted from a copy and read, with
                            its intelligent playlists' rules and (the `files` feature) what an undo copy of it reads
crates/loclib-anlz/         rekordbox's analysis files (ANLZ0000.DAT, .EXT, .2EX): path rewriting, beat grid,
                            cues (read and write), waveforms, phrases, decoded into loclib-model's analysis
                            types; the writers keep every section they don't change byte for byte
crates/loclib-tracklist/    reading outside tracklists (M3U, CSV, rekordbox text and XML, plain text) and
                            matching them to a library: by path, ISRC, artist and title, then fuzzily;
                            and rekordbox XML collections with their tags, keys, beat grids and cues
crates/loclib-audio/        decoding through symphonia without trusting a file's headers (an MP4's sample
                            tables checked first, a decoder's panic caught), and resampling as it streams
crates/loclib-testkit/      test helpers the crates share (synthetic audio and audio files), never published
crates/loclib-mixid/        which known tracks a recorded mix plays: landmark
                            fingerprints, the hash index and its print format, the matcher, and how
                            two tracks line up, refined to a fraction of a sample from their audio
                            (doctor's duplicates by sound, cues carried or moved by the offset)
crates/loclib-aup/          Audacity projects (.aup3, .aup4) read from their SQLite tables and binary XML: tags,
                            labels, and the audible clips mixed to mono (trims, clip speed, gain, mute/solo)
crates/loclib-transcode/    which copy of a file a set of players needs, and making it: AIFF, WAV or
                            FLAC, resampled with the timing kept to the sample, dithered, with tags
crates/loclib-analysis/     a second opinion on a track's tempo and key (stratum-dsp), its loudness, peaks and
                            clipping (ebur128), its three-band waveform, half/double tempo checks, and
                            scoring analyzers against the GiantSteps annotations
crates/loclib-interop/      a library for other DJ software: Traktor's collection.nml, Serato's crates and cue
                            tags, an Engine DJ library (engine.sql), rekordbox XML; and Traktor's
                            collection.nml read back
crates/loclib-waveform/     the player's ratatui widgets: overview and detail waveforms, cue lane, phrase strip,
                            spectrum, scope and cover art, in the colors of a palette the caller passes; and
                            (the `analyzer` feature) the FFT and smoothing that feed the spectrum and scope
crates/loclib-memcmp/       a memcmp and bcmp whose instruction count depends only on the bytes compared, for
                            the frame test's instruction budgets (Linux only)
crates/loclib-plugin/       the plugin protocol (JSON-RPC over stdio, one message a line), the plugin manifest
                            and its checks, a peer over a pair of pipes and the Rust plugin SDK; the sidecar
                            reads lines and reports errors with it
plugins/accounts/           the account plugins: a manifest each and no crate, which locallibrary signs in from
                            and never starts
  archive-account/          the `archive` account type, signed in to with the account's S3 keys; its scope
                            `upload`
  discogs-account/          the `discogs` account type, signed in to with a personal access token; its scope
                            `database`
  google-account/           the `google` account type, signed in to through Local Network's token exchange;
                            its scope `youtube-upload`
  mixcloud-account/         the `mixcloud` account type, through the token exchange; its scope `upload`
  plyr-account/             the `plyr` account type, signed in to with a developer token; its scope `upload`
  soundcloud-account/       the `soundcloud` account type, through the token exchange; its scopes `upload`
                            and `read`
plugins/archive/            the archive plugin: the `item` set destination, a set's recording uploaded to the
                            Internet Archive in one PUT as an item, its tracklist the description, its page the link
plugins/atmosphere/         the atmosphere plugin: the `recording` set destination, a set's recording uploaded
                            to your own Atmosphere account as the record the set's record points at
plugins/coverart/           the coverart plugin: front covers and track details for tracks lacking them (or
                            all, asked to), each album looked up on MusicBrainz and its cover fetched from
                            the Cover Art Archive, offered as candidates locallibrary plans the edits of
plugins/demos/              the demos plugin: rekordbox's demo tracks on a drive, found by its check and
                            removed by `clean` as one `delete_without_undo_copy` edit
plugins/discogs/            the discogs plugin: front covers and track details for tracks lacking them (or all,
                            asked to), each album searched on Discogs with the user's Discogs account,
                            offered as candidates locallibrary plans the edits of
plugins/interop/            the interop plugin: exporters for Traktor, Serato, Engine DJ and rekordbox XML,
                            writing a drive's export with loclib-interop on this computer, and an importer
                            and a library source reading Traktor's collection.nml back
plugins/mixcloud/           the mixcloud plugin: the `show` set destination, a set's recording uploaded to
                            Mixcloud in one form, its tracklist the show's sections
plugins/musicbrainz/        the musicbrainz plugin: the `ids` analyzer, a track's MusicBrainz recording, release
                            and artist IDs, looked up by its ISRC and kept where they fit the track
plugins/plyr/               the plyr plugin: the `track` set destination, a set's recording uploaded to plyr.fm
                            in parts as a track, its tracklist the description, the track's page its link
plugins/rekordbox-backup/   the rekordbox-backup plugin: backups of rekordbox's library on this computer as
                            rekordbox's Backup Library writes them, listed and checked, made every few
                            days by its schedule; built on the SDK alone, as a third party's would be
plugins/sound/              the sound plugin: the `tempo-key-loudness` analyzer, a track's tempo, key and
                            loudness measured with loclib-analysis, as doctor's `--analyze` measures them,
                            and its three-band waveform
plugins/soundcloud/         the soundcloud plugin: the `track` set destination, a set's recording uploaded to
                            SoundCloud as a track, its tracklist the description, the track's page its link
plugins/tracklist/          the tracklist plugin: a playlist from a tracklist, read and matched with
                            loclib-tracklist, as one `set_entries` edit; and rekordbox XML collections,
                            as an importer (keys, tempos, cues) and a library source to build drives from
plugins/youtube/            the youtube plugin: the `video` set destination, a set's recording made into a
                            video by FFmpeg and uploaded to YouTube, its tracklist the description's chapters
vendor/rekordbox-pdb/       export.pdb and exportExt.pdb reader/editor (MIT), with locallibrary's patches, see PATCHES.md
crates/locallibrary/src/    the library, built on the crates above
  lib.rs       the crate's entry point (`model` and `harmony` are loclib-model's, re-exported), and the
               `testing` hooks tests use
  progress.rs  loclib-progress, re-exported, and the guard that keeps a front end quitting from cutting
               a database swap short
  hash.rs      BLAKE3 hashes for stored files, change detection and fingerprints
  twins.rs     audio in rekordbox's collection that a pull can clone a vault object from
  fsutil.rs    atomic writes, copies that keep modification times, free space
  device.rs    a drive: identity, lineage, scanning, fingerprint
  tree.rs      file scanning + persistent (size, mtime) -> hash cache
  sync.rs      plan/apply mirroring; pull/push between drives and the vault
  compare.rs   lineage + evidence -> which side is newer
  op.rs        planned operations: a plan with its id, summary and the state of what it touches,
               applied only as planned (`stale_plan` otherwise)
  commit.rs    the one routine every in-place write goes through: lock, keep an undo copy, stage, swap,
               record; byte-identical when it fails before the swap
  writing.rs   the new files a write to a drive is making, noted on the drive so what a cut-off
               write left is known by name
  undo_copy.rs the undo copies on a drive, and putting one back (`undo`)
  prefix.rs    ids given by any unique prefix of them: snapshots' and the changes `undo` lists
  vault.rs     content-addressed objects, snapshot DAG, exports, labels, drive registry
  retention.rs which snapshots `vault prune` keeps
  offsite.rs   copies of the vault elsewhere (`vault copy`)
  view.rs      views of snapshots (`vault browse`): a folder of links into the vault, laid out as the
               snapshot's drive tree
  catalog.rs   what a vault holds, as one fetching from it sees it, and fetching the snapshots this
               vault lacks
  peers/       fetching snapshots from another computer's vault over iroh (`vault serve`, `vault fetch`; only
               with the `peers` feature)
  merge.rs     semantic merge via export.pdb and OneLibrary editing
  edit.rs      playlist and track edits in both databases, verified against a model; the edit journal
  query.rs     the track filter and sort language, track selectors
  smart.rs     rule-based playlists
  pack.rs      drives for a set, cut down from another drive's export; pack/transcode.rs: copies of
               tracks the set's players can't play, and their record on the drive
  collection_export.rs  rekordbox's collection written to a drive or folder, as rekordbox's Export does
  collection_write.rs  writes of rekordbox's collection (`master.db`) made from here, and what the vault
               keeps of them (ADR 0007)
  collection_analysis.rs  saving locallibrary's analysis of a track (beat grid, phrases, waveform, key,
               auto cues) to rekordbox's collection on this computer
  export_write.rs      writing a whole library to a drive: incremental copies, the database swap, removal
  import.rs    loclib-tracklist, re-exported
  tags.rs      My Tags in exportExt.pdb and OneLibrary
  cue_edit.rs  hot cues, memory cues and loops in analysis files and OneLibrary's cue table
  cue_edit/auto.rs  where `cues auto`'s styles put cues, from a track's beat grid and phrases
  analysis_edit.rs  writing a track's beat grid, phrases and waveform into its analysis files, as an edit
  staged.rs    files edits keep on a drive for its journal to name, by hash: the images artwork edits
               set and the waveforms analysis edits write
  doctor.rs    duplicates (by file, name, metadata, audio and sound), missing and orphaned files, drift
  relocate.rs  finding missing tracks' audio on the drive and in folders, used only when one file fits
  upgrade.rs   pointing lossy tracks at lossless files of their recording, found by sound, cues and
               grid moved by the offset between them
  timeline.rs  where rekordbox's timeline for a track starts in its decoded audio, for moving cues
               between two files of one recording
  incoming.rs  audio files copied onto a drive along with an edit, under its one undo copy: what
               relocate.rs and upgrade.rs share
  plays.rs     history lists on drives and in the vault, play statistics
  sets/        the DJ's sets (sets.json): histories and their windows, suggestions, building a set from
               histories and recordings, editing, exports, Beat Link Trigger logs
  profile/     what sets, tags, analysis and My Settings say about a DJ; the public document and its preferences
  audio_cache.rs  what's worked out from each audio file (fingerprints, analyses), cached in the vault
               by file name, size and modification time, and worked out in parallel when it isn't;
               other files' results (a snapshot's history lists, the profile's reads of analysis
               files) are cached by their contents
  workers.rs   work spread over a bounded number of threads
  fields.rs    analyzer plugins' fields for each audio file, kept the same way, by plugin, analyzer
               and the analyzer's version
  plugin/      the plugin host: starting the plugins (those locallibrary ships, and one a developer
               gives for a run, held to a third party's rules) and checking who they are,
               the reads they may call back for (callbacks.rs), and their commands, operations
               (planned as edit plans), exports, analyzers and settings
  sound/       tempo, key and loudness from the analyzers chosen for those roles: doctor's analysis
               section, how sure each key is for the set planner, the check's loudness item, and
               `analysis bench` (bench.rs, scored with loclib-analysis's benchmark, without its DSP)
  mix/         which library tracks a recorded set plays, through loclib-mixid and loclib-aup: the
               drive's tracks, the vault's fingerprints (index.rs), the report (the interactive page,
               the mix's playable audio, the reports kept in the vault: report.rs and report.html) and
               the export for Local Network (export.rs)
  atmosphere/  Atmosphere account sign-in around jacquard-oauth: browser callback, keychain storage, lock,
               the network's limits (with publish.rs and api/account.rs, api/publish.rs: only with the
               `account` feature)
  publish.rs   what locallibrary publishes to a DJ's Atmosphere account, as AT Protocol records
  personal_space.rs  the personal space: the DJ's private space on their Atmosphere account, where
               locallibrary keeps what follows them between computers
  callback.rs  the browser's half of signing in: a listener on 127.0.0.1 that waits for the redirect,
               or the redirect URL pasted by hand
  keychain.rs  where locallibrary keeps secrets: the system's keychain, or files in the vault folder
               only the user can read
  net.rs       where locallibrary sends requests someone else chose, only to public https addresses
  flags.rs     feature flags, the same ones the website has
  opener.rs    handing an https address to the browser, or a file to its app
  export.rs    playlists as M3U8, CSV and text
  check.rs     the check before a set, down to the tracks each player won't load
  probe.rs     reading audio files through symphonia: their headers, and whether their ends decode
  convert.rs   building export.pdb from OneLibrary or the reverse
  track_files.rs  a track's files on a drive, and which ones removing tracks leaves unused
  settings.rs  My Settings on drives and in rekordbox's folder (the files' codec is loclib-mysettings),
               and the settings profile
  artwork.rs   drive artwork rows/thumbnails, audio tag embedding
  anlz.rs      a track's analysis files on a drive, read through loclib-anlz (which it re-exports)
  pdb.rs       reading export.pdb into the library model, through rekordbox-pdb
  paths.rs     which files on a drive locallibrary manages (the path keys are loclib-model's)
  onelibrary.rs  a drive's exportLibrary.db and its WAL: reading them, and writing an edited
               database back (the database itself is loclib-rekordbox-db's)
  format/      drive formatting: which layouts players read, which disks may be erased, the plan, and
               running the fake-capacity probe (loclib-capacity) first; the disks and the work are
               loclib-format's
  keybinds.rs  the keys someone set in the player (`keybinds.json`)
  equipment.rs loclib-equipment's table, and the player models remembered in the vault (players.json)
  fleet.rs     every drive you own: registry views, roles, logbook, recognizing and re-identifying drives
  scrub.rs     re-reading a drive against known-good copies, and repairing it
  fscheck.rs   the OS's file-system check of a drive, through loclib-disk
  space.rs     what uses a drive's space, growth forecasts
  tidy.rs      removing OS clutter
  recordings.rs  set recordings made on the player
  firmware.rs  staging firmware updates
  player.rs    the Device Name and color players show, "if found" contacts
  after_set.rs telling changes players made during a set apart from exports
  eject.rs     unmounting and powering off drives, through loclib-disk
  watch/       noticing drives plugged in, unplugged and changed, by polling file metadata
  api.rs       service layer used by the CLI and RPC, with a file per area in api/ (api/drives.rs: drive management, api/undo.rs:
               undo, api/autopull.rs: `watch`, api/cache.rs and api/reads.rs: parsed exports
               kept between requests, the library in pieces, api/sidecar.rs: the sidecar's own
               requests and notifications); every *_plan returns an op::Planned
  schema.rs    JSON Schema for the API's types (every request and result derives it), labeled tuples
  error.rs     errors with a stable code, and the reason, fields and actions a front end acts on (its
               messages never name a CLI command or flag: the CLI's hints.rs words those)
  command_line.rs  commands as someone types them, for the messages that name one to run
  printable.rs text from outside (a drive, the vault, an import, a plugin) as it can be shown on a terminal
  local_time.rs  times shown in this computer's time zone
  bin/         test-plugin, the plugin the plugin host's tests run
apps/locallibrary/          `locallibrary` (clap), the JSON-RPC sidecar (rpc.rs; rpc/methods.rs: every method in
                            one registry, rpc/contract.rs and rpc/typescript.rs: `rpc.describe`, schema.json
                            and the TypeScript types), the plugins it ships (plugins.rs: every crate in plugins/,
                            linked in from the table build.rs writes, each run as `locallibrary plugin serve
                            <id>`, and the manifest of every account plugin in plugins/accounts/, which nothing
                            runs, and those --dev-plugin gives for a run; plugin_cmd/: what they add to the
                            command line, and `plugin try`), and the player (tui/:
                            ratatui + rodio, drawing with loclib-waveform, the `tui` and `playback` features;
                            account_off.rs and the `playback`-less audio.rs stand in for what a build leaves
                            out)
apps/locallibrary/docs/rpc/ the sidecar's contract, a file per method and type (`rpc --emit-schema` writes it whole)
```

- **Fingerprint.** A drive's export state is identified by hashing every library file's path and
  size, plus the content of everything except audio (database, analysis, artwork). Two drives
  holding the same export get the same fingerprint regardless of timestamps, and fingerprinting
  never reads audio. OneLibrary counts by its decrypted content, not its bytes: a checkpoint
  (which a player opening the database may do) rewrites every byte with fresh IVs but changes
  nothing. It also leaves out what belongs to the drive rather than the library: the name and
  background color players show (`property.deviceName`, `backGroundColorType`) and the header
  counters SQLite bumps on every write. Lineage and snapshots recorded before that are still
  matched through the earlier hash, so nothing shows as changed.
- **Lineage.** Each drive's `.locallibrary/state.json` keeps the fingerprints it has held.
  Syncing A to B hands B A's history. "B's current state appears in A's history, after every
  other state the two share" means B is behind, and "both moved on from a shared state" means
  they diverged. (A drive edited back to what it was holds a state other drives' histories have
  from before; that doesn't put it behind them.)
- **Keys it doesn't know.** A key locallibrary doesn't know in the vault's files or a drive's
  records under `.locallibrary/` (the edit journal, a pack's, an export's, undo copies) is refused,
  naming the key and the file, rather than dropped. `state.json` is the exception: a drive goes
  between computers, so an older locallibrary reads a newer one's (an operation it has no name for
  is `other`). Caches (file hashes, feature flags) leave out what they don't know too.
- **Exports and clones.** The drives holding one export are its clones (the library a drive
  holds is in its `.locallibrary/state.json` and the vault's registry). A command given an
  export's name works on its lead clone: the newest of its clones plugged in, as `sync` finds it
  by lineage (the primary when they're identical, or when they can't be ordered). A change to a
  library is planned on the lead and, once applied, copied onto the other clones plugged in the
  way a group sync copies, refusing a clone that's no longer older; a clone that's newer, diverged
  or back from a set is left out of the plan with a warning. Reading a library reads it once,
  from the lead. A sync carries the drive's recorded edits along with its library, so `refresh` makes
  edits made on any clone again.
- **Vault.** Files are stored by BLAKE3 hash. Snapshots are manifests with parent links, so
  history is a DAG and storage is deduplicated across drives and time. On APFS, Btrfs and XFS, a
  pull that brings in a track rekordbox's collection holds on the vault's volume makes the object
  a copy-on-write copy of the collection's file, which takes no space until one of them is written.
  Those tracks then have no second physical copy in the vault: see [Backing up](vault.md).
- **OneLibrary.** `exportLibrary.db` is SQLite encrypted with SQLCipher 4's defaults (AES-256-CBC
  pages with HMAC-SHA512, PBKDF2-HMAC-SHA512 key derivation) under one passphrase every rekordbox
  installation shares. It's decrypted (with its WAL replayed) into a temporary working copy,
  edited with SQLite, checked (`PRAGMA integrity_check` and an encrypt/decrypt round trip) and
  encrypted again with the file's own salt. Tracks are matched to `export.pdb`'s by file path.

## Safety

- **Nothing outside `PIONEER/` and `Contents/` is ever written or deleted** (plus locallibrary's own
  `.locallibrary/`), except by the commands that exist for it and list what they touch: `drive tidy`
  (OS clutter), `drive firmware` (an update file in the root), `drive contact` (`IF FOUND.txt`) and
  `drive recordings --delete`. Your other files on the drive are left alone, even where a library
  keeps audio outside `Contents/`: `sync` and `export push` refuse rather than overwrite a file
  there that the target's own export doesn't use, and `merge` puts the track beside it. Sync
  ignores OS clutter (`._*`, `.DS_Store`, `.Spotlight-V100`...).
- **Per-drive files stay put.** rekordbox's device identity (`PIONEER/DeviceLibBackup/`),
  `PIONEER/extracted/` (`gcred.dat`, written when rekordbox first sets a drive up, which looks
  like an account credential), what players keep for themselves (`PIONEER/LOG`, `CDJ`, `MPJ`,
  `TRASHBOX` and the track filter `PIONEER/rekordbox/RBFLTR.DAT`) and rekordbox's records of the
  playlists it syncs to the drive (`playlists3*.sync`) are never copied to another drive or into
  the vault, never deleted, and don't count as a change to the export.
- **Crash-safe ordering.** A file the drive already has is written to a temp file and renamed into
  place. On macOS and Linux, a new one, which no database names yet, is written under its own
  name, since a rename costs FAT and exFAT as much as making the file. The write notes those on
  the drive first, with when its operation started, and flushes the note's folder before any new
  file starts, so the next write and `drive tidy` remove what it didn't finish; a note an earlier
  operation left behind is ignored. Windows keeps the temp-file route: a write cut off after its
  rename is copied again by the next run, which goes by the file's unstamped time, but
  `drive tidy` may not find it.

  Audio, analysis and artwork are copied first and flushed to the
  device, and only then given their source's modification time, so a copy whose data never
  reached the drive can't pass for a finished one. The database files are then staged and swapped in back to back, and stale files are deleted
  only after that.

  If a sync is interrupted (unplugged drive, Ctrl-C), the database on the drive
  still finds every file it references; a file the sync changed may already hold its new contents.
  (With `--delete-first` the old databases go first, so the drive holds no export until the new
  ones are in.) A
  marker is left that `locallibrary drive info` reports, and re-running finishes the job:
  `diff --summary` and `sync` take the interrupted drive as the older one, and the next sync copies again
  any file changed since the interrupted one started, unless its content is known to match. `pack`
  works the same way.

  Until an interrupted operation is finished, nothing else changes the drive or
  reads a library from it (an edit, `pull`, `merge`, or a sync or pack from it): `drive info` and
  `check` say how to finish it (sync or pack onto it again, or `undo` an interrupted change in
  place, whose undo copy it made). A change in place that made no undo copy (an update file, a repair)
  can't be taken back, so the next change finishes it. Once a change is on the drive, Ctrl-C no
  longer stops what records it.
- **Untrusted databases.** Paths read from a drive's databases are validated: nothing that
  climbs out of the drive (`..`), points into `PIONEER/` as audio or into `.locallibrary/` (in any
  letter case), or resolves outside the drive through a symlink is read, written or deleted. A
  playlist tree that repeats an id or loops (a damaged or crafted file) is read with each
  playlist once, the folder closing a loop (or nested past 64 deep) moved to the top level. So
  edits and merges never nest a playlist past 64 deep.
  OneLibrary's key is public, so its schema isn't trusted either: one with a view or trigger
  (rekordbox makes neither) isn't read, and tracks aren't removed while a table rekordbox 7
  doesn't have refers to them.
- **OneLibrary's WAL stays with its database.** rekordbox leaves `exportLibrary.db` in WAL mode,
  often with its latest changes only in `exportLibrary.db-wal`, and SQLite replays a WAL into
  whatever database sits next to it. Reads replay the WAL's committed transactions; syncs,
  edits and restores remove the old WAL (and `-shm`) before a new database goes in, then write
  the matching WAL if there is one. Edited databases are written checkpointed, with no WAL.
- **One writer per drive.** Operations that modify a drive take a lock on it, so a GUI and a
  terminal (or two GUI actions) can't interleave writes.
- **Plans before changes.** Every command that changes or deletes something (on a drive, in the
  vault, or files on this computer) shows exactly what it will copy, change and delete and asks
  first (`--dry-run` stops at the plan; `--json` needs `--yes`). Some don't ask: `pull`, which only
  adds a snapshot to the vault; `eject`, which changes nothing on the drive; `profile`'s choices
  (`include`, `pin`, `hide`...; `profile reset`, which forgets them all, asks), `account login`
  and `account logout`; `sets new`, `sets edit`, `sets suggest --dismiss` and `plays import`,
  which only change the vault's own records; `watch --pull` and `--sync-group`, which you opt
  into; and `library export`, `playlist export`, `art export`, `plays export`, `sets export -o`, `profile export -o`,
  `mix export` and `mix --html`, which write new files on this computer, never replacing one that's
  there without `--replace` (the player asks first; `mix --open` alone refreshes the vault's own
  copy of a report). Then it makes the change it showed and
  no other: the plan remembers the state of every drive and file it touches, and if anything changed
  in between (rekordbox exported again, another command wrote to the drive, a sync would now copy
  other files) nothing is written and it says to plan again (`stale_plan`). Archive and retired
  drives aren't written to without `--overwrite-archive`.
- **Timing a drive is the one write before a plan's confirmed.** A plan of a big write times a drive
  that has no recent result, with scratch data in `.locallibrary/` that's removed after, keeps the
  result there, and says it did. A drive that had no `.locallibrary/` loses it again if you say no.
  A dry run never does any of this (see [Speed](drives.md#speed) and
  [the decision](adr/0004-a-plan-may-time-its-drive.md)).
- **No silent overwrites.** `export push` refuses to overwrite a drive holding an export state the
  vault has never seen (pull it first, or `--force`), `sync` refuses when it can't tell which side
  is newer (without lineage, holding more tracks isn't enough on its own, and a side with fewer
  tracks is never taken for the newer one), `undo` refuses to put an undo copy back over a drive that
  changed since its change (unless `--force`), and `pack` saves the history lists and cues players
  left on a packed drive in the vault before packing it again.
- **Formatting is confirmed by typing the drive's name** (`--yes` doesn't skip it; a script
  passes `--erase NAME`), and the confirmed plan is pinned to that exact disk: if a different
  disk turns up under the same identifier, nothing happens.
- **Undo** for every change made to a drive in place (playlist and track edits, My Tags, cues,
  merge, clean, convert, artwork, settings, the player name, the contact file, orphan removal) and
  packs: `locallibrary undo` puts back the undo copy of the last change the drive still holds, and run
  again, the one before. `undo ID` goes back to before any: each file that change or a later one
  touched (settings, cues, artwork, removed audio) comes from the undo copy nearest the change. It's
  refused when a copy it needs is missing or damaged, and when an undo copy made since is gone (pruned
  or unreadable). `--force` goes past a gone one: what the undo copies left hold goes back, what only it
  held stays as it is, and the plan warns so.

  Undo copies include every file a
  change overwrote or deleted (artwork images, analysis files, settings files, removed tracks'
  files), with their modification times; a `clean`'s hold only the databases once you've agreed
  to that (see [Clean](editing.md#clean)), as rekordbox's next export puts the demo samples back,
  so undoing one brings those tracks back without their files and says so. Each notes what its change left, and putting it back is
  refused, unless `--force`, when the drive changed since: a rekordbox export, a sync or push, or
  history players recorded would be lost too. Only the drive a change was made on keeps an undo copy:
  copying it onto an export's other drives doesn't, and an undo is copied onto them like any change.

  The plan shows the files and databases that change,
  how the playlists and tracks change, the history lists it drops, and the recorded edits that come
  off the drive's journal (the one the undo copy was made for, and any made since), so `edits replay`
  doesn't make them again; `undo --list` shows what can be undone, and marks what needs `--force`
  and why. A change goes by its id or any unique prefix of it.

  Putting an undo copy back goes
  through the same write routine as every change, and keeps an undo copy of what it replaces first: putting that
  undo copy back redoes the undo, and the undo prints the `undo ID` that does it.

  Each drive keeps the newest 10 undo copies of each kind, counting those
  holding removed tracks' audio (`undo --list` says which) and those undos took apart, so small
  edits don't prune the only copy of a deleted track. Art `art embed` put in files on this computer
  comes back out with `art unembed` (or `undo ID`, with the id `undo --list` gives it). Repairs (`drive verify --repair`,
  `drive fsck --repair`), `drive tidy`'s deletions, firmware files and collected recordings keep
  no undo copy.
- **One write routine.** Every change to a drive in place (but `drive tidy`'s deletions) locks it,
  builds and checks the new databases and files in memory, keeps an undo copy (not for repairs or update
  files), marks the drive as being written, copies new files
  next to where they go (flushed, then stamped), and swaps everything in back to back. A write
  that fails or is canceled before that swap leaves the drive byte-identical: its undo copy, temp
  files and marker go again.
- **Verification.** Merged and edited databases are re-read before being written; edits must
  read back exactly as planned. Database files are
  re-hashed on every scan; other files use a (size, mtime) hash cache that ignores entries
  recorded within FAT's 2-second timestamp window. `--verify` compares audio by content, and
  `locallibrary vault verify` re-hashes the vault, snapshots' manifests included.
- Built for FAT32/exFAT/HFS+ drives: matching ignores letter case and Unicode normalization,
  mtime comparisons allow FAT's 2-second granularity, and a cached hash index keeps rescans fast.

## Limitations

- **OneLibrary** rows that `export.pdb` has no equivalent for (`analysedBits`, `contentLink`,
  `masterDbId`...) are copied from the source's own OneLibrary database when merging. A source
  without one (and `convert` from `export.pdb`) gets the values most of the target's tracks have,
  or rekordbox 7's for an analyzed track; this hasn't been checked on every player model.
- What rekordbox's automatic playlist sync does with playlists it didn't create, or tracks
  removed from playlists it syncs, hasn't been tested; check the drive after rekordbox next
  syncs it.
- Whether OneLibrary-only players read My Settings from `*SETTING.DAT` hasn't been checked on
  hardware; `exportLibrary.db` itself holds no settings.
- **Edits on a drive last until rekordbox's next export to it**, which replaces its databases;
  `edits replay` makes them again. Nothing is written to rekordbox's own collection.
- My Tags in `exportExt.pdb`, edited cues and edited playlists follow the formats as documented
  (crate-digger, rekordcrate, pyrekordbox) and as rekordbox writes them in the fixtures, but
  haven't been loaded on every player model. Players don't use `export.pdb`'s index pages as far
  as is known; locallibrary doesn't maintain them, like rekordbox-pdb before it.
- A `pack` or a collection export doesn't note the files it writes under a name an older undo copy
  holds (a removed track's, say), so `undo ID` back past one of them takes such a file for
  something else's change and is refused there unless `--force`.
- Deleted rows' space in `export.pdb` isn't reused (rekordbox doesn't compact pages either), so a
  database grows a little with every rename or text edit until the next export.
- Merged tracks bring their My Tags into both databases, from whichever of the source's
  databases has them; tags beyond rekordbox's four categories of 50 are skipped with a warning.
  Tracks from a source without OneLibrary get OneLibrary `cue` rows made from their analysis
  files, as `convert` makes them. Hot cue bank lists only merge between OneLibrary databases.
  History playlists merge with `--history`, flattened to the top level. Tracks matched as
  duplicates keep the target's metadata and tags. A track whose details are too long for one of
  the target's `export.pdb` rows (OneLibrary has no such limit) is left out with a warning, and a
  playlist, folder or history list name that long is refused in the plan.
- The computer-side rekordbox database (`master.db`) is written only for cue edits and for an
  analyzer's keys, BPMs, beat grid, phrases and waveform, under the rules [ADR
  0007](adr/0007-the-collection-is-written-only-over-a-fresh-backup.md) decides (see [Editing its
  cues](other-software.md#editing-its-cues)). Everything else goes through device exports and rekordbox
  XML. The reader follows pyrekordbox's description of the tables and was checked against databases
  built to that description (with the `sqlcipher` CLI installed, the tests also have SQLCipher write
  and read them under rekordbox's key), not against a real rekordbox 6 or 7 collection: which column
  holds a hot cue's color (`ColorTableIndex` is taken as the hot cue palette code), the date added
  (`StockDate`) and that `rb_local_deleted` rows are deleted are inferred. Intelligent playlists
  aren't evaluated.
- **Exports for other DJ software** follow those programs' formats as their users and open source
  projects document them; none has been loaded in the program it's for. Traktor's NML follows a
  collection Traktor wrote (from traktor-nml-utils' test files) and is parsed back with an
  independent XML parser in the tests, but whether Traktor places an MP3's cues exactly where
  rekordbox does (the two handle the encoder's delay differently) hasn't been checked, and nothing
  corrects for it. Serato's crate layout follows the mixxx wiki and a crate Serato wrote
  (serato-tools' test file), and the `Serato Markers2` encoder reproduces, byte for byte, a tag
  Serato DJ wrote (serato-tags' test files); whether Serato picks up crates whose tracks it hasn't
  seen before, and how it shows rekordbox's hot cue colors (mapped to its 18 by hue), hasn't been
  checked. The Engine Library follows Engine DJ's schema as libdjinterop documents it and passes
  libdjinterop's schema 3.0.2 checks (tables, columns, indexes, views), but no Engine version has
  opened one, and its performance data (grids, cues) isn't written at all.
- `*SETTING.DAT` layouts are reverse-engineered (thanks to
  [rekordcrate](https://github.com/Holzhaus/rekordcrate)). Unknown byte values are reported as
  `unknown(0x..)` and preserved.
- **Drive management** hasn't been checked on hardware: whether players show OneLibrary's
  `deviceName` (rekordbox writes it there, and leaves it empty until a name is set), where players
  reading `export.pdb` find the name, what the color codes 1 to 8 look like, and which files each
  player model writes during a set (one OMNIS-DUO report saw only the history tables and analysis
  files change). The back-from-a-set rule stays conservative: playlist edits made on a CDJ-3000X
  count as a real change.
- **Linux and Windows are experimental, untested on hardware** (see
  [Platforms](install.md#platforms)), and `drive format`, `drive fsck`, `eject`,
  `drive rename --label` and `--check-capacity` have never run there. `drive fsck` needs administrator rights on
  Linux and Windows. `--check-capacity` needs them on a real disk and isn't available on Windows.
  `eject` on Windows uses Explorer's Eject, which reports nothing: locallibrary waits for the drive
  to disappear.
