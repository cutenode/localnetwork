# locallibrary diagrams: Library data

Reading a library, My Settings, sets, mixes and the DJ profile. The rest are listed in the [README](../../README.md#diagrams).

- [Reading a library](#reading-a-library)
- [My Settings](#my-settings)
- [Importing published settings](#importing-published-settings)
- [rekordbox's collection](#rekordboxs-collection)
- [Exporting a collection](#exporting-a-collection)
- [Sets from histories and recordings](#sets-from-histories-and-recordings)
- [Play statistics](#play-statistics)
- [Identifying a mix](#identifying-a-mix)
- [The DJ profile](#the-dj-profile)
- [Writing a library out](#writing-a-library-out)

## Reading a library

How the bytes on a drive become the library every command works with. A `combined` read adds what only OneLibrary holds, as exports do.

```mermaid
flowchart TD
    pdb["export.pdb"] --> reader["loclib-pdb"]
    one["exportLibrary.db and its WAL"] --> decrypt["Decrypt, replay the WAL's<br/>committed transactions"]
    reader --> library["Library model:<br/>tracks, playlists, history lists"]
    decrypt -->|"no export.pdb, or combined"| library
    decrypt --> drift["Compared with export.pdb<br/>for drift"]
    ext["exportExt.pdb"] --> tags["My Tags"]
    decrypt --> tags
    anlz["Analysis files"] --> analysis["Beat grid, cues, waveforms, phrases"]
    fields["The vault's analyzer fields"] --> filter["Filters and sorts:<br/>bpm:120-128 sound.bpm:>120"]
    library --> filter
    tags --> filter
    library --> cache["Sidecar: parsed exports of the last 4 drives,<br/>read again when a database changes"]
```

Source: [`crates/locallibrary/src/device.rs`](../../../../crates/locallibrary/src/device.rs), [`crates/locallibrary/src/pdb.rs`](../../../../crates/locallibrary/src/pdb.rs), [`crates/loclib-rekordbox-db/src/onelibrary/mod.rs`](../../../../crates/loclib-rekordbox-db/src/onelibrary/mod.rs), [`crates/locallibrary/src/anlz.rs`](../../../../crates/locallibrary/src/anlz.rs), [`crates/loclib-anlz/src/lib.rs`](../../../../crates/loclib-anlz/src/lib.rs), [`crates/locallibrary/src/query.rs`](../../../../crates/locallibrary/src/query.rs), [`crates/locallibrary/src/api/cache.rs`](../../../../crates/locallibrary/src/api/cache.rs)

## My Settings

Where the settings profile comes from and where it goes. An export carries the player's keys too.

```mermaid
flowchart TD
    drive["A drive's *SETTING*.DAT"] -->|"settings import DRIVE"| profile[("settings.json<br/>base values, per-drive overrides")]
    rekordbox["rekordbox's own settings"] -->|"settings import"| profile
    file["A file from settings export"] -->|"settings import FILE"| profile
    published["Published My Settings"] -->|"--from-handle, --from-account"| profile
    cli["settings set, unset"] --> profile
    profile -->|"settings apply, refresh, provision"| patched["Patched into each drive's files,<br/>with an undo copy first"]
    profile -->|"settings publish: base values"| record["The DJ account"]
    profile -->|"settings export"| out["One file, for another computer"]
    profile <-->|"personal-space sync:<br/>per-drive overrides"| space[("Your personal space")]
    keys[("keybinds.json<br/>the keys set in the player")] -->|"settings export"| out
    file -->|"settings import FILE"| keys
```

Source: [`crates/locallibrary/src/settings.rs`](../../../../crates/locallibrary/src/settings.rs), [`crates/locallibrary/src/settings/transfer.rs`](../../../../crates/locallibrary/src/settings/transfer.rs), [`crates/locallibrary/src/api.rs`](../../../../crates/locallibrary/src/api.rs), [`crates/locallibrary/src/api/publish.rs`](../../../../crates/locallibrary/src/api/publish.rs), [`crates/loclib-mysettings/src/lib.rs`](../../../../crates/loclib-mysettings/src/lib.rs), [`crates/locallibrary/src/keybinds.rs`](../../../../crates/locallibrary/src/keybinds.rs)

## Importing published settings

`settings import --from-handle` and `--from-account`: someone's published My Settings into your profile's base.

```mermaid
flowchart TD
    ask["A handle or DID, or the signed-in account"] --> own{"Your own?"}
    own -->|yes| index["Ask the directory to read you again,<br/>the first time on this computer"]
    own -->|no| read["Read the record from the directory"]
    index --> read
    read --> plan["Plan: add to the base, or replace it with --replace.<br/>Values this version doesn't know are left out, with a warning"]
    plan --> apply["Confirmed: only the base changes, overrides stay.<br/>stale_plan if the profile changed since"]
```

Source: [`crates/locallibrary/src/api/publish.rs`](../../../../crates/locallibrary/src/api/publish.rs), [`crates/locallibrary/src/publish.rs`](../../../../crates/locallibrary/src/publish.rs), [`crates/locallibrary/src/atmosphere/directory.rs`](../../../../crates/locallibrary/src/atmosphere/directory.rs), [`src/main.rs`](../../src/main.rs)

## rekordbox's collection

How `collection` reads `master.db` without touching it, `collection export` makes a library from it, and cue edits (from `cues ... collection`, `collection repair` and `collection undo`, or the player) go through the one write path (`masterdb::write`), as does `collection restore`, over a fresh backup kept in the vault, waiting there while rekordbox or its agent runs. An analyzer's keys and BPMs (`analyze collection --apply key,bpm`, or the player) take the same path there and then, never waiting. The same write path changes a track's analysis files beside it (`collection_analysis`): a beat grid moved in the player, there and then, never waiting. A file's cover the player finds for a track with none (`collection_write::save_cover`) is written the same way, there and then.

```mermaid
flowchart TD
    find["LOCALLIBRARY_MASTERDB, else where rekordbox's<br/>settings say its library moved, else its own folder"] --> master
    master[("master.db and its WAL")] --> copy["Read into memory,<br/>decrypted, WAL replayed"]
    copy --> read["Opened read only"]
    read --> reads["collection info, tracks, playlists"]
    read --> diff["collection diff:<br/>what a drive lacks"]
    read --> export["collection export"]
    read --> player["The player: every file as a full path on this<br/>computer, cloud tracks in Dropbox or Google Drive,<br/>cues from master.db (its analysis files have none)"]
    master -.->|"rekordbox saves, u, a write or f5: the open<br/>collection is read again, the<br/>playing track's cues with it"| player
    export --> write["Copy what differs, build both databases,<br/>swap them in"]
    write --> target["A drive, or a folder laid out like one"]
    target -->|"pull"| vault[("Vault")]
    vault -->|"export push"| drive["Any drive"]
    cue["A cue edit, planned on master.db's cues<br/>and those waiting"] --> staged[("Vault: staged.json")]
    staged -.->|"shown as if written"| player
    staged -->|"rekordbox or its agent running:<br/>waits, the player tries every 5 s"| staged
    staged -->|"both closed: every waiting edit,<br/>in order, as one write"| backup
    values["An analyzer's keys and BPMs,<br/>planned on master.db's"] -->|"rekordbox or its agent running: refused"| values
    values -->|"both closed: a track changed since is held back,<br/>a key master.db can't spell left out"| backup
    grid["A beat grid moved in the player"] -->|"rekordbox or its agent running: refused,<br/>the grid put back"| grid
    grid -->|"both closed: a track rekordbox analysed again<br/>since is held back"| backup
    cover["A file's cover, for a track the player opens<br/>with no ImagePath (unless turned off)"] -->|"rekordbox or its agent running: refused,<br/>tried again next run"| cover
    cover -->|"both closed"| backup
    master -.->|"rekordbox and its agent closed, no unsaved WAL"| backup["Backed up into the vault's<br/>collection/backups (latest 10), read back whole"]
    backup --> synced{"Cloud Library Sync<br/>on, or might be?"}
    synced -->|"yes: refused, nothing written"| master
    synced -->|no| edit["The decrypted backup edited in one transaction,<br/>stamped from localUpdateCount"]
    edit --> swap["Checked, encrypted with its salt, read back,<br/>renamed over master.db if it hasn't changed"]
    swap --> master
    swap -.->|"noted beside master.db: until rekordbox saves,<br/>the agent's log is as new as before this write"| synced
    swap --> written[("Vault: written.json,<br/>what each write replaced")]
    written -->|"undo: put back as a new change,<br/>a track changed since is left"| cue
    written -->|"undo of keys and BPMs:<br/>put back as a new change"| backup
    edit -.->|"an analysis edit (collection_analysis),<br/>undone by putting the old files back"| anlz["Each analysis file replaced is backed up beside the backup,<br/>its new bytes put beside it, its contentFile row given its MD5"]
    edit -.->|"a cover: artwork.jpg and its two smaller sizes,<br/>ImagePath and its contentFile row"| art["The track's Artwork folder in rekordbox's share folder<br/>(removed if the write stops before its swap)"]
    anlz -->|"after master.db, if the old files haven't changed<br/>(listed beside master.db until they're in:<br/>the next write finishes any left)"| share["The track's ANLZ files in rekordbox's share folder"]
    backup -.->|"collection restore: a write that went wrong put back whole,<br/>its analysis files too, over a fresh backup of its own<br/>(rekordbox and its agent closed, sync off)"| master
```

Source: [`crates/loclib-rekordbox-db/src/masterdb.rs`](../../../../crates/loclib-rekordbox-db/src/masterdb.rs), [`crates/loclib-rekordbox-db/src/masterdb/write.rs`](../../../../crates/loclib-rekordbox-db/src/masterdb/write.rs), [`crates/loclib-rekordbox-db/src/masterdb/write/share.rs`](../../../../crates/loclib-rekordbox-db/src/masterdb/write/share.rs), [`crates/loclib-rekordbox-db/src/masterdb/write/artwork.rs`](../../../../crates/loclib-rekordbox-db/src/masterdb/write/artwork.rs), [`crates/loclib-rekordbox-db/src/masterdb/write/restore.rs`](../../../../crates/loclib-rekordbox-db/src/masterdb/write/restore.rs), [`crates/loclib-rekordbox-db/src/masterdb/write/sync.rs`](../../../../crates/loclib-rekordbox-db/src/masterdb/write/sync.rs), [`crates/locallibrary/src/collection_analysis.rs`](../../../../crates/locallibrary/src/collection_analysis.rs), [`crates/locallibrary/src/collection_export.rs`](../../../../crates/locallibrary/src/collection_export.rs), [`crates/locallibrary/src/export_write.rs`](../../../../crates/locallibrary/src/export_write.rs), [`crates/locallibrary/src/collection_write.rs`](../../../../crates/locallibrary/src/collection_write.rs), [`crates/locallibrary/src/collection_write/values.rs`](../../../../crates/locallibrary/src/collection_write/values.rs), [`crates/locallibrary/src/collection_write/analysis.rs`](../../../../crates/locallibrary/src/collection_write/analysis.rs), [`crates/locallibrary/src/collection_write/cover.rs`](../../../../crates/locallibrary/src/collection_write/cover.rs), [`crates/locallibrary/src/collection_write/restore.rs`](../../../../crates/locallibrary/src/collection_write/restore.rs), [`crates/locallibrary/src/cue_edit/collection.rs`](../../../../crates/locallibrary/src/cue_edit/collection.rs), [`src/collection_cmd.rs`](../../src/collection_cmd.rs), [`src/tui/app/drives.rs`](../../src/tui/app/drives.rs), [`src/tui/app/collection_writes.rs`](../../src/tui/app/collection_writes.rs)

## Exporting a collection

`collection export`, as a writer of whole exports. `--from PLUGIN:SOURCE` fills the same writer from a plugin's library source.

```mermaid
flowchart TD
    source["master.db, or a plugin's source<br/>with the folders you give it"] -->|"--analyze: grids, waveforms, keys and<br/>BPMs a source lacks worked out first"| plan["Plan the files that differ, with how long it'll take.<br/>A library it holds from elsewhere is replaced only when asked"]
    queue["The player's queue from master.db:<br/>one playlist of its tracks"] --> has{"Target has a library?"}
    has -->|no| plan
    has -->|"yes: exported to a folder here,<br/>then merged in (see merge)"| merged["Only the tracks it lacks copied,<br/>the rest of its export kept"]
    plan --> saved["Save what only the target has in the vault"]
    saved --> undo_copy["Keep an undo copy of what it replaces, not audio,<br/>if it holds a library. Mark it as being written"]
    undo_copy --> copy["Copy what differs: export_write, as pack does"]
    copy --> build["Build both databases and exportExt.pdb,<br/>checked, then swapped in"]
    build --> delete["Delete what's no longer used, record the<br/>new state, write collection.json, forget the journal"]
```

Source: [`crates/locallibrary/src/collection_export.rs`](../../../../crates/locallibrary/src/collection_export.rs), [`crates/locallibrary/src/export_write.rs`](../../../../crates/locallibrary/src/export_write.rs), [`crates/locallibrary/src/plugin/sources.rs`](../../../../crates/locallibrary/src/plugin/sources.rs), [`crates/locallibrary/src/api/collection.rs`](../../../../crates/locallibrary/src/api/collection.rs), [`crates/loclib-drive-speed/src/lib.rs`](../../../../crates/loclib-drive-speed/src/lib.rs), [`src/collection_cmd.rs`](../../src/collection_cmd.rs)

## Sets from histories and recordings

How what players logged becomes a set the DJ declares, and where a set goes.

```mermaid
flowchart TD
    lists["History lists on drives"] --> sessions["Histories"]
    archive["History lists in snapshots"] --> sessions
    imported["Beat Link Trigger logs,<br/>plugins' importers"] --> sessions
    sessions -->|"--from. sets suggest groups one night's"| new["sets new"]
    recording["A recording, identified by mix"] -->|"its tracklist wins"| new
    new --> book[("sets.json")]
    edit["sets edit"] --> book
    book --> export["sets export: text, Mixcloud, CUE,<br/>YouTube, 1001Tracklists, Podcasting 2.0,<br/>CSV, M3U8, a plugin's format"]
    book --> playlist["sets playlist: a playlist on a drive"]
    book --> played["sets played: when and where<br/>you played a track"]
    book --> publish["sets publish"]
    book --> share["sets share: a copy in your<br/>backstage, for your managers"]
    book <-->|"personal-space sync"| space[("Your personal space")]
    book --> profile["DJ profile"]
```

Source: [`crates/locallibrary/src/sets/mod.rs`](../../../../crates/locallibrary/src/sets/mod.rs), [`crates/locallibrary/src/sets/build.rs`](../../../../crates/locallibrary/src/sets/build.rs), [`crates/locallibrary/src/sets/suggest.rs`](../../../../crates/locallibrary/src/sets/suggest.rs), [`crates/locallibrary/src/sets/import.rs`](../../../../crates/locallibrary/src/sets/import.rs), [`crates/locallibrary/src/sets/export.rs`](../../../../crates/locallibrary/src/sets/export.rs), [`crates/locallibrary/src/plays.rs`](../../../../crates/locallibrary/src/plays.rs), [`src/sets_cmd.rs`](../../src/sets_cmd.rs)

## Play statistics

`plays stats`: what a library's play counts and history lists add up to.

```mermaid
flowchart TD
    source["An export (its newest drive, else its latest<br/>snapshot), a drive, or snapshot:ID"] --> stats["Tracks, history lists, played,<br/>never played, most played"]
    source -->|"--since a snapshot or a date"| since["New history lists since,<br/>and the tracks played since"]
```

Source: [`crates/locallibrary/src/plays.rs`](../../../../crates/locallibrary/src/plays.rs), [`src/plays_cmd.rs`](../../src/plays_cmd.rs)

## Identifying a mix

How `mix` and the player's Mixes view find which tracks a recording plays.

```mermaid
flowchart TD
    drives["--drive, else every mounted export's lead clone<br/>and every drive linked to none"] --> tracks["Their tracks up to 20 minutes"]
    kept["Each export with none of its drives plugged in<br/>(or only archive or retired ones),<br/>as the vault's latest snapshot left it"] --> tracks
    collection["--collection: rekordbox's collection,<br/>its files where they are on this computer"] --> tracks
    tracks --> prints["Fingerprints, each track decoded once,<br/>cached in the vault"]
    prints -->|"audio an earlier drive has too<br/>left to that one"| index["One hash index for those places,<br/>kept while under the limit"]
    mix["A recording, or an Audacity project"] --> listen["Decoded and fingerprinted"]
    listen --> match["Matcher: where each track sits,<br/>at what speed"]
    index --> match
    match --> report["Mix report: plays, transitions,<br/>tempo, keys, a 3-band waveform"]
    report --> html["--html, --open: the interactive page"]
    report --> data["mix export: JSON for Local Network,<br/>or a plugin's format"]
    report -.->|"--format, --open, sets new --recording,<br/>a save in the player or sidecar"| saved["Kept in the vault's reports/"]
    report --> set["sets new, from the recording"]
```

Source: [`crates/locallibrary/src/mix/mod.rs`](../../../../crates/locallibrary/src/mix/mod.rs), [`crates/locallibrary/src/mix/index.rs`](../../../../crates/locallibrary/src/mix/index.rs), [`crates/locallibrary/src/api/mix.rs`](../../../../crates/locallibrary/src/api/mix.rs), [`crates/loclib-audio/src/lib.rs`](../../../../crates/loclib-audio/src/lib.rs), [`crates/loclib-aup/src/lib.rs`](../../../../crates/loclib-aup/src/lib.rs), [`crates/loclib-mixid/src/lib.rs`](../../../../crates/loclib-mixid/src/lib.rs), [`crates/locallibrary/src/mix/report.rs`](../../../../crates/locallibrary/src/mix/report.rs), [`crates/locallibrary/src/mix/export.rs`](../../../../crates/locallibrary/src/mix/export.rs), [`src/mix_cmd.rs`](../../src/mix_cmd.rs)

## The DJ profile

What the report is built from, and what's allowed out of it. Genres, artists, era and energy count the collection, each track once; the rest count plays.

```mermaid
flowchart TD
    sets["Declared sets"] --> plays["Plays: sets, tempo, keys, mixing,<br/>signature tracks..."]
    sessions["Histories, until sets are declared"] --> plays
    masterdb[("rekordbox's master.db on this computer,<br/>when no drive or library is named")] -->|"read: it's the collection"| collection
    copies["Drives' exports and the vault's latest<br/>snapshots: copies from their export"] -->|"only without master.db"| collection
    copies -->|"find what sets and histories played"| plays
    collection["The collection, each track once"] --> owned["Genres, artists, era, energy"]
    analysis["Analysis and tags: rekordbox's share folder,<br/>mounted drives and the vault's snapshots"] --> plays
    analysis --> owned
    settings["The drives' My Settings"] --> report["Profile report: stays on this computer"]
    plays --> report
    owned --> report
    report -->|"only the publishable sections:<br/>sets, energy, genres, artists, era, library, players"| document["Profile document: rounded unless<br/>precision is exact, no paths, list<br/>names or exact dates"]
    prefs[("profile.json<br/>include, hide artist, alias, precision")] --> document
    document -->|"profile export -o"| file["A file"]
    document -->|"profile publish"| account["computer.localnetwork.dj.profile"]
```

Source: [`crates/locallibrary/src/profile/mod.rs`](../../../../crates/locallibrary/src/profile/mod.rs), [`crates/locallibrary/src/profile/document.rs`](../../../../crates/locallibrary/src/profile/document.rs), [`crates/locallibrary/src/api/profile.rs`](../../../../crates/locallibrary/src/api/profile.rs), [`src/profile_cmd.rs`](../../src/profile_cmd.rs)

## Writing a library out

The commands that write files for other software.

```mermaid
flowchart LR
    export["library export,<br/>playlist export"] --> own["M3U8, CSV, text"]
    export --> format["A plugin's format"]
    export -->|"--format rekordbox"| rekordbox["interop plugin:<br/>rekordbox XML"]
    mix["mix export --format"] --> format
    sets["sets export"] --> format
    format --> traktor["interop plugin: Traktor, Serato, Engine DJ,<br/>and rekordbox for a drive's export"]
    plays["plays export"] --> own
    plays --> format
    sets --> setformats["Text, Mixcloud, CUE, YouTube, 1001Tracklists,<br/>Podcasting 2.0, CSV, M3U8"]
```

Source: [`src/export_cmd.rs`](../../src/export_cmd.rs), [`crates/locallibrary/src/export.rs`](../../../../crates/locallibrary/src/export.rs), [`crates/locallibrary/src/plugin/exports.rs`](../../../../crates/locallibrary/src/plugin/exports.rs), [`plugins/interop/locallibrary-plugin.json`](../../../../plugins/interop/locallibrary-plugin.json), [`crates/locallibrary/src/sets/export.rs`](../../../../crates/locallibrary/src/sets/export.rs)
