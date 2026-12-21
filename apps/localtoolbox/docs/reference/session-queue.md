# Session queue

The batch of tracks in every view's header. The short guides for users are [Marks on SoundCloud pages](../marks.md) and [Downloads and gates](../downloads.md), and the other reference pages are listed in the [README](../../README.md#tools).

Not a tool: a button in the header of every view, and a sheet it opens over
whatever is on screen. `src/lib/components/QueueButton.svelte` and
`QueueSheet.svelte`, drawn by `App.svelte`. The tracks picked out while working
through a page, held together until something is done with the whole batch.

Why it exists: opening a download link used to mark its track as downloaded on
the spot, which said something that was not known yet: the file had not been
saved, and often the gate behind the link had not even been walked. The mark is
worth more than that: it is what the "downloaded" pill on the SoundCloud page
means, and what **Hide downloaded** hides. So a track opened from the Manager
tool goes into this queue instead, and the mark is made from here, once, for
the batch, after the files really have been saved.

Why it is in the header: it was the fourth entry in the tool menu to begin
with, which made the one thing that is _about_ the other tools a place you had
to go instead of something you had to hand. Filling it from Manager and then
looking at it meant leaving Manager, and coming back meant reading the page
again. In the header it is in front of you wherever you are (the button
carries the count), and the sheet goes away leaving the tool under it exactly
as it was.

## Use

1. Fill it from the **Manager** tool: opening a download link queues that
   track, the list button on a row queues one without opening anything, and the
   tick-box button there selects a batch of rows that **Queue** then puts in
   here in one write.
2. Open the queue from the header of any view: the menu, or whichever tool is
   in front. Every queued track is listed with its artwork, title and artist,
   and the ones already marked as downloaded are tinted green; the line under
   the heading says how many. Escape, the **×**, or a click on the ground
   behind the sheet puts it away. Focus goes into the sheet as it comes up and
   back to the button that opened it.
3. **Mark N tracks as downloaded** marks every track in the queue that is not
   marked yet, in one write. They stay listed, so the batch can be worked
   through further; the button then says _all marked downloaded_.
4. **Take N marked out**, under it, and only while something in the queue is
   marked, takes exactly the marked tracks out of the queue in one write, so
   what is left is what is left to do. The marks are untouched: they live in
   local storage and outlast the session, which is why this asks nothing
   before doing it, unlike **Clear**. When every track in the queue is marked
   it reads _take all marked out_, and the queue is empty afterward.
5. **Send the queue somewhere** hands the batch to the Playlist to text or
   Downloader tool. Each opens on the queue rather than on the
   active tab (the picker at the top of those two panels switches back); the
   tab can be anything at all, or nothing. A tool already open under the sheet
   keeps its source until it next opens. The sheet closes behind it: it was a
   way of getting there, not somewhere to come back to.
6. Per row: the check button toggles that one mark, the list-x button takes the track
   out of the queue (its mark, if any, stays). **Clear** in the sheet's header
   empties the queue: it asks once more, and it removes no marks.

Whether the sheet is up is kept for the session like everything else about
where you were (see [What the popup remembers](popup.md#what-the-popup-remembers)), so the popup closing behind a
click does not put it away.

## Where it lives

In `chrome.storage.session`, key `queue`, an array of entries in the order they
were queued. Each is the track as the tools that read the queue need it: its
permalink path, title, artist, artwork URL and the download details the page
had loaded for it (which is how the Downloader finds its gate without a page
to read).

Session storage is the extension's own, for the length of the browsing session:
the queue survives the popup closing (which it does on every click that opens
a tab) and going back and forth between tools, and is gone when the browser
is. That is the whole point of a _session_ queue: it is a working list, not a
library. The library is the Manager's own list, and the marks are what a
worked-through queue leaves behind; both live in `chrome.storage.local`. A
batch worth keeping past today is one to add to that list: the queue is a
second source in the Manager's add bar for exactly that.

The queue is nonetheless in the [exported state
file](saved-state.md), which is the one way past that: exporting
before the browser closes and importing afterward carries a
half-worked-through batch over, and importing adds to whatever is queued then
rather than replacing it, unless the import is one that was asked to replace,
which makes the queue the file's queue and nothing else. It restores a working
list, not part of the library: the tracks come back queued, not marked.

Both directions go through the queue rather than through the storage under it.
Exporting asks it for what it holds, so a queue it could only keep in memory
(this store carries on without session storage, minus what the page shows of
it)
is in the file like any other; importing queues the file's tracks with the
same call a row's list button makes, which is what keeps a track that is
already in the queue from landing in it a second time. (A replacing import
goes through the same store by the other door, which empties it first and then
takes the file's tracks: a track the file names twice still lands once.)

The content script does see the queue, which is why hovering cover art there
offers a **+ queue** button, and why on a track already in the queue that
button is there without hovering, reading _queued_ (see
[queueing from the page](page.md#queueing-from-the-page)). Session storage is closed
to page contexts until a trusted one opens it, and the popup does that as the
queue starts (`setAccessLevel`); the page reads the queue, and writes it only
through that button and the replaced download buttons, each of which replaces
the whole list the same way the store does. Until the popup has been opened once in a browsing session the page can
do neither, and shows no queue button. Replaced download buttons still work and
queue nothing.

## Limitations

- One queue, not one per playlist. It is a working list for the session, and
  clearing it is a click.
- The sheet is as tall as the popup lets it be. A browser-action popup is only
  as tall as its content, so the shell gives the view underneath a floor while
  the sheet is up rather than letting a short tool make a short sheet.
- A track with no permalink cannot be queued: there would be nothing to tell
  it apart from another, and nothing to mark when its turn came. Cover art on
  a page that names no track (an ad in the player bar) carries no queue
  button for the same reason.
- Nothing expires from it, and marking a track does not take it out on its
  own: what was worked through stays visible until it is taken out, either by
  **Take N marked out**, by the row's list-x button, or by clearing the queue. That is
  deliberate: a mark made from here is often made before the file is safely
  saved, and a row that vanished as it was marked would take the way back with
  it.
