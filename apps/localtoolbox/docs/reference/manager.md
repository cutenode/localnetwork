# Manager

Keeps a **list of tracks**, and shows where each of them can be
downloaded from. It opens on any page and nothing goes onto the list by
itself: the bar at the top says what the tab in front is offering (a
playlist, Likes page or single track page, by name and by count) and **add**
is what brings it in, along with the session queue as a second source. What is added stays,
tab to tab and browser restart to browser restart, until it is taken off.
The list is grouped by the site its links point to (SoundCloud's own
"Download file", Hypeddit, Droploud, Bandcamp, …) or shown in the order it
was built; the tracks with no link carry shortcuts to search for the artist
elsewhere, and the ones the page had not loaded yet say so. Opening a
link puts that track in the session queue, a batch of rows can be ticked to
queue, mark or remove in one go, and the marks are painted on the SoundCloud
page itself: a "downloaded" pill on the cover art of tracks you have
downloaded, a "no link" pill on tracks with no link, and a "+ queue" button that
comes up when you hover cover art, to fill the queue without leaving the page,
which stays up reading "queued" on the tracks already in it. SoundCloud's
own download buttons are replaced with this extension's, which does on the
page what the panel's button does for the same track; the switch for it is in
Settings. Clicking a row's cover art copies that track's artwork at full
size; ⌘-clicking opens it in a tab. The list can be searched, and the
downloaded tracks hidden, to see what is still to get.

