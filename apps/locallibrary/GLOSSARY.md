# locallibrary

The command line tool, terminal player and sidecar that keep rekordbox USB drives in sync, backed
up and edited, and the plugins that add to them.

"core" is only part of a crate's name (`locallibrary-core`, the library the app is built on). Docs
and copy say locallibrary, or name the crate where the crate is meant, never "the core"
([ADR 0005](docs/adr/0005-the-app-gets-the-plain-name.md)).

## Libraries and exports

**Library**:
A DJ's whole music library, the one locallibrary is named for. rekordbox keeps it on this computer
as its collection, and drives hold exports of it.
_Avoid_: collection (only rekordbox's), music folder

**Collection**:
rekordbox's own name for its library on this computer, and only that.
_Avoid_: library (the DJ's whole library), rekordbox library

**Export**:
What one drive holds: tracks and playlists exported from your library.
_Avoid_: library, drive library, collection

**Clone**:
A drive holding the same export as another. Clones of one export stay alike through syncs.
_Avoid_: mirror, replica

**Blank drive**:
A drive with no rekordbox export on it, new or wiped. `provision` makes it a clone of an export.
_Avoid_: empty drive, drive of no export (that also takes a drive whose export the vault lacks)

**Lead clone**:
The clone a command given an export's name uses: the newest one plugged in, or the primary when
they're identical or can't be put in order.
_Avoid_: source drive, main drive

**Lineage**:
The states of an export a drive has held, oldest first. It's how one drive can tell it's behind
another rather than different from it.
_Avoid_: history (a drive's history is what a player recorded on it), ancestry

## Changing a drive

**Plan**:
What a command is going to change, worked out and shown before anything is written. A plugin's
command can make one too. It's applied only as shown: once what it read has changed since (the
drive, or the collection a plugin's command read), it's refused and worked out again. Making one
writes nothing to a drive, with one exception: a plan of a big write may time a new drive, or one
whose drive speed has gone stale, and says so. Confirming the Atmosphere records a plugin writes is
a plan too.
_Avoid_: preview, dry run, diff

**Drive speed**:
What a drive costs to write to, measured on it: its sustained rate, what a file costs to make and
what a folder costs to make. Kept on the drive.
_Avoid_: benchmark, port speed

**Write estimate**:
How long a write to a drive will take, worked out from its drive speed and what the write asks of
the drive. A best case when the write runs past what the rate was seen to hold for.
_Avoid_: ETA, which is the time left once a write is under way

**Journal**:
The edits a drive remembers making, so they can be put back after rekordbox exports over them.
_Avoid_: log, edit history

**Undo copy**:
What a change keeps so `undo` can reverse it: on the drive for a drive's change, in the vault for
art embedded on this computer. For a drive's change, it holds the databases and the files the
change replaces or deletes.
_Avoid_: backup, snapshot, backed up

**File left out of an undo copy**:
A file a change deleted without keeping it in its undo copy, because rekordbox's next export puts
it back. Only demo samples' files are. Undoing the change brings the track back without the file.
_Avoid_: unbacked file, skipped file, excluded file

**Bring back**:
To put one playlist or folder back on a drive as a snapshot, or the drive before a change, had
it. It's an ordinary edit, undone like any. The command line's `drive restore --playlist` does it.
_Avoid_: restore (giving plugins back their access), undo (that puts a whole undo copy back)

## Plugins

**Plugin**:
Something that adds to locallibrary, such as commands, analyzers, formats or an account type: a
program locallibrary runs, or for an account plugin, a manifest alone.
_Avoid_: extension, add-on, integration

**Built-in plugin**:
A plugin that ships with locallibrary. Its publisher is Local Network.
_Avoid_: first-party, bundled, core plugin

**Third-party plugin**:
A plugin locallibrary doesn't ship, which you name on each run and which runs as you. It follows
the same rules as a built-in plugin.
_Avoid_: dev plugin, external plugin, unofficial plugin

**Capability**:
What a plugin's manifest asks of locallibrary, such as reaching a server or hearing an event, with
the reason it gives. Copying sign-in tokens and deleting without an undo copy are capabilities you
agree to on their own. An account's scopes are a separate thing, given through access.
_Avoid_: permission, feature, grant

**Guard**:
A plugin's check on a plan that edits a drive's export, run before it's applied. It warns unless
the user makes it blocking.
_Avoid_: validator, hook, lint

**Account plugin**:
A plugin that provides one account type by describing how to sign in to it, and does nothing
else. Anyone can publish one.
_Avoid_: auth plugin, authenticator, sign-in provider

**Publisher**:
The person or organization behind a plugin, named whenever locallibrary asks you to trust it.
_Avoid_: author, developer, vendor, maintainer

**Panel**:
A section a plugin adds to a track's details.
_Avoid_: tab, widget, card

**Suggestion**:
An action a plugin proposes, offered and never applied by itself. A provider's proposed matches
(covers, track details) are suggestions: one applies only once you pick it.
_Avoid_: recommendation, auto-fix, hint

**Service**:
Something a plugin keeps running while the player, the sidecar or `watch` is open.
_Avoid_: daemon, background task

**Schedule**:
Something a plugin runs every so often, registered with the computer's own scheduler, so it runs
with nothing of locallibrary open.
_Avoid_: cron job, timer, service

## The plugin registry

**Plugin registry**:
Where plugins are published, reviewed, found and installed from, newer releases of built-in
plugins included. What's published there lives in each publisher's Atmosphere account.
_Avoid_: store (the vault's folder), marketplace, catalogue, directory (the website's)

**Release**:
One version of a plugin as its publisher published it: its manifest, and its program for each
target it supports. A version is never published twice. A release is a plugin's; the app's own
are versions ("locallibrary 0.1.0"), and "GitHub Release" is only GitHub's name for where they're
downloaded.
_Avoid_: version (a release's number), build, package

**Listing**:
A release's place in the plugin registry's search and on its plugin's page, which it gets once
staff have reviewed it. A release can be published without one, and then installs only from its
link.
_Avoid_: approval (what staff give, which may come before it), published (every release is)

**Install**:
A release put on this computer from the plugin registry, with the capabilities you agreed to,
recorded in your Atmosphere account. Rolling back or pinning changes which release it is.
_Avoid_: download, enable (whether an installed plugin runs)

## Accounts

**Account**:
One person's sign-in at another service, made through one account plugin and kept in one vault.
The Atmosphere account is an account like any other.
_Avoid_: login, session, connection, linked account, identity

**Account type**:
The kind of account a plugin asks for, such as Google, SoundCloud or Atmosphere. Several account
plugins can provide the same type.
_Avoid_: service, provider, platform

**DJ account**:
The one Atmosphere account a vault publishes its DJ profile, sets and settings to, and files bug
reports from. A set played as an act is handed to the website, which publishes it as the act.
Other Atmosphere accounts in the vault are only for plugins.
_Avoid_: main account, primary account, default account, your account

**Personal space**:
Your private space on your Atmosphere account, where locallibrary keeps what follows you between
computers, such as your sets and the settings that say what your profile hides. Only you and
the Local Network apps you sign in to can read it. It's off until you turn it on.
_Avoid_: cloud, sync folder, backup, space (on its own: a drive's free space)

**Default account**:
The account a plugin uses for an account type unless a command names another. Each plugin has at
most one per type.
_Avoid_: selected account, preferred account, current account

**Scope**:
One named thing an account type lets a plugin do with an account, such as uploading videos.
_Avoid_: local scope, permission, right

**Access**:
The scopes one plugin may use on one account. The user gives it to the plugin and can take it
away without signing out. Signing out, or the account's session ending, removes every plugin's
access to it; this computer remembers it until it's restored or reset.
locallibrary's own features don't need it.
_Avoid_: grant (the website's word for press kits), consent, permission, authorization

**Restore**:
To give plugins back the access they had to an account before it was signed out, as signing in
again offers (or does on its own, with Automatically Restore Access on). Reset forgets it instead.
_Avoid_: reconnect, re-grant, reauthorize

**Keys**:
What some services give you to sign in to an account with instead of the browser, such as the
Internet Archive's S3 keys or a plyr.fm developer token. You enter them once, and the vault keeps
them as it keeps any account's sign-in.
_Avoid_: credentials, API key, password, secret setting

**Sign in**:
To add an account, in the browser or by entering its keys, or to give one more scopes. Signing
out removes the account. The player and the docs say sign in and sign out; `login` and `logout`
stay only as the DJ account's CLI subcommand names.
_Avoid_: log in, log out, authenticate, connect, set keys, add credentials

## Drives and the vault

**Drive**:
A rekordbox USB or SD drive that locallibrary reads and writes.
_Avoid_: stick, device, volume, USB

**Vault**:
Where locallibrary keeps what it saves on this computer: snapshots of drives, the history lists
players recorded, accounts and settings.
_Avoid_: store, archive, backup

**Snapshot**:
A saved copy of a drive's export in the vault.
_Avoid_: backup, version, commit

**Backup**:
A full copy you can restore somewhere else, such as a copy of the vault on another disk or a copy
of rekordbox's collection. Never what `undo` keeps.
_Avoid_: undo copy, snapshot

**Fingerprint**:
What an export's state goes by: every export file's path and size, and the bytes of each one but
the audio. `exportLibrary.db` and its WAL count by the export they hold when it can be read, so
drives with the same export share a fingerprint. `drive verify` finds a state's snapshot by it, and
a lineage is a list of them. A track's audio fingerprint, which `mix` matches recordings with, is a
different thing.
_Avoid_: hash, checksum, state ID

**View**:
A temporary, read-only folder of links into the vault, laid out as one snapshot's drive tree, with
nothing copied.
_Avoid_: mount, browse folder, checkout

**Demo sample**:
One of the tracks rekordbox ships in its collection and puts back with every export. `clean` and
`refresh` remove them.
_Avoid_: bundled track, sample track

**History**:
A play history list a player recorded.
_Avoid_: session, play log

**Prepare**:
Getting drives ready before a gig, and the player's view of those jobs.
_Avoid_: set prep, gig prep, pre-flight

**Step**:
A row of Prepare: one job, with its letter in `e` and where it stands. Running a step starts its job.
_Avoid_: task, item

**Tonight**:
Prepare's steps for a set, in the order they're run: drives, player models, save, sync, pack, check, eject.
_Avoid_: checklist (for the group), pre-flight

**Lane**:
What a drive does tonight, from what the vault says of it: a clone of the open drive's library is synced, the set drive is packed, and the rest are only checked (an archive, a retired or packed drive, another library's, or one the vault doesn't know). Check and eject take every drive marked in Prepare's drives step, whatever its lane.
_Avoid_: role (what the vault remembers a drive is for), group

**Fix**:
Prepare's steps that put a drive right, each on its own: bring back a playlist, replay edits, fill the smart playlists, undo.
_Avoid_: repair (that's `drive verify --repair`, from a good copy), recovery

**Player model**:
A CDJ or controller the drive will be played on, remembered for its library. A check tests the drive against them, and without any it only warns.
_Avoid_: deck (that's the player's own), hardware

**Done line**:
What a run of Tonight's steps that went to its end did, under Prepare's steps until one of its drives is plugged in again or written to, or the next run begins. It starts **Ready** only when the check used player models for every drive and the sync wasn't blocked, else **Done**. **Identical** means the sync ran or the drives matched already, and **checked for** names the player models the check used.
_Avoid_: ready (for a run with no player models), synced (for drives that already matched), summary

## The player

**Source**:
Somewhere the player browses tracks from: your rekordbox collection, a drive, or the vault, listed
in that order.
_Avoid_: location, device, drive list

**Queue**:
What plays next: the tracks you picked while browsing, in their order, then the list you
started playing from. A CDJ calls it the tag list; it isn't My Tags.
_Avoid_: crate, tag list, cart

**Deck**:
The player that plays one loaded track.
_Avoid_: channel, turntable

**Library layout**:
The Library view with its panes and the deck strip.
_Avoid_: list mode

**Player mode**:
The playing track on the whole screen: its waveforms, numbers and what mixes into it. `f` opens it
from any tab and goes back to that tab.
_Avoid_: Deck layout, deck mode, full screen

**Browse overlay**:
The Library view's panes opened over player mode until a track's loaded, as a CDJ's BROWSE
button does. Not the Browse node at the top of the tree.
_Avoid_: library popup

**Master**:
The deck tempo and key differences are measured against: the player has one deck, so the track
playing.
_Avoid_: sync source

**Overview**:
The whole track's waveform, still, with a playhead that moves.
_Avoid_: preview, in the player (it's the name of the analysis tag's data)

**Zoomed view**:
The waveform scrolling past a playhead fixed in the middle.
_Avoid_: detail view, scrolling view

**Band mode**:
How a waveform is coloured, as rekordbox's players offer it: BLUE, RGB or 3Band.
_Avoid_: waveform style, colour scheme

**Chip**:
A track row's mark in its cover's two main colours.
_Avoid_: swatch

**Palette**:
The list of every command by name, opened with `:`.
_Avoid_: launcher, command menu

**Actions**:
What can be done to the selection, opened with `e`.
_Avoid_: context menu, edit menu

**Job**:
Something the player runs in the background: a plan, a write, a check, a read.
_Avoid_: task, background process

**Hints**:
The keys the footer names, as much of them as the hint setting says: full, compact or off.
_Avoid_: tips, shortcuts bar

**Empty state**:
What the Library view shows with no source open: how to get one, and at most three next steps.
_Avoid_: welcome screen, onboarding

**Pads**:
The deck's hot cue pads.
_Avoid_: hot cue buttons, performance pads

**Recording**:
The audio of a played set.
_Avoid_: mix, session, take

**localnetwork**:
The player's view of what goes out to Local Network: your DJ profile and the Atmosphere account it's
published with. Lowercase, like locallibrary; its tab sits apart at the right end of the top bar.
_Avoid_: Publish, Profile (its old names)

## Publishing

**Section**:
A group of what the localnetwork view can publish to your DJ profile, like Genres or Library,
shown in the DJ section on the website. The same idea as the website's
[Section](../../GLOSSARY.md#people-and-acts), and [ADR 0009](docs/adr/0009-only-counts-and-chosen-lists-are-published.md)
names every one.
_Avoid_: field, block, part

**Picks**:
Tracks you put on a public list one by one, to show what you're playing or rate. The website's
charts are something else: counted from everyone's sets.
_Avoid_: chart, favourites, top tracks
