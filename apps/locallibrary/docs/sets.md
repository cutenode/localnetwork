# Sets, history and mixes

## Before a set

```bash
locallibrary check --players CDJ-3000X,CDJ-2000NXS2  # your library's drives plugged in
locallibrary players set CDJ-3000X,CDJ-2000NXS2       # remember them: `check` uses them from now on
locallibrary players set OPUS-QUAD --export Home     # ...or for one export's drives
locallibrary check SD --verbose                       # list the tracks a player won't load
locallibrary check Home --audio                       # also decode every file's end (slow; finds cut-short copies)
locallibrary players models [CDJ-3000]                # what each model reads, and where that comes from
```

One checklist over every drive you're taking: they hold the same export, `export.pdb` and
OneLibrary agree, no track's audio, analysis or artwork is missing, no audio file is cut short,
nothing is too big for a FAT32 drive in the set, no operation was interrupted, and their history
lists are in the vault.

`players set` and `players clear` show what they'd change and ask first (`--dry-run` stops there).
In the player, "player models you play on…" in the palette (`:`) sets them for the drive's export
(see [The player](player.md)).
For each player model (`--players`, or else the models `players set` remembered for the drive's
export, or for every export) it checks:

- **The database it reads is there.** The CDJ-3000X, CDJ-1500X, OPUS-QUAD, OMNIS-DUO, XDJ-AZ and
  XDJ-AN read only OneLibrary; every other player reads only `export.pdb`. The DJM-V10 and DJM-A9
  mixers read no library: for them `check` makes sure the drive is FAT32, which they need for My
  Settings and firmware updates. Without any models, a drive with only one of the two databases is
  a warning, since some players can't read it.
- **The partition table and file system:** MBR, and exFAT only where the model reads it (some
  need a firmware update, which `check` mentions).
