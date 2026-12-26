# rekordbox and other DJ software

## rekordbox's collection

```bash
locallibrary collection                         # what rekordbox's collection holds
locallibrary collection tracks -f "bpm:>=128 tag:Situation/Peak" --sort -rating
locallibrary collection playlists
locallibrary collection diff Home               # what Home lacks against the collection
locallibrary collection --db ~/old/master.db info
locallibrary collection export ~/rekordbox-export --dry-run         # the collection as a drive, in a folder
locallibrary collection export REKORDBOX --playlist Sets/Friday     # some playlists, onto a drive
```

rekordbox 6 and 7 keep the collection on the computer in `master.db`
(`~/Library/Pioneer/rekordbox/` on macOS, `%APPDATA%\Pioneer\rekordbox\` on Windows):
SQLite encrypted with SQLCipher 4 under a key every installation shares, which the
[pyrekordbox](https://github.com/dylanljones/pyrekordbox) project publishes. `collection` reads
it without writing it: the database and its WAL are read into memory, decrypted there (the WAL's
committed changes applied) and only that copy is opened, so rekordbox can stay open, nothing of
its is locked, and no decrypted copy is written to disk. A `master.db` that's already plain, one
of 2 GiB or more, and the copy `collection export` makes go through a private folder in the
temporary folder instead, which the next run removes if locallibrary was killed meanwhile. A read
while rekordbox saves can miss its latest change.

It reads tracks with their details, playlists and folders, history lists, hot cues, memory cues
and loops, and My Tags; `tracks` takes the same [filters](editing.md#filters) and sort orders as a
drive's. Intelligent playlists show empty: their rules aren't evaluated. `diff` finds the
collection's tracks on the drive by file name and the folders above it, then ISRC, then artist,
title and length, and shows (with `+`) the tracks, playlists and playlist entries the drive
lacks, (with `-`) what only the drive has, and the tracks whose details differ, such as a rating
changed since the last export. `--db` (or `LOCALLIBRARY_MASTERDB`) reads another `master.db`;
should rekordbox change its key, `LOCALLIBRARY_MASTERDB_KEY` gives the new one.

### Editing its cues

```bash
locallibrary cues set collection --track 84935471 --hot B --at 1:02.5 --name Drop
locallibrary cues rm collection --track 84935471 --hot B
locallibrary collection staged       # what waits, and what's held back
locallibrary collection apply        # write what waits, after showing all of it
locallibrary collection drop 1f3c    # drop one waiting edit
locallibrary collection undo         # take back the latest, as a new change
locallibrary collection restore      # take a write that went wrong back whole, from its backups
locallibrary collection repair --create-missing --dry-run
```

Cue edits, and an analyzer's keys and BPMs (`analyze collection --apply key,bpm`, or writing them
from the player's palette with the collection open), are what's written to `master.db`. A key and
BPM are written there and then, never kept to wait: while rekordbox or its agent runs they're
refused, and a track whose key or BPM rekordbox changed since the plan is held back. A key the
collection has no row for is left out, with a warning.

The player also saves a cover: a track the collection lists none for (added, not yet analyzed)
whose file embeds one gets it as rekordbox saves one on analyzing it, in the `share` folder's
`PIONEER/Artwork/<UUID[..3]>/<UUID[3..]>` (`artwork.jpg` within 800 px, and 240 and 80 px
squares), with the track's `ImagePath` and the `contentFile` row rekordbox keeps for it. It's
written there and then like a key, over a backup, and refused while rekordbox or its agent runs.
`vault collection-covers off` turns it off. With it off, `collection restore` takes one back (its
files stay in the `share` folder).

`collection` in place of a drive makes `cues set`, `rename`, `color`, `rm`, `auto` and `copy` edit the collection's tracks (ids as `collection
tracks --json` gives them). An edit is written only once rekordbox and its agent (`rekordboxAgent`,
which can outlive rekordbox) have both quit, and only over a fresh backup of `master.db` kept in
the vault (`collection/backups`, the latest 10 of each collection; each cover the player saves is
a write with a backup of its own, and counts toward those 10). It's laid out as rekordbox lays
out its own cue edits: the cue rows, the track's cue list (`contentCue`) and its `CueUpdated`,
stamped from `localUpdateCount`. A cue the edit leaves alone keeps its row. A memory cue's colour
isn't written yet, and an edit that sets one is refused.

What's written is what the plan showed. Made while rekordbox or its agent runs, an edit waits in
the vault with the cue rows it was planned on, and nothing writes it on its own: `collection
apply` (or writing them from the player's palette) shows everything waiting, older edits included, and writes it once
that's confirmed. A track whose cues rekordbox changed since (any column of any of its cue rows), or
whose beat grid it analysed again for an edit placed by beat, is held back and never written over:
the rest of the edit is written, and `collection staged` says what changed on each held track.
A held edit stays until it's dropped (`collection drop`, or `collection undo` for the latest), so
plan it again on what rekordbox has now. An edit confirmed with rekordbox closed whose tracks
changed since its plan is refused as stale. Nothing is written while Cloud Library Sync is on, or
might be: what a synced write has to change hasn't been worked out, and the refusal says what made
it look on. An edit made with sync on is refused there and then, even while rekordbox runs, rather
than kept to wait.

A copy places each cue on the same beat of the target's own grid (bar, beat and how far into it),
so another file of the same recording that starts elsewhere gets its cues on the beat; by time,
said, when either track has no grid. A track rekordbox analysed whose grid can't be read (still
downloading, or a damaged file) is said, not taken for one with no grid.

`collection undo` takes back the latest edit as a new change with new stamps (the count only
rises), with rekordbox closed. A track whose cue rows changed since (any column, in rekordbox or by
another edit from here) is left as it is, and when that leaves nothing to put back nothing is
written. One still waiting is dropped. `collection repair` rewrites each track's cue list from its
cue rows, showing what changes in each; lists rekordbox left stale are normal and harmless, as
rekordbox shows the rows, so it's only for tidying, and `collection undo` puts the lists back.
`--create-missing` gives one to tracks with cues and none.

`collection restore [ID]` puts the collection back as a write's backups hold it: `master.db`, and the
analysis files the write replaced. It's for a write that went wrong (stopped part way, or rekordbox
started as it was swapped in), whose error names the command. Unlike undo it takes back whatever
rekordbox changed since too, and the change count with it, so the plan says so first. It runs only
with rekordbox and its agent closed, takes a backup of its own first, and prints the command that
puts that back. `ID` is a backup's id, or a unique prefix of it [default: the latest].

A write killed between swapping `master.db` and noting it in the vault is finished by the next
one, which reads `master.db` to tell whether the swap happened: the edit is never written twice,
and what it replaced stays there for undo. To put an undo copy back by hand, quit rekordbox and its
agent, copy the undo copy over `master.db`, and delete `master.db-wal` and `master.db-shm` beside it
if they're there. An undo copy is a full copy of `master.db`, on the same disk.

### Exporting it without rekordbox

`collection export` writes the collection to a drive or a folder the way rekordbox's Export does,
so you can get your library onto this computer's vault, or onto a stick, without rekordbox and
without a drive it exported to. A folder that isn't there yet is made (not the folders above it, so
an unplugged drive isn't mistaken for one), and a folder exported to works like a drive: `locallibrary pull
~/rekordbox-export` saves it in the vault, and `export push` writes it to any USB drive later.
Exporting again copies only what changed, and a stopped export finishes when you run it again.

It exports every track and playlist, or the playlists you name (`--playlist`, repeatable, with the
tracks they use), which it remembers for next time; `--all` goes back to everything. Audio goes in `Contents/<artist>/<album>/`, and
each track gets the analysis files rekordbox made on this computer (beat grid, waveforms, cues,
phrases), with artwork and My Tags in OneLibrary. My Tags also go in `exportExt.pdb`, for players
that read `export.pdb` (CDJ-3000 and older), once the `exportExtPdb`
[feature flag](account.md#feature-flags) is on for you: until real players have read it, export
leaves that file out, and takes away one the drive has (it would no longer match `export.pdb`)
with a warning.

Intelligent playlists hold the tracks their rules match now. One whose rules a
[filter](editing.md#filters) can say also gets a [rule-based playlist](editing.md#rule-based-playlists) for
that drive, kept in the vault, so `smart apply` keeps it up to date; the plan names the ones that
are only their tracks as they are now (an artist rule, "starts with", "in the last 30 days" and a
few fields filters lack), and the ones whose rules can't be read, which stay behind. History lists
from rekordbox's own History don't come along.

With Cloud Library Sync on, tracks kept in Dropbox or Google Drive are read from the folder
rekordbox records for the service, and the plan says how many are online only and download as
they're copied. A track whose audio isn't on this computer is left out, and one whose analysis
Cloud Library Sync hasn't finished bringing over is exported as it is; the plan names both, and
tracks with an analysis file that can't be read, which are exported without it. So on
a second computer signed in to the same rekordbox account, `collection export` gets you the
library with no drive at all.

A drive holding an export that wasn't exported from the collection, or files the export would
remove from a drive with no library, is only written over with `--replace`. What only the target
has is saved in the vault first: history lists players recorded, anything that changed since
the last export (cues players saved, edits, an `undo`), and a OneLibrary database that can't be
read (history lists players recorded there can't be checked). Its databases, analysis and
artwork are kept in an undo copy, so `undo` puts back the library it held, but audio isn't: audio the export
removed stays gone unless it's in the vault.

## rekordbox XML

```bash
locallibrary library import ~/Desktop/rekordbox.xml USB --dry-run   # what its keys, tempos and cues add
locallibrary collection export ~/stick --from tracklist:rekordbox-xml --folder ~/Music \
  --option file=$HOME/Desktop/rekordbox.xml                     # a drive built from it
```

rekordbox writes its whole collection as XML (File > Export Collection in xml format), as do
other library tools and `locallibrary library export --format rekordbox`. The tracklist plugin reads one two ways besides
`playlist import`, which makes a playlist of it (see [Plugins](plugins.md)):

- `library import` finds each of its tracks on a drive by file (the last folders of its `Location`), then
  artist, title and length, and adds what the drive's tracks lack: a key (`Tonality`) and a BPM
  (`AverageBpm`) where a track has none, and hot cues, memory cues and loops in slots (or at
  places) it has none in. A loop's length is counted in beats at the tempo where it starts; one
  that isn't 1-512 beats or 1/2 to 1/32 of one comes as a cue, said in a warning.
- `collection export --from tracklist:rekordbox-xml` builds a drive from the collection, as from
  rekordbox's own (above): each track whose audio file is in a folder you give it, with its tags,
  rating, key, tempo, cues and a beat grid from its `TEMPO` markers to its end, and its playlists.
  The file is read once; saved again while the drive is planned, it's refused: build again.

The file can say anything, so values out of range (a time past a day, a tempo outside 0.01-655.35
BPM, a hot cue past H, folders nested more than about 60 deep) are left out and counted in the
plan's warnings, and a beat grid stops at 262,144 beats. Fade-in, fade-out and load marks and
meters past 4 beats to the bar aren't supported, and are counted the same way. Track colours and
`Grouping` aren't read.

## Other DJ software

```bash
locallibrary library export Home --format traktor -o ~/Desktop/for-traktor --dry-run   # what would be written
locallibrary playlist export Home "Sets/2026" --format traktor -o ~/Desktop/for-traktor  # one folder and its tracks
locallibrary library export Home --format traktor -o out --option location_root=$HOME/Music/USB-copy
locallibrary library export Home --format serato -o ~/Desktop/for-serato                # crates
locallibrary library export Home --format serato -o ~/Music/for-serato --option write_tags=true   # and cues, in copies of the audio
locallibrary library export Home --format engine -o ~/Desktop/for-engine                # a new Engine Library
locallibrary library export Home --format engine -o out --option paths=drive            # one to copy onto the drive
locallibrary library export Home --format traktor -o out --option include_history=true  # history lists as playlists too
locallibrary library export Home --format rekordbox -o ~/Desktop/Home.xml               # rekordbox XML
```
These formats are the interop plugin's (see [Plugins](plugins.md)). `library export --format`
with another DJ program's name reads the drive and writes that program's files into a folder on
this computer (`-o`), or for rekordbox one XML file; nothing is written to the drive, and an output
on the drive is refused. `playlist export` limits the export to the playlists or folders named
after the export or drive, and their tracks. On a drive with
both databases, playlists and tracks only OneLibrary has (a CDJ-3000X makes its playlists there
alone) come across too. Tracks point at their audio on the drive where it's mounted now, or, with
`--option location_root=DIR`, in a folder holding a copy of the drive's `Contents/`. Overwriting
files already there is asked about first unless `--replace` (the folder could be the program's
own), and they're replaced only once every new file is written beside them; `--option
skip_analysis=true` leaves beat grids and cues out (Traktor, rekordbox, and Serato's tags), and
`--dry-run` lists each file with its size, what goes in and what the format leaves out, without
writing. Traktor, Serato and Engine DJ keep no history lists of their own, so a drive's are left
out unless `--option include_history=true`: then each goes as a playlist, named as the list is
(players number them, `HISTORY 001`; a drive's databases keep no date for one), in a folder
`History` after the other playlists, and the plan warns that there they're playlists, not history. In the player, "export for traktor…" (serato, engine, rekordbox) in the palette does the
same, for the marked playlists or the whole drive (see [the player](player.md)). RPC:
`plugins.export.plan` and `plugins.export.apply` with `plugin: "interop"`, the format as
`exporter` and the options as `options` (see [Building a GUI](sidecar.md)).

- **Traktor** (`collection.nml`): tracks with their details, tempo and key, the beat grid as one
  grid marker on the first downbeat (locked, so Traktor doesn't analyse it again), hot cues A-H
  on pads 1-8, memory cues, loops, and the playlist tree. In Traktor, right-click Track
  Collection, choose "Import another Collection" and pick the file. Traktor's grid has one
  tempo, so a track that changes tempo keeps its first; cue colours, My Tags and artwork don't
  come across, and history lists only as playlists (`include_history`). Audio outside `/Volumes` is placed on the Mac's startup disk, by
  its name ("Macintosh HD" when exporting from another system; Traktor's Relocate finds it if
  the Mac's is called otherwise). Entries are stamped with when they were written, or with
  `SOURCE_DATE_EPOCH` (seconds since 1970) when it's set, so a library exports the same each time;
  the export is refused when it's set to anything else.
- **Serato** (`_Serato_/Subcrates/*.crate`): a crate per playlist, in the playlist's order;
  folders become crates holding their crates (`Sets%%Friday.crate`), a name past 200 bytes cut
  to fit a file name. Serato keeps crates in a
  `_Serato_` folder at the root of the volume that holds the music (for the startup disk,
  `~/Music/_Serato_`): copy the `.crate` files into its `Subcrates` folder, then restart Serato.
  Crates only list tracks; Serato reads the files' own tags and analyses them itself, so beat
  grids don't come across. Cue points live in the audio files' tags, which the export leaves
  alone unless `--option write_tags=true`: then it copies the audio into the output folder (the
  drive's files are never changed; `--dry-run` lists each copy and its size first), writes rekordbox's hot cues, loops and track colour
  into each MP3, AIFF and WAV copy's `Serato Markers2` tag, and the crates list the copies. Hot
  cues keep their pads, hot cue loops their slot and memory loops take the free saved-loop slots;
  memory cues have no equivalent in Serato. FLAC and M4A copies get no cues, and nor does an AIFF
  or WAV whose odd-sized last chunk lacks the pad byte after it (lofty can't write into it; the
  plan's warning names the file).
- **Engine DJ** (`Engine Library/Database2/m.db`): a new Engine Library (schema 3.0.2, as Engine DJ
  4.5 and 5.0 write it; newer versions upgrade it when they open it) with the tracks and their
  details, and the playlist tree (folders become playlists holding playlists). Track paths are
  relative to the `Engine Library` folder where it's written, or with `--option paths=drive` to the drive's
  root: copy that `Engine Library` folder onto the drive, next to `Contents/`, and Engine OS players
  and Engine DJ read it from there. In Engine DJ Desktop, a library elsewhere is added as a source
  and its playlists dragged into the collection. Beat grids, cues and loops aren't written (Engine
  keeps them in its own encoded form), so Engine analyses the tracks when it first reads them;
  artwork and colours don't come across, history lists only as playlists (`include_history`), and
  an Engine playlist holds a track once.
- **rekordbox** (XML, `DJ_PLAYLISTS`): tracks with their details, the beat grid (a tempo per
  tempo change), hot cues with their colours, memory cues, loops and the playlist tree, the way to
  take a drive's export back into rekordbox: to recover a library from a drive, or move it to a
  computer without the original (`playlist export --format rekordbox` for some playlists or
  folders). In rekordbox,
  pick the file in Preferences > Advanced > rekordbox xml > Imported Library; its tracks and
  playlists show under rekordbox xml in the tree, to import from there. History lists, My Tags,
  artwork and waveforms don't come across.

### Sets and mixes

```bash
locallibrary sets export Friday --format traktor --drive Home -o ~/Desktop/friday-for-traktor
locallibrary sets export Friday --format serato --drive Home -o ~/Music/friday --option write_tags=true
locallibrary mix export "Live at the Warehouse.wav" --drive Home --format engine -o ~/Desktop/warehouse
```

A set you played (see [Sets](sets.md)), or the tracklist `mix` found in a recording, goes across
as one playlist of its tracks in the order played, in the same formats but rekordbox's: `sets
export --format` and `mix export --format` take `traktor`, `serato` and `engine` (for rekordbox, `sets
playlist` puts a set on the drive itself). The files point at the audio
on a drive, so a set's export needs one (`--drive`; a mix's is the drive `mix` found most of its tracks on),
and it's written as that drive's export is, with the same options: the playlist, named for the
day and the title (or the venue), holds the tracks found on the drive by their files, and only
those tracks go in, with their beat grids and cues where the format carries them. A track played
twice is listed twice, but for Engine, whose playlists hold a track once. Tracks not on the drive
(one typed in by hand, or gone since) are left out, each named in a warning; with none on it, the
export is refused.

### From Traktor

```bash
nml="$HOME/Documents/Native Instruments/Traktor 4.0.0/collection.nml"
locallibrary library import "$nml" Home --dry-run               # keys, BPMs and cues for Home's tracks
locallibrary collection export /Volumes/STICK --from interop:traktor --folder ~/Music \
  --option collection="$nml" --dry-run                          # a drive built from the collection
```

Traktor keeps its collection in `collection.nml`, in `Documents/Native Instruments/Traktor
<version>/`. The interop plugin reads it two ways. Its `traktor` importer, the one for `.nml`
files, adds to a drive you have: `library import` finds Traktor's tracks on the drive by their file, then
artist, title and length, and adds what they lack (see [Import formats](plugins.md#import-formats)):
a key and a BPM, and cues in hot cue slots (or at places) a track has none in. Its `traktor`
library source builds a drive from the collection, as rekordbox's collection is (see [Library
sources](plugins.md#library-sources)): every track whose audio is in a folder you give it, with its
title, artist, album, genre, label, remixer, comment, year, rating, key, BPM, cues and beat grid,
and the playlists in their folders. A track elsewhere (on a volume that isn't mounted, say) is
left out, saying so. On a Mac, Traktor names audio by its volume: the startup disk's name is `/`,
any other volume's is below `/Volumes`; on Windows it's the drive letter.

Either way hot cues stay on their pads, memory cues, fade-in, fade-out and load markers become
memory cues, and loops keep their length (in beats for `library import`), all in the colours Traktor
shows them in (cues blue, fade markers orange, load markers yellow, loops green). A grid marker
on a pad is a hot cue there too. The source lays Traktor's beat grid out from its grid markers to
the end of each track (a track over a day long, or with no length, gets none); `library import`
leaves the grid alone. Hot cues past H are left out, and `library import` leaves out loops that aren't a whole
number of beats (or 1/2 to 1/32 of one) at the track's tempo. Smart playlists aren't built:
what's in one is a search Traktor runs. A folder or playlist whose name has a `/` is built as
folders, since a playlist's path is its names with `/` between them. Whatever's left out, and
each name with a `/`, is among the warnings `library import`'s or the build's plan shows.

### From an iPod

```bash
locallibrary collection export /Volumes/STICK --from ipod:itunesdb --folder /Volumes/IPOD --dry-run
locallibrary collection export /Volumes/STICK --from ipod:itunesdb --folder /Volumes/IPOD --analyze
```

A click-wheel iPod in disk mode is a drive. Its songs are in `iPod_Control/Music/F00` to `F49`
under scrambled names, and `iPod_Control/iTunes/iTunesDB` says which song each file is. The ipod
plugin's `itunesdb` source reads that database: each song's title, artist, album, album artist,
genre, composer, comment, year, star rating and BPM (when iTunes had one), and the playlists in
their order. The master playlist (every song, named after the iPod) and empty playlists aren't
built, and a second playlist of the same name gets a number after it. Smart playlists hold the
songs iTunes chose when it last synced. Videos are left out, and so is a song whose file the
database doesn't name. Each is counted among the plan's warnings.

The iPod is found from the folder chosen: the iPod itself, or a folder on it
(`--folder /Volumes/IPOD/iPod_Control/Music`). `--option ipod=PATH` names it. A database iTunes
rewrites while the build reads it (a sync) is refused: build again. It reads the iTunesDB of
iPods up to the iPod classic, not the compressed iTunesCDB of later nanos.

An iPod's songs come with no beat grids, waveforms or keys, and players can't sync them
without a grid. `--analyze` works them out with the analyzers chosen in `plugin roles` once the
build is confirmed (see [Library sources](plugins.md#library-sources)); thousands of songs off an
iPod's hard disk take a while the first time, and building again analyses only new ones.

The build copies the songs to the drive it writes, which can't be the iPod itself. An iPod has
room for a rekordbox export of other music beside its own: Apple's firmware reads only
`iPod_Control/`, and players only `PIONEER/` and `Contents/`.
