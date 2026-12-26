# locallibrary

locallibrary looks after your rekordbox library and the USB drives that carry it. If you export
from rekordbox to a USB drive and play from it on CDJs or XDJs, it can:

- keep every copy of your library identical to the drive you export to, copying only what changed;
- tell you which drive is newest, and why;
- keep a history of your library on your computer, so a lost or broken drive can be rebuilt from
  any earlier state;
- edit playlists, tags, cues, ratings and cover art right on your drives, without going back to
  rekordbox, and make those edits again after rekordbox's next export replaces them;
- check drives before a set, down to the tracks a particular player won't load;
- keep the history lists players record, which rekordbox deletes when it imports them, and turn
  them into tracklists for Mixcloud, YouTube or a CUE sheet;
- set the same player and mixer My Settings on every drive;
- format drives the way players read them.

It runs in a terminal (Terminal on macOS). Typing `locallibrary` on its own opens a player where
you can browse your library and listen to it the way a CDJ shows it.

## What you need

- A Mac. Linux and Windows are experimental (see [Platforms](#platforms)).
- rekordbox, exporting to USB drives. locallibrary reads and writes the drives; it never
  changes rekordbox's own collection.
- Some comfort typing commands in a terminal. You don't need to write code.

## Install

There's no ready-made download yet. Until there is, you build it on your own computer. On a Mac:

1. Install Apple's command line tools, which include `git` and what Rust needs to build. If
   they're already installed, this says so.

   ```bash
   xcode-select --install
   ```

2. Install Rust, the language locallibrary is written in, and follow its prompts:

   ```bash
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
   ```

3. Open a new Terminal window, then download locallibrary and build it. The first build takes
   several minutes.

   ```bash
   git clone https://github.com/cutenode/localnetwork.git
   cargo install --path localnetwork/apps/locallibrary --locked
   ```

4. Check it worked:

   ```bash
   locallibrary --version
   ```

From locallibrary 0.1.0 on it will be one command (or `brew install cutenode/tap/locallibrary`).
[Installing locallibrary](docs/install.md) covers Linux, Windows, the build's features and tab
completion for your shell.

## Getting started

Plug in your rekordbox drives, then run:

```bash
locallibrary setup
```

`setup` asks a few questions as it goes:

1. which of the plugged-in drives are copies of your library, and what to call the export (the
   one they're in already, else "My export"). Drives keep their volume names;
2. which drive rekordbox exports to (your primary), and what the others are for: a backup, a
   drive you take to sets, or an archive that's never written to;
3. whether to start your library in the vault: the primary first, then the drives that hold the
   same library, but archives;
4. whether to copy the primary's My Settings into your settings profile, set the name players
   show for each drive and your contact details, and remember which player models you play on;
5. whether to save drives into the vault whenever they're plugged in from then on, syncing the
   other copies plugged in.

Every change shows what it will do and asks first. It ends with the commands you'll use most.

## Everyday use

| When | Run |
| --- | --- |
| You want to see your library, its drives and whether they're up to date | `locallibrary status` |
| rekordbox just exported to your primary drive | `locallibrary refresh` (puts back your edits and settings, saves it in the vault; `--sync` also updates your other drives) |
| You want every drive to match the newest one | `locallibrary sync` |
| You want your library on another computer | `locallibrary vault serve` here, then `locallibrary vault fetch <code>` there |
| You want your library without a drive rekordbox exported to | `locallibrary collection export ~/rekordbox-export`, then `locallibrary pull ~/rekordbox-export` |
| You want every drive saved in the vault as soon as it's plugged in | `locallibrary watch --install` |
| It's the night before a set | `locallibrary prep` (saves, syncs, checks and ejects your library's drives), or `g` in the player's Prepare |
| You want to check your drives for a particular player | `locallibrary check --players CDJ-3000X,CDJ-2000NXS2` |
| You changed your mind about the last change | `locallibrary undo` |
| You want to browse and listen | `locallibrary` |
| You want a past version of a drive as a folder, nothing copied | `locallibrary vault browse <snapshot>` |
| You want to know what a command does | `locallibrary help sync` |
| Something went wrong | `locallibrary bug` (reports it, with your version and system filled in) |

With one export plugged in, the commands above need nothing more. Edits name the export:
`locallibrary playlist new Home Friday` makes the playlist on its newest drive, then copies that
onto the other drives of the export that are plugged in (one with changes of its own is left
alone, and the plan says so). Where you mean one particular drive, give its name (its volume name,
such as `REKORDBOX`) or its mount path. `locallibrary --help` lists every command by what it's for.

## Is it safe?

- Every command that changes an export on a drive shows its plan first and asks, but for `watch`,
  which you opt into. If the drive changed in between (rekordbox exported again, say), it writes
  nothing and asks you to plan again. A dry run writes nothing. Otherwise the one thing written
  before you say yes is a short test of a drive's speed, in its `.locallibrary/`, which the plan
  mentions and which is removed after ([Speed](docs/drives.md#speed)).
- Edits, merges and other changes to an export made in place keep an undo copy first, and `locallibrary undo` takes
  the last one back. A `sync` or `export push` keeps no undo copy: it replaces the export, and `undo`
  refuses after it.
- It only writes inside the drive's `PIONEER/` and `Contents/` folders (and its own
  `.locallibrary/`), apart from a few commands made for it, such as `drive tidy`, which list what
  they touch. Your other files on the drive are left alone.
- `sync` won't copy one drive over another unless it can tell which is newer, and nothing writes
  to a drive you marked as an archive unless you say so.
- A sync cut off part way (a pulled plug, Ctrl-C) leaves a drive players can still read, unless it
  ran with `--delete-first`, and running it again finishes the job.
- Quitting the player while it writes to a drive waits for the write to finish (esc to stay). A
  job past the point where it can safely stop says "can't stop now" instead of offering esc to
  cancel.

[Safety](docs/how-it-works.md#safety) has the full list.

## Words used here

| Word | Meaning |
| --- | --- |
| library | your music, playlists and analysis, as rekordbox keeps them on your computer |
| export | what one drive holds: the tracks and playlists exported from your library; most commands take an export's name |
| drive | a USB drive or SD card holding a copy of an export (a clone of it) |
| lead clone | the drive a command given an export's name uses: the newest of its drives plugged in (the primary when they're identical or can't be ordered) |
| vault | the folder on your computer where locallibrary keeps the history of your exports (`~/Library/Application Support/locallibrary` on a Mac) |
| snapshot | one saved state of an export in the vault; `locallibrary pull` makes one |
| primary, backup, set, archive | a drive's role: the one rekordbox exports to, copies of it, drives you take to sets, and drives never written to |
| history | a play history list a player recorded on the drive; commands call it a session |
| set | what you played on a night, which you declare from one or more histories or a recording |
| My Settings | player and mixer settings (quantize, jog mode, fader curves...) players load from the drive |
| My Tags | rekordbox's track tags, which players filter by |
| `export.pdb`, OneLibrary | the two databases rekordbox 7 writes on a drive: most players read `export.pdb`; the CDJ-3000X, OPUS-QUAD, XDJ-AZ and a few others read only OneLibrary. locallibrary keeps both up to date |

## Guides

- [Commands](docs/commands.md): every command, its output, exit status and JSON
- [The player](docs/player.md): the terminal player and its keys
- [The vault](docs/vault.md): snapshots, saving drives as they're plugged in, pruning, off-site
  copies
- [Editing your library](docs/editing.md): after rekordbox exports, playlists, tracks, filters, My
  Tags, cues, cover art
- [My Settings](docs/settings.md): one settings profile for every drive, and taking everything you
  set to another computer
- [Sets, history and mixes](docs/sets.md): checking drives before a set, histories, sets, recorded
  mixes, your DJ profile
- [Drives](docs/drives.md): your library's drives, roles, health, space, formatting, the doctor's
  report
- [Atmosphere account](docs/account.md): signing in, publishing sets, settings and your
  profile, feature flags, and reporting bugs
- [rekordbox and other DJ software](docs/other-software.md): rekordbox's own collection, Traktor,
  Serato and Engine DJ
- [Plugins](docs/plugins.md): what plugins add, and where it shows up
- [How it works](docs/how-it-works.md): the design, safety and known limitations

Building on locallibrary: [the JSON-RPC sidecar](docs/sidecar.md) for desktop apps, and
[Contributing](CONTRIBUTING.md) for working on the code.

## Crates for other DJ tools

Some of locallibrary's parts are Rust crates of their own, which don't depend on locallibrary:

- [loclib-progress](../../crates/loclib-progress): progress events and cancellation for long-running work
- [loclib-model](../../crates/loclib-model): tracks, playlists, library diffs, Camelot keys and a track's
  analysis (beat grid, cues, waveforms, phrases)
- [loclib-equipment](../../crates/loclib-equipment): what each Pioneer DJ / AlphaTheta player and mixer
  reads from a USB drive, with sources, also as JSON
- [loclib-capacity](../../crates/loclib-capacity): catching fake-capacity USB drives and cards by
  writing and reading back test regions across the whole disk
- [loclib-drive-speed](../../crates/loclib-drive-speed): how long a write to a USB drive or card will
  take, from its rate and its file and folder costs, measured on it by a short test
- [loclib-format](../../crates/loclib-format): finding external disks and formatting them with the
  system's own tools, and writing FAT32 at any size up to 2 TiB, with the cluster size you choose
- [loclib-disk](../../crates/loclib-disk): checking, repairing and ejecting drives with the
  system's own tools
- [loclib-mysettings](../../crates/loclib-mysettings): reading and writing the My Settings files
  players load from a drive
- [loclib-sqlcipher](../../crates/loclib-sqlcipher): decrypting and encrypting SQLCipher 4 databases
  (rekordbox's OneLibrary and collection) in pure Rust, with their write-ahead log replayed
- [loclib-rekordbox-db](../../crates/loclib-rekordbox-db): reading and editing rekordbox's
  OneLibrary database (`exportLibrary.db`) on USB drives, and reading its collection (`master.db`)
- [loclib-anlz](../../crates/loclib-anlz): reading and writing rekordbox's analysis files: beat
  grids, cues, waveforms, phrases and the audio path
- [loclib-tracklist](../../crates/loclib-tracklist): reading M3U, CSV, rekordbox and plain-text
  tracklists, and finding their tracks in a library
- [loclib-audio](../../crates/loclib-audio): decoding tracks and recordings without trusting their
  headers, and resampling them as they stream
- [loclib-mixid](../../crates/loclib-mixid): which known tracks a recorded mix plays, when and at what
  speed
- [loclib-aup](../../crates/loclib-aup): reading Audacity projects (`.aup3`, `.aup4`): tags, labels,
  and the audible tracks mixed to mono
- [loclib-transcode](../../crates/loclib-transcode): which copy of a file a set of players needs,
  and lossless copies (AIFF, WAV, FLAC) that keep cue points in time
- [loclib-analysis](../../crates/loclib-analysis): a second opinion on tempo and key, loudness and
  clipping, three-band waveforms, and scoring analyzers against annotated datasets
- [loclib-interop](../../crates/loclib-interop): writing a library for Traktor, Serato and Engine DJ,
  and reading Traktor's back
- [loclib-waveform](../../crates/loclib-waveform): ratatui widgets for waveforms, cues, phrases, a
  spectrum and cover art, and the analysis that turns what's playing into a spectrum and a scope
- [loclib-plugin](../../crates/loclib-plugin): the plugin protocol (JSON-RPC over stdio), the
  plugin manifest, and an SDK for writing plugins in Rust

They aren't on crates.io yet.

## Platforms

locallibrary is developed and used on macOS. Linux and Windows are experimental and untested on
hardware: most commands only read and write files and should work the same, but the ones that
drive the operating system's disk tools (formatting, ejecting, file system checks) have only ever
run on macOS. [Platforms](docs/install.md#platforms) has the details.

## Credits

- [rekordbox-pdb-rs](https://github.com/fragmede/rekordbox-pdb-rs) (MIT): `export.pdb` reading and
  editing, vendored with our patches as
  [loclib-pdb](../../vendor/rekordbox-pdb).
- [rekordcrate](https://github.com/Holzhaus/rekordcrate) and [Deep Symmetry's
  crate-digger](https://github.com/Deep-Symmetry/crate-digger): the reverse-engineered formats this
  builds on.
- [pyrekordbox](https://github.com/dylanljones/pyrekordbox): the OneLibrary database key and schema,
  and `master.db`'s key and tables.
- [jacquard](https://tangled.org/nonbinary.computer/jacquard) (MPL-2.0): AT Protocol OAuth, identity
  resolution and XRPC for Atmosphere account sign-in.
- [baken](https://github.com/M-Igashi/baken) (MIT): byte-level cue sections from a real rekordbox 7
  export, used to test the cue writer.
- Other DJ software's formats as their communities document them:
  [traktor-nml-utils](https://github.com/wolkenarchitekt/traktor-nml-utils) (a collection Traktor
  wrote), [serato-tags](https://github.com/Holzhaus/serato-tags) (MIT; its `Serato Markers2` test
  data checks the encoder), [serato-tools](https://github.com/bvandrc/serato-tools) and the [mixxx
  wiki](https://github.com/mixxxdj/mixxx/wiki/Serato-Database-Format) (crates), and
  [libdjinterop](https://github.com/xsco/libdjinterop) (Engine DJ's library schema).

## License

MIT: see [LICENSE](LICENSE). The vendored rekordbox-pdb (loclib-pdb) is MIT as well
([its license](../../vendor/rekordbox-pdb/LICENSE)), and the test fixtures carry their own
([fixtures README](../../crates/locallibrary/tests/fixtures/README.md)). The release archives
include `THIRD-PARTY-NOTICES.md`, the licenses of every crate the binary is built from
([Releasing](CONTRIBUTING.md#releasing)).

## Diagrams

How locallibrary is put together, drawn from its code.

- Overview and commands: [How the parts connect](#how-the-parts-connect), [What the binary is built from](#what-the-binary-is-built-from), [How a run starts](#how-a-run-starts), [Exit status](#exit-status), [Commands by heading](#commands-by-heading), [Everyday commands](#everyday-commands), [Drive commands](#drive-commands), [Library and vault commands](#library-and-vault-commands), [Editing commands](#editing-commands), [Plays and players commands](#plays-and-players-commands), [Other commands](#other-commands)
- [Changing drives](docs/diagrams/changing-drives.md): plans, the write routine, syncs, undo, edits and jobs
- [The vault and drives](docs/diagrams/vault-and-drives.md): what's in the vault and on a drive, pull, push, copies, browsing and checks
- [Library data](docs/diagrams/data.md): reading a library, My Settings, sets, mixes and the DJ profile
- [The player](docs/diagrams/player.md): first run, views, panes, jobs, threads, playback, the queue, deck controls, plugins, dialogs waiting their turn and what it remembers
- [Plugins](docs/diagrams/plugins.md): loading, hooks, what a plugin can reach, events and services
- [The sidecar](docs/diagrams/sidecar.md): its lifecycle, requests, plans, every method and its contract
- [Accounts](docs/diagrams/accounts.md): the DJ account, token exchange, keys and access
- [Publishing and services](docs/diagrams/publishing-and-services.md): records, sets, bug reports, online services and other programs

### How the parts connect

The front ends, the library crate they share (locallibrary-core), and what it reads and writes.

```mermaid
flowchart TD
    you["You, in a terminal"] --> cli["Command line"]
    you --> player["Player"]
    gui["GUI front end"] -->|"JSON-RPC over stdio"| sidecar["Sidecar<br/>locallibrary rpc"]
    login["Log in"] -->|"launchd or systemd"| watch["locallibrary watch"]
    cli --> api["locallibrary-core<br/>locallibrary::api"]
    player --> api
    sidecar --> api
    watch --> api
    rekordbox["rekordbox"] -->|"Export"| drives[("USB drives")]
    rekordbox --> master[("master.db<br/>cue edits only, rekordbox closed")]
    api --> drives
    api --> vault[("Vault")]
    api --> master
    api --> host["Plugin host"]
    host -->|"stdio: plugin serve ID,<br/>or a --dev-plugin program"| procs["Plugin processes"]
    host --> net["Online services"]
    api --> net
```

Source: [`src/main.rs`](src/main.rs), [`src/rpc.rs`](src/rpc.rs), [`src/tui/mod.rs`](src/tui/mod.rs), [`src/autostart.rs`](src/autostart.rs), [`src/plugins.rs`](src/plugins.rs), [`crates/locallibrary/src/api.rs`](../../crates/locallibrary/src/api.rs), [`crates/locallibrary/src/plugin.rs`](../../crates/locallibrary/src/plugin.rs)

### What the binary is built from

The crates the binary and locallibrary-core link.

```mermaid
flowchart LR
    bin["locallibrary binary<br/>apps/locallibrary"] --> core["locallibrary-core<br/>crates/locallibrary"]
    bin --> plugins["Built-in plugins<br/>plugins/, linked in"]
    bin --> wave["loclib-waveform<br/>the player's widgets, visualiser analysis"]
    bin --> sdk["loclib-plugin<br/>protocol, manifest, SDK"]
    core --> sdk
    core --> pdb["loclib-pdb<br/>export.pdb, rekordbox-pdb fork"]
    core --> set["loclib-mysettings<br/>My Settings files"]
    core --> rkdb["loclib-rekordbox-db<br/>OneLibrary, master.db"]
    rkdb --> sqlc["loclib-sqlcipher<br/>SQLCipher pages, WAL"]
    core --> sqlc
    core --> anlz["loclib-anlz<br/>analysis files"]
    core --> equip["loclib-equipment<br/>what players read"]
    core --> cap["loclib-capacity<br/>fake-capacity probe"]
    core --> speed["loclib-drive-speed<br/>how long a write takes"]
    core --> fmt["loclib-format<br/>disks, formatting, FAT32"]
    core --> disk["loclib-disk<br/>file-system checks, eject"]
    disk --> fmt
    core --> track["loclib-tracklist<br/>outside tracklists"]
    core --> mixid["loclib-mixid<br/>fingerprints, matcher"]
    core --> audio["loclib-audio<br/>decoding, resampling"]
    core --> aup["loclib-aup<br/>Audacity projects"]
    core -->|scoring only| sound["loclib-analysis<br/>tempo, key, loudness"]
    core --> trans["loclib-transcode<br/>copies for players"]
    core --> model["loclib-model<br/>loclib-progress"]
    plugins --> sdk
    plugins --> interop["loclib-interop<br/>other DJ software"]
    plugins --> sound
    plugins --> track
```

Source: [`Cargo.toml`](Cargo.toml), [`crates/locallibrary/Cargo.toml`](../../crates/locallibrary/Cargo.toml), [`build.rs`](build.rs)

### How a run starts

What `main` does before and after a command.

```mermaid
flowchart TD
    start["locallibrary ..."] --> direct{"Answered<br/>at once?"}
    direct -->|"a shell completing, --version alone,<br/>a built-in plugin's serve"| quick["Answer, exit"]
    direct -->|"no"| dev{"Plugins given with<br/>--dev-plugin load?"}
    dev -->|no| failed["Error, exit 1"]
    dev -->|"yes, or none given"| tree["Build the commands, with what plugins add,<br/>hiding what a flag that's off holds back"]
    tree --> parse{"Parses?"}
    parse -->|no| usage["Usage error, exit 2"]
    parse -->|yes| gated{"Behind a flag<br/>that's off?"}
    gated -->|"yes"| unavailable["Says it isn't available yet, exit 1"]
    gated -->|"no, or taking down"| kind["What was asked?"]
    kind -->|"nothing, in a terminal"| tui["Open the player"]
    kind -->|"nothing, elsewhere"| help["Usage, exit 2"]
    kind -->|"a plugin's command"| contributed["Run it through<br/>the plugin host"]
    kind -->|"a command"| run["Run it"]
    kind -->|"on macOS, a command that writes drives,<br/>from a terminal"| job["Run it as a launchd job of the copy<br/>launchd wrote, in this terminal;<br/>here if that fails"]
    tui --> stop["Stop plugins it started,<br/>exit with the outcome"]
    contributed --> stop
    run --> stop
    job --> stop
```

Source: [`src/main.rs`](src/main.rs), [`src/launchd.rs`](src/launchd.rs), [`src/help.rs`](src/help.rs), [`src/gates.rs`](src/gates.rs), [`src/completion.rs`](src/completion.rs), [`src/plugins.rs`](src/plugins.rs), [`src/plugin_cmd/contributed.rs`](src/plugin_cmd/contributed.rs)

### Exit status

What a command comes to, and the status it exits with. With `--json`, the same word is `outcome`, but a usage error's `outcome` is `error`, with `kind` `usage`.

```mermaid
flowchart LR
    done["A command ends"] --> ok["applied, nothing_to_do,<br/>dry_run"]
    done --> error["an error"]
    done --> usage["a usage error"]
    done --> no["declined, not_confirmed"]
    done --> problems["problems"]
    done --> partial["partial"]
    done --> cancelled["cancelled"]
    done --> conflict["conflict"]
    ok --> s0["0"]
    error --> s1["1"]
    conflict --> s1
    usage --> s2["2"]
    no --> s3["3"]
    problems --> s4["4"]
    partial --> s5["5"]
    cancelled --> s130["130"]
```

Source: [`src/output.rs`](src/output.rs), [`src/main.rs`](src/main.rs)

### Commands by heading

Every top-level command, under the headings `locallibrary --help` lists them by.

```mermaid
flowchart TD
    hub["locallibrary"]
    hub --> everyday["Everyday<br/>setup, status, refresh, prep, sync,<br/>pull, check, eject, undo, tui"]
    hub --> drives["Drives<br/>drive, provision, doctor, watch"]
    hub --> library["Library and vault<br/>tracks, export, library, vault, diff,<br/>collection, analyze"]
    hub --> editing["Editing<br/>playlist, track, tags, cues, art, edits,<br/>smart, merge, pack, convert, clean, settings"]
    hub --> plays["Plays and players<br/>plays, sets, mix, profile, players"]
    hub --> other["Other<br/>account, plugin, bug, completions, help,<br/>personal-space, analysis"]
    hub --> hidden["Not in the help<br/>rpc and man"]
    hub --> added["Plugins' own commands<br/>locallibrary PLUGIN NAME, listed under Other;<br/>those about the collection in collection --help too"]
    everyday ~~~ plays
    drives ~~~ other
    library ~~~ hidden
    editing ~~~ added
```

Source: [`src/help.rs`](src/help.rs), [`src/main.rs`](src/main.rs), [`src/drive_cmd.rs`](src/drive_cmd.rs), [`src/plugin_cmd/contributed.rs`](src/plugin_cmd/contributed.rs)

### Everyday commands

The commands for what a DJ does most, and what each does.

```mermaid
flowchart TD
    hub["Everyday"]
    hub --> setup["setup<br/>start an export from your drives"]
    hub --> status["status<br/>each export and its drives"]
    hub --> refresh["refresh<br/>after an export: put edits back, save"]
    hub --> prep["prep<br/>before a set: save, sync, check, eject"]
    hub --> sync["sync<br/>the newest drive onto the others"]
    hub --> pull["pull<br/>snapshot a drive into the vault"]
    hub --> check["check<br/>is it ready for a set?"]
    hub --> eject["eject<br/>unmount and power off"]
    hub --> undo["undo<br/>take back the last change"]
    hub --> tui["tui<br/>open the player"]
    setup ~~~ sync
    status ~~~ pull
    refresh ~~~ check
    prep ~~~ eject
    sync ~~~ undo
    pull ~~~ tui
```

Source: [`src/main.rs`](src/main.rs), [`src/jobs_cmd.rs`](src/jobs_cmd.rs), [`src/check_cmd.rs`](src/check_cmd.rs), [`src/vault_cmd.rs`](src/vault_cmd.rs), [`src/restore_cmd.rs`](src/restore_cmd.rs), [`src/drive_cmd.rs`](src/drive_cmd.rs)

### Drive commands

`drive` and its subcommands by what they're for, with the other commands about drives.

```mermaid
flowchart TD
    hub["Drives"]
    hub --> who["drive: who it is<br/>ls, info, adopt, rename, forget, role, retire, log, recognise, reidentify, groups"]
    hub --> shows["drive: what players show<br/>player, contact"]
    hub --> disk["drive: the disk<br/>disks, format, verify, fsck, space, speed, tidy"]
    hub --> files["drive: files and undo copies<br/>recordings, firmware, restore"]
    hub --> provision["provision<br/>a blank drive into a working copy"]
    hub --> doctor["doctor<br/>health report"]
    hub --> watch["watch<br/>save drives as they're plugged in"]
    who ~~~ provision
    shows ~~~ doctor
    disk ~~~ watch
```

Source: [`src/drive_cmd.rs`](src/drive_cmd.rs), [`src/doctor_cmd.rs`](src/doctor_cmd.rs), [`src/watch_cmd.rs`](src/watch_cmd.rs)

### Library and vault commands

Reading a library, and looking after the vault.

```mermaid
flowchart TD
    hub["Library and vault"]
    hub --> tracks["tracks<br/>list, search, filter, sort"]
    hub --> export["export<br/>ls, rename, log, push, prune"]
    hub --> library["library<br/>export, import"]
    hub --> vault["vault<br/>info, gc, verify, index-limit, copy-on-write, collection-covers, label, unlabel, prune, copy, copies,<br/>browse, views, unbrowse, restore, serve, fetch"]
    hub --> diff["diff<br/>entries between two drives or snapshots"]
    hub --> collection["collection<br/>info, tracks, playlists, export, diff,<br/>and the rekordbox-backup plugin's backup, backups, verify"]
    hub --> analyze["analyze<br/>run plugins' analyzers,<br/>on a drive or the collection"]
    tracks ~~~ collection
    export ~~~ diff
    vault ~~~ analyze
```

Source: [`src/main.rs`](src/main.rs), [`src/export_group_cmd.rs`](src/export_group_cmd.rs), [`src/vault_cmd.rs`](src/vault_cmd.rs), [`src/diff_cmd.rs`](src/diff_cmd.rs), [`src/collection_cmd.rs`](src/collection_cmd.rs), [`src/export_cmd.rs`](src/export_cmd.rs), [`src/plugin_cmd/analyze.rs`](src/plugin_cmd/analyze.rs), [`plugins/rekordbox-backup/locallibrary-plugin.json`](../../plugins/rekordbox-backup/locallibrary-plugin.json)

### Editing commands

The commands that change what's on a drive.

```mermaid
flowchart TD
    hub["Editing"]
    hub --> playlist["playlist<br/>ls, new, rename, move, delete, add, remove, reorder, sort, dedupe, order, fill, unfiled, import, export, publish, unpublish"]
    hub --> track["track<br/>set, rm, replace, dedupe, relocate, upgrade, show, fetch, matches"]
    hub --> tags["tags<br/>list, add, untag, rename, delete"]
    hub --> cues["cues<br/>list, set, rename, color, rm, copy, auto"]
    hub --> art["art<br/>missing, set, auto, embed, unembed, fetch, export"]
    hub --> edits["edits<br/>list, replay, clear"]
    hub --> smart["smart<br/>list, add, rm, apply"]
    hub --> whole["Whole exports<br/>merge, pack, convert"]
    hub --> clean["clean<br/>the demos plugin's operation"]
    hub --> settings["settings<br/>schema, base, set, unset, show, apply, export, import, publish, unpublish"]
    playlist ~~~ art
    track ~~~ edits
    tags ~~~ smart
    cues ~~~ whole
    art ~~~ clean
    edits ~~~ settings
```

Source: [`src/edit_cmd.rs`](src/edit_cmd.rs), [`src/tags_cmd.rs`](src/tags_cmd.rs), [`src/cues_cmd.rs`](src/cues_cmd.rs), [`src/main.rs`](src/main.rs), [`plugins/demos/locallibrary-plugin.json`](../../plugins/demos/locallibrary-plugin.json), [`plugins/tracklist/locallibrary-plugin.json`](../../plugins/tracklist/locallibrary-plugin.json)

### Plays and players commands

What players recorded, what you played, and who you are as a DJ.

```mermaid
flowchart TD
    hub["Plays and players"]
    hub --> plays["plays<br/>lists, stats, export, import"]
    hub --> sets["sets<br/>list, show, new, edit, delete, suggest, export, played, playlist, publish, share"]
    hub --> mix["mix<br/>which tracks a recording plays; export"]
    hub --> profile["profile<br/>show, export, publish, unpublish, sections, include, exclude, default-sections, pin, unpin, hide, unhide, alias, collab, headline, precision, prefs, reset"]
    hub --> players["players<br/>show, set, clear, models"]
    plays ~~~ profile
    sets ~~~ players
```

Source: [`src/plays_cmd.rs`](src/plays_cmd.rs), [`src/sets_cmd.rs`](src/sets_cmd.rs), [`src/mix_cmd.rs`](src/mix_cmd.rs), [`src/profile_cmd.rs`](src/profile_cmd.rs), [`src/players_cmd.rs`](src/players_cmd.rs)

### Other commands

The rest of the command tree, with the commands the help leaves out.

```mermaid
flowchart TD
    hub["Other"]
    hub --> account["account<br/>status, login, logout, flags, TARGET status, TARGET sign-in, TARGET sign-out, TARGET restore"]
    hub --> plugin["plugin<br/>list, info, settings, access, roles, checks, providers, try, install, remove"]
    hub --> misc["bug, completions, help"]
    hub --> more["analysis bench"]
    hub --> space["personal-space<br/>status, on, off, sync"]
    hub --> rpc["Not in the help<br/>rpc, man, drive list, plugin serve, account client-metadata"]
    hub --> moved["Old names, still read<br/>drives, info, adopt, disks, format, verify, fsck, space, tidy, recordings, firmware, restore, log, push, history, stats, playlists, mirror, compare"]
    account ~~~ more
    plugin ~~~ rpc
    misc ~~~ moved
```

Source: [`src/account_cmd.rs`](src/account_cmd.rs), [`src/plugin_cmd.rs`](src/plugin_cmd.rs), [`src/bug_cmd.rs`](src/bug_cmd.rs), [`src/completion.rs`](src/completion.rs), [`src/analysis_cmd.rs`](src/analysis_cmd.rs), [`src/help.rs`](src/help.rs), [`src/main.rs`](src/main.rs)