- **Every track's format, sample rate and bit depth:** "12 FLAC files at 96 kHz won't load on the
  OMNIS-DUO". They come from the database rows; a file's header is read only when its row doesn't
  say (or for an `.m4a` whose bit rate doesn't tell AAC from Apple Lossless). `--verbose` lists the
  tracks, and `--json` gives them to scripts (`unloadable`, grouped by player and reason, with
  `transcodable` when they're lossless). For lossless ones, `pack --transcode` makes a drive with
  copies the players play (see [Drives for a set](editing.md#drives-for-a-set)).

What each model reads comes from its instruction manual (`players models MODEL` names the page) and
AlphaTheta's notice on which units read OneLibrary (March 2026). Players differ more than you'd
think: the OMNIS-DUO, XDJ-AN, CDJ-1500X, XDJ-1000MK2, XDJ-XZ and XDJ-RX3 play lossless files at 44.1
and 48 kHz only, the CDJ-2000NXS generation (and the XDJ-700) plays WAV and AIFF at those rates and
no FLAC or Apple Lossless, the CDJ-3000 generation takes MP3 and AAC at 44.1 and 48 kHz only, and
the XDJ-XZ and XDJ-RX3 manuals list no Apple Lossless. A few older models (CDJ-2000, XDJ-RX2,
XDJ-RR) and one value of the XDJ-RX3 are inferred rather than documented; `check` says "probably"
for those, as a warning. Anything that won't load is a problem.

`check --audio` (and `doctor --audio`) also opens every audio file and decodes its last seconds,
on every core, with progress: a file that doesn't open, stops short of the length the database
recorded (a copy interrupted part way), or doesn't decode at the end is a problem; one whose own
header gives another length is a warning (replaced since the export?). It reads a little of every
file, so it takes a while on a big drive.

Once `doctor --analyze` has measured an export's tracks (see [Doctor](drives.md#doctor)), `check`
warns about tracks whose true peak is over 0 dBTP, that have clipped runs, or whose loudness is more
than 6 LU from the library's median, from what the vault already holds: it decodes nothing for
this, and says nothing about levels it never measured. `--verbose` lists the tracks with their
loudness and peak.

`check` exits with status 4 when it finds a problem, so a script can stop there; `doctor` does
too.

## The night before a set

```bash
locallibrary prep                                  # the mounted drives of your library
locallibrary prep REKORDBOX SD --players CDJ-3000X  # just the drives you're taking
locallibrary prep --no-eject --dry-run
```

`prep` gets the drives you're taking ready in one plan:

1. save them in the vault, history lists first: the drive with the newest export goes on top of
   the export's latest snapshot, then any drive back from a set beside it (as `watch --pull`
   does), so no history list a player recorded is lost to the sync;
2. copy the newest export onto the others, as `sync` does (a drive back from a set included);
3. check them against your player models (the ones `players set` remembered, or `--players`,
   which takes only models `players models` lists), with the checklist above (`--audio`: and
   decode every file's end);
4. eject them, once the check passed (`--no-eject` keeps them mounted).

If the check finds problems, it stops before ejecting, lists them, and exits with status 4. A
drive whose history lists aren't in the vault (one step 1 couldn't save) counts as a problem. As
with `refresh`, a step that fails stops the rest (exit status 5 when some were done). With no
drives, `pull` also saves each mounted drive of the library the way step 1 does.

In the player, `g` in Prepare runs the same job on the drives marked tonight, packing a set drive
again with last time's playlists, and `t` runs it from the step selected. See
[Prepare](player.md).

## History and play counts

Players start a history list every time a drive goes in, and log any track that plays for about a
minute, practice and track checks too (the commands call each history a session). rekordbox imports
and deletes them on its next sync, but every `locallibrary pull` keeps the drive's databases:
`locallibrary plays lists Home --all` lists every history the vault ever saw (once, however many
drives or snapshots held it), each with its id, how many tracks and how long, when it was recorded
and the set made from it. An id, or its first 4 or more characters, names a history wherever a
list's name does: `locallibrary plays export SD "HISTORY 012" -o set.txt` (or `plays export SD
1a2b3c4d -o set.txt`, adding `--all` for a history only the vault has) writes one as `01. Artist -
Title` (or CSV, M3U8, or with `--format` a format a plugin adds for a library).
`locallibrary plays import friday.csv` keeps a log from Beat Link Trigger's Playlist Writer as a
history, with the time each track played. `locallibrary plays lists SD
--delete` clears the lists from the drive, like a player's ALL DELETE, but only those the vault has
kept. `locallibrary plays stats Home --since 3f9a2c` (or `--since 2026-09`) shows the most and
never played tracks and what was played since a snapshot. `locallibrary playlist export` writes playlists
and folders the same way, and `locallibrary diff REKORDBOX BACKUP --playlist Sets/Friday` shows
which entries were added, removed or moved between two drives, exports or snapshots.

## Sets

A history is what a player logged; a set is what you played, where and when, and only you can say
which histories were one. A set can span several histories and drives (a play is logged on the drive
the file came from, whichever deck played it), and a recording of it says more than any of them.

```bash
locallibrary sets suggest                     # histories that look like sets, with the evidence
locallibrary sets new --from 1a2b3c4d --from 5e6f7a8b --title Friday --venue Warehouse \
  --city Leeds --country GB --date 2026-10-03
locallibrary sets new --recording friday.wav --title Friday   # the tracks a recording plays, timed
locallibrary sets edit Friday --drop 1-2 --move 5:2 --insert 4:"Floorplan - Never Grow Old"
locallibrary sets edit Friday --unnamed 7      # an unreleased dubplate: published as ID - ID
locallibrary sets export Friday --format mixcloud   # paste into Mixcloud's tracklist
locallibrary sets export Friday -o friday.json      # chapters for podcast apps
locallibrary sets playlist Friday Home        # a playlist of it in the library, to start the next one
locallibrary sets played "never grow old"     # when and where you played a track
locallibrary sets publish Friday --dry-run    # see Publishing
```

`sets suggest` lists the histories in no set that look like sets and says why: how many tracks, a
drive you take to sets (`drive role <drive> set`), a recording that has its tracks, several drives.
Histories one pull saved, whose windows overlap, or that are still only on drives of one export go
together as one night when their windows span 36 hours or less; wider windows (a drive's first pull,
or a week between pulls) can't tell nights apart, so each history of 3 tracks or more is suggested
on its own. It prints the `sets new` command for each; `--dismiss ID` says a history wasn't one.
`sets new` takes histories in play order, a recording (identified as `mix` identifies one), both, or
neither (then `sets edit --insert` adds tracks). A recording's tracklist wins: it has start times,
catches tracks played for less than a minute and leaves out what was only previewed in headphones,
and the logged tracks it doesn't hear are pointed out. Sets are kept in the vault's `sets.json` with
a copy of each track's details, so they read without the drive: with the MusicBrainz IDs its file
is tagged with (as MusicBrainz Picard tags them), read from a mounted drive when the set is made or
edited.

Players have no clock, so a history's date is a window: after locallibrary last saw the drive
without it, before it first saw it with it (`on 3 Oct 2026` when both fall on one day, `between 29
Sep and 3 Oct 2026` otherwise). `watch` keeps the windows tight by saving drives as they're plugged
in. A set's day is the one you give with `--date`, else the recording's, else the day its histories'
windows agree on; failing those, it's dated the day locallibrary first saw one of its histories (or
today), with a note to give the real one (`sets edit --date`). A log from Beat Link Trigger has real
times, so a set made from it is timed too.

`sets edit` positions name the tracklist as it was before the edit, so `--drop 1 --move 5:2` puts
the track that was fifth just before the one that was second. `--insert` looks the track up on
the drive (`--drive`) and otherwise takes it as typed. `sets export` writes text, Mixcloud's
tracklist (its rules checked), a CUE sheet (with the recording attached), YouTube's description
(what the youtube plugin uploads: a time that would break YouTube's chapters is left off its line),
1001Tracklists, [Podcasting 2.0
chapters](https://github.com/Podcastindex-org/podcast-namespace/blob/main/docs/examples/chapters/jsonChapters.md)
for podcast apps (`chapters`: a chapter for each track with a start time, in the order they play),
CSV, or an M3U8 of the tracks on a drive (`-o` picks the format from `.cue`, `.json`, `.csv`,
`.m3u8` or `.txt`), and a plugin's formats more: `--format traktor --drive Home -o DIR` makes
it a Traktor playlist of its tracks on the drive (Serato and Engine DJ too, see [Other DJ
software](other-software.md#sets-and-mixes)). Every format but CSV, M3U8 and a plugin's is for
publishing: a track marked unnamed or one your profile hides (`profile hide`) is `ID - ID` there.
`sets publish` puts a set on your [Atmosphere account](account.md#publishing) as a
`computer.localnetwork.dj.set` record, a type Local Network's tools share, of up to 500 tracks,
looking up its tracks' MusicBrainz IDs first when a plugin works them out (`--no-lookup` doesn't).

`sets publish SET --to PLUGIN:DESTINATION` has a plugin publish the set's recording (see
[Plugins](plugins.md)), and the set keeps where the plugin says it can be heard as its link, with
the name the plugin gives it. When the plugin keeps the recording as an Atmosphere record (a
plyr.fm track, `fm.plyr.track`), the set keeps that too, and its record points to it as
`recording`. Signed in, the same run then offers to publish the set's record with them: it shows
the record and asks once, as `sets publish SET` does, with the same `--hide` and `--no-lookup`.
`--dry-run` publishes neither and says the record will be offered, `--yes` publishes both, and
`--json` puts the record's plan and outcome in the same document as `record`. Saying no leaves the
record for `sets publish SET` later, and a record that fails to publish says why and exits 5, the
set still published at the destination.

`sets publish SET --to atmosphere:recording` puts the set's recording on your own Atmosphere
account, as a `computer.localnetwork.dj.recording` record under the set's id and
titled as the set is (cut to 256 bytes), which you confirm,
and then offers the set's record pointing to it. An MP3 or an AAC M4A goes up as it is; anything
else (WAV, AIFF, FLAC, ALAC), or a file too big for the account's data server, is encoded first by
[ffmpeg](https://ffmpeg.org/download.html), which has to be installed, as AAC in an M4A file at
128 kbit/s, or less to fit, down to 64. No data server says how big a file it takes: the reference
one takes 5 MiB unless whoever runs it raises `PDS_BLOB_UPLOAD_LIMIT` (its installer allows 300
MiB), so locallibrary aims for 300 MiB, and the atmosphere plugin's `max_mib` setting for less
(`locallibrary plugin settings atmosphere max_mib 50`) when your server refuses that
(the refusal names the size it was sent). The set's tracks with a start time go in as chapters,
named as its record names them (`--hide` too), each ending where the next starts, so podcast apps
and players show what's playing and skip between tracks: MP4 chapters in what ffmpeg encodes, and
ID3 chapters in a copy of an MP3 (made beside the encodings, and gone once it's sent; the MP3
itself isn't touched). An AAC or M4A file that goes up as it is gets none. `--dry-run` shows how
it would go up and sends nothing. A session that doesn't allow publishing yet is told so before
anything is encoded, or that [publishing isn't open yet](account.md) while it isn't. Publishing
there again replaces the recording. The set's record keeps pointing to it once it's published, so the
next `sets publish SET` keeps it too.

## Mixes

```bash
locallibrary mix "Live at the Warehouse.wav" --drive Home --open
```

Give it a recording of a set (WAV, AIFF, MP3, M4A or FLAC, or the Audacity `.aup3`/`.aup4`
project it was edited in) and it finds which of your tracks it plays, when each comes in
and goes out, which part of the track was used, the speed it was played at (the slowest and
fastest, when the pitch fader was ridden), whether key lock was on, and the key it was heard in. It prints the tracklist and, with `--html` or `--open`, writes a
self-contained report: the mix's 3-band waveform with each track's lane underneath (the curve in
each block is how clearly the track is heard, so fades and EQ swaps show), the tempo across the
set, the keys as played on the Camelot wheel, and every track with its rekordbox waveform, hot
cues and phrases, the stretch that was played highlighted. A player plays the recording in sync:
the timeline and tracklist follow along, and a little crossfader shows which track is louder
during a blend. The page `--open` keeps in the vault plays the recording where it is; a page
written with `--html` names it by its file alone, so it plays once the recording is next to it.

It works like Shazam for one library. Each track is fingerprinted once (peaks in its spectrum,
hashed in pairs) and cached in the vault (made then, if there's none yet), so a few thousand
tracks take a couple of minutes the first time and a second after that (`locallibrary mix --drive
Home` on its own just does this). The drive's index of those prints is kept beside them too, up
to 512 MiB a drive (about 3,000 tracks); a bigger one is built again each run, which takes a few
seconds. `locallibrary vault index-limit 256` changes the limit (in MiB; `0` keeps none,
`default` goes back to 512), and `settings export` takes it with your other settings. A file that
doesn't decode is reported and remembered, so it isn't tried again until it changes. Tracks over
20 minutes (recorded sets, not tracks) are left
out, and so is the recording itself when it's on the drive too. The recording is fingerprinted as
it decodes, and every speed within `--tempo-range` (±16% by default) is tried both with and
without key lock. Pioneer recorders' files (`REC046`, recorded on an XDJ-RX2) are recognised as
such, and the title falls back to the folder they were filed in.

Duplicates on the drive and remixes that share a vocal are listed under the track they match
rather than as tracks of their own. Matches under 50% confidence are marked tentative, and
stretches nothing matches (a track that isn't on the drive) are marked as such. Things that hide
a track from fingerprints: heavy effects, very long filtered intros, and speeds outside the range
searched. A transition shorter than about 20 s often shows a small gap, since a track under heavy
filtering isn't heard until it's nearly at full volume, so a transition is called a blend only once
both tracks are heard together for 8 seconds (the report, the TUI, the website and a published
set's `technique` all agree on that).

Without `--drive`, it looks on every mounted rekordbox drive at once: each export's lead clone
(the one `sync` would copy from) stands for its other clones, so a track two clones share is
looked for once. Archive and retired drives are left out; `--drive` looks on one anyway. The
header says how many tracks came from each (`12 tracks from Home, 3 from USB`), and names a
drive none could come from because none of its tracks' audio is there (`USB: none of its 40
tracks has audio on the drive`). `--drive Home` looks only on Home, and a drive named where a
recording goes (`mix Home`) is pointed at `--drive`. The TUI matches a set against the drive
open, then every other mounted export. `--json` lists where it looked in `sources`, with `tracks`
and `indexed` for each, and each play's `source` is its index there.

An export with none of its drives plugged in (or only archive or retired ones) is looked in as
the vault's latest snapshot of it left it, its audio the vault's copy
(`3 tracks from Home in the vault`), after the mounted drives. `--drive Home` looks there too when no drive of Home is
mounted. In `sources` it's `{"kind": "kept"}`, with the export, its id and the snapshot.

`--collection` looks in rekordbox's collection on this computer too, after the drives (or on
its own, with none mounted), for tracks you haven't exported yet: a play from it has the
waveform, phrases, cover and cues rekordbox keeps for it. The TUI looks there when the
collection is what's open. `--format` writes a playlist of one drive's files, the one most plays
were found on, so plays from the collection or the vault are left out of it. With plays found
but none on a drive, it asks for one.

`locallibrary mix export RECORDING... -o PATH` writes the same report as data
(`<title>_<hash>.mix.json` inside `PATH` when it's a folder or there are several recordings; the hash is of the recording's path, so two
sets with one title don't overwrite each other), for showing elsewhere, such as on a Local Network
profile, where it's attached to the mix. It's versioned JSON (`"format": "locallibrary.mix-report"`,
`"version": 2`, camelCase) with the mix, every play and the track it matched (tempo, key, cues,
phrases, a downsampled waveform overview and small cover art), the transitions and the gaps.
With a plugin's `--format` it writes what that says instead: `--format traktor` (or `serato`,
`engine`) is a playlist of the tracks it played, in order (see [Other DJ
software](other-software.md#sets-and-mixes)).

The `--html` report and the export are made to be shared, so they hold what they show and no
more: no file paths, no drive name or size, no My Tags, comments or ratings, and a cover only when
it's embedded in the recording or given with `--cover FILE` (an image found next to it shows in
the TUI only). Tracks your profile hides (`profile hide`) are `ID - ID`.

## DJ profile

```bash
locallibrary profile                          # rekordbox's collection, your mounted drives and the vault
locallibrary profile Home --since 2026        # one library; sets played this year
locallibrary profile -s tempo,mixing --sets   # just those sections, and every set
locallibrary profile export -o profile.json   # what a public profile would show
```

`profile` works out how you play from what locallibrary already reads: the sets you declared
(`locallibrary sets`), each track's analysis (BPM, key, phrase mood, cues) and tags, and My
Settings. A set's tracks are found by file in every export it reads (the drives, the vault's
snapshots and every history list `pull` archived), so their analysis counts; a track none of them
has still counts, from what the set kept. Until you declare a set, the histories players record
stand in: those with 5 tracks or more (`--min-tracks`). Practice lands in those too, so the report
calls them history lists and the public document never counts them. Genres, Artists, Era and Energy
always describe your library instead, each track once however often you played it: rekordbox's
own collection on this computer (`master.db`), as rekordbox shows it now, with its analysis from
rekordbox's folder. Drives and the vault's snapshots are copies of it from when they were exported,
so with rekordbox here their tracks only find what the sets and histories played; without it, every
track in them is the library. `--no-collection` leaves rekordbox's collection out, and naming a
drive or a library (`-l`) reads only that. With nothing played to count, the
other sections describe the library too, and the same recording on several drives or in several
files counts once.
Without drives named, it reads the mounted drives the vault knows (ones you've pulled or synced), so
a drive someone else plugged in doesn't count as yours; a vault that knows none reads every mounted
drive. Transitions are tracks played one after the other: not two either side of a track since
deleted, nor one track logged twice.

| Section | What it says | Published |
| --- | --- | --- |
| Summary | a headline ("Techno and House · 122–128 BPM · 48 sets") and the traits the numbers support, each with its evidence: mixes in key, smooth tempo changes, builds the tempo through a set, genre-hopping, mostly one genre, collects new releases or older records, rarely repeats tracks, has signature tracks, cues up every track, plays with quantize off, a wide pitch range | never |
| Sets | how many, how long, when they were played (until you declare sets: history lists, never published) | by default |
| Tempo | the BPM range of the middle 80% of plays, and a histogram | never |
| Set shape | opening against closing tempo, and whether sets build, hold or wind down | never |
| Mixing | how many transitions are harmonic on the Camelot wheel (same key, ±1, relative, energy boost), tempo steps, genre changes | never |
| Keys, Labels | what you play: the Camelot wheel, labels | never |
| Energy | rekordbox's phrase mood (high, mid, low) across the library's tracks that have phrase analysis, and the mood through a set | by default |
| Genres, Era | the genres in your library, and when its music was released, by decade | by default |
| Artists | the artists in your library, most tracks first: a track counts for each artist it credits, a collaboration (`A & B`, `A x B`) for each act when one of them is credited alone in your library (`profile collab` chooses otherwise) | if you include it |
| Signature tracks | tracks in two or more sets, moves played again and again, openers and closers | never |
| Prep, Player style | how many tracks have cues and loops, My Settings such as quantize and jog mode | never |
| Library | how big your library is | if you include it |
| Players | the players and mixers you play on, as `players set` remembers them | by default |

The report stays on this computer. `profile export` is the part meant for a public profile, and
`profile publish` puts it on your [Atmosphere account](account.md#publishing) as a
`computer.localnetwork.dj.profile` record. Only Energy, Genres, Artists, Era, Sets, Library and
Players are ever published: what you played locallibrary only partly sees (the sets you told it about, the
history lists on drives it read), so the sections about plays stay on this computer, and
`profile include` refuses them. Counts are rounded down to round numbers, shares (of genres and
artists) to 5% (shares of one whole still add up to it), and there are no paths, drive or
history-list names, ratings or exact dates. Artists and Library stay out until you include them.
Your choices are kept in the vault (`profile.json`); a section saved there that can't be published
any more is ignored:

```bash
locallibrary profile sections                  # what each section reveals, and which are in the document
locallibrary profile include artists           # the artists in your library, most tracks first
locallibrary profile hide "Rihanna" --artist   # never name an artist, wherever they're credited
locallibrary profile alias dnb "Drum & Bass"   # spell a genre your way
locallibrary profile collab "Above & Beyond" together  # one artist, whoever is credited alone
locallibrary profile collab "Porter Robinson & Status" apart  # each of them (auto: as the rule says)
locallibrary profile precision exact           # or rounded, the default
```

A hidden track (`profile hide`) is still `ID - ID` in the sets you publish. Pinned tracks (`profile
pin`) and your own headline (`profile headline`) only show in the report now: Signature tracks and
Summary aren't published. A profile can't compare you with other DJs (which tracks only you play): that needs their
data.
