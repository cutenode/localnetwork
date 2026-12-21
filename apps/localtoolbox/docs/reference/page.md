# On the SoundCloud page

What the content script adds to a SoundCloud page and does there: the marks, the queue button, the download buttons it puts in place of SoundCloud's, and the Likes page's List view. The short guide for users is [Marks on SoundCloud pages](../marks.md), and the other reference pages are listed in the [README](../../README.md#tools).

## The markers on the page

A track you have downloaded gets a translucent overlay on its cover art with
a white **downloaded** pill in the bottom-right corner, wherever that track
appears: playlist rows, Likes rows (List view), Likes tiles (Badges view), a
track page's own hero artwork, and the player bar. Playlist rows show 32 px
thumbnails and the player bar a 30 px one, too small for the word, so there
the pill shrinks to a check mark in the same corner, which a screen reader
still reads as "downloaded", and which shows the word as its title under
the pointer.

A track page's hero is marked from the page's own identity rather than from a
link, because nothing in the hero holds the track's path: its title is a
heading, not a link (see [How it works](playlist-to-text.md#how-it-works) for how a track page
is recognized and named). That is also what keeps a _playlist_ page's hero
clear: the same hero renders there, and a playlist is not a track to mark. In the player bar the title is
a link for a real track and a bare span for an ad, which names nothing, so an
ad is never marked.

Waiting in the session queue is not a pill: the queue button below says that
itself, in the corner where a click can do something about it.

## Queueing from the page

Hovering a track's cover art brings up a **+ queue** button in its _top_-right
corner, the corner opposite the pills, and clear of the play button SoundCloud
puts in the middle. It drops that track in the session queue without leaving
the page. Same toggle as the list button on every row of the Manager panel,
same refusal to queue a track twice, on the page where the track is.

That button is also where the page says a track **is** in the queue. On a
queued track it is there without hovering, reading **queued** in the queue's
green; putting the pointer on it turns it into the **unqueue** it would become,
word and color together (white, as a track leaving the queue). One control
carrying the state and the click that changes it, rather than a pill in one
corner and a button disagreeing in the other. It says so the moment the track
is queued, from the popup, or from the button itself, and stops the moment it
leaves, in every tab at once; it is gone with the queue when the browser
closes. On playlist rows and in the player bar, where the artwork is 32 px or
so, there is room for a sign instead: a queued track keeps the **+** the pill
used to carry, and hovering makes it a **−**. The sign stays small, but its
target is a 24 px circle around it.

It sits on every picture of a track the markers do: playlist rows, Likes rows
and tiles, a track page's hero, the player bar. It is only _there_ while the
art is hovered or the button itself has keyboard focus (tab to it and it
appears, so it is reachable without a pointer), and a click on it neither
plays the track nor follows the link the artwork sits in.

The track goes into the queue with what the row says about it (title, artist,
cover art) plus whatever download details the page has loaded for it, which
is the same entry the panel would have made, so the Downloader can find its
gate later without the page. A row showing no title or artist queues with
those fields empty, exactly as extracting the page would give them.

The session queue is one of two things the content script writes, beside the
marks. This button
fills it, and so does the download button below. It writes to the extension's
own session storage, never to the page, and Chrome keeps that area shut to a
content script until a trusted context opens it, so until the popup has been
opened once in this browser session there is no button at all, and with it no
sign on the page of what is in the queue. Open the toolbox once and it
appears on pages loaded after that; a tab already open gets it at the next
change to the queue, or when it is reloaded.

A track the page has loaded and that offers no download link at all gets a
dark **no link** pill in the same corner (artwork left as is), so the ones not
worth opening are visible at a glance. On a 32 px thumbnail it is a **⊘**,
which says "no download link" to a screen reader and as its title. One pill per
track: a downloaded mark wins over "no link", being the end of the story. The
no link pills follow what the
page has loaded, so they appear as SoundCloud's own client loads each track:
the rows the page arrived with straight away, the rest as the list is
scrolled. A track whose purchase link is only known from the page never gets
a "no link" pill: its SoundCloud download is unknown.

What "downloaded" means: SoundCloud's own **Download file** button or a
purchase-link button was clicked on a SoundCloud page itself, the
Downloader saved the file, or the mark was made in a panel, one track at a time, or
a queued batch at once. Opening a link from the Manager panel is not one of
them: it queues the track instead, since the extension cannot see what happens
on Hypeddit or Bandcamp afterward and the download has not happened yet.

Where the marks live: in the extension's own storage (`chrome.storage.local`,
key `downloaded`, a map of track permalink path → time marked), not in the
page's cookies or localStorage, which SoundCloud's scripts could read. (The
session queue sits in `chrome.storage.session` instead, and is gone when the
browser closes; see [Session queue](session-queue.md). Chrome keeps that area shut to content scripts
until a trusted context opens it, so the popup does, once, as the queue
starts, which is what lets the page offer its queue button at all. SoundCloud's own scripts still cannot reach it: the door is
opened to the extension's content script, not to the page.) They
survive reloads and browser restarts, are per browser profile (not synced),
and go away with the extension (or with **Unmark**). The download details are
not kept there: the content script holds them in memory for as long as the
tab holds the page.

**`pnpm dev` and the loaded extension.** The watch build writes into the
same `dist/` Chrome has loaded, and Chrome reads an unpacked extension's files
from disk as it needs them. So the watch must not empty that folder between
writes: with `emptyOutDir` on, every rebuild took the extension out from under
the browser for a moment, and clicking the action in that window opened
nothing at all (no popup, just the icon's pressed state) until the files came
back. `emptyOutDir` is therefore on only for a release build. If the popup ever
fails to appear while developing, stop the watch, run `pnpm build`, and
reload the extension: that is the difference between a folder being rewritten
under Chrome and one that is simply there.

**Never `:has()`.** The overlay needs its artwork to be a containing block,
which for a while was `.sc-artwork:has(> .tbx-mark) { position: relative }`:
one line, and by a wide margin the slowest thing the extension did. `:has()`
turns every `.sc-artwork` on the page into a candidate to restyle whenever any
`.tbx-mark` is added or removed, so a playlist scrolled to the end, where
hundreds of markers go in at once, invalidated the document on each one.
Measured on a 479-track playlist, a single repaint took **17 seconds**, on the
content script's main thread, so nothing else in the page moved either. (The
extension still asked SoundCloud for each track's details then, and a lookup
SoundCloud answered in under 7 seconds took 10 to 35.)

The script knows which artwork it has just marked, so it says so: a
`tbx-mark-host` class on that element, which invalidates that element and
nothing else. The same lookup then took **2.5 seconds** and the slowest
repaint **7 milliseconds**. Anything painted onto a page this size wants the
same care: the page is not the extension's to make slow.

The artwork elements marked, in each layout: `.trackItem__image .sc-artwork`
(playlist rows), `.sound__coverArt .sc-artwork` (Likes rows),
`.playableTile__artwork` (Likes tiles: the box around the artwork link, so
nothing of ours ends up inside the link),
`.listenArtworkWrapper__artwork .sc-artwork` (a track page's hero, the outer
of the two nested there) and `.playbackSoundBadge__avatar .sc-artwork` (the
player bar, whose track is named by `a.playbackSoundBadge__titleLink`).

Nothing is sent to SoundCloud for this. The marker is a DOM element the
content script appends inside the artwork element (SoundCloud's scripts can
see any node an extension adds to their page, as with any extension, but
nothing is transmitted), it ignores pointer events so the play button and
links beneath keep working, and clicks on SoundCloud's buttons are only
observed: a capture-phase listener notes them and never stops or alters
them. A MutationObserver re-applies markers as SoundCloud renders rows
lazily or navigates in-app, so they also show up on the stream and other
pages that reuse the same row layouts, and the player bar's pill follows
whatever it re-renders for the next track. Every layout's artwork element is
positioned by SoundCloud already, but the marked one is made a containing
block in `content.css` all the same, so an overlay can never land in the
wrong box; on an element with no offsets of its own that moves nothing.

## Replacing SoundCloud's own download buttons

SoundCloud's own way to a file is two controls: **Download file**, an item in
each track's More menu, and the purchase link the uploader set: a pill saying
**Buy** or **Free Download** on Likes rows and on an anonymous track page, a
**cart** in the action row of a signed-in one. With **replace SoundCloud's download buttons**
on in Settings (it is, by default), each is hidden and this extension's own
button takes its place, doing on the page what the same track's button does in
the Manager panel: the track goes into the **session queue**, and then the link
opens or the file downloads. On a fresh install that waits for the popup's
first-run notice: until its **continue** is pressed, the page keeps
SoundCloud's own controls (`noticePending`, see `src/lib/notice.ts`).

Why the queue and not a mark: opening a download link says nothing that is
known yet (the file has not been saved, and often the gate behind the link
has not even been walked), so the panel queues the track and the queue sheet
marks a whole batch of them once the files really are there. A click on the
page means what a click in the panel means, so it does the same thing.

SoundCloud draws the purchase link in two quite different places, and they are
counted as one control here because they are one link: the **cart** in a
signed-in track page's action row, and the pill (whatever the uploader called
it) everywhere else. See
[The signed-in track page](#the-signed-in-track-page) for why they are not the
same page at all.

The controls are not quite alike underneath:

| SoundCloud's control                                                                                                                                   | What replaces it                                                                                                                                        | What a click does                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Purchase link (`a.soundActions__purchaseLink`, legacy `.sc-buylink`)                                                                                   | an `<a>` to the link's **real** destination: SoundCloud wraps outbound links in its `gate.sc` redirector, and this unwraps it exactly as the panel does | queues the track, and the browser follows the link (so ⌘-click still opens it behind the page). A link to Hypeddit is saved instead, and one to Droploud, Pump Your Sound or Laylo opens with help on its page; see [Walking a gate from the page](#walking-a-gate-from-the-page) |
| The cart, which is the same link in the signed-in track page's own frame (the one link leaving the site from its `section[aria-label="Track header"]`) | the same `<a>`                                                                                                                                          | the same                                                                                                                                                                                                                                                                          |
| **Download file** (`.sc-button-download`, inside the More menu)                                                                                        | a `<button>`                                                                                                                                            | presses SoundCloud's own button, hidden beneath it, then queues the track; the click detection above sees the press, so the track is marked downloaded as it always was                                                                                                           |

The panel's button for a SoundCloud download opens the _track page_, because
"Download file" has no URL of its own to open; on the track page itself that
would be a button that reopens the page it is on and downloads nothing. So the
replacement presses the real button instead. The end state is the panel's
(queued, then marked), one step shorter.

Every one of them says the same word, **Download**, behind the same download
icon, the panel's own rule, for the panel's own reason. SoundCloud renders
whatever the uploader called their link ("Free Download", "Buy", "Stream /
Download", and nothing at all when they gave none), and a button whose width
changes with somebody else's wording takes the room the row wanted; they all
mean one thing here anyway, which is that this downloads and the track is
queued.

What differs between one of these buttons and the next is where the file would
come from, and that is the **tooltip**: the domain the link really points at
once the `gate.sc` wrapper is off (`hypeddit.com`, `bandcamp.com`, …, without
its `www.`), or **soundcloud.com**, and **soundcloud.com (no downloads left)**
when the track's SoundCloud download limit for the period is used up, the same
thing the panel's row says about it. A screen reader gets it as the button's
label ("download from hypeddit.com"), since a tooltip is no use there. A spent
limit learned after the page was drawn is filled in when the answer arrives.

The button is drawn as tall as **the other buttons in the row**, so it sits in
that row rather than on top of it. SoundCloud sizes its buttons differently
from one layout to the next (small in a Likes row's actions, taller in a track
page's engagement bar, a full-width row inside the More menu), so the height is
measured from the page rather than written down here: from the controls
standing _beside_ ours (anything carrying a form of SoundCloud's `sc-button`
class, looked for among the siblings and then a level or two out, since a menu
puts each item in a row of its own), falling back to the control being replaced
where a row holds nothing else. The neighbors rather than the replaced
control, because they are what it has to line up with (SoundCloud does not
always size a purchase link like the buttons it sits among), and because they
are still measurable on a later pass, which is what lets a menu that was still
opening the first time round be measured once it has settled. The answer is
remembered for the rest of the controls of that kind on the page: reading an
element's height makes the browser lay the page out, and a Likes page has
hundreds of rows.

Nothing is removed from the page. SoundCloud's control is hidden with a class
of this extension's (`tbx-dl-replaced`, the one `!important` in `content.css`,
because which of two equally weighted class rules wins is a question of
stylesheet order and that is not this extension's to decide) and pressed from
beneath. Turn the setting off and it is shown again untouched, in every open
tab at once, as it is, immediately, if a control turns out to name no track
or to point nowhere, which is the one thing that must never leave an empty
space where a download button was. The More menu renders only when it is
opened, so for the 150 ms the repaint is coalesced into, a
freshly-opened menu shows SoundCloud's own button; clicking it in that moment
does what it always did.

## Walking a gate from the page

A purchase link to Hypeddit is a gate the
[Downloader](downloader.md) walks to a file, so a plain
click on this extension's button there does what that tool's **Get** does: the
gate is walked, the file lands in the `Hypeddit` folder under the download
directory, and the track is marked downloaded (unless **mark the SoundCloud
track downloaded** is off in Settings). The button dims while the walk runs and
ignores another click until it ends, and a screen reader hears "saved" or
"opened the gate" when it does. Nothing goes into the session queue, since
nothing is left to mark.

When the walk does not end in a saved file, the gate opens in a tab beside the
page and the track is queued, which is what the button did before. That covers
a gate that wants an email address Settings does not have yet, a Spotify step
that needs pressing **Connect** once, a CAPTCHA, and a transfer Chrome refused
(then it is the file that opens).

A link to Droploud, Pump Your Sound or Laylo opens beside the page with the
extension's help on it, the way the Downloader's **Get** opens one (see
[Gates done on their own page](downloader.md#gates-done-on-their-own-page)), and the track
is queued. When the page hands over its file, the file lands in the site's
folder and the track is marked. A click with ⌘, Ctrl, Shift or Alt held is
someone asking for the link itself, and is followed as before. ToneDen,
FanLink and Feature.fm links are followed as before too.

The walk runs in two places because neither the page nor a service worker can
run it alone. A content script fetches as the page it is in, so every gate is
an origin it is refused; a service worker has no `DOMParser`, which the
Hypeddit walk reads its page with. So the button sends the link to the
background worker (`src/background.ts`), which opens an offscreen page
(`src/offscreen.ts`, Chrome's `DOM_PARSER` and `LOCAL_STORAGE` reasons) and has
the site module walk it there, with the address, name and mark setting the
popup keeps. The worker does the parts that need a tab or the downloads API:
the Spotify trip, the download, and the tab the gate opens in. Walks run one at
a time, and the offscreen page is closed once none is waiting.

## The signed-in track page

Signed in, a track page is not the page this extension grew up reading. The
tab's own document keeps the site header and the player bar, and the track
itself (hero, actions, comments) arrives in an iframe: `iframe.webiIframe`
loading `soundcloud.com/n/<user>/<track>?v2_layout=true`, a React app that
shares no markup with the page an anonymous visitor gets. There is no
`.fullHero`, no `.listenEngagement`, no `sc-button` anywhere; the buttons are
MUI's, and the class that would name one (`mui-163v5oj`) is a hash of the
stylesheet that built it, so it is no more nameable than a minified variable.
The purchase link is drawn there as a **cart** rather than a pill.

Two things follow.

The content script runs **in every frame** (`all_frames` in the manifest), or
it would never see that page at all. `page-data.ts` does too, so the frame
keeps what its own page loads as the tab's document does; which API answers
that page loads signed in has not been checked. What it reads there is the
**accessibility tree**, which is the part SoundCloud cannot rename without
breaking a screen reader: `section[aria-label="Track header"]` around the
hero, the `<h1>` for the title, the one link in that header that leaves the
site for the purchase link, and `.MuiIconButton-root` (MUI's own API rather
than a build artifact) for the row whose height ours matches. The uploader is
the header's link to a profile **on this site**, and the origin is what tells
it apart: `https://hypeddit.com/x` resolves to `/x` against the page and would
otherwise read exactly like one. The frame's path carries an extra segment
(`/n/<user>/<track>`); the track is the same track, and `/n` is dropped.

Whether you have liked or reposted the track is the one thing that layout does
not say. It is drawn as the word on a button ("Like" against "Unlike") and
nowhere else: no pressed state, no class of its own. That is SoundCloud's
English rather than a fact about the track, so this reports "nobody said"
instead of reading a label back, which is what a badge tile reports too.

And **only the tab's own document answers the panels**. A panel asks with
`chrome.tabs.sendMessage` and no frame id, which asks every frame in the tab
and keeps whichever answers first, so a frame that also answered would make
the panel read the page sometimes and the frame other times. The frame does
the work that is about the page it is in (the buttons, the marks); what a
panel asks for comes from the top. Which is also the limit of this: the
panels still read the classic layout, so on a signed-in track page the
Manager's bar has no track to offer and **add** has nothing to add. The button
in the page works there; the panel does not yet.

## Opening your likes as a list

`soundcloud.com/you/likes` has two views, picked with SoundCloud's own **View**
toggle above the list: **Badges**, a grid of tiles, and **List**, the rows
every other Likes page draws. SoundCloud remembers which was last picked and
opens the page in it; the one it ships with is Badges.

A tile says considerably less than a row does, and everything this extension
reads off that page it reads out of what SoundCloud drew:

|                                                       | Badges (a tile)                                                                                         | List (a row)                                             |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Genre                                                 | none: the tag is not rendered, so it is known only where the page has loaded the track object           | the tag beside the title, which _is_ the genre           |
| Liked / reposted                                      | no buttons, so the panel draws its “nobody said” mark rather than making a claim about your own account | both buttons, read from the page                         |
| Purchase link                                         | none, so there is nothing to put a download button in the place of                                      | **Buy** / **Free Download**, replaced as everywhere else |
| Title, artist, artwork, marks, the **+ queue** button | all there                                                                                               | all there                                                |

So **open your likes as a list**, in Settings. It is **off** unless it is asked
for. Turned on, the content script presses the **List** half of SoundCloud's
own toggle whenever that page comes up showing the grid: the same press a
person would make, so SoundCloud draws the page and SoundCloud remembers the
choice, which is exactly why it is not on by default: it outlives the visit it
was made in.

It presses **once per arrival at the page**, and pressing **Badges** afterward
is left alone: a person asking for the grid this time must not have it taken
back from under them. The guard lifts when the page is left (SoundCloud is a
single-page app, so "left" means the toggle is no longer rendered) and when the
setting itself is changed, so turning it on with the page already open applies
it there and then.

Nothing else is touched. The page is only ever asked for by pressing
`.listDisplayToggle__listToggle` inside the `.collectionSection
.listDisplayToggle` that only your own Likes page renders (a public
`/<user>/likes` is a list already and has no toggle at all), and what is on
screen is read from `.collectionSection .badgeList` rather than from the
toggle's own pressed state, because the grid is the thing that has to change.
Should SoundCloud rename or rework that control, the press finds nothing and
the page stays exactly as it was drawn.
