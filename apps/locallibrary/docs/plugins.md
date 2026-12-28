# Plugins

A plugin adds to locallibrary the kinds of things below (commands, operations that change a
library, analyzers that work out values for each track, export and import formats, accounts,
places to copy the vault to...). It's a program of its own that locallibrary starts when it's
first used and talks to over its stdin and stdout (the protocol is in
[loclib-plugin](../../../crates/loclib-plugin)). A plugin never writes to a drive: it reads the
library through locallibrary, within what its capabilities allow, and an operation hands
locallibrary the edits it would make, which you're shown and asked about as any edit is, with an
undo copy and a journal entry.

Those built into locallibrary run, and so do plugins you install from a release's link (see
[Installing one](#installing-one)); one you're writing runs for as long as one command, the player
or the sidecar does (see [Writing one](#writing-one)). Installing and updating plugins from a
reviewed registry is planned (see [the decision](adr/0008-plugins-install-from-a-reviewed-registry.md)).
The built-in ones are:

- **sound**: works out each track's tempo, key and loudness from its audio (`locallibrary
  analyze`, then `sound.bpm`, `sound.key`... on the track). It's what `doctor --analyze`, the
  check before a set and ordering a set read tempos, keys and levels from (see [Roles](#roles)).
  It also works out a beat grid and a three-band waveform, which the player draws for a track
  whose drive has none, and `analyze --apply grid,waveform` writes (see [Analysis](#analysis)).
  Its grid has one tempo throughout, to 0.01 BPM, which is also its `sound.bpm`; scored against
  the grids rekordbox made for a library of electronic music, its tempo was rekordbox's for 87%
  of tracks, three in four had their beats within 10 ms of rekordbox's, and one in ten sat half a
  beat off. Bars start on the first beat, as rekordbox starts them on four tracks in five. On that
  grid it works out the track's phrases and their mood, named as rekordbox names its own, which
  the player draws for a track whose analysis files have none. They're only shown, never written
  (`shown_only`): their starts fall within a bar of rekordbox's only about half the time. They add
  about 255 ms to a track's analysis.
- **tracklist**: `locallibrary playlist import LIBRARY FILE --into PLAYLIST` makes a playlist
  from a tracklist (see [Editing](editing.md)), asking which track an entry is when it could be
  several. It reads rekordbox XML collections too, as an import format (`rekordbox-xml`) and a
  library source (see [Other DJ software](other-software.md#rekordbox-xml)).
- **interop**: the library for Traktor, Serato and Engine DJ, and as rekordbox XML
  (`locallibrary library export DRIVE --format traktor -o DIR`, or `--format rekordbox`), and
  a set or a mix as a playlist for the first three (`locallibrary sets export SET --format
  traktor --drive LIBRARY -o DIR`, see [Other DJ software](other-software.md#other-dj-software));
  and Traktor's collection read back: the keys, BPMs and cues it has for a drive's tracks
  (`locallibrary library import collection.nml LIBRARY`), or a whole drive built from it
  (`locallibrary collection export DRIVE --from interop:traktor --folder FOLDER --option
  collection=FILE`), see [From Traktor](other-software.md#from-traktor).
- **demos**: `locallibrary clean EXPORT` removes rekordbox's demo tracks and their files (see
  [Editing](editing.md#clean)), and its check lists them in `check` and `doctor`, with `clean` as
  the fix. `refresh` runs it first. The undo copy keeps their files until you agree to
  `library:delete-without-undo-copy` (see [Capabilities you agree to on their
  own](#capabilities-you-agree-to-on-their-own)); then its `delete_without_undo_copy` edit leaves them out,
  as every export puts them back. `edit.plan` refuses that edit.
- **coverart**: finds front covers on MusicBrainz and the Cover Art Archive for `locallibrary art
  fetch`, and track details on MusicBrainz for `locallibrary track fetch` (see
  [Providers](#providers)).
- **discogs**: finds front covers on Discogs for `locallibrary art fetch`, and an album's title,
  year, record label and style for `locallibrary track fetch` (see [Providers](#providers)).
  Discogs answers searches only for a signed-in account: make a personal access token at
  discogs.com/settings/developers and sign in with `locallibrary account discogs sign-in --for
  discogs`. Until then it finds nothing and says so.
- **musicbrainz**: looks up a track's MusicBrainz recording, release and artist IDs by its ISRC
  (`musicbrainz.recording`, `musicbrainz.release`, `musicbrainz.artists`, with the ISRC as
  `musicbrainz.isrc` and the names the artists' go with as `musicbrainz.credits`). The recording
  is the ISRC's only one when it's as long as the track (or, with no length to go by, titled the
  same), or the only one of several with the track's title and length: an extended mix or an edit
  can carry the original's ISRC. The release is the earliest of that recording's named as the
  track's album (one of its editions), and the artists one for each name the track credits, when
  every name is a different one of the recording's. It's what `sets publish` reads a set's
  MusicBrainz IDs from, and the default for `identity` too (see [Roles](#roles)), and each track
  is looked up once: a track without an ISRC, or one MusicBrainz doesn't know, is kept as having
  none, while MusicBrainz being busy or refusing the lookup is a warning, tried again next time.
- **rekordbox-backup**: backs up rekordbox's library on this computer as rekordbox's own File >
  Library > Backup Library does (`locallibrary collection backup`, planned first), into your
  Documents folder unless its `destination` setting says otherwise, with the music copied into
  `rekordbox_bak/` beside it when `music` is on. `locallibrary collection backups` lists the
  backups there and `locallibrary collection verify` checks one. Its `backup` schedule, once
  turned on, makes one every `every_days` with nothing open. It doesn't restore: rekordbox's
  File > Library > Restore Library does. The copy of `master.db` locallibrary keeps before
  each of its own writes to the collection is a backup too, for a write that goes wrong; this
  plugin's is the whole library (with its music when `music` is on), for a disk that does.
  It's written as a plugin from outside locallibrary
  would be, with the SDK alone (see its
  [README](../../../plugins/rekordbox-backup/README.md)).
- **plyr**: a set destination, `track`: `locallibrary sets publish SET --to plyr:track` uploads
  the set's recording to [plyr.fm](https://plyr.fm) as a track of yours, titled after the set
  (else its venue and date), with its tracklist as the description (`05:30 Artist - Title` lines,
  as many as plyr.fm's 5,000 bytes hold) and tagged `dj mix`, and keeps the track's page as the
  set's link, named plyr.fm, and the track's `fm.plyr.track` record as the set's recording.
  plyr.fm takes mp3, wav, m4a, aiff, flac, webm and ogg recordings of up to 1536 MiB, and the
  plugin refuses others before anything goes. It uploads with a plyr.fm account (plyr-account's),
  signed in to with a developer token from plyr.fm/settings#developer: `locallibrary account plyr
  sign-in`. The recording goes straight from its file in the parts plyr.fm asks for (10 MiB),
  each sent again a few times when it doesn't arrive, with the time locallibrary gives a request
  sending a file (enough for about 1 Mbit/s up). An upload that stops partway is dropped by
  plyr.fm after a day, and publishing again starts over.
- **archive**: a set destination, `item`: `locallibrary sets publish SET --to archive:item`
  uploads the set's recording to the [Internet Archive](https://archive.org) as an item of yours in
  Community Audio, titled after the set (else its venue and date), by the DJ name you give it
  (`locallibrary plugin settings archive creator NAME`), with its tracklist as the description
  (`05:30 Artist - Title` lines, as many as fit in the 8,000-byte header it's sent in) and tagged
  `dj mix` and the set's kind, venue and city, and keeps the item's page as the set's link. The item
  is called `CREATOR-DATE-TITLE` (`dj-kit-2026-10-03-closing-set`), with `-2` and on when that's
  taken. It uploads with an Internet Archive account (archive-account's), signed in to with the
  pair of S3 keys from archive.org/account/s3.php: `locallibrary account archive sign-in`. The
  recording goes in one upload, sent again a few times (waiting while the
  Archive says it's busy) when it doesn't arrive; locallibrary gives it as long as 128 KiB/s
  would take, so a 2 GB recording needs about 1 Mbit/s up. The Archive takes a few minutes, sometimes longer, to show a
  new item while it processes it, and the link works once it has. The Archive is only for what
  you have the rights to share: it takes down mixes of other people's records when the rights
  holders ask.

- **atmosphere**: a set destination, `recording`: `locallibrary sets publish SET --to
  atmosphere:recording` uploads the set's recording to your own Atmosphere account, as it is when
  browsers play it and it fits, else encoded by ffmpeg as AAC, with the set's timed tracks as
  chapters. It keeps it as the set's recording record, which the set's record points at, once you
  confirm the record. Its `max_mib` setting is the most your data server takes (300 MiB unless you
  set less). It waits on the `atmosphereRecordingUploads` flag, and on `atmospherePublishing` as
  every record does.

- **youtube**: a set destination, `video`: `locallibrary sets publish SET --to youtube:video`
  uploads the set to YouTube as a video on your channel and keeps its page as the set's link.
  YouTube takes videos, not audio, so the plugin runs [FFmpeg](https://ffmpeg.org/download.html)
  (`ffprobe` and `ffmpeg`, which have to be installed) to make one first: a still picture over the
  whole recording, the `picture` setting's (`locallibrary plugin settings youtube picture
  FILE`, fitted into a 1080p frame) or a black frame, at a frame a second, with the audio as AAC
  (copied when it's AAC already, else encoded, which takes a few minutes for a long WAV). The
  video is made in the request's folder and removed once it has gone. It's titled after the set
  (else its venue and date), in YouTube's category for music, and the tracklist is the
  description, a `05:30 Artist - Title` line a track, the first at `00:00`: YouTube makes those
  chapters when there are three or more, in order, each at least ten seconds long, so a time that
  would break that is left off its line (the dry run says how many). `sets export SET --format
  youtube` writes the same description, to paste. Who can watch it is the
  `privacy` setting, `unlisted` unless you set `private` or `public`. Sign in first with
  `locallibrary account google sign-in --for youtube`: it asks Google only to upload videos.
  The video goes in 16 MiB parts, and one that doesn't arrive is sent again from where YouTube got
  to, a few times at most; an upload that stops partway starts over when you publish again.

  What YouTube does once it has the video is up to YouTube. It processes it for a while after the
  upload, so the link can take some minutes to play, longer in HD. Its Content ID matches every
  upload against the labels' records, and a mix of other people's records is likely to be
  matched: a label can block the video (in some countries or all), put ads on it and take what
  they earn, or only track it. YouTube takes videos over 15 minutes only from verified accounts
  ([youtube.com/verify](https://www.youtube.com/verify)). And YouTube
  gives Local Network's Google client a number of uploads a day (100 for now), shared by everyone
  publishing through it: once they're used up, publishing says so, and works again the next day.

- **mixcloud**: a set destination, `show`: `locallibrary sets publish SET --to mixcloud:show`
  uploads the set's recording to Mixcloud as a show on your account and keeps its page as the
  set's link. Mixcloud takes MP3, M4A, AAC, WAV, AIFF, FLAC, OGG, MP2 and WMA recordings up to
  4 GB, and another is refused before anything goes. The show is titled after the set (else its
  venue and date), its description says where and when it was played, and its tracklist is the
  set's, a track an entry with its artist, title (`ID` for one published unnamed) and the second
  it starts at: a time no later than the one before it is left off, and the dry run says how
  many. The `tags` setting (`locallibrary plugin settings mixcloud tags "house, disco"`) tags it,
  five at most; the `picture` setting is its picture (10 MB at most); and `unlisted` keeps it
  private. Sign in first with `locallibrary account mixcloud sign-in --for mixcloud`. The
  recording goes up in one request, as Mixcloud has no upload in parts: one that doesn't arrive,
  or that Mixcloud fails, is sent again whole, a few times at most, and when Mixcloud says it's
  over its rate limit, publishing waits as long as it asks, up to 15 minutes, else says when to
  publish again.

  Mixcloud licenses the music in DJ mixes, so the artists you play get paid royalties, under
  rules for what a show may play: no copyrighted music under 15 minutes, and over that at most 3
  tracks from one release (2 in a row) and 4 by one artist (3 in a row), or only subscribers can
  listen. Publishing (its dry run too) warns about each rule a set breaks, as `sets export SET
  --format mixcloud` does, counting only the tracks it names where the export counts them all. A
  free account keeps 10 shows published at once: to publish another, move an older one to your drafts, or go
  Pro ([Mixcloud](https://www.mixcloud.com/blog/2026/10/21/what-are-unlimited-uploads-and-why-do-they-matter/)).
  And listeners without Premium can rewind a show only a few times an hour
  ([Mixcloud](https://help.mixcloud.com/hc/en-us/articles/360004054059)).

- **soundcloud**: a set destination, `track`: `locallibrary sets publish SET --to
  soundcloud:track` uploads the set's recording to SoundCloud as a track of yours and keeps the
  track's page as the set's link. Sign in first with `locallibrary account soundcloud sign-in --for
  soundcloud`. The track is titled after the set (else its venue and date), with its
  tracklist as the description (`05:30 Artist - Title` lines, as many as SoundCloud's 4,000
  characters hold), tagged `dj mix`, not downloadable, and private unless the `sharing` setting
  says `public`. The `genre` setting is its genre, and the `picture` setting (a JPEG or PNG under
  2 MB) its artwork, which SoundCloud's API reference lists for Pro accounts. SoundCloud takes WAV,
  FLAC, AIFF, MP3, AAC, Ogg, MP4, MP2, M4A, 3GP, 3G2, MJ2, WMA and AMR recordings of up to 4 GB,
  and the plugin refuses others before anything goes. The recording goes in one request, which
  locallibrary gives as long as a slow connection (about a megabit up) needs. SoundCloud can't
  resume an upload, so one that doesn't arrive, or that SoundCloud fails or finds one too many, is
  sent again whole, a few times at most. SoundCloud sometimes makes the track even when the upload
  fails, so before sending it again the plugin looks for it among your newest tracks, and answers
  it when it's there.

  What SoundCloud does once it has the recording is up to SoundCloud. It encodes it for a while
  after the upload, so the link can take some minutes to play. A DJ mix needs the permission of
  every track's rights holders: SoundCloud's content identification takes down a mix that matches
  music it isn't allowed to have, and closes an account after three copyright strikes (its
  [guide to DJ mixes](https://help.soundcloud.com/hc/en-us/articles/115003564568-Best-practices-for-creating-and-uploading-a-DJ-mix)).
  A free account may upload 2 hours of audio in all, so a long set may not fit
  ([Upload Requirements](https://help.soundcloud.com/hc/en-us/articles/360039171614-Upload-Requirements)).
  Local Network's SoundCloud app is registered with the redirect address
  `http://127.0.0.1:47110/callback`, so signing in needs port 47110 free.

- **archive-account**: an account plugin (see [Account plugins](#account-plugins)), the
  `archive` account type, signed in to with the pair of S3 keys from
  archive.org/account/s3.php. The Archive doesn't say whose keys they are, so you name the
  account. Its scope `upload` uploads items to the Internet Archive.
- **discogs-account**: an account plugin, the `discogs` account type, signed in to with a
  personal access token from discogs.com/settings/developers. Its scope `database` searches the
  Discogs database.
- **google-account**: an account plugin, the `google` account type, signed in to through Local
  Network's token exchange. Its scope `youtube-upload` uploads videos to YouTube.
- **mixcloud-account**: an account plugin, the `mixcloud` account type, signed in to through the
  token exchange. Its scope `upload` uploads shows to Mixcloud.
- **plyr-account**: an account plugin, the `plyr` account type, signed in to with a developer
  token from plyr.fm/settings#developer. Its scope `upload` uploads tracks to plyr.fm.
- **soundcloud-account**: an account plugin, the `soundcloud` account type, signed in to through
  the token exchange. Its scopes are `upload`, for uploading tracks to SoundCloud, and `read`, for
  reading from SoundCloud as you.

coverart, musicbrainz, discogs, plyr, archive, youtube, mixcloud and soundcloud are the only ones
that go online, and
only for these, through locallibrary (see [Safety](#safety)), a request a second to MusicBrainz
between the first two and to Discogs' API from the third, as each asks: `art fetch` and `track
fetch`; `sets publish` when it's about to
publish (signed in, with `--yes` or a terminal to ask in), for the tracks it names without IDs,
unless `--no-lookup` (or `plugin roles recording --none`, for good); `analyze --plugin
musicbrainz`; and `sets publish --to plyr:track`, `--to archive:item`, `--to youtube:video`,
`--to mixcloud:show` or `--to soundcloud:track` once you confirm it. `analyze` alone leaves out the
analyzers that go online, and says so. youtube and atmosphere run another program (FFmpeg), as
you, like any plugin, and each says which with an `exec:` capability (`exec:ffmpeg`).

## What you have

`locallibrary plugin` lists them, what each may do (its capabilities, in plain words) and what it
adds. `locallibrary plugin info ID` has one in full: its commands, how to run them and which of
the player's menus offer them, the events it listens for, its analyzers' fields, its checks, its
export and import formats, its providers, its schedules, its services, its library sources and
its settings.

A plugin whose id, commands or export or import formats clash with locallibrary's, or with another
plugin's, is left out: every command warns which and why, and the other plugins work. Two plugins
clashing with each other are both left out. So is one whose id is `export` or `import`, which
would make its commands top-level verbs.

## Where they show up

On the command line, what a plugin adds runs as commands of its own or of locallibrary's
(`analyze`, `library export --format`, `library import`, `art fetch`), and `locallibrary collection --help` lists
the commands about rekordbox's collection on this computer. In the player (`locallibrary tui`) it's
in the palette (`:`), and a drive's menu or the actions menu (`e`) where it works on a drive, tracks
or a playlist (one about the collection is in the palette alone, and needs no drive open), with a
form for what it takes, a param the plugin fills from what's selected (the
tracks, the playlist, the drive) starting as it (see [the player](player.md)). The sidecar has all of it for desktop apps as
`plugins.*` methods (see [Building a GUI](sidecar.md)).

## Account plugins

An account plugin provides one account type (Google, say) and nothing else. It's a manifest
alone, its `contributes.account_types`: how to sign in to the service, how to ask it who
signed in, and the scopes a plugin may be given, each with the requests it covers. It has no
code, so locallibrary never starts one: it runs every sign-in from the manifest and keeps the
tokens itself (see [the decision](adr/0001-account-plugins-are-manifests.md)). An account
plugin locallibrary ships may use Local Network's token exchange, which signs in only for the
account types its server lists (one it doesn't ship can't, until plugins install from a reviewed
registry): google-account, mixcloud-account and soundcloud-account do, and archive-account, discogs-account
and plyr-account take keys you enter instead (see [the decision](adr/0002-keys-accounts.md)). `locallibrary plugin` lists the account type each adds, and `plugin
info` its scopes.

A plugin asks for accounts of a type with `accounts`, naming the scopes it needs and its `reason`:
youtube asks for a google account to upload videos with; archive, mixcloud, plyr and soundcloud
each for an account of their own type to upload with; discogs for a discogs account to search
with.

## Accounts

You sign in to an account once, through an account plugin, and the vault keeps it. A plugin uses
it only through the access you give it: the scopes it may use, on that account. `locallibrary
account` lists your accounts after the DJ account, each with whether it's signed in and the
plugins that have access to it. `locallibrary account TYPE sign-in` opens the service's sign-in
page in the browser and waits for it to come back to this computer (`--no-browser` prints the
link, `--paste` takes the address the browser ended up on when it runs on another computer).
For a service that gives you keys instead, it prints where to get them and reads them from
stdin, typed without being shown in a terminal or a line each in the order it lists them, then
the account's name when the service doesn't say whose they are.
`--for PLUGIN` gives a plugin access to it, `--with PLUGIN` picks the account plugin when several
provide the type, and `--scope NAME` asks for one of the type's scopes besides. A service may let
you leave some of that out on its page: a plugin then goes without the scopes it can do without
that you left out, and the sign-in says which. `locallibrary account TYPE:NAME sign-in` signs in
again as that account, also once it's signed out, asking for what every plugin's access to it
needs; when the browser signs in to someone else, that account is kept too, but the plugin it was
for gets no access to it.
`locallibrary account TYPE:NAME sign-out` forgets its tokens and tells the service when it can.
Signing out, or the account's session ending (the service won't refresh it, or says its token is
no good), removes every plugin's access to it, and a plugin that used it as its default has none
until you pick one. This computer remembers that access, never in a copy of the vault. Signing in
again asks what to do with it: Restore (enter) gives it all back, Choose picks the plugins and
their scopes, and Reset forgets it. The plugin you sign in for gets its own back either way.
`--restore` or `--reset` answers without asking; with neither and no terminal, the access stays
off and the sign-in prints `locallibrary account TYPE:NAME restore`, which gives it back later.
`locallibrary account TYPE:NAME --restore-automatically on` (or with no account, for every account
without a setting of its own) restores it as you sign in without asking, saying in a line what came
back. `account` lists what's waiting as "access to restore".

`locallibrary plugin access PLUGIN` lists a plugin's access, `--give ACCOUNT` gives it access to
an account signed in (`--scope NAME` adds a scope it can do without), `--default ACCOUNT` makes an account
the one it uses for that type, and `--take-away ACCOUNT` takes its access away. When a plugin's
request fails because its account is signed out or wasn't given a scope, the error offers to
sign in again as that account, allowing what's missing. A plugin's destination (and publishing
a set there) starts only once each type the plugin needs has an account it may use: signed in,
with every scope it needs, given by the service, and, when the service doesn't refresh it,
signed in for an hour yet besides how long sending the recording may take. In the terminal, a
plugin with no access asks which of your accounts it may use, or to sign in to another; one whose
account is signed out, won't stay signed in or wasn't given what it needs asks to sign in again;
one whose access lacks a scope it needs asks to give it. With `--json`, `--yes` or no terminal,
and in the sidecar, nothing is asked: it fails and says how to resolve it.

In the player's palette, "sign in to a TYPE account…" signs in to one, "sign out of NAME" signs
out of one, and "access for PLUGIN…" opens a form choosing which account of each type the plugin
uses, saying what for, or signing in to another. Signing in again to an account plugins had
access to opens a form with Restore picked (enter gives it all back), Choose taking the scopes
typed for each plugin (none leaves it off), and Reset. Signing in with keys there opens a form saying
where to get them, each typed unseen, then the account's name when the service doesn't say.

A plugin asks for the scopes it can do without when it needs them. In a terminal, and in the
player, you're asked whether it may, and why it wants them; when the account wasn't given them,
allowing it signs in again in the browser. A no is remembered: it isn't asked again until
`locallibrary plugin access PLUGIN --give ACCOUNT --scope SCOPE` gives the scope. With `--json`,
`--yes` or no terminal, in `watch` and in the sidecar, nothing's asked: the plugin fails, saying
how to give it the scope.

The tokens are kept in the system's keychain, as secret settings are (see [Settings](#settings)),
and refreshed a minute before they expire. An account that isn't refreshed signs itself out as its
token expires, and one whose service says how long its refresh token lasts signs itself out then:
`locallibrary account` says when (`signs_out` with `--json`), and in its last two days warns, as a
destination using it does (offering to sign in again in a terminal) and the player as it starts. A plugin never sees them: a request it makes names the
account by its type (`{account:TYPE}`) where the type says its token goes, the `Authorization`
header unless the service only takes it in the address (Mixcloud), and locallibrary fills in the
token once it has checked the request against the scopes of the plugin's access, never sending it
on to another server a redirect leads to. When the service refuses the token (a 401), locallibrary
refreshes it and sends the request once more. A refusal that isn't sent again (the second, or
one for an account with no refresh token) is passed on to the plugin, and signs the account out
only when the service says the token is no good (`error="invalid_token"`); one the service won't
refresh signs it out too. When the service says the token lacks a
scope, the request fails saying which, and signing in again is offered.

Keys are kept in the keychain the same way, and go only in the `Authorization` header, as the
account type spells it out (`LOW {access}:{secret}` for the Archive), never in the address.
Nothing refreshes them: when the service refuses them, the plugin is told what it answered and
the account stays signed in. Signing in again with the keys the service has now replaces them,
and a sign-in whose keys the service refuses says to check them where you got them.

Some services (SoundCloud) only take the browser back at the exact address their app was
registered with, port included. An account type on one of those names its port, and its
service's app is registered with `http://127.0.0.1:PORT/callback`. Signing in then needs that port
free on this computer, and says so when another program has it.

Some services (Mixcloud, SoundCloud, Google) want a client secret when the code is traded for
tokens, or when they're refreshed. A secret can't ship inside locallibrary, so an account type
on one of those is signed in to through Local Network's token exchange
(`localnetwork.computer/api/token-exchange/<service>`), which adds the secret and passes the
tokens back. The website never keeps them, and the exchange is the only server besides the
service that a sign-in's code goes to. Until the website is set up for a service, signing in
says so.

## Analysis

An analyzer may also work out a track's beat grid, phrases and waveform (fields of type `beats`,
`phrases` and `waveform`), and its cover (`cover`). They're not columns: locallibrary keeps them in
the vault beside the analyzer's other values, and the player draws them for a track whose drive
has none, marked as not on the drive. A cover is kept as a square JPEG, as large as the image's
shorter side up to 800 pixels. The player shows it for a track of rekordbox's collection that has
no cover saved and none in its file, where analysing the track in rekordbox would give it one. On a
drive it doesn't, since players show only the drive's artwork. Covers aren't written to tracks
yet. When several analyzers work one out, it's drawn from the one chosen for it in `locallibrary
plugin roles` (see [Roles](#roles)) where that one has worked it out for the track, else from the
first with one.
An analyzer's manifest can keep any of its beat grid, phrases and waveform out of the tracks,
each with why, which `--apply` says when it's asked for them: `"shown_only": { "phrases": "they're
a guess" }`. The player still draws them where a track has none.
`locallibrary analyze [EXPORT] --apply grid,phrases,waveform` writes the rest into the
tracks' analysis files, planned and confirmed as any edit is (`undo` takes it back, and `edits
replay` makes it again after rekordbox exports): only where a track has none, unless
`--overwrite`. A grid sets the track's BPM too, and its cues stay where they are (the plan says
how many sat on beats of the old grid). Phrases count the analyzer's own beats, so they're written
only with its grid, or onto the same one. A track rekordbox never analysed has no analysis files
to take them, and a waveform can't go where rekordbox's colour waveforms are (locallibrary can't
work out every byte of those). An operation can plan the same edit (`set_analysis`), with the
`analysis:plan` capability.

What locallibrary writes reads back as given, and rewriting what rekordbox wrote leaves its files
byte for byte as they were, but that's checked against rekordbox's files, not on players: try a
drive on yours before you rely on it.

## Analyzers

`locallibrary analyze [EXPORT] [--plugin ID] [--analyzer NAME]` runs them, which works out each
track's values once (again only for a changed audio file, or a new version of the analyzer) and
keeps them in the vault. `locallibrary analyze collection` runs them on rekordbox's collection on
this computer instead, from its tracks' audio files wherever they are; the player does the same
with the collection open. An analyzer that reads a track's tags (the MusicBrainz IDs plugin
looking up its ISRC) reads the tracks it's handed with `tracks.get`, as the drive `collection`,
and nothing else of the collection. What they work out is kept by audio file, so a drive holding
the same file shows it too. `analyze collection --apply key,bpm` writes an analyzer's keys and
BPMs into the collection's `master.db`, as a cue edit of it is written (see
[Other software](other-software.md)):
over a fresh backup, refused while rekordbox or its agent runs or Cloud Library Sync is on, and
taken back by `collection undo`. Its beat grids, phrases and waveforms aren't written there yet.
`collection export --from PLUGIN:SOURCE --analyze` runs the analyzers chosen in `plugin roles` on
a library source's audio files as a drive is built from them (see [Library sources](#library-sources)):
there the analyzer is given no drive, each file is a track whose id is its place in the list, from
1, and its reads of a library are refused, so an analyzer that reads one fails on every track. A
value worked out with
nothing to show (silence's key) shows as `-`,
matches no filter and sorts last. `locallibrary track EXPORT --track ID` shows them under the
track's details, each as `ID.FIELD` (`sound.bpm`), and `locallibrary tracks` filters and sorts by
them (`--filter "sound.bpm:>120" --sort -sound.bpm`), as the sidecar's `tracks.query`, smart
playlists' rules, edits' track selectors and playlist sorts do. In
the player, analyzers are in the palette and a drive's menu, and their fields are columns to
show, sort and search by. An analyzer may say how its fields are shown: a unit (`LUFS`), how many
places, as a key, a duration (`3:07`), decibels, a percentage or a meter, and how wide its column
is in the player; `track` and the player show them so, and the rest as they are, and a mix's
HTML report shows those fields of each track it played. What
locallibrary itself reads from them is their [roles](#roles).

## Atmosphere records

A plugin may write records in your [Atmosphere account](account.md), of the record types its
capabilities name (`atmosphere:write:fm.plyr.track`, one type each, never a pattern; `plugin
info` lists them). Any plugin may write Local Network's own (`computer.localnetwork.*`), and
none writes the AT Protocol's (`com.atproto.*`). locallibrary
writes each one itself, with your session, which the plugin never sees, and only after you
confirm it: the command line shows you the record, which account it goes to and whether it's new
or replaces one, and asks (`--yes` answers yes, and the record is still shown). Records are
public, and anyone can read them. Where you can't be asked (`--json` without `--yes`, the player,
the sidecar), nothing is written.

Before you're asked, the record is checked against its Lexicon, strictly: a field the Lexicon
doesn't define is an error, as with the records locallibrary publishes. The Lexicon is
locallibrary's own for the record types it knows, else the one the plugin ships in its manifest,
which can't stand in for one of locallibrary's. A plugin replaces a record only by naming the
version it read, and can't delete one. It may upload a file for a record to link to (a set's
recording), which shows nowhere until a record you confirm links to it.

Your session needs permission for the record type, which signing in doesn't ask for: the plugin
fails saying how to sign in again allowing it (`locallibrary account login --scope
'repo:fm.plyr.track?action=create&action=update'`). Signing in asks only for what locallibrary's
client document allows, so a record type it doesn't list can't be allowed yet (the development
client, `account login --dev-client`, asks for anything).

## Checks

A plugin's check looks for something on a drive, and what it finds is in `locallibrary check` and
`locallibrary doctor` (`--only checks` for theirs alone), named `PLUGIN.CHECK`. A problem it finds
is a problem (`check` exits 4), a warning a warning; when a fix goes with it, the command line
that runs it follows (the plugin's operation, planned and asked about as any is). A check that
fails or takes longer than 10 seconds is a warning saying so, never a failure. A guard is a check
run before changes to an export are made (edits, cues, a playlist restored, a contact's
playlist): what it says is among the plan's warnings, and once you make it
blocking (`locallibrary plugin checks PLUGIN.CHECK --blocking`), a warning or a problem it finds
stops the changes. `locallibrary plugin checks` lists them, whether each runs and blocks, and how
long one has; `--on`, `--off`, `--no-blocking`, `--reset` and `--timeout SECS` (an hour at
most) change that (kept
in the vault's `plugins/settings.json` as `checks.PLUGIN.CHECK.on`, `.blocking` and
`checks.timeout`). In the player, a check's results have plugins' findings too, their fixes are
in the palette until the next check ("fix on DRIVE: ..."), and "check settings…" there is a form
for which run. locallibrary's own findings that something fixes are offered there the same way:
a drive behind or ahead of the first is synced, history lists the vault lacks are pulled, and
tracks without artwork have covers fetched, when a plugin finds them.

## Commands and operations

They're `locallibrary ID NAME`, or where the plugin puts them (`locallibrary playlist import`, the
tracklist plugin's `import`). A place starts with a noun, so one starting with `export` or
`import` is refused (`playlist import`, not `import playlist`). Their params are flags (`--into Sets`, `--append`; `KEY=VALUE` pairs
for a map, repeated), or JSON with `--params`. `locallibrary ID NAME --help` lists them. A command
shows what it answers as a list or a table (its rows as they come, when the plugin sends them so),
labelled values, a tree, a chart (as a table of its points), a picture (said in words) or
sections of those, or as text or JSON when it answers a plain value (`--json`: as it is, a
picture as a PNG `data:` URL); an operation shows its plan
and asks first, like any edit (`--dry-run`, `--yes`), and `locallibrary undo` takes it back. A
command the plugin plans first (one that writes files, like a backup) does too: it says what it
would do and which files it would write (those there already marked, since it replaces them), asks,
and only then runs (`--dry-run` stops at the plan, `--yes` doesn't ask, and without a terminal or
with `--json` it doesn't run unless `--yes`); once a file it would write changes, it's planned
again. One about rekordbox's collection takes no drive. A command that takes a while shows its
progress and stops on Ctrl-C (esc in the player), and gets a minute to tidy up before it's stopped
for it.
Either may ask you something first (which track an entry is, say), or several things at once
(which track each of a tracklist's entries is): in a terminal you pick from a numbered list for
each; otherwise, or with `--json`, it stops and says how to answer each with `--choose
PARAM=VALUE`. In the player they're in the palette, and in a drive's menu or the actions menu
where the plugin offers them, and a question one asks is a list to pick from, several one after
another (titled `2 of 5` and so on, esc cancelling them all). On the command
line, a param filled from what's selected is given the drive named, if that's what it takes, and
its flag gives it otherwise. `refresh --then 'PLUGIN.OPERATION KEY=VALUE...'` runs an operation
as a step of a refresh, after the steps that put the drive right and before it's saved (see
[After rekordbox exports](editing.md#after-rekordbox-exports)); one that asks something first is
refused there.

## Destinations

A destination is somewhere a plugin keeps things for you.

A vault destination keeps a copy of the vault, as a copy in a folder does (`vault copy DIR`):
`locallibrary vault copy --to PLUGIN:DESTINATION` copies only what it lacks, in the same order
(stored files, then snapshots once all their files are there, then the exports last), and
`--dry-run` says what would go. The account session never goes. `locallibrary vault restore
--from PLUGIN:DESTINATION` brings back what the copy has that the vault lacks (`--export L` for
some, `--dry-run`), after losing this computer say, and `locallibrary drive verify DRIVE --from
PLUGIN:DESTINATION --repair` rewrites damaged files from it when nothing nearer has them. Every
file that comes back is checked against its BLAKE3 hash before it goes in the vault, and only
locallibrary writes the vault. Stored files reach a plugin read-only on macOS and Linux, and a
system copy call keeps that, so a plugin that may write its copy again copies the bytes.

A set destination publishes a set's recording with its tracklist (tracks marked unnamed, tracks
your profile hides and those `--hide 3,7` names go without their names, notes stay private):
`locallibrary sets publish SET --to PLUGIN:DESTINATION` asks the plugin what would happen first,
shows it with which tracks go unnamed and why, always asks before anything goes (`--dry-run` stops
there), and keeps where the set can be heard as its link, with the name the plugin gives it
(`plyr.fm`) and the Atmosphere record holding the recording when it keeps one (a plyr.fm track).
The plugin uploads the recording through locallibrary, whole, in parts or in a form, which reads
it as it sends it and shows how much has gone; the plugin may send it only while it's publishing,
never in the dry run. Signed in to your account, it then offers to publish the set's record with
them (see [Sets](sets.md)).

## Events

A plugin may listen for what locallibrary notices happen: a drive plugged in (`drive.mounted`),
unplugged (`drive.unmounted`) or changed (`drive.changed`), saved into the vault (`drive.pulled`,
with the history lists the vault lacked) or back from a set (`set.returned`), one of the sidecar's
requests finishing (`job.finished`), a plan applied (`plan.applied`), rekordbox's collection on
this computer changing (`collection.changed`) and rekordbox starting or quitting
(`rekordbox.started`, `rekordbox.quit`). Each needs a capability, shown as any is:
`events:drives`, `events:jobs`, `events:plans` or `events:collection`. The player, the sidecar and the
`watch` agent tell it as they notice them, and any command tells it of the plans it applies. It's
told by name or id, never where a drive is mounted, and whatever path it's told is said from its
drive, the vault or `~`. Events wait in a queue for each plugin (64 at most: past that the oldest
is dropped, and its log says so), so a slow plugin never holds up the player, the sidecar or
`watch`.

A plugin may tell you something back, from an event or a service, and suggest one of its own
operations, or one of locallibrary's own flows on what it contributes: fetching cover art or track
details from its providers (`art.fetch`, `track.fetch`), exporting in one of its formats
(`export`), running one of its analyzers (`analyze`) or one of its commands (`command`), on a
drive known here it names (never a
path: one locallibrary doesn't know, the suggestion is left out) and the tracks of it that drive
has. The player shows it as a message, and "review: ..." in the palette plans the operation,
shown and asked about as any is, runs one of its commands as from the palette (`command`: one it
plans first is shown and asked about), or opens the flow as if you'd started it, filled in: the fetch
form only from its providers to start with, saying which drive and how many tracks; the export
form with its options and a set's own name for the file (where it goes is yours to pick, as
always); or a question before analyzing. The player doesn't export mixes, so it says so for a
mix's format. "dismiss: ..." lets it go. Suggestions are kept in the vault until you
do either (the newest 20), so they're still there when the player opens again; `watch` says what
it's told and keeps its suggestions for the player the same way. What you reviewed or dismissed
is remembered (in the vault's `plugins/seen.json`), and a plugin suggesting it again, or one
waiting already, is left out: an action on tracks keeps only the tracks not suggested before.
So the coverart plugin, which suggests fetching covers for a drive's tracks without artwork once
it's plugged in or its databases change, and the sound plugin, which suggests analysing the tracks it has no
tempo, key or loudness for, only bring up tracks that are new. The sidecar sends it as a
`plugin.notice` event. A plugin can't suggest another plugin's work, and nothing it suggests is
planned or applied unless you choose to.

## Export formats

They're `locallibrary library export DRIVE --format FORMAT -o PATH` (`playlist export
LIBRARY PLAYLIST...` for some playlists or folders, `plays export LIBRARY LIST` for a history list),
with the plugin's options as `--option KEY=VALUE`. `--dry-run` lists what it would write (each file, what goes in, what the
format can't hold), and overwriting a file is asked about first unless `--replace`. In the player
they're in the palette and a drive's menu: an export shows what it would write and asks before
writing it.

A format may write out a set or a recorded mix instead (`plugin info` says which): `locallibrary
sets export SET --format FORMAT -o PATH [--drive LIBRARY]`, and `locallibrary mix export
RECORDING --format FORMAT -o PATH` (one recording, its report kept in the vault for the plugin to
read, but for a `--dry-run`'s: no report is saved and no vault made), with `--option`, `--dry-run`
and `--replace` as above. In the player, a set's formats are in the palette while the set is open
(Browse › Sets). One format can write out more than one of them, with the same options: interop's
`traktor`, `serato` and `engine` take a drive's export, a set or a mix (see [Other DJ software](other-software.md#sets-and-mixes)).

## Import formats

An importer reads another program's file (a collection, a play log) for what it says about tracks:
their keys and BPMs, cues, My Tags, and the plays it logged. `locallibrary library import FILE
[EXPORT] --format FORMAT` (the format a plugin reads files ending in the file's extension with, unless
`--format` says; `--option KEY=VALUE` for its options) finds those tracks on the drive the way
`playlist import` finds a tracklist's, by file, ISRC, then artist and title, and says how many it
couldn't (not on the drive, or could be several). It only adds to what they have: a key and a BPM
where a track has none (a key written as rekordbox names it, a BPM to hundredths), a cue in a hot
cue slot (or at a place) a track has none in (one a cue edit can't set, say a colour or a loop it
doesn't take, is left out, saying why), and the My Tags a track lacks. It's one edit, shown
and asked about as any is (`--dry-run`), and `undo` takes it back. The plays it logged are kept in
the vault as histories, as Beat Link Trigger's are (`plays`), each play found on the drive or kept
as the log names it; the same log imported again replaces its history. In the player, a drive's
menu and the palette have "import ...", a form asking for the file. An importer plans nothing
itself and needs no capability to: it only answers what it read.

## Library sources

A library source is a library a plugin reads from somewhere on this computer (another DJ
program's collection, such as Traktor's with the interop plugin's `interop:traktor`, or a folder
of tagged files), which locallibrary builds a drive from as it
writes rekordbox's collection: `locallibrary collection export DRIVE --from PLUGIN:SOURCE --folder
FOLDER` (`--folder` again for more folders, the source's options as `--option KEY=VALUE`,
`--dry-run` to see the plan). The plugin is given only the folders you give it, for that build,
and locallibrary copies only audio files players play that are in them (their links resolved),
not on the drive itself: it reads each file's length and format itself, hashes it before copying
it, and checks the copy. What it leaves out (a file elsewhere, one that isn't audio, a cue in a
slot taken) is listed as a warning, and so is what the plugin says it couldn't read. Cues, beat
grids and waveforms a track comes with go into analysis files made for it, each read back first.
With `--analyze`, the analyzers chosen for beat grids, waveforms, keys and BPMs (`plugin roles`)
work out what the source doesn't give, once for each file, after you confirm the build, and the
store keeps what they work out by audio file, so building again analyses only new or changed
files. The plan says how many files each will analyse; a dry run runs none of them and writes
nothing. A track an analyzer can't analyse is built without it, saying so. The sidecar's
`plugins.source.plan` with `analyze` runs them as it plans, so the plan it answers is the one
applied. A read that comes to more than 64 million beats and cues across its pages (50,000
ten-minute tracks at 128 BPM have that many) is stopped, saying so. Building again copies only what
changed; a library on the drive that wasn't built from that source is only replaced with
`--replace`. In the player, "build from …" in the palette and a drive's menu asks for the folders
and options first; it doesn't analyse yet, which only the command line and the sidecar do.

## Panels

A panel shows something about a track under its details: `locallibrary track EXPORT --track ID`
prints each plugin's panel after the track's details and fields (with `--json`, each panel's
view, or why it couldn't show one), and the player shows them under the selected track's details,
asked for once the selection settles on a track. A panel that fails says so, and the others show
all the same. The sidecar's `plugins.panel` renders one for a desktop app.

## Providers

A provider finds cover art or details (tags) for tracks, online usually: `locallibrary art fetch
[EXPORT]` cover art, and `locallibrary track fetch [EXPORT]` track details (title, artist,
album, year, genre, label, ISRC). They ask every provider of that kind about an export's tracks
(`--track`, `--playlist`, `--filter`... for some), only those without artwork, or missing a tag,
unless `--replace`; `--from PLUGIN` (or `PLUGIN.PROVIDER`) asks only that one. What they find for
each track is listed best first, with how sure each provider is, leaving out tags that would
change nothing (what the track has, or a tag it has without `--replace`). Each is a suggestion: none is
applied until you pick it, however high its score. Setting an auto-pick (`plugin providers
--auto-pick 0.9`, or "provider settings…" in the player's palette, kept in the vault as
`providers.auto_pick`) has one alone scoring it or more chosen for you; you pick the rest, in a terminal, or with `--choose TRACK=N` (`--choose
812=null` for none). Then locallibrary plans the changes itself, cover art set on the tracks or
the tags they lack filled in (over what they have, with `--replace`), shown and asked about as any
edit is, and `undo` takes them back. In the player, "fetch cover art…" and "fetch track details…"
in the actions menu ask the providers about the tracks selected. A provider never changes a
library itself, and needs no capability to: it's given the tracks' tags (`library:read`) and
answers what it found. Of what one answers, locallibrary keeps 25 candidates a track and 50,000 in
all, and images coming to 512 MiB; past that it leaves the rest out and says so.

The coverart plugin has one of each, and looks each album up on MusicBrainz once for either: by
a track's ISRC first, else by the album's name and artist. `coverart.covers` offers the front cover
of each release group it could be. `coverart.tags` offers each one's album title and year, and
its label only when it was found by name (MusicBrainz's ISRC search doesn't name labels). When
it's the only release group named so, a second lookup adds its top genre and the year it first
came out; otherwise the year is the earliest of its releases the search listed. A track whose
ISRC found it also gets that recording's title and artist; the album's other tracks get the
album's details alone. A track without an album is looked up by its title, and gets details only
from a single of that name, never from an album it's the title track of. One release group found
by an ISRC scores 0.95, by name 0.9, and one of several 0.5, for you to choose.

Its `cover` analyzer works out a track's cover: the Cover Art Archive's front cover of the release
group MusicBrainz has the track on, looked up as `coverart.covers` looks an album up and taken
only when it finds exactly one release group. A track whose audio file has its own (its front
cover, else its first picture, when that's an image of 16 to 8192 pixels a side) gets no cover,
only `source` `embedded`, as the player shows the file's own. It reads a track's tags from the
library when its request names a drive and the track has an id there, and from the audio file
otherwise. Its `source` field says where the cover is from (`embedded`, `Cover Art Archive`) and
`release_group` which one it is. Since it goes online, `analyze` runs it only when it's named. The
player shows its covers on rekordbox's collection alone, so run it there: `analyze collection
--plugin coverart`. MusicBrainz refusing a search, or the Cover Art Archive out of reach or
answering anything but an image or 404, fails the track, to be asked again on the next run. A
track it found no cover for keeps that answer, as any analyzed track does: only the player's
"reanalyze all tracks" asks again. The musicbrainz plugin's release ID isn't reused: an analyzer
is handed only the track, not another analyzer's values.

The discogs plugin has one of each too, and searches Discogs once for each album: by its name,
artist and record label when one of its tracks has a label (read from the library), then by its
name and artist when that finds nothing, as tags spell labels many ways. A track without an album
is looked up by its title and artist, as the releases it's on. Only releases titled as the album
is count, and an album's editions (a master's releases) are one. `discogs.covers` offers the
front cover of each, and `discogs.tags` its title, the earliest year of its editions, its first
label and its first style (else its genre); each candidate shows its label and catalogue number.
One release found by its label scores 0.95, by name 0.9, by a track's title 0.6, and one of
several 0.5. Searches go a second apart. When Discogs says the account is over its limit (60
requests a minute), a search waits as long as Discogs asks (else a minute) and goes again, a few
times at most, and an album it would wait over two minutes for is left out, saying so. Without a
signed-in Discogs account, or with a token Discogs refuses, it finds nothing and says how to sign
in.

## Roles

An analyzer's manifest may say what some of its fields are to locallibrary: a track's key, its
tempo (BPM), how sure it is of each, its loudness, true peak and clipped runs, what tells one
recording from another (`identity`), or its MusicBrainz IDs: the recording's (`recording`) and the
release's (`release`), each a bare lowercase UUID, and the artists' (`artists`), a list with one for each
artist its credit names, in order, split as a published set splits them (at commas, semicolons and
"feat."), or one for each act with its collaborations split too (`A & B`, `A x B`, `A vs. B`,
`A and B`), with the ISRC they were looked up by (`isrc`) and the names the artists' go with
(`credits`). Doctor's analysis, the check before a set, ordering a set (`playlist order`),
`analyze --apply` and the MusicBrainz IDs a set is published with read those from one analyzer
each, the sound plugin's and the musicbrainz plugin's unless another does too: `locallibrary
plugin roles` shows which, `plugin roles key PLUGIN.ANALYZER` chooses another that has it,
`plugin roles recording --none` reads one from none (`sets publish` then looks nothing up), and
`plugin roles key --reset` puts it back (kept in the vault's `plugins/settings.json` as
`analysis.roles.key`). Nothing reads `identity` yet: it's reserved for telling when two tracks are
the same recording (their values are equal), and the musicbrainz plugin answers it with the
recording's ID. `doctor --analyze` runs those analyzers first on the tracks they haven't
worked out, and so does `sets publish` for the MusicBrainz IDs of the tracks it names (see
[Publishing](account.md#publishing)); the check and ordering a set read what they kept. `analysis
bench` scores the key and bpm ones against annotated datasets, keeping nothing (see [Checking the
analysis](drives.md#checking-the-analysis)). A
recording or release ID that isn't a UUID is left out, and so are the artists' unless every one
is a UUID and there's one for each name. What an analyzer keeps goes with the audio file, which a
library can retag without changing, so a track takes the IDs only when they were looked up by its
ISRC, and the artists' only for its credit, as far as the analyzer says (`isrc`, `credits`);
`sets publish` looks those tracks up again.

A beat grid, phrases, a waveform and a cover are chosen the same way, as `grid`, `phrases`,
`waveform` and `cover`, from any analyzer that works one out: `plugin roles waveform
PLUGIN.ANALYZER` has the player draw that analyzer's waveform (another's for a track it hasn't
analysed), and `analyze --apply waveform` write it and no other's. With `--none`, the player draws
none and `--apply` writes none. Unchosen, the player draws each from the first analyzer with one for the track, and `--apply`
asks which analyzer when several have it (`--plugin`, `--analyzer`).

`locallibrary analyze EXPORT --apply key,bpm` writes what the analyzer heard to the tracks, as an
edit you're shown and asked about (only where a track has none unless `--overwrite`;
`--min-confidence 0.8` leaves out what it's less sure of; `--dry-run`), and `undo` takes it back.
In the player, "write keys and BPMs to the tracks: …" does the same.

## Services

A service is something a plugin keeps running in the background (watching a folder, say). It's
off until you turn it on, `locallibrary plugin settings ID services.NAME on` (or its switch in the
player's settings form), and runs while the player, the sidecar or `watch` (but not `watch
--once`) do, never for a command run once. A plugin with a service running isn't stopped as idle.
One that stops or crashes is started again a second later, then twice that, and so on, up to five
times in a row, then left off (saying so). `plugin info` and `plugin list` show each plugin's
services, and whether they're on.

## Schedules

A schedule is one of a plugin's commands that this computer's own scheduler runs every 1 to 24
hours, so it runs with nothing of locallibrary open. It's off until you turn it on,
`locallibrary plugin settings ID schedules.NAME true`, which registers it with launchd on macOS, a
systemd user timer on Linux or Task Scheduler on Windows (as you, whether you're logged on or
not and with no password kept, so a run opens no window); turning it off takes it off again. Each
run is `locallibrary --vault VAULT ID COMMAND`, once, in the vault it was turned on in. What's
registered is this computer's alone. Only a plugin locallibrary ships can turn one on: a
scheduled run can't load one given with `--dev-plugin`, so turning on its schedule is refused, and
for now so is turning on an installed plugin's. A
manifest's `contributes.schedules` gives each a `name`, a `title`, the `command` (one about the
collection alone, not planned first and requiring no params, since nobody is there to answer) and
`every_hours`. The command decides whether there's anything to do: rekordbox-backup's runs every
hour and makes a collection backup only when its last one is
`every_days` old. On macOS a run logs to `~/Library/Logs/locallibrary.schedule.ID.NAME.VAULT.log` (VAULT a short hash of the vault's folder), and on Linux to
the journal. On Windows a run's output isn't kept, only how it ended:
`schtasks /Query /TN \locallibrary\schedule.ID.NAME.VAULT /V /FO LIST` shows its last result.
`plugin info` shows each plugin's schedules, and whether they're on.

## Keys

A plugin's command or operation can have a key of its own in the player, set like any action's on
the player's Keys screen ("change the keys" in the palette) or in `keybinds.json`, where its id is
`plugin.ID.NAME` (see [Your own keys](player.md#your-own-keys)). It works in every view, and a
key another action has is offered as a swap or refused, as for the player's own. Earlier versions
kept these keys in the plugin's settings, as `keys.NAME`; the player moves them into
`keybinds.json` the first time it starts, and takes them out of the plugin's settings.

## Settings

`locallibrary plugin settings ID` shows them, `plugin settings ID KEY VALUE` sets one and `plugin
settings ID KEY --reset` puts it back to its default. They're kept in the vault
(`plugins/ID/settings.json`, beside the plugin's own folder). A secret one (a password, a key) is
set with `plugin settings ID KEY --secret`, which reads it from stdin without showing it, and is
kept in the system's keychain (or with `LOCALLIBRARY_SESSION_STORE=file` in
`secrets/plugins/ID.json`, which only you can read, apart from the plugin's folder): it's only
ever shown as set or not set (or unknown, with why, when the keychain can't say), and never
copied off the computer. The rest go with you to another computer (see
[Taking your settings to another computer](settings.md#taking-your-settings-to-another-computer)),
except a `directory` or `file` one, which names a place on this one, and which of its services and
schedules are on. So a manifest declares a path as `directory` or `file`, not `string`, or it
travels too. In the player, each plugin's settings are a form in the palette.

## Themes

A theme is the colours the player draws in, a plugin's as data: the player's own (text, accents,
the selection), the waveform's gradients, cue and phrase colours, rekordbox's track colours and
good, warning and critical. "Night theme" and the others in the player's palette (`:`) draw in
one from then on, and "default theme" puts the default back; the one chosen is kept in the
player's `tui.json`, and the next run starts in it. What a theme leaves out is the default's, or
on a light terminal the light palette's. Its own colours are made for a dark background, so on any
other they're blended towards the terminal's foreground as far as it takes to read. With 16 colours
each becomes the nearest of them, and with `NO_COLOR` there are none.

## Writing one

A plugin in Rust uses [loclib-plugin](../../../crates/loclib-plugin)'s SDK: a function for each
kind of hook it has, `host.drive(drive)` to read a drive (the library, tracks by id or by
query, playlists, analysis, artwork and `drive.info`, each read whole however locallibrary pages
it), `host.fetch(..)` to go online, `host.put_record(..)` to write an [Atmosphere
record](#atmosphere-records) and `host.partial_rows(..)` to send a view's rows as they're ready. A command or an operation may answer a question for you (`Choice`) instead, or several
at once (`Choice::together`), and is run again with your answers as its params. A command with
`"plan": true` answers its plan (`CommandPlan`: a summary, warnings and the files it would write)
when it's asked for a dry run, and is run with the same request once you confirm; one with
`"long_running": true` is shown with its progress. `"where": ["collection"]` puts a command with
rekordbox's collection rather than on a drive, and `context.data_dir` is the plugin's own folder
for what it keeps (`plugins/ID/data/` in the vault). A view (a
command's, a panel's) is any of loclib-plugin's kinds, each with a plain text form for a host
that can't draw it, and a theme is a table of colours in the manifest. `Hooks::on_event`
handles events, a service is a hook that runs until it's cancelled, and `host.notify(..)` tells
you something. Each family of hooks is an optional feature of the protocol, so a newer
locallibrary adds kinds of hooks without breaking older plugins.

To run one you're writing, give locallibrary its manifest and the program that serves it, for that
run only: `locallibrary --dev-plugin locallibrary-plugin.json:target/debug/my-plugin plugin list`
(`;` between the two on Windows). A program path is read from the folder you run locallibrary in,
though the program runs in the plugin's own work folder (`plugins/ID/work/` in the vault), so a
file it's handed needs a full path. The program takes no arguments here: wrap them in a script. An
account plugin is its manifest alone, given with no program. `LOCALLIBRARY_DEV_PLUGINS` does the
same when there's no `--dev-plugin`, several plugins one after another as `PATH` lists folders. It works for every
command, the player (`locallibrary --dev-plugin ... tui`) and the sidecar (`locallibrary
--dev-plugin ... rpc`). Nothing is installed, though what you set for it (its settings, its access
to your accounts) is kept under its id like any plugin's. It's held to the same rules as the plugins
locallibrary ships (see [the decision](adr/0011-third-party-plugins-follow-the-same-rules.md)),
with an id none of them has, so it can't take their settings or access, and command line places
(`cli`) none of locallibrary's commands or other plugins take. Every run warns that it's loaded,
naming each capability with the manifest's `reason` for it, and one that breaks a rule or clashes with locallibrary's
commands or plugins fails the run, saying why.

`locallibrary plugin try MANIFEST PROGRAM` tries one first, the program given as `--dev-plugin`
takes it, or after `--` with its arguments (`plugin try MANIFEST -- python3 "$PWD/plugin.py"`). It
checks the manifest by those rules, listing every rule it breaks, then starts the program,
refusing anything it calls back for (a read, `net/fetch`, an account): it must answer `hello` and
`describe` exactly as its manifest says, and have the features its contributions need. It lists
each capability, account and `net` limit with its `reason`, the features it and locallibrary both
have, or what's wrong, with exit status 4, a manifest parse error (its syntax, or a capability
there isn't) included (`--json`: `{id, version, capabilities, accounts, net, features, problems,
unknown, outcome}`). A key in the manifest locallibrary doesn't know, such as a misspelled
`contributes.comands`, is a warning (`unknown`) rather than a problem: the plugin runs without it,
since a newer locallibrary's keys may be among them. `plugin check` is the same command.

### Installing one

`locallibrary plugin install at://ACCOUNT/software.release.version/KEY` installs a plugin from its
release's link. Nobody has reviewed a plugin installed this way, so it says that first, then shows
what the plugin asks for, each with the manifest's `reason`, and installs it only once you agree
(`--yes` agrees without asking). It's held to the rules a plugin given with `--dev-plugin` is, and
one that breaks them, clashes with locallibrary's commands or another plugin, or has no program for
this computer isn't installed. Installing a newer release asks again. `plugin list` marks each
installed plugin with where it came from, and `plugin remove ID` takes it away. Its settings and
access to your accounts stay in the vault under its id. Installed plugins are this computer's, kept
outside the vault (`~/Library/Application Support/locallibrary-plugins` on macOS, or
`LOCALLIBRARY_INSTALLED_PLUGINS`). One that stops being able to run, say after an update to
locallibrary, is left out, and every command says why.

A release is the `software.release` records in your account, read through Local Network's directory: a `software.release.version` (the
link names it) whose `manifest` points at a `software.release.manifest` listing its artifacts:

- one `computer.localnetwork.locallibrary.plugin`, whose `manifest` is your
  `locallibrary-plugin.json` as an object, at the version the release says;
- a `software.release.defs#blobArtifact` for each computer it runs on, its `target` an `os`
  (`macos`, `linux`, `windows`) and `architectures` (`arm64`, `amd64`), its blob the program,
  at most 16 MiB. An account plugin has none.

locallibrary fetches the program for this computer from your account's data server and installs it
only if its bytes are the ones the blob's CID names.

### Replacing a built-in plugin

A plugin of your own can do what a built-in one does, under an id of its own, and runs beside it.
Two things wait until plugins install from a reviewed registry: Local Network's token exchange
and schedules (see [the decision](adr/0011-third-party-plugins-follow-the-same-rules.md)), so a
replacement for google-account, mixcloud-account or soundcloud-account, or for
rekordbox-backup's schedule, has to wait too. A set destination runs only when `--to` names it, so to publish recordings your own way
in place of the atmosphere plugin's, name yours instead. Your plugin needs:

- a set destination (`"kind": "set"` under `contributes.destinations`), say `recording`;
- `atmosphere:write:computer.localnetwork.dj.recording`, and `exec:ffmpeg` if it encodes;
- to write that record at the set's id (`rkey`), with `swap` the CID of `set.recording` when that
  points at the same key, and answer it as `record`, as
  [the atmosphere plugin](../../../plugins/atmosphere/src/lib.rs) does. The set's record then
  points at it, and `sets delete` takes it down with the set.

A `flag` is optional: name `atmosphereRecordingUploads` to wait on the same rollout. Its uploads
and records wait on `atmospherePublishing` either way. Then publish with it:
`locallibrary --dev-plugin my-recording.json:path/to/my-recording sets publish SET --to
my-recording:recording`, or [install it](#installing-one) from a release. Rebuild it for each new protocol
minor (see [loclib-plugin](../../../crates/loclib-plugin)): the built-in plugins are rebuilt with
locallibrary.

## The manifest

A plugin's manifest is `locallibrary-plugin.json`, plain JSON that
[manifest.schema.json](../../../crates/loclib-plugin/manifest.schema.json) describes (point
`$schema` at it for your editor). Each capability it asks for, each account and each `net` limit
carries a `reason`, shown wherever you decide whether to trust it:

```json
"capabilities": [
	{ "capability": "net:musicbrainz.org", "reason": "It asks MusicBrainz which recording an ISRC is." }
]
```

A `locallibrary-plugin.toml` is refused (see [the decision](adr/0010-plugin-manifests-are-json.md)).
The plugins locallibrary ships are checked when it's built, never as it runs.

### Capabilities you agree to on their own

Two capabilities do what can't be undone or leaves locallibrary's hands, so a plugin asking for
them gets them only once you agree, on their own: `collection:sign-in` (copies of rekordbox's
database with its sign-in tokens) and `library:delete-without-undo-copy` (removing tracks with no
undo copy of their files). Each is a switch among the plugin's settings, off until you turn it
on: `locallibrary plugin settings rekordbox-backup capabilities.collection:sign-in true`. While
one's off, only what needs it fails; rekordbox-backup strips the tokens from its collection backups
instead.

### Flags

A manifest may name a feature flag from the repository's `flags/catalog/`: `flag` while it's off,
or `kill_switch` while it's on, leaves the plugin out, saying why. An account plugin left out signs
nobody in, and a schedule of a plugin left out can't be turned on. They're checked when a command
first reaches the plugin, and again once the flags cache's answer is an hour old, so a running
`watch`, sidecar or player follows a change within the hour. `plugin list` shows only what the
flags cache last knew, and `plugin check` runs a plugin whatever they say. A key locallibrary
doesn't know is refused.

## Safety

A plugin is refused if it says it's something other than what locallibrary knows it as. It may
call only the reads its capabilities allow (loclib-plugin's README lists them), naming drives by name or id (never a path), in pages of
bounded size. Those are the drives known here, and the one a hook under way runs on, a folder
opened by path too, named as the hook's context names it, until the hook is done. An analyzer
handed rekordbox's collection's tracks reads those tracks with `tracks.get`, as the drive
`collection`, meanwhile, and nothing else of the collection (that's `collection:read`). What
it gets back, errors too, doesn't say where things are on this computer: a drive is said by its
name, where the vault's copies, a set's or a mix's recording and rekordbox's collection are is
left out (a track in a mix, a set or a diff comes without its files when they're not on a
drive), and any other path is said from its drive, the vault (`<vault>`) or your home folder
(`~`). A plugin with `collection:files` is told where rekordbox's own files and its tracks'
audio are, as backing them up needs, and can read them: its database and settings hold your
rekordbox and Dropbox sign-in tokens. locallibrary still never writes to rekordbox's folders, and
the copy of rekordbox's database it makes for the plugin leaves the cloud agent's sign-in out.
Keeping it takes `collection:sign-in` as well, agreed to on its own: without it the copy is refused
and nothing is written (see [the decision](adr/0006-sign-in-tokens-in-copies-are-their-own-capability.md)). An exporter alone is told where the drive it exports is, as
the files it writes name the audio there, and an importer only where the file it reads is. None is started from a process running as an administrator or
root, and each runs in a folder of its own in the vault (`plugins/ID/work/`), keeping what it
needs between runs in another (`plugins/ID/data/`), which locallibrary makes and never removes. One that stops
answering is stopped, and started again the next time it's needed. What a plugin says (its
manifest, its answers, its errors and what it tells you) is shown without control characters or
terminal escape sequences, a newline or a tab as a space (but in a text view, or a command's
answer that's only text, which keep their lines).

A plugin runs other programs as you, as any program you start can: its `exec:` capabilities say
which (`plugin info` lists them), and locallibrary can't hold it to them.

A plugin goes online through locallibrary, which fetches only from the servers its `net:`
capabilities name (`plugin info` lists them), at public https addresses without a user name or password, following redirects only
to those, as `locallibrary/VERSION` with the plugin's contact setting if it has one, as often as
its manifest says each server allows. A secret setting, or an account's token, goes only where
such a request names it (an account's token, only where its account type says it goes and a scope
of the plugin's access covers), filled in by
locallibrary, never on to another server a redirect leads to, and is left out of the plugin's log
and of the errors it's told. A plugin never sees your Atmosphere session either, and writes a
record there only of a type its capabilities name, once it fits its Lexicon and you've confirmed
it (see [Atmosphere records](#atmosphere-records)). What a server answers is passed on as it is, but for a secret or an
account's token sent in the address, which comes back as the placeholder that named it, and a server
refusing an account's token, which locallibrary answers itself (see [Accounts](#accounts)). The
files a plugin sends are those in its request's folder (see below), a set's recording while it
publishes the set, and those below a folder you chose in one of its `directory` settings (a
collection backup too big for the request's folder), nothing else. A manifest can't choose that
folder for you: a `directory` setting has no default. Choosing one says the plugin may upload any
file in it, and so does `plugin list`. A destination is given stored files to read, never the vault's
folder to write: what it gives back is checked before locallibrary keeps it.
Images and other large answers come back as files in a folder locallibrary makes for each request
(`plugins/ID/scratch/`), which it reads itself, never past the folder (nor a link, or a file with
another name) or more than 512 MiB of them, and removes; `vault gc` removes those a locallibrary
that crashed left. A library source names audio files by path, and locallibrary copies a file
only when it's in a folder you gave it for that build, its links resolved (see
[Library sources](#library-sources)).

A plugin runs as you and isn't sandboxed. The limits above are locallibrary's own, and your
system doesn't enforce them: a plugin could still read any file you can. That holds for one given
with `--dev-plugin` too, so only give it programs you trust.
