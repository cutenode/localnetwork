# Saving and restoring it all

The **your data** section of Settings, and the JSON file it writes and reads. The short guide for users is [Saving and restoring everything](../saving.md), and the other reference pages are listed in the [README](../../README.md#tools).

Everything the tools keep lives in the extension's own storage, which goes away when
the extension does. Reinstalling it, or moving to another browser profile,
otherwise means losing every mark and both lists. **your
data**, a section of the Settings sheet, takes most of it out to a JSON
file and reads one back (`src/lib/components/StateTransfer.svelte`).

It was the Manager panel's own footer, which was the wrong place for it twice
over. The file carries the marks a SoundCloud page paints, the
[session queue](session-queue.md) behind every header's count, the
[artists](artists.md) tool's list, the search sites added in settings and three
panels' options. Only one of its members is the Manager's list, and a backup
is something one takes _before_ opening a playlist rather than while looking
at one. The panel's footer still
points at it, since the list is the biggest thing in the file and so where
somebody goes looking. The section opens with a row of counts (marks, tracks
listed, artists, tracks queued) because a button reading
"export" says nothing at all about how much there is to lose by not pressing
it.

**Export** writes `manager-<date>.json` through an ordinary download link, so
it needs no extra permission. The queue is in there because it is the part
with the shortest life of all: closing the browser ends it, so a file is the
only way a batch picked out but not yet worked through survives the day it was
picked. What goes into the file is the queue and the list the popup is
_showing_, handed over by the stores that hold them rather than read out of
storage: a browser that will not keep them for the extension is exactly the
browser whose queue and list are worth exporting, and both would be missing
from a file written the other way.

**Import…** opens a box that takes either a chosen file or pasted text; both
routes fill the same box, so what is about to be imported is always the text
on screen. (Pasting is there because a browser popup can close when a file
dialog takes the focus; opening the popup in a tab avoids that entirely.) The
box is capped in height and scrolls past the cap: a state file is tens of
thousands of lines, and a box that grew to hold one would push every control
under it off the bottom of a popup that is only as tall as what is in it.

The text in the box is **read as it lands**, not when Import is pressed:
whatever is there is put through the same parser the import uses, and the line
under the box says either what the file holds (a backup from 2026-09-08, with 128
marks and 42 tracks listed) or what is wrong with it. The
button that would write it is off until it reads. Nothing is written by any of
that (`parse` only ever refuses), so a file chosen by mistake says so before
it has touched anything.

## Importing adds

By default an import **never removes anything**:

- marks are added, and a track already marked keeps the earlier of the two
  times, so re-importing an old backup cannot make a mark look newer than it
  is;
- listed tracks are appended to the list, in the order the file has them, and
  a track already on it keeps its place and takes the better of the two
  answers, the same rule adding a page twice follows. A restored entry keeps
  the source and time the file gives it rather than being stamped "just now,
  from nowhere", so a restored list is the list that was exported;
- artists are appended to the artists tool's list the same way, and one
  already on it keeps its place, takes the file's tracks on top of its own and
  the better of the two answers about the account, where an older file
  carries one (see [The file format](#the-file-format));
- queued tracks are appended to the queue, in the order the file has them, and
  a track the queue already holds is left exactly as it was queued: the
  permalink is the identity, so the same track never lands in it twice, and
  neither does a file that lists it twice or one imported twice. That is the
  queue's own doing: a file is restored by queueing its tracks, the same call
  a row's list button makes, rather than by writing over the queue;
- the search sites added in settings are appended to yours, except one whose
  search is already a badge, shipped or added;
- options are set only where nothing is set already. An option you have chosen
  here is a thing you have, and an import that is adding to what you have does
  not overwrite it, which makes a file a way of carrying an option to an
  install that has never been asked, rather than a way of losing one.

## Replacing, which is the opt-in

The switch in the import box turns every one of those the other way round, and
it is off every time the popup opens: the marks become the file's marks, the
list, the artists, the queue and the added search sites become the file's, and the three options the file carries go to what the file says, or back to their defaults where the file says
nothing about one. What was here and is not in the file
is gone. The button changes with it, from **add to what's here** to **replace
everything**.

That is the way to restore an exact snapshot. Doing it by hand still works
(**Unmark** for the marks, Select → the box at the left of the bar → **Remove**
for the list) and reaches the same place. A SoundCloud tab that is already
open repaints the marks as they land.

A file exported before the tool kept a list carries no `listed` member, and
still reads: adding such a file restores the marks as it always did and leaves the list as it is, and replacing with one empties the
list, which is what replacing with a file that holds no list means. The
`artists` member is newer still, and a file without one reads the same way.

Nothing is imported unless the whole file is valid: a bad entry is reported
by name and nothing is written.

## The file format

The format is specified in
[`docs/manager-state.schema.json`](../manager-state.schema.json), plain
[JSON Schema 2020-12](https://json-schema.org/), so any conformant validator
can check a file. A convenience script uses Ajv from the dev
dependencies:

```
pnpm validate:state manager-2026-09-09.json
```

```json
{
	"format": "toolbox.manager.state",
	"version": 1,
	"exportedAt": "2026-09-09T10:04:00.000Z",
	"downloaded": { "/bicep/glue": "2026-09-08T12:00:00.000Z" },
	"queue": [
		{
			"permalink": "/bicep/glue",
			"title": "Glue",
			"artist": "Bicep",
			"artworkUrl": "https://i1.sndcdn.com/artworks-abc-t120x120.jpg",
			"details": {
				"id": 1234,
				"permalink": "/bicep/glue",
				"downloadable": true,
				"hasDownloadsLeft": true,
				"purchaseUrl": "https://hypeddit.com/x",
				"purchaseTitle": "Free Download",
				"genre": "Techno",
				"artworkUrl": "https://i1.sndcdn.com/artworks-abc-large.jpg",
				"at": 1757332800000
			},
			"genre": "Techno",
			"liked": true,
			"reposted": null
		}
	],
	"artists": [
		{
			"permalink": "/bicep",
			"name": "Bicep",
			"tracks": [{ "permalink": "/bicep/glue", "title": "Glue" }],
			"profile": null,
			"from": "Late Night Cuts",
			"at": 1757332800000
		}
	],
	"prefs": { "background": true, "sort": "site", "hideDownloaded": false }
}
```

Only `format` and `version` are required; the data members default to
empty, so a hand-written file restoring nothing but a few marks is valid, and
`additionalProperties` is `false` throughout, so a typo is refused rather than
silently dropped.

Files from older versions also carry `details`: the download details those
versions kept for a month, per track either what SoundCloud said about it or a
remembered lookup failure (`unavailable`). The schema still describes it and
the importer still checks it, so such a file reads, and then leaves it out:
details now come from the page and last as long as its tab. Nothing writes the
member any more.

A `queue` entry is a track as the queue keeps one, and only its `permalink` is
required; a track queued from a page that showed no title carries none. The
details it was queued with are either what the page loaded about the track
(as above) or the partial ones a Likes row renders by itself, which carry
`"partial": true` and `null` for everything only the track object could
answer. A remembered failure is refused there: it is not an answer about the
track, so it is never what one was queued with. `genre` and `artworkUrl` are
optional in details only because of the files that already exist, written
before either was kept. `""` in them is an answer: the uploader set no genre,
or the track has neither artwork nor an uploader avatar.

Its `genre`, `liked` and `reposted` are what the page it was queued from said,
and the reason a queue entry carries them at all is the Manager's list, which
adds from the queue: by then that page is gone, nothing answers those three,
and a track that arrived this way would otherwise never know them. `null` is
"the page never said" (a badge tile renders no tag and neither button), as is
their absence, in a queue written before they were kept. A `listed` entry
carries the same three, with what only a list knows on top: `domPurchaseTitle`,
`from` and `at`.

An `artists` entry is an uploader as the artists tool keeps one, and only its
`permalink` (an artist's path, one segment like `/bicep` rather than a track's
two) is required. Its `profile` is always `null` in a file exported now: what
a SoundCloud page loaded about somebody else's account is kept for the
browser session only, and a file would keep it for good. An older file may
carry what SoundCloud said about the account (`artistProfile` in the schema,
of which only `at` is required) or a remembered failure to find one
(`unavailable`); importing it puts those in this session's profiles. The
importer refuses a profile under a track's path, as it refuses a track's
permalink where an artist's belongs.

`state-transfer.ts` is a classic script, which cannot import a validator, so
it enforces that schema by hand rather than running one in the browser. The two are
kept in step by `test/state-schema.test.ts`, which feeds the same documents
to Ajv and to the importer and requires the same verdict from each. There are
two deliberate asymmetries, each pinned down by its own test: JSON Schema
cannot say "this property must equal that one", so the importer alone refuses
an older file's `details` entry naming a track other than the one it is filed
under, and a `queue` entry whose details name a track other than the one
queued. Filed wrongly, the second would send the Downloader to another
track's gate.

A file listing the same track twice is _not_ one of them: the schema accepts
it, the importer accepts it, and the queue drops the second copy when the
tracks are queued. "Unique by key" is not something JSON Schema can say
either, but it is not the format's business: the queue is the thing that
knows what is already in it.