The short guides for users are [Marks on SoundCloud pages](../marks.md) and [Downloads and gates](../downloads.md), and the other reference pages are listed in the [README](../../README.md#tools).

Lives in `src/tools/manager/`. It keeps a **list of tracks** (its own, held
in the extension's storage and kept for good, built from playlist pages, Likes
pages, single track pages and the session queue) and for each of them finds out
two things: whether SoundCloud itself offers a **Download file** for it, and
where its **purchase link** (the "Buy" / "Free Download" button SoundCloud
shows for tracks whose uploader set one) points. What it lists is every link
that adds up to, grouped by site.

**It opens on any page, and nothing goes onto the list by itself.** Those two
are one decision. The panel used to _be_ whichever tab was in front: opening it
read that page, asked SoundCloud about every track on it, drew the answer, and
threw the lot away when the popup closed, which meant it had nothing at all to
say on the gate tab a row had just sent you to (the tab you are on for most of
the work), and that opening the tool was itself a few hundred requests to
SoundCloud about tracks nobody had asked about, paid again on every opening.
Now the page is a source you add from. The bar at the top of the panel says
what the tab in front is offering and how much of it the list already holds;
**add** brings it in.

This tool is not a pure observer: it keeps what the SoundCloud page's own API
client loads about the page's tracks, and it paints a marker on the SoundCloud
page. Both are spelled out below and in
[On the SoundCloud page](page.md).

## Use

1. Click the extension icon and pick **Manager**. It opens wherever you are,
   with whatever is on the list; on a first run, with an explanation of what
   the list is and nothing on it.
2. The bar at the top is where tracks come in, and it says what there is:
   - **this tab**, named (the playlist's own title, the Likes page's heading,
     or a track page's track), with the curator (the uploader, on a track
     page), the number of tracks on it, how many of those the list already
     holds, and the number of liked playlists skipped where there are any. The
     button says **add 12** when twelve of them are new, and **refresh 42**
     when the page is wholly on the list already, which is what pressing it
     then really does: it reads what the page has loaded about all of them
     again, so their links pick up anything loaded since. A track page offers exactly one track, so the
     button there reads **add 1**.
   - **queue (7)** beside it when the session queue has anything in it. Queued
     tracks come in with whatever was known when they were queued; nothing
     more is learned, because what is known about a track comes from the page
     it is on, and the point of this source is that that page need not be
     open at all.
   - When the tab has nothing to offer, the bar says why (not a playlist,
     Likes or track page, a page that has not finished loading, a tab that
     needs a reload), and the button is disabled. The list below it is untouched: a tab
     with nothing on it is not a reason to lose what you have.

   Open a playlist, Likes or track page; scroll a long list to the end before
   adding it, since the extension reads the rows the page has rendered and
   SoundCloud renders more only as you scroll. A track page has nothing to
   scroll: its one track is in the hero.

3. Adding puts the page's tracks on the list with where each one can be had,
   from what the page has already loaded about it (see
   [How it works](#how-it-works-and-what-it-costs-soundcloud)). The tab
   answers from memory, so this is one quick read with no request behind it.
   A track already on the list is not added twice: it keeps its place and
   takes the better of the two answers (a full answer beats a Likes row's half
   one; between two of the same kind, the newer). A track the page has not
   loaded yet goes on as **not loaded yet**, and the note says how many and
   what to do: scroll to them or open the track, then add again. When the
   page cannot be read for its details at all the rows still go on, and the
   note says what is missing from them rather than that nothing happened.
4. **Sort** chooses the layout, and is remembered:
   - **By site** (the default): one section per site, **soundcloud.com**
     first, then the others (hypeddit.com, droploud.com, bandcamp.com, …)
     by size, then the tracks without links, then the ones the page had not
     loaded yet. A track can appear in two sections: once for its
     SoundCloud download and once for its purchase link.
   - **List order**: every track once, in the order it was added, with all of
     its links on the one row; the row's detail line says where each link goes.
     Tracks with no link sit in their place in the list, with their search
     badges. Handy for working down a page from top to bottom.

     A track can offer two links, and two buttons of the same weight leave a
     row no room for the title beside them. So one link leads and the other
     trails: the leading one is the download button, the trailing one a
     small arrow button next to it, carrying the same link and the same
     tooltip (the detail line has already named its site). The **SoundCloud
     download** leads, being the file itself with no
     gate to walk, unless its download limit is used up, when a button that
     gives nothing is not the one to put forward and the purchase link leads
     instead. `splitEntries()` in `src/tools/manager/links.ts` decides. In the
     **By site** layout every row has one link by construction, so nothing
     trails there.
5. In an external site's section, the download button opens the purchase link
   and puts the track in
   the **session queue**, not in the downloaded ones: at that moment nothing
   has been saved, and the gate behind the link has not even been walked. The
   queue is where it waits until a whole batch of them is marked at once (see
   the session queue, in the header). Links open in background tabs by default so the
   panel stays open and several can be opened in a row; turn **Background
   tabs** off to open them in front instead (which closes the panel, as any
   popup).

   The button is **the same download icon on every row**, whatever the uploader
   called their link. SoundCloud renders that label on its own page ("Free
   Download", "Buy", "Stream / Download", and nothing at all when the
   uploader gave none), and a row that wrote it across a button was a row whose
   width changed with somebody else's wording: the room it took was the room
   the title wanted, and "Buy" and "Stream / Download" mean the same thing
   here anyway: this opens, and the track is queued. It is not thrown away. The
   button's tooltip quotes it, the row's detail line names the site the link
   points at, and `downloadLabel()` in `src/tools/manager/links.ts` is what the
   button says instead: "download from hypeddit.com", which is what it does.

6. In the **soundcloud.com** section, the download button opens the track's
   page. SoundCloud's own downloads have no link: "Download file" is a button
   in each track's **More** menu (on the track page, and on each row of a
   playlist or Likes page). Use it wherever you like: the track is marked as
   downloaded when that button is clicked, which is one of the few moments the
   extension can be sure a file really was saved. Tracks whose download limit
   is used up are listed with a "no downloads left" note.
7. **No download links** lists the tracks that offer neither a SoundCloud
   download nor a purchase link. Each row carries a badge per search site that
   is switched on, opening a search for the track's artist name: **BP**
   Beatport, **bc** Bandcamp, **Z** ZIPDJ, **M** MyMP3Pool, all four on to
   begin with (URLs below, and the switches in Settings). Opening a search
   neither queues nor marks anything.
8. The last section, **Not loaded yet**, is the one a kept list needs and a
   page never did: tracks nobody has an answer about. A track that came in from
   the session queue on a tab that was not SoundCloud, or one further down its
   page than SoundCloud had drawn when the page was added: the row says _not
   loaded yet_ rather than pretending to be either of the two above, because
   "no download links" is a claim and this is the absence of one. Scroll to
   such a track on its page, or open it, then add the page again.
9. Each row carries two toggles, and each works on the one row it is on. The
   **list** button puts the track in the session queue, or takes it out again,
   the way to collect a batch without opening anything. The **check** button
   marks it as downloaded by hand (for a misclick, or a download made some
   other way).
10. For several tracks at once, **Select several tracks**, the tick-box button
    in the header, which carries no words because the tool's own name wants the
    room. A tick box appears on every row, and a bar above the list says how
    many are ticked and what can be done to them:

    - **Queue** puts the lot in the session queue (tracks it already holds are
      not queued twice, and the toast says how many were really added);
      **Unqueue** takes them out again, marks untouched.
    - **Mark** marks them all as downloaded (here and on the SoundCloud page),
      and **Unmark** takes that mark off again.
    - **Remove** takes them off the list. Their marks and their places in the
      queue stay: this is the list and only the list, and adding the page again
      brings them back. It is also the way to empty the list: tick the box at
      the left of the bar, then Remove.

    Each of the five is **one write**, however many tracks are ticked. The
    tracks are dealt with in list order rather than the order they were ticked
    in, so a batch handed to the queue reads down the list.

    Ticking is nothing but ticking: the batch can be looked over before anything
    happens to it, and the ticks _stay_ after a marker is put on, so the same
    batch can be queued and then marked. (Remove is the exception, and unticks
    its own: a selection of rows that are gone is not a selection.)
    **Shift-click** a tick box to take in
    every track between it and the last one ticked. The box at the left of the
    bar ticks every track the list is showing (what the filter hides is not
    ticked) and unticks them again, as does **Untick all**. **Tick this page**
    beneath it takes in only the rows the tab in front is showing: the list
    spans every page it was built from, and the one you are looking at is rarely
    all of it. It says how many it would take, leaves ticks on tracks from other
    pages alone, and turns into **Untick this page** once they are all ticked.
    It is off when the tab has no SoundCloud page on it, when nothing that page
    shows is on the list yet, or when the filter is hiding all of it; the
    button says which on hover. A track the list
    draws twice (once per section in the **By site** layout, when it offers both
    kinds of link) is one tick and one track. **Done**, in the bar, or the
    header button again, closes the mode and unticks everything.

    A half-made selection survives the popup closing, as the search and the
    scroll position do (see
    [What the popup remembers](popup.md#what-the-popup-remembers)): opening a download
    link is a click that closes the popup, and a selection of twenty tracks is
    not something to ask for twice. It goes when the browser does.

11. The **chevron** at the end of every row opens it downwards into the rest
    of what is known about the track, one field a line:

    | field                 | where it comes from                                                                                             |
    | --------------------- | --------------------------------------------------------------------------------------------------------------- |
    | **title**, **artist** | the page's own row                                                                                              |
    | **genre**             | the tag the page renders beside the row, where it renders one; else `genre` on the track object the page loaded |
    | **link**              | the track's address, `https://soundcloud.com` + its permalink                                                   |
    | **from**              | the list itself: the page the track was added from, or "the session queue"                                      |

    **Clicking any of them copies that one field** to the clipboard, which is
    the point of the thing: these are the words about to be typed into a
    spreadsheet, a message or a search box, and they are already on screen. The
    **link** is the exception that also opens: a small arrow beside it opens
    the track in a tab (following **Background tabs**, and queueing and marking
    nothing: looking at a track is not getting it).

    The three that are words, title, artist and genre, can be shown in Title
    Case instead of as the uploader typed them, which is a switch in Settings
    and off until it is asked for (see [Title Case](#title-case)).

    **Liked and reposted** are not fields down there. They are a yes or a no
    rather than words anybody pastes anywhere, and two lines reading "not
    liked" and "not reposted" spent a third of the opened row saying nothing
    had happened, so they are a pair of small icons on the last line instead,
    a heart and the repost arrows, beside the way off the list. Each has three
    states and is drawn as three different things: **filled** for yes, the
    **outline** alone for no, and a **dashed box** for a row that rendered no
    such button. Point at one and it says which in words.

    That third state is the badge tiles of `/you/likes` in Badges view, which
    render neither button, so nothing on that page says whether you liked a
    track, and telling you that you have not would be a claim about your own
    account made from a page that never mentioned it. Switch that page to
    **List** view and the rows say, or have Settings do it (see
    [Opening your likes as a list](page.md#opening-your-likes-as-a-list)).

    A field nobody has an answer for says **unknown** and cannot be copied, so
    that no claim the extension never made ends up pasted somewhere. There are
    two ways that happens, and they are different things:

    - **genre** on a track whose page rendered no tag for it and whose track
      object the page had not loaded when it was added. Playlist rows and the
      badge tiles render none; Likes rows and a track page's hero do, and that
      tag _is_ the track's genre, so a Likes page in **List** view answers this
      field for every row it draws.
    - **genre** where the uploader set none reads **none** instead, because
      that _is_ an answer and it is the reason the field is empty.

    The row's way **off the list** is here too, under the fields: four buttons
    is as many as a 400px row will take, and this is where there is room to say
    what it does: the track goes, its mark and its place in the queue stay.

    Which rows are open is remembered for the browsing session, as the search
    and a half-made selection are (see
    [What the popup remembers](popup.md#what-the-popup-remembers)): opening a download
    link closes the popup, and a row opened to read an address off is exactly
    the row to come back to. A track drawn in both sections of the **By site**
    layout is one track: it opens in both places at once.

12. Each row's **cover art** is also its handle on the artwork. Clicking it
    fetches that track's artwork at full size (1080 × 1080, what SoundCloud's
    own player uses for hero banners, the largest it serves) and puts it on the
    clipboard as an image; the thumbnail shows a spinner while that one fetch
    runs, then a check. **⌘-click** (Ctrl-click on Windows/Linux) opens the
    full-size image in a tab instead, and fetches nothing here; it follows the
    **Background tabs** toggle like any other link. A row whose thumbnail never
    loaded on the page takes its cover from the track object the page loaded
    instead; only a track that has no cover at all shows a placeholder.
    How the full-size address is arrived at is below.
13. **Unmark** in the header takes every downloaded mark off, on every page;
    it carries the number of marks there are, and is the eraser button beside
    the tick-box one. It asks once more: the first click arms it (it turns red
    and asks), a second click within a few seconds clears. It says _unmark_
    rather than _clear_ because there is a list on screen now, and a button
    called Clear beside one reads as the thing that empties it, which this has
    never touched. (Emptying the list is Select, the box at the left of the
    bar, then **Remove**.)
14. The filter bar above the sort control narrows the list. The **search
    box** keeps the rows whose title, artist, link site or source page
    contains every word typed (case and accents ignored, in any order:
    `hypeddit` lists the Hypeddit links, `bicep glue` finds the track, and a
    playlist's name narrows the list to what came in from it). **Hide
    downloaded**
    drops the tracks already marked, so what is left is what is still to
    get; a track marked while the toggle is on disappears from the list at
    once. Sections that end up
    empty are hidden, the others show how many of their rows are (`2 of 5`), and a line under the bar says how many of the tracks are showing.
    The toggle is remembered for good (it is shared with the Downloader
    tool); the search lasts as long as the browsing session (see
    [What the popup remembers](popup.md#what-the-popup-remembers)).

The line under the tool's name is about the list rather than about any page:
how many tracks are on it, how many download links they add up to, how many
have none, how many are not loaded yet, and (once the list has been built from
more than one page) how many sources it came from.

What an add came to is said either way round. A clean one is a toast, because
the rows that just appeared are the report; anything that has to be read (a
page that could not be reached, tracks the page had not loaded, tracks
that did not fit) is a note that stays above the list until something replaces
it.

## How a full-size artwork URL is derived

SoundCloud serves every artwork at multiple sizes, addressed purely by the
last `-<size>` token of the filename on its image CDN:

```
https://i1.sndcdn.com/artworks-<hash>-t120x120.jpg     playlist row thumbnail
https://i1.sndcdn.com/artworks-<hash>-t500x500.jpg     og:image size; Likes rows and tiles
https://i1.sndcdn.com/artworks-<hash>-t1080x1080.jpg   player hero banner
```

`src/lib/artwork.ts` rewrites that token in the thumbnail URL the content
script read from the DOM (the inline `background-image` SoundCloud sets once a
thumbnail has lazy-loaded), so no request is ever needed to _discover_ a
full-size URL, and a URL whose shape it does not recognize is passed through
untouched rather than mangled.

A page lazy-loads its thumbnails as they scroll into view, so most rows of a
list read without scrolling through all of it render no thumbnail at all. Those
rows are not left with a placeholder: every track object the page loads (its
hydration, and the API answers its own client receives) names the track's
artwork (`artwork_url`, at its legacy `-large` size, which is one of the tokens
rewritten above), or its uploader's avatar where the track has no artwork of
its own, which is the same picture the site's own rows fall back to. That
address is kept with the rest of the details and stands in wherever the row
showed nothing. The row's own URL
wins where there is one: that rendition is already in the browser's cache. A
track with neither still shows the placeholder.

Load on SoundCloud's servers: the rows display the thumbnails using the exact
URLs the page already rendered, so they are typically served from the browser's
cache; at worst the same thumbnails are re-requested from the image CDN (~120 px
on playlist pages; 500 px on Likes pages, whose rows and tiles render larger
artwork). The full-size image is fetched **only when a thumbnail is clicked,
exactly one image per click**; nothing is prefetched, and a ⌘-click fetches
nothing at all, since the browser makes that request itself when it loads the
tab. Chrome's async clipboard accepts only PNG, so a JPEG is re-encoded from
its decoded pixels before it goes on the clipboard. (The artwork CDN,
`i1.sndcdn.com`, serves `Access-Control-Allow-Origin: *`, so the on-click fetch
needs no extra host permissions.)

## Title Case

Uploaders type what they like. One playlist is "glue", "Glue", "GLUE (ORIGINAL
MIX)" and "Drum & Bass" at once, and somebody pasting those into one document
wants one house style rather than four. **title case the title, artist and
genre**, in Settings, is that switch. It is **off** unless it is asked for:
what the uploader typed is what the page shows, and an extension that quietly
retypes it draws fields that no longer match the page they came off.

It reaches the **opened row only** (the three fields there that are words),
and what a click on one of them copies, so the row and the clipboard say the
same thing. Not the **link**, which is an address, and case is meaning in one.
Not **from**, which is this list's own sentence about where a track came in.
Not the list itself, nor any export, nor anything the content script paints on
a SoundCloud page: those go on saying exactly what SoundCloud said, and the
switch changes nothing that is stored: turning it off puts every field back
as it was.

Converting case is guesswork, so the guessing is written down
(`src/lib/title-case.ts`) rather than left to be discovered a track at a time.
Two rules:

1. **A capital somebody typed is left as typed.** SBTRKT, DnB, McCoy, EDM: a
   capital is a claim about the word, and nothing here can check one. So a word
   carrying one anywhere is untouched, and this only ever _raises_ a lower-case
   word. `the best of it` becomes `The Best of It`; `The Best Of It` is already
   somebody's choice and stays.
2. **Unless the whole field is in capitals**, which is the one case where the
   first rule has nothing to keep: if every letter is a capital then no capital
   says anything, and the field is re-cased from scratch. `GLUE (ORIGINAL MIX)`
   becomes `Glue (Original Mix)`. A short list of words whose capitals really
   are the word survives that anyway (AKA, BPM, DJ, DNB, EDM, EP, ID, IDM,
   LA, LP, MC, NYC, OST, RMX, TV, UK, UKG, US, USA, VIP and the roman numerals
   II to IX), so `HARDCORE EDM MIX` becomes `Hardcore EDM Mix`. One lower-case
   letter anywhere and the field is not shouted at all, and rule 1 has it back.

Articles, conjunctions and the short prepositions stay down in the middle of a
title and are raised at either end, which is what makes `fly me to the moon`
into `Fly Me to the Moon` rather than a row of capitals. Words are split on
everything that is not a letter, a digit or an apostrophe inside one, so
`hip-hop` becomes `Hip-Hop` and `Drum & Bass` is spaced as it was typed.

The switch is the popup's own (`$lib/title-case.svelte.ts`, `pref:title-case`),
made once and read by both the sheet that throws it and the Manager panel under
it, so a row that is already open re-draws as it moves. It is not in the
exported state file: how somebody likes their own tracklist capitalized is not
worth a line in a format every install has to keep reading.

## How it works, and what it costs SoundCloud

Which tracks are downloadable is not visible in playlist or Likes rows, nor
in a track page's hero: "Download file" only renders inside a row's More menu
when it is opened, and playlist rows show no purchase link at all. The direct download URL of
years past (`soundcloud.com/<user>/<track>/download`) now answers `410
Gone`, signed in or not. The page knows all the same: SoundCloud's web app
draws every row from a track object it loaded as JSON, and that object says
whether the track can be downloaded (`downloadable`, `has_downloads_left`),
where its purchase link goes (`purchase_url`, `purchase_title`), its `genre`
and its artwork (`artwork_url`, else the uploader's `avatar_url`). Those are
the fields kept. The extension reads them from what the page has loaded and
asks SoundCloud for nothing.

1. **The page's hydration data.** SoundCloud server-renders a `<script>`
   element with `window.__sc_hydration = [...]`, the JSON the page was built
   from. Being a DOM element, its text can be read from the isolated world
   and parsed as JSON (it is never executed). It holds a full track object
   for a track page's track and for the first few tracks of a playlist
   (5 to 19 in practice), and the user of a profile page. It is read once,
   when the content script starts; after in-app navigation it describes the
   page before, and the answers below take over.
2. **The page's own API answers.** `page-data.ts` runs in the page's main
   world (`"world": "MAIN"` in the manifest, from `document_start`, in every
   frame), because the isolated world never sees the page's
   `XMLHttpRequest`. It wraps `XMLHttpRequest.prototype.open`, and for a
   `GET` the page makes to `api-v2.soundcloud.com` on a path that carries
   tracks or users (`/tracks`, `/resolve`, `/playlists/<id>`, `/users/<id>`,
   and a user's `/likes`, `/track_likes` and `/web-profiles`) it waits for
   the answer. On a `200` it hands the text the page received to `content.ts`
   in a `tbx:page-data` event on the document. It makes no request of its
   own, changes none of the page's, and leaves what the page gets back alone.
   Answers that land before `content.ts` is listening (it starts at
   `document_idle`) are held, and handed over in order when it says hello
   (`tbx:page-data-hello`). So the rest of a playlist's tracks arrive as
   SoundCloud loads them for the rows it draws, a Likes page's listing as it
   is scrolled, and a track, playlist or profile after in-app navigation.
3. **Likes rows** (List view) render the purchase link as
   `a.soundActions__purchaseLink`, wrapped in SoundCloud's `gate.sc`
   redirector, with SoundCloud's label for it in `aria-label` ("Buy",
   "Free Download", …). That settles purchase links for those rows even
   before anything else is known; only "can SoundCloud itself download it"
   is not. A **track page** renders the same link in its engagement bar
   (`.listenEngagement`, legacy class `.sc-buylink`), read the same way.
4. **Track identity** is the `href` of each row's title link, minus the
   `?in=<playlist>` query SoundCloud adds on playlist pages (that query is
   also how the extension knows which playlist the rows belong to, whatever
   the address bar says).
5. **Liked and reposted** come from the row's own `.sc-button-like` and
   `.sc-button-repost`, which say whether they are on twice over (the
   `sc-button-selected` class and `aria-pressed`), and either is taken, so a
   redesign that drops one of them still reads correctly. This is page state
   rather than track metadata (it is about the signed-in account, and it
   changes the moment either button is clicked), so unlike the fields above it
   is never kept: it is read afresh every time the panel asks for the page.
   A row that renders no such button answers `null`, which is "nobody knows"
   rather than "no". Every badge tile on `/you/likes` in Badges view is one,
   which [Opening your likes as a list](page.md#opening-your-likes-as-a-list) is
   there to avoid.
6. **The genre** is the tag SoundCloud renders beside a row's title
   (`.soundTitle__tagContainer .sc-tagContent` on Likes rows,
   `.sc-tagContent` in a track page's hero). It is the track's `genre` field
   and not one of its free tags (both were read off soundcloud.com and
   checked against the same tracks' own page data), so a Likes page names the
   genre of every row it draws. Playlist rows and badge tiles render no tag,
   and answer `null`: "nobody knows", which is not the uploader's "no genre
   set" (`''`). The panel prefers the row's tag to the track object's.

**Kept in the tab, in memory.** What is learned goes into a map in the
content script, by permalink, and nowhere else: not extension storage, and not
other tabs. A reload, or closing the tab, starts again from what the page
loads then. Learning anything repaints the markers, so "no link" pills appear as
SoundCloud loads the tracks. Versions before this one kept every track's
details for thirty days in `chrome.storage.local` under `details`;
`background.ts` removes that key when this version is installed over one of
them.

**A track the page has not loaded** has no details yet. Its row says **not
loaded yet**, and the note after an add says how to get them: scroll to the
track, or open it, then add the page again. Rows SoundCloud has drawn are
tracks it has loaded, so in practice that is a row further down than the page
has drawn.

**Nothing waits on SoundCloud.** Opening the panel asks the content script
`EXTRACT_TRACKS`, a scan of the page's own DOM, only to say what the tab is
offering: its name, its curator, how many tracks it has. **add** asks
`GET_DOWNLOAD_DETAILS`, the same scan with each track's details from memory.
Both are answered at once. The list is then as fast as storage answers, and a
long list is painted a screenful at a time (sixty rows on the first frame,
forty on each one after, `$lib/painting.svelte.ts`) because five hundred rows
are the best part of a second of DOM work and the popup shows eight of them.
Rows a search hid come back the same way when it is deleted, beside the rows
that stayed, so the Backspace that brings back three hundred tracks mounts
forty of them rather than all three hundred in one go. The artists list is
painted the same way.

**Measured** on real pages, signed out, with the last version that asked
SoundCloud's API itself and with this one (before → after):

| Page                                                 | "no link" pills before the panel opens | Rows the panel had an answer for | The extension's own `api-v2` requests | The panel's answer |
| ---------------------------------------------------- | -------------------------------------- | -------------------------------- | ------------------------------------- | ------------------ |
| playlist `anjunadeep/sets/anjunadeep-2026`, 135 rows | 5 → 126                                | 135 → 135                        | 4 → 0                                 | 472 ms → 6 ms      |
| Likes `feelmybicep/likes`, 48 rows                   | 0 → 22                                 | 48 → 48                          | 1 → 0                                 | not measured       |

Both were scrolled to those rows first. Unscrolled, the same playlist showed
15 rows with 5 → 15 pills, and the Likes page 9 rows with 0 → 5.

The panel itself fetches nothing to draw the list (thumbnails are the URLs the
page already rendered), and no request is ever made to any of the external
sites: their links are only opened when clicked. The one fetch it ever makes is
for a cover art click, described above.

## Keeping it above board

- Makes no request to SoundCloud's API and uses no client id: what it knows
  about a track is what SoundCloud's own page loaded to draw it, and it is
  kept for as long as that tab holds the page.
- Nothing is ever written to SoundCloud, and no data of yours (marks, lists,
  clicks) leaves the browser.
- One script runs in the page's own JavaScript context, `page-data.ts`, and
  it only listens: it reads the answers to requests the page made anyway and
  changes neither the requests nor the answers. The changes to the page are
  the inert marker overlay, the queue button and the replaced download
  buttons. The one SoundCloud control pressed with no click from you is the
  Likes page's List toggle, with **open your likes as a list** on.
  SoundCloud's hidden Download file is pressed by a click on its replacement.
  The only clicks acted on are those on the page's own More, download and
  purchase buttons.

Elements the marker and click detection rely on (verified September 2026):

| What                                      | Selector                                                                                                                                                                                           |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Artwork element to overlay (playlist row) | `.trackItem__image .sc-artwork` (32 × 32, made `position: relative` by the `tbx-mark-host` class the script adds, never by `:has()`, see [Queueing from the page](page.md#queueing-from-the-page)) |
| Artwork element to overlay (Likes row)    | `.sound__coverArt .sc-artwork` (160 × 160)                                                                                                                                                         |
| Artwork element to overlay (Likes tile)   | `.playableTile__artwork` (180 × 180, around `a.playableTile__artworkLink`)                                                                                                                         |
| Track identity                            | `href` of `.trackItem__trackTitle`, `.soundTitle__title`, or `.playableTile__mainHeading` / `.playableTile__artworkLink`                                                                           |
| Purchase link in a Likes row              | `a.soundActions__purchaseLink` (`href` via `gate.sc`, label in `aria-label`)                                                                                                                       |
| Purchase link on a track page             | the same, in `.listenEngagement` below the hero (legacy `.sc-buylink`; the link's own text where there is no `aria-label`)                                                                         |
| More menu button                          | `.sc-button-more` (the menu itself renders detached, appended to `<body>`, so the row whose More button was clicked last is remembered)                                                            |
| Download file button                      | `.sc-button-download` (inside the More menu)                                                                                                                                                       |
| Purchase link (click detection)           | `a.soundActions__purchaseLink` (legacy `.sc-buylink` is checked too)                                                                                                                               |

The markers' classes are prefixed `tbx-mark` (`tbx-mark--downloaded`,
`tbx-mark--nodl`, `tbx-mark--small`), and the queue button's `tbx-queue`
(`tbx-queue--small`, the resting word in a `tbx-queue__text` span, plus a
`data-state` of `<variant>:yes` or `<variant>:no` and, where hovering swaps the
word, a `data-hover` the stylesheet renders in its place); styles for both in
`content.css`. The artwork they sit in is given `tbx-mark-host`, which is what
makes it their containing block. Every rule that reaches the queue button
repeats its class (`.tbx-queue.tbx-queue…`), for the reason the replacement
download button does the same: the element is this extension's, but the page
can still reach it as a plain `button` inside SoundCloud's own artwork, and
`.sound__coverArt .sc-artwork > button` (0,2,1) would outweigh a single class
of ours. That matters most for the rule holding a queued track's button up
with no pointer on it: lose there and the button still appears on hover and
never otherwise, which is the page saying nothing at all about what is in the
queue. The button that stands in for SoundCloud's own
download controls is `tbx-dl` (`tbx-dl--soundcloud`, `tbx-dl--external`,
`tbx-dl--v2`, with `tbx-dl__icon` and `tbx-dl__text` inside it), and the control
it stands in for is given `tbx-dl-replaced`, which hides it. A gate walk's
outcome goes in `tbx-status`, a visually hidden `role="status"` region.
Nothing else on the page is touched.

## Grouping

Sections are keyed by the link's registrable domain, so `dani3l.bandcamp.com`
and `www.beatport.com` file under `bandcamp.com` and `beatport.com`; the
full host is shown on the row when it differs. A purchase link wrapped in
`gate.sc` is unwrapped to its real destination first.

## Artist searches

The badges in the **No download links** section open a search on each site
that is switched on in **Settings → search badges**. All four ship on; turning
one off takes its badge off every row and its name out of the sentence above
the section. Turn them all off and a link-less row carries nothing but its own
toggles, which the panel and the sheet both say out loud.

The sites are not written into the panel. They are a list of plain objects
under `sites` in [`src/lib/search-sites.json`](../../src/lib/search-sites.json),
specified by [`src/lib/search-sites.schema.json`](../../src/lib/search-sites.schema.json)
(which the file names in `$schema`, so an editor checks it), read and checked
by [`src/lib/search-sites.ts`](../../src/lib/search-sites.ts), and adding one is an
entry in that file and nothing else: no code change, and no manifest change
either, since a badge opens a tab and never fetches.

**add a site** in the same Settings section adds one of your own in the same
shape: a name, the badge's letters and colors, and the search address. The
line under the address says why one cannot be used (not `https:`, no
variable, a variable that does not exist, or a search that is already a
badge), and **save** stays off until it can. Yours come after the shipped
ones, each with its own switch and with buttons to edit and remove it. They
are kept in the popup's `localStorage` (`pref:search-sites`) and go into the
exported state file; importing one adds the sites whose search is not already
a badge.

| Badge | Site      | URL                                                         |
| ----- | --------- | ----------------------------------------------------------- |
| BP    | Beatport  | `https://www.beatport.com/search?q={artist}`                |
| bc    | Bandcamp  | `https://bandcamp.com/search?q={artist}`                    |
| Z     | ZIPDJ     | `https://www.zipdj.com/app/search?q={artist}`               |
| M     | MyMP3Pool | `https://mp3poolonline.com/results/artists?search={artist}` |

An entry is:

| Field                 | What it is                                                                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `id`                  | what its switch is remembered under (`pref:search:<id>`). Stable: renaming it forgets whether somebody had turned that badge off. |
| `name`                | the site's name, as the settings sheet and the panel's hints say it.                                                              |
| `badge`               | the two or three characters on the button. It is 28px wide; anything longer will not fit.                                         |
| `url`                 | the search address, with `{variables}` in it.                                                                                     |
| `background`, `color` | the badge's color and the ink on it, as `#rgb` or `#rrggbb`. Optional: a site naming neither gets a gray badge.                   |
| `on`                  | `false` to ship the badge switched off. Optional, and `true` when it is missing.                                                  |

The variables a `url` may carry, each URL-encoded where it lands:

| Variable   | Filled with             |
| ---------- | ----------------------- |
| `{artist}` | the track's artist      |
| `{title}`  | the track's title       |
| `{query}`  | both, as `artist title` |

A badge whose variables the track has nothing for is drawn disabled rather
than opening a search for the empty string, which on a playlist row with no
artist on it is every `{artist}` badge. An entry that cannot be used is left
out rather than taken as far as a broken button: one with no `name` or
`badge`, an address that is not `https:`, one with no variable in it at all,
one naming a variable that does not exist, or a second entry repeating an `id`
already used. The rest of the file is still read.

The badges are lettered monograms in each site's color rather than the
sites' logos, so the panel ships no third-party artwork and fetches nothing.
On playlist pages the "artist" is the uploader's account name, as in the
other tools, so a channel upload searches for the channel.

## Limitations

- The extension cannot download SoundCloud's own files for you: that goes
  through SoundCloud's signed-in "Download file" button (More menu), which
  the tool points you to and watches.
- "Downloaded" for an external link means the link was opened; gated pages
  (follow-to-download and the like) may not end in a download.
- Same rendered-rows rule as the other tools: only tracks present in the DOM
  when a page is added go onto the list. Scroll a long page to the end first,
  or add it twice: a page added again brings in what it has grown since.
- The list is per browser profile, holds five thousand tracks, and refuses
  what will not fit rather than dropping the oldest: what is on it was put
  there on purpose. The add says how many did not fit; taking some off is
  Select → the box at the left of the bar → **Remove**.
- What is known about a track comes from the SoundCloud tab it is on, and
  only once that page has loaded it, so a track's links are read by adding a
  page it is on after scrolling to it. Its own page counts, and is the way to
  read one track. A track put on the list from the session queue on some other
  tab keeps whatever was known when it was queued, and reads as _not loaded
  yet_ until a page it is on is added.
- A track page whose address SoundCloud has left pointing somewhere else (its
  URL naming one uploader while the hero names another, which in-app navigation
  can do for a moment) offers a track with no permalink, and the list cannot
  hold one: the bar counts it among the page's tracks but the button has
  nothing to add. Reloading the tab settles it.
- Marks are stored per browser profile and are not synced.
- On playlist rows the thumbnail is 32 px, so the pills are signs rather than
  words (a check mark for downloaded, a ⊘ for no link), and the queue button is a
  plus, a check mark once queued, or a minus under the pointer.
- The queue button needs the popup to have been opened at least once this
  browsing session: it is the popup that opens session storage to the content
  script, and until it has, the page can neither read the queue nor write to
  it. So until then the page shows no queue button and no sign of what is in
  the queue. Open the toolbox once and it appears on pages loaded after that;
  a tab already open gets it at the next change to the queue, or when it is
  reloaded.
- The queue button follows the cover art, so it reaches only tracks whose art
  is on screen: there is no button in a search result's text row or the
  sidebar's related tracks.
- "no link" pills only appear for tracks the page in that tab has loaded, and go
  with a reload until the reloaded page loads them again.
- SoundCloud's class names, hydration format and API answers are not a public
  API and may change; everything relied on is listed above.
