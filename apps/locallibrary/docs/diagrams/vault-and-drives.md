# locallibrary diagrams: the vault and drives

What's in the vault and on a drive, pull, push, copies, browsing and checks. The rest are listed in the [README](../../README.md#diagrams).

- [Vault records](#vault-records)
- [Inside the vault folder](#inside-the-vault-folder)
- [Inside a drive](#inside-a-drive)
- [The .locallibrary folder](#the-locallibrary-folder)
- [Saving a drive with pull](#saving-a-drive-with-pull)
- [Writing a snapshot with export push](#writing-a-snapshot-with-export-push)
- [Copies of the vault](#copies-of-the-vault)
- [Serving a vault to another computer](#serving-a-vault-to-another-computer)
- [What a fetch does to each export](#what-a-fetch-does-to-each-export)
- [Pruning and collecting](#pruning-and-collecting)
- [Browsing a snapshot](#browsing-a-snapshot)
- [Watching drives](#watching-drives)
- [A drive's life](#a-drives-life)
- [Checking drives](#checking-drives)
- [Repairing a drive](#repairing-a-drive)
- [Clearing a drive](#clearing-a-drive)
- [What's using a drive](#whats-using-a-drive)
- [Recordings and firmware](#recordings-and-firmware)

## Vault records

What the vault's records say about each other.

```mermaid
erDiagram
    LIBRARY ||--o{ SNAPSHOT : "holds"
    LIBRARY |o--o| SNAPSHOT : "head"
    SNAPSHOT }o--o{ SNAPSHOT : "parents"
    SNAPSHOT }o--o{ PRUNED_SNAPSHOT : "parents gone from snapshots/"
    SNAPSHOT ||--|{ FILE_ENTRY : "lists"
    FILE_ENTRY }o--|| OBJECT : "hash names"
    LABEL }o--|| SNAPSHOT : "names"
    DRIVE_RECORD }o--o| LIBRARY : "export_id"
    SNAPSHOT {
        hash id
        hash fingerprint
        json lineage
    }
    FILE_ENTRY {
        string path
        int size
        int mtime
    }
    DRIVE_RECORD {
        uuid id
        string role
        path last_mount
    }
```

Source: [`crates/locallibrary/src/vault.rs`](../../../../crates/locallibrary/src/vault.rs), [`crates/locallibrary/src/tree.rs`](../../../../crates/locallibrary/src/tree.rs)

## Inside the vault folder

What the vault keeps, by what it's for. `~/Library/Application Support/locallibrary` on a Mac, or `--vault` and `$LOCALLIBRARY_VAULT`.

```mermaid
flowchart TD
    hub["Vault"]
    hub --> history["Export history<br/>vault.json, objects/, snapshots/, exports.json, labels.json, pruned.json"]
    hub --> yours["What you set<br/>settings.json, players.json, smart.json, sets.json, profile.json, mix.json,<br/>vault-prefs.json, shared-playlists.json"]
    hub --> registry["The registry<br/>drives.json"]
    hub --> worked["Worked out, kept to save time<br/>snapshots.idx, cache/, reports/, profile-document.json, flags.json"]
    hub --> player["The player<br/>tui.json, keybinds.json, keybinds.unpublished"]
    hub --> art["art embed's copies<br/>embed-undo-copies/"]
    hub --> plugins["Plugins<br/>plugins/ID/work/, plugins/ID/data/, scratch/, settings.json, plugins/settings.json, suggested.json, seen.json"]
    hub --> accounts["Accounts<br/>atmosphere.json, accounts.json, personal_space.json, and without a keychain atmosphere-session.json, secrets/"]
    hub --> copies["Its copies<br/>copies.json, and copy.json in a copy"]
    hub --> locks["Locks<br/>lock, drives.lock, accounts.lock, atmosphere.lock, views.lock, accounts/, plugins/suggested.lock, each scratch folder's .lock"]
    hub --> views["Open views<br/>views.json"]
    hub --> collection["Writes of rekordbox's collection<br/>collection/staged.json, collection/written.json, collection/backups/"]
    history ~~~ player
    yours ~~~ art
    worked ~~~ plugins
    player ~~~ accounts
    art ~~~ copies
    plugins ~~~ locks
    accounts ~~~ views
```

Source: [`crates/locallibrary/src/vault.rs`](../../../../crates/locallibrary/src/vault.rs), [`crates/locallibrary/src/plugin/settings.rs`](../../../../crates/locallibrary/src/plugin/settings.rs), [`crates/locallibrary/src/plugin/accounts/kept.rs`](../../../../crates/locallibrary/src/plugin/accounts/kept.rs), [`crates/locallibrary/src/atmosphere/session_store.rs`](../../../../crates/locallibrary/src/atmosphere/session_store.rs), [`crates/locallibrary/src/flags.rs`](../../../../crates/locallibrary/src/flags.rs), [`crates/locallibrary/src/audio_cache.rs`](../../../../crates/locallibrary/src/audio_cache.rs), [`crates/locallibrary/src/offsite.rs`](../../../../crates/locallibrary/src/offsite.rs), [`crates/locallibrary/src/view.rs`](../../../../crates/locallibrary/src/view.rs), [`crates/locallibrary/src/publish/lists.rs`](../../../../crates/locallibrary/src/publish/lists.rs), [`crates/locallibrary/src/collection_write.rs`](../../../../crates/locallibrary/src/collection_write.rs)

## Inside a drive

Each kind of file on a drive, and what locallibrary does with it.

```mermaid
flowchart LR
    db["PIONEER/rekordbox/<br/>export.pdb, exportExt.pdb,<br/>exportLibrary.db and its WAL"] --> export["Export: synced,<br/>saved in snapshots"]
    anlz["PIONEER/USBANLZ/"] --> export
    art["PIONEER/Artwork/"] --> export
    audio["Contents/, and audio the<br/>database names elsewhere"] --> export
    other["Anything else under PIONEER/"] --> export
    settings["PIONEER/*SETTING*.DAT"] --> profile["Only the settings profile's<br/>commands write them, never a sync"]
    identity["PIONEER/DeviceLibBackup/"] --> stays["Stays with the drive: never copied,<br/>deleted or fingerprinted"]
    extracted["PIONEER/extracted/"] --> stays
    players["LOG, CDJ, MPJ, TRASHBOX, RBFLTR.DAT,<br/>playlists3*.sync"] --> stays
    shm["exportLibrary.db-shm"] --> rebuilt["Never copied, deleted with<br/>the database it belongs to"]
    outside["Anything else outside<br/>PIONEER/ and Contents/"] --> left["Left alone, but for<br/>the commands made for it"]
```

Source: [`crates/locallibrary/src/paths.rs`](../../../../crates/locallibrary/src/paths.rs), [`crates/locallibrary/src/sync.rs`](../../../../crates/locallibrary/src/sync.rs), [`crates/locallibrary/src/settings.rs`](../../../../crates/locallibrary/src/settings.rs)

## The .locallibrary folder

What locallibrary keeps on each drive for itself.

```mermaid
flowchart LR
    state[(".locallibrary/")] --> id["state.json<br/>identity, export, lineage, the write marker"]
    state --> index["index.json<br/>hash cache by size and modification time"]
    state --> lock["lock<br/>one writer per drive"]
    state --> edits["edits.json<br/>the journal of edits"]
    state --> staged["artwork/, waveforms/<br/>files the journal's edits name"]
    state --> undo_copies["undo-copies/ID/<br/>undo-copy.json, carried.json, files as they were"]
    state --> pack["pack.json<br/>what it was packed from"]
    state --> collection["collection.json<br/>what it was exported from"]
    state --> transcodes["transcodes.json<br/>the copies pack made"]
    state --> writing["writing.json<br/>the new files a write is making"]
    state --> speed["speed.json<br/>how fast the drive writes"]
```

Source: [`crates/locallibrary/src/device.rs`](../../../../crates/locallibrary/src/device.rs), [`crates/locallibrary/src/undo_copy.rs`](../../../../crates/locallibrary/src/undo_copy.rs), [`crates/locallibrary/src/edit.rs`](../../../../crates/locallibrary/src/edit.rs), [`crates/locallibrary/src/pack.rs`](../../../../crates/locallibrary/src/pack.rs), [`crates/locallibrary/src/pack/transcode.rs`](../../../../crates/locallibrary/src/pack/transcode.rs), [`crates/locallibrary/src/collection_export.rs`](../../../../crates/locallibrary/src/collection_export.rs), [`crates/locallibrary/src/writing.rs`](../../../../crates/locallibrary/src/writing.rs), [`crates/loclib-drive-speed/src/lib.rs`](../../../../crates/loclib-drive-speed/src/lib.rs)

## Saving a drive with pull

How one named drive becomes a snapshot. `pull` given an export's name, or no drive, chooses as `watch --pull` does, and warns in the cases where this path refuses.

```mermaid
flowchart TD
    locks["Lock the vault and the drive.<br/>A write cut off refuses, without --force"] --> scan["Adopt it, scan it, fingerprint it"]
    scan --> export["Find its export, or start one"]
    export --> head{"Against the<br/>export's head"}
    head -->|same| linked["Up to date: link the drive"]
    head -->|"older"| older["Refused: push to update it"]
    head -->|"diverged"| diverged["Refused: force it,<br/>or pull into another export"]
    head -->|"no head yet, descends,<br/>or --force"| import["Import each library file,<br/>reading only what the vault lacks"]
    import --> twin{"With vault copy-on-write on: audio the vault lacks that<br/>rekordbox's collection holds on the vault's volume?"}
    twin -->|"yes, by size then content"| clone["Cloned from the collection's file,<br/>taking no space of its own"]
    twin -->|no| copied["From the drive"]
    clone --> save["Flush, save the snapshot, move the head"]
    copied --> save
    save --> link["Link the drive: lineage and registry"]
```

Source: [`crates/locallibrary/src/sync.rs`](../../../../crates/locallibrary/src/sync.rs), [`crates/locallibrary/src/device.rs`](../../../../crates/locallibrary/src/device.rs), [`crates/locallibrary/src/twins.rs`](../../../../crates/locallibrary/src/twins.rs), [`crates/locallibrary/src/vault.rs`](../../../../crates/locallibrary/src/vault.rs), [`src/vault_cmd.rs`](../../src/vault_cmd.rs)

## Writing a snapshot with export push

How any snapshot gets back onto a drive.

```mermaid
flowchart TD
    which["The snapshot named,<br/>else the export's head"] --> scan["Scan the drive"]
    scan --> unsaved{"Its state in the vault,<br/>or behind the snapshot?"}
    unsaved -->|"no, no --force"| refused["Refused: pull it first"]
    unsaved -->|"yes, or --force"| plan["Plan the files to copy and delete"]
    plan --> stored{"Does the vault hold<br/>every file to copy?"}
    stored -->|no| lacks["Refused, naming the tracks:<br/>see vault verify"]
    stored -->|yes| estimate["A big write to an external drive says how long<br/>it'll take, timing the drive first if it needs to"]
    estimate --> confirm["Confirm"]
    confirm --> copy["Copy from the vault's objects,<br/>as a sync copies"]
    copy --> lineage["The drive takes on the snapshot's<br/>lineage and export"]
    lineage --> register["Update the registry"]
```

Source: [`crates/locallibrary/src/sync.rs`](../../../../crates/locallibrary/src/sync.rs), [`crates/locallibrary/src/api/drive_speed.rs`](../../../../crates/locallibrary/src/api/drive_speed.rs), [`crates/loclib-drive-speed/src/lib.rs`](../../../../crates/loclib-drive-speed/src/lib.rs), [`src/export_group_cmd.rs`](../../src/export_group_cmd.rs)

## Copies of the vault

Where a vault can be copied, and how a copy comes back.

```mermaid
flowchart TD
    vault[("Vault")] -->|"vault copy DIR"| folder["A folder: NAS, disk, cloud folder"]
    vault -->|"vault copy --to PLUGIN:DESTINATION"| dest["A plugin's vault destination"]
    vault -->|"vault serve, code printed"| peer["Another computer's vault fetch"]
    folder -->|"--vault DIR reads it"| reader["locallibrary, reading the copy"]
    dest -->|"vault restore --from"| vault
    dest -->|"drive verify --from --repair"| drive["A damaged drive"]
    order["Order of a copy: files, then snapshots<br/>with all their files, then exports.json"] -.-> folder
    order -.-> dest
    leftout["Never copied: accounts, plugins' folders,<br/>mix.json, vault-prefs.json, tui.json, keybinds.json,<br/>embed-undo-copies/, views.json, locks, caches, reports"] -.-> folder
    leftout -.-> dest
```

Source: [`crates/locallibrary/src/offsite.rs`](../../../../crates/locallibrary/src/offsite.rs), [`crates/locallibrary/src/plugin/destinations.rs`](../../../../crates/locallibrary/src/plugin/destinations.rs), [`crates/locallibrary/src/scrub.rs`](../../../../crates/locallibrary/src/scrub.rs), [`src/vault_cmd.rs`](../../src/vault_cmd.rs)

## Serving a vault to another computer

How `vault serve` and `vault fetch` copy snapshots over iroh. With `--local` nothing goes through a relay.

```mermaid
sequenceDiagram
    participant S as vault serve
    participant R as n0 relay, when needed
    participant F as vault fetch
    S->>S: Print a code: iroh ticket and a token for this run
    F->>S: Connect, directly or through the relay
    F->>S: locallibrary/vault/1, with the token
    S-->>F: Catalog: exports, snapshots, labels
    loop Each snapshot and file this vault lacks
        F->>S: Ask by hash, one stream each
        S-->>F: Its bytes, hashed on arrival
    end
    F->>F: Save manifests, exports, labels
```

Source: [`crates/locallibrary/src/peers/mod.rs`](../../../../crates/locallibrary/src/peers/mod.rs), [`crates/locallibrary/src/peers/serve.rs`](../../../../crates/locallibrary/src/peers/serve.rs), [`crates/locallibrary/src/peers/fetch.rs`](../../../../crates/locallibrary/src/peers/fetch.rs), [`crates/locallibrary/src/catalog.rs`](../../../../crates/locallibrary/src/catalog.rs)

## What a fetch does to each export

`vault fetch` and `vault restore --from`: what each export comes to. Nothing this vault has is replaced.

```mermaid
flowchart LR
    fetch["Each export the<br/>other vault has"] -->|"not here"| added["added"]
    fetch -->|"theirs is newer"| updated["updated: the latest moves on"]
    fetch -->|"same, or this one newer"| same["up_to_date"]
    fetch -->|"both changed"| diverged["diverged: keeps its latest,<br/>theirs beside it"]
    fetch -->|"their latest can't be had"| unavailable["unavailable: left as it was"]
```

Source: [`crates/locallibrary/src/catalog.rs`](../../../../crates/locallibrary/src/catalog.rs), [`crates/locallibrary/src/offsite.rs`](../../../../crates/locallibrary/src/offsite.rs), [`crates/locallibrary/src/peers/fetch.rs`](../../../../crates/locallibrary/src/peers/fetch.rs)

## Pruning and collecting

What `vault prune` keeps, and what `vault gc` frees.

```mermaid
flowchart TD
    prune["vault prune"] --> keep["Keeps each export's latest, labeled ones,<br/>what each drive in use last held, the newest with<br/>each history list, those it can't read, and what<br/>--keep-last, --keep-daily, --keep-weekly ask for"]
    keep --> gone["The rest go, their parents kept in pruned.json"]
    keep --> views["Warns first of an open view of one that goes"]
    gone -->|"then, in the same run"| gc["vault gc"]
    gc --> freed["Deletes snapshots of no export (not labeled,<br/>a head, or a kept one's parent), objects no snapshot<br/>uses, what cut-off writes left, unread caches,<br/>plugins' abandoned scratch folders"]
```

Source: [`crates/locallibrary/src/retention.rs`](../../../../crates/locallibrary/src/retention.rs), [`crates/locallibrary/src/vault.rs`](../../../../crates/locallibrary/src/vault.rs), [`crates/locallibrary/src/api/snapshots.rs`](../../../../crates/locallibrary/src/api/snapshots.rs), [`crates/locallibrary/src/view.rs`](../../../../crates/locallibrary/src/view.rs)

## Browsing a snapshot

How `vault browse` opens a past version of a drive as a folder, with nothing copied, and how it's removed. Not on Windows.

```mermaid
flowchart TD
    browse["vault browse SNAPSHOT"] --> folder["A temporary folder, or a new<br/>or empty one with --to"]
    folder --> listed["Listed in views.json, under views.lock"]
    listed --> links["The snapshot's drive tree as links into the vault:<br/>hard links on the vault's disk, symlinks elsewhere"]
    links --> sealed["Each stored file it links and each folder made read-only.<br/>A disk that can't keep that refuses"]
    sealed --> keep{"--keep?"}
    keep -->|no| wait["Removed on Ctrl-C"]
    keep -->|yes| left["Stays until vault unbrowse"]
    views["vault views"] -.->|"lists them, with broken links"| listed
    unbrowse["vault unbrowse, one or all"] --> removed["Its links and folders deleted, files someone<br/>added left, its entry dropped"]
    left --> unbrowse
    prune["vault prune of its snapshot"] --> warned["Warns, then goes ahead: symlinks to files nothing<br/>else uses break, hard links hold their space"]
```

Source: [`crates/locallibrary/src/view.rs`](../../../../crates/locallibrary/src/view.rs), [`crates/locallibrary/src/fsutil.rs`](../../../../crates/locallibrary/src/fsutil.rs), [`crates/locallibrary/src/retention.rs`](../../../../crates/locallibrary/src/retention.rs), [`src/vault_cmd.rs`](../../src/vault_cmd.rs)

## Watching drives

What `watch` does with each drive, and the same from the sidecar's `watch.start`.

```mermaid
flowchart TD
    poll["Poll volumes each second"] --> settle["Plugged in or changed:<br/>wait until it's still for 5 s"]
    settle --> ours{"In an export the vault has,<br/>not archive or retired?"}
    settle -->|"in use: says so, looks again.<br/>--once gives up after 60 s"| settle
    ours -->|no| skip["Skipped, and why"]
    ours -->|yes| next{"Against the<br/>newest snapshot"}
    next -->|"older, another export,<br/>diverged otherwise"| skip
    next -->|"saved beside it already"| done["Up to date, no group sync"]
    next -->|identical| saved["Up to date"]
    next -->|newer| pull["--pull: pull it.<br/>Without: say so"]
    next -->|"only players changed it"| beside["--pull: pull beside the newest.<br/>Without: say so"]
    saved --> group["--sync-group: sync the export's other<br/>drives, if newest with confidence"]
    pull -->|pulled| group
```

Source: [`crates/locallibrary/src/api/autopull.rs`](../../../../crates/locallibrary/src/api/autopull.rs), [`crates/locallibrary/src/watch/mod.rs`](../../../../crates/locallibrary/src/watch/mod.rs), [`src/watch_cmd.rs`](../../src/watch_cmd.rs), [`src/autostart.rs`](../../src/autostart.rs)

## A drive's life

The states a drive goes through in the vault's registry and on the drive. `drive format` keeps its identity and empties its lineage. `drive forget` takes it out of the registry, and the next write puts it back.

```mermaid
stateDiagram-v2
    state "No identity" as Unknown
    state "Has an identity" as Adopted
    state "In an export" as Member
    state "Lost its identity" as Lost
    state "Identity shared with a copy" as Twin
    [*] --> Unknown
    Unknown --> Adopted: drive adopt
    Unknown --> Member: pull, sync, push, setup, provision
    Adopted --> Member: pull, sync, push
    Adopted --> Retired: drive retire
    Member --> Retired: drive retire
    Retired --> Member: --undo
    Member --> Lost: erased elsewhere
    Lost --> Member: drive adopt --as, setup
    Lost --> Adopted: drive adopt
    Member --> Twin: copied by another tool
    Twin --> Member: drive reidentify
```

Source: [`crates/locallibrary/src/fleet.rs`](../../../../crates/locallibrary/src/fleet.rs), [`crates/locallibrary/src/device.rs`](../../../../crates/locallibrary/src/device.rs), [`crates/locallibrary/src/api/drives.rs`](../../../../crates/locallibrary/src/api/drives.rs)

## Checking drives

What each health command reads, and what it adds up to.

```mermaid
flowchart LR
    status["status"] --> lineage["Lineage, the registry,<br/>settings drift"]
    check["check"] --> db["Databases, files, history saved,<br/>what each player reads"]
    doctor["doctor"] --> files["Duplicates, missing and orphaned<br/>files, analysis elsewhere, drift,<br/>large files, --audio"]
    doctor --> unanalyzed["Tracks never analyzed,<br/>never a problem"]
    doctor -->|"--analyze"| opinions["Opinions on tempo, key<br/>and level, never a problem"]
    verify["drive verify"] --> bytes["Every byte against a snapshot<br/>or the hash cache"]
    fsck["drive fsck"] --> os["The OS's file system check"]
    storeverify["vault verify"] --> objects["Every stored file against its hash,<br/>every snapshot against its id"]
    check --> plugins["Plugins' checks"]
    doctor --> plugins
    db --> four["Exit 4 on problems"]
    files --> four
    bytes --> four
    os --> four
    objects --> four
    plugins --> four
```

Source: [`crates/locallibrary/src/check.rs`](../../../../crates/locallibrary/src/check.rs), [`crates/locallibrary/src/doctor.rs`](../../../../crates/locallibrary/src/doctor.rs), [`crates/locallibrary/src/scrub.rs`](../../../../crates/locallibrary/src/scrub.rs), [`crates/locallibrary/src/fscheck.rs`](../../../../crates/locallibrary/src/fscheck.rs), [`crates/locallibrary/src/fleet.rs`](../../../../crates/locallibrary/src/fleet.rs), [`crates/locallibrary/src/vault.rs`](../../../../crates/locallibrary/src/vault.rs)

## Repairing a drive

What `drive verify` compares with, and what `--repair` writes back.

```mermaid
flowchart TD
    verify["drive verify reads every byte"] --> refs["Against a snapshot of this state, else the hash cache<br/>of what was written or verified, else an older snapshot,<br/>else what a scan read, which shows a change, never a match"]
    verify --> db["exportLibrary.db and its WAL: against a snapshot<br/>holding the same export, whatever their bytes"]
    refs --> found["Damaged, unreadable, missing"]
    db --> found
    found -->|"--repair"| again["Each checked again: intact, or<br/>no good copy, is skipped"]
    again --> source["A copy from the vault, --against a drive,<br/>or --from a destination, fetched first"]
    source --> write["The one write routine, no undo copy,<br/>each copy checked as it's staged"]
    write --> back["Read back against its hash"]
```

Source: [`crates/locallibrary/src/scrub.rs`](../../../../crates/locallibrary/src/scrub.rs), [`crates/locallibrary/src/api/drives.rs`](../../../../crates/locallibrary/src/api/drives.rs), [`src/drive_cmd.rs`](../../src/drive_cmd.rs)

## Clearing a drive

The two commands that remove what nothing needs.

```mermaid
flowchart TD
    fix["doctor --fix-orphans"] --> orphans["Audio, analysis and artwork<br/>no track in either database uses"]
    orphans --> commit["Confirmed, then the one write routine: with an undo copy,<br/>undo takes it back, copied onto clones"]
    tidy["drive tidy"] --> clutter["._*, .DS_Store, Thumbs.db, .TemporaryItems,<br/>Spotlight, .fseventsd, cut-off temp files, the files<br/>a cut-off write noted, the trash with --empty-trash"]
    clutter --> gone["Confirmed, then deleted: no undo copy.<br/>It reaches outside PIONEER/ and Contents/"]
```

Source: [`crates/locallibrary/src/doctor.rs`](../../../../crates/locallibrary/src/doctor.rs), [`crates/locallibrary/src/api/doctor.rs`](../../../../crates/locallibrary/src/api/doctor.rs), [`crates/locallibrary/src/tidy.rs`](../../../../crates/locallibrary/src/tidy.rs), [`crates/locallibrary/src/writing.rs`](../../../../crates/locallibrary/src/writing.rs), [`crates/locallibrary/src/paths.rs`](../../../../crates/locallibrary/src/paths.rs)

## What's using a drive

What `drive space` reports.

```mermaid
flowchart TD
    space["drive space"] --> walk["Walks the whole volume, by kind: audio, analysis, artwork,<br/>databases, My Settings, undo copies, recordings, clutter, trash,<br/>audio copied by hand"]
    space --> forecast["With the vault: the export's growth<br/>across its snapshots, and when it fills"]
    space --> fits["Whether it fits on the export's other drives,<br/>with 200 MB left for players"]
```

Source: [`crates/locallibrary/src/space.rs`](../../../../crates/locallibrary/src/space.rs), [`src/drive_cmd.rs`](../../src/drive_cmd.rs)

## Recordings and firmware

Files that live outside the export, in a drive's root.

```mermaid
flowchart TD
    recordings["drive recordings: XDJ-AZ and OPUS-QUAD<br/>MASTER REC files, listed"] -->|"--copy-to"| copied["Copied here, every byte checked,<br/>a tracklist beside it if asked"]
    copied -->|"--delete, confirmed"| deleted["Deleted from the drive once verified: no undo copy"]
    firmware["drive firmware FILE.UPD"] --> rules["Checks its name, the drive's partitions<br/>and file system, other update files"]
    rules -->|"a problem, no --force"| refused["Refused"]
    rules -->|"confirmed"| staged["Copied to the root: no undo copy"]
    staged -->|"--remove, after updating"| removed["Update files removed"]
```

Source: [`crates/locallibrary/src/recordings.rs`](../../../../crates/locallibrary/src/recordings.rs), [`crates/locallibrary/src/firmware.rs`](../../../../crates/locallibrary/src/firmware.rs), [`src/drive_cmd.rs`](../../src/drive_cmd.rs)
