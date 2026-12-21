# The popup

What the toolbar icon opens: the menu, the header every view shares, what makes it open fast and what it remembers. The other reference pages are listed in the [README](../../README.md#tools).

Clicking the toolbar icon opens a small
menu of tools, with a line under its header saying what the tab in front holds
or to open a SoundCloud page; picking a tool opens its own panel, which the
arrow in its header leads back out of. It looks like the [website](../../../web): the same
dark ink surfaces, white type, Onest and JetBrains Mono, from the
shared theme in `packages/tokens/theme.css`. Light and dark follow the
browser unless the button in the menu's header says otherwise.

## The header: the session queue and Settings

The header of every view (the menu and each tool) carries the
**session queue**: the tracks picked out while working through a page, held
together until something is done with the whole batch. The button says how
many are in it and opens them as a sheet over whatever is on screen, so a
batch can be looked at, marked or handed on without leaving the tool that
filled it.

Beside it is **Settings**, a sheet of the same kind, for the choices that
belong to the extension rather than to any one tool: the theme, whether
SoundCloud's own download buttons are replaced with this extension's (see
[Replacing SoundCloud's own download buttons](page.md#replacing-soundclouds-own-download-buttons)),
whether your own Likes page is opened as a list rather than a grid of badges
(see [Opening your likes as a list](page.md#opening-your-likes-as-a-list)),
what the Downloader hands a gate that asks for it (the email
address, the name beside it, and whether saving a file marks its track),
which shops the Manager's search badges point at, including ones you add (see
[Artist searches](manager.md#artist-searches); the [artists](artists.md) tool's opened
rows carry the same badges), and whether an opened row's words are
put into Title Case (see [Title Case](manager.md#title-case)). Those are typed or ticked once and never
thought about again, which is what makes them settings rather than one panel's
options; a failed row that wants one opens this sheet. Two sections are not
settings at all. **about** says which version this is (and the commit it was
built from), and its **report a bug** link opens GitHub's bug form in a tab
with the version, the browser and the tool you were in already filled in. The
last, **your data**, writes most of what the extension has saved (the marks,
the Manager's list, the artists list, the session queue, the search sites you
added and three panel options) out to one JSON file and reads it back in, adding to what is here unless a switch is turned on to replace
it (see [Saving and restoring it all](saved-state.md)). Each
section folds away from its title, and stays folded for the browser session.
Only one sheet is up at a time.

## One app, not a page per tool

The tools used to be a page each, which the popup window navigated between:
a reload, and a fresh read of the page, every time one went back. They are one
app now: picking a tool swaps the view, going back is instant, and the marks
and the queue, read from storage once, are shared by all of them. The queue
sheet uses that to hand a batch to another tool: it sets the shared source
option and opens it.

The queue is the one part of the popup that is not a tool and has no route of
its own. It was the fourth entry in the menu until it moved into the header,
which put the one thing that is _about_ the other tools on the same footing as
them: a batch picked out in Manager could only be looked at by leaving
Manager, and coming back meant reading the page again. Now the button is in
every header (`QueueButton`), the sheet comes up over whichever tool is open
(`QueueSheet`, drawn by `App.svelte`), and closing it leaves that tool exactly
as it was. The sheet is its own chunk for the reason the panels are: it brings
the component library with it, and the menu the popup boots into is
deliberately free of that, which is also why the button beside it is written
in plain HTML, as the theme toggle is.

## How fast it opens

A browser-action popup is built from nothing every time it is opened, and in
these tools it is opened constantly: every click that goes to a tab closes
it. So what it does before it can draw is the whole of how it feels, and it
is kept to as little as possible.

**Each tool's panel is its own chunk.** The bundle the popup boots from is
the shell: the menu, the registry's names and tones, the stores, the ghost.
The four panels and the component library under them, every one of which is
bigger than the shell, are fetched when a tool is opened, and at most once
each however often it is opened and closed. The tool menu has no tooltip on
it for exactly this reason: the provider bits-ui wants above one sits in
`PanelShell` rather than at the root of the app, so the library it comes
with is not in the chunk that has to compile before anything is on screen.

Vite's own preloading is turned off for the same page (`modulePreload` in
`vite.config.ts`): it would put a `<link rel="modulepreload" crossorigin>` in
the head for each of a chunk's dependencies, and Chrome counts a crossorigin
preload on a `chrome-extension://` page as a different request from the
module fetch that follows it, so every one is fetched, discarded and warned
about. There is nothing to preload for either: these are files inside the
extension, read from disk.

**The route is known synchronously.** Which tool was open lives in
`chrome.storage.session`, which is a round trip away, and the popup used to
draw nothing at all until it came back. It is mirrored into `localStorage`
too, which is not: the header is drawn, the panel's chunk
fetched and the page read started on the first turn, before anything has been
awaited. The mirror cannot know when a browsing session ended, so the session
is still what settles it: that is what corrects the first opening of a new
session to the menu.

**A ghost stands in for the panel** until its chunk has arrived and the
session has been read (panels restore their own place as they mount, so
mounting one before the session is back would lose it). The ghost is the
tool's real header (its name, its icon, its tone, a back arrow that works)
over a shape where the body will be.

**The page read starts before the panel exists.** Reading a SoundCloud page
is a round trip to the browser process for the tab and another to the content
script; a chunk compiling is no reason for them to wait. Each registry entry
says what its tool will ask the page for (`warm`), the shell starts it as
soon as it knows which tool is opening, and the panel is handed that read
rather than starting a second one.

## What the popup remembers

Three kinds of thing, kept in three places, because they are wanted for three
different lengths of time.

**Options** are settings, and are kept for good in the popup page's own
`localStorage` (`$lib/prefs.svelte.ts`): the output format, the sort order,
the background-tabs switch, the two Hide toggles, the email and name some gates and drops ask for,
which search badges are switched on, the search sites you added, and whether
an opened row's words are title-cased.
No storage permission is asked for on the user's behalf to hold them. Three of
them, the background-tabs switch, the sort order and **Hide downloaded**, are
in the exported state file, so they travel to another install with the marks
(see [Saving and restoring it all](saved-state.md)), and so do the search sites you added; the
rest stay on this install. An
import sets one of the three only where nothing is set already, so a file carries an option
to an install that has never been asked rather than overruling a choice made
here; asking the import to replace is what overrules them, and then it puts
the ones the file is silent about back to their defaults too.

Where an option is _set_ is a separate question from where it is kept. Most
sit on the panel they are about, a foot from the list they change. The three
the Downloader hands to a gate do not: they are typed on the day one gate asks
and never again, so they are in the settings sheet, made once in
`$lib/downloader.svelte.ts` and imported by both the sheet that writes them and
the panel that reads them: one object, so what is typed in the sheet is the
answer the panel gives a gate a moment later, with no reopening in between.
The search-badge switches are the same arrangement, in
`$lib/search-sites.svelte.ts`: thrown in the sheet, read by the Manager panel
underneath it, which redraws its rows as they are. So is the title-case
switch (`$lib/title-case.svelte.ts`, over the transform in
`$lib/title-case.ts`), which is about how a row's words are drawn rather than
which rows there are.

**What the tools know** outlives the browser, and lives in the extension's own
storage (`chrome.storage.local`): the tracks marked as downloaded
(`downloaded-store.ts`), the Manager's own list of tracks
(`src/tools/manager/listed.svelte.ts`) and the artists tool's list of uploaders
(`src/tools/artists/artists.svelte.ts`), which is the same arrangement again.
The one exception is what a SoundCloud page loaded about those uploaders'
accounts (place, bio, links): that is somebody else's, so it is kept in
`chrome.storage.session` and goes when the browser closes. What a page loaded
about its tracks is kept by the content script for as long as that tab holds
the page, and nowhere else. The Manager's list is the reason it can open anywhere: it
used to _be_ whichever page was in front, so the panel had nothing to show on
the gate tab a row had just sent you to, and every opening cost SoundCloud a
few hundred requests about tracks nobody had asked about. Now a page is a
source you add from, and what you added is there tomorrow.

**Places** are where someone is in a piece of work, and are kept in
`chrome.storage.session` (`$lib/view.svelte.ts`), beside the session queue and
for the same reason: which tool is open, whether the queue sheet is up over it,
the search typed into a filter bar,
the batch ticked in the Manager list (`$lib/selection.svelte.ts`), the rows
opened in it, the two
drawers (the Downloader's, with whatever has been pasted into it, and the
settings sheet's import box) and how far down each list the reader had got. A browser-action popup is destroyed on every click that takes the focus
off it, which working through a page is mostly made of (opening a download
link, going to a gate tab), and it used to come back at the tool menu with
every panel blank. Now it comes back where it was. Closing the browser ends
the session, and the next one opens on the menu.

Which tool is open is the one of these also mirrored into `localStorage`, so
the popup has a route to draw before the session has answered; see
[How fast it opens](#how-fast-it-opens). The mirror is a guess about the session and never the other way
round: the session read corrects it, and wipes it when a new session starts.

The Downloader's whole list is kept the same way
(`src/tools/third-party-downloads/walked.svelte.ts`), because that panel's job
is handing work back to a person and the way it does that is a tab: which
links were saved, which resolved to a page to open, which failed and why, and
the links pasted in by hand, which no source would ever offer again. It used
to be rebuilt from whatever tab was in front, and the tab in front was
usually the gate a row had just opened, which is a link this tool claims, so
twenty rows came back as one. Now the list that was there is the list that
comes back, and the source is read again only for what is new to it.
Switching the source with the picker is still a choice, and a choice empties the list.

What a page owns is read again, because by then it may be another page
altogether: what the tab holds is read afresh every time, to say what there is
to add. (The Manager's _list_ is not a page's, and is not read again: nothing
enters it that somebody did not press a button for.) What a run owns is kept
as far as it got, but never resumed: a walk that was still going when the
popup closed comes back as the row it was before **Get** was pressed, since
nothing on this side can know how far it went. A Clear button that was armed
comes back disarmed. The settings sheet's import box is the one text box not
remembered, though the drawer around it is: what goes into it is a whole
exported state file, which can be megabytes of marks and lists, and
it is emptied the moment it is read. Nor is the **replace** switch beside it:
that is the one control in the extension that can lose something, and a popup
reopened an hour later must not still be armed.

The scrolled position belongs to the shell rather than to any panel
(`PanelShell`, which owns the one thing that scrolls). It is put back as the
list arrives rather than at mount, since at mount there is nothing to scroll
yet, and given up on if the list turns out never to get that long, a shorter
page than the one it was left on.
