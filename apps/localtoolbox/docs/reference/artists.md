# Artists

Keeps a **list of artists**: the uploaders behind the tracks
you add, from the page in front, from the Manager's list or from the session
queue, and fills in what the SoundCloud tab has loaded about each one: their
public profile and their **socials**, the links they put on it (Instagram,
Bandcamp, a website, whatever is there) and the web addresses they wrote into
their bio. A row is the
artist's picture, name and a line about them, then their links as lettered
badges, each opening that page; it opens out into every address to copy, the
bio, the place, the follower count, the tracks that brought the artist in,
and the same search badges the Manager offers. The list is searchable,
sortable, kept for good, and copied out as text in one press; the profiles
on it last the browser session.

The short guide for users is [Artists](../artists.md), and the other reference pages are listed in the [README](../../README.md#tools).

Lives in `src/tools/artists/`. The other tools are about tracks; this one is
about who made them. Working through a playlist means, sooner or later,
wanting to find the people behind it somewhere other than SoundCloud: to
follow them, to ask for a track nobody will sell you, to credit them. And
SoundCloud puts that on each profile page, one page and a scroll to the links
at a time. This tool collects the uploaders behind the tracks you add and
fills in what the SoundCloud tab has loaded about each of them: a searchable
list of artists, each with their **socials**.

An artist, here, is the uploader of a track: the account the track's
permalink names, which on a playlist page is also the name the row shows.
That path is the artist's identity throughout the tool: it is what SoundCloud
resolves to a profile, what the list holds an artist once under, and what
takes one off again.

## Use

1. Open the tool from the menu. It opens on any tab, with whatever is on the
   list; nothing goes onto the list by itself. The bar at the top says what the
   tab in front is offering (a playlist, Likes page or track page, by name and
   by how many artists are behind its tracks), and **add** is what brings them
   in. Beside it, when either holds anything, are the two sources that work
   from anywhere: **Manager**, the artists behind every track on the Manager's
   list, and **queue**, the ones behind the session queue. Each button counts
   what it would add, and the tab's says **refresh** instead once its artists
   are all here.
2. Adding puts the artists on the list at once, from what the source itself
   says (a name and the tracks), and then, if the tab in front is a SoundCloud
   page, fills in what that page has loaded about each one. The same happens
   whenever the panel opens on a SoundCloud tab. Every track the page loads
   names its uploader in short (name, picture, place, follower count); the
   bio, the track count and the links come with the artist's own profile
   page. So a row says **not loaded yet** until a SoundCloud tab has loaded
   the account, and **links not loaded yet** until it has loaded the profile
   page, and a line above the list says how many artists are without socials
   yet and what to do: open their SoundCloud page, then come back here, or,
   on a tab that is not SoundCloud, open one.
3. A row is the artist's picture, name (with SoundCloud's verified mark where
   it has one) and a line about them (where they say they are, how many
   follow them, how many links they offer), and then the links as lettered
   badges, up to three on the row and a **+n** for the rest. Each badge opens
   that page, behind the popup or in front depending on the **background
   tabs** switch the Manager also has. An artist an older version's lookup
   found no public profile for says **no public profile**.
4. The chevron opens the row into everything else, one field a line, each a
   button that copies it: the SoundCloud profile and every link as an address
   (with an arrow to open it), SoundCloud's own name for the account where the
   page called it something else, the place, the follower count, the bio (or
   **not loaded yet**), the tracks that brought the artist here, and where
   they came in from. Below that are the search badges switched on in
   **Settings → search badges** (the same shops the Manager searches, given
   the artist's name) and the way **off the list**.
5. The search box finds an artist by anything known about them: name, path,
   place, bio, the address or name of any link, the titles of their tracks.
   The sort menu offers **by name**, **list order** (the order they were added)
   and **most followed**. **copy** in the header puts every artist the search
   leaves showing on the clipboard as text, a block per artist: the name, the
   profile, then every link on its own line.

The list is kept for good, in the extension's own storage beside the Manager's
(see [What the popup remembers](popup.md#what-the-popup-remembers)), and travels in
the state file with it (see [Saving and restoring it all](saved-state.md)).
It holds two thousand artists and refuses past that, saying how many did not
fit, rather than dropping the oldest. The profiles on it are kept apart, for
the browser session only (see below).

## Where the socials come from

Two places, and the row does not distinguish them: the links the uploader put
on their SoundCloud profile, which the profile page loads, and whatever web
addresses they wrote into their bio, which is where a good many of them put
the links that matter. The bio is read for full addresses, `www.` ones, and a
known host with a path after it (`linktr.ee/bicep`); a bare word with a dot in
it is left alone, and so are email addresses. An address the profile already
lists is not listed twice for appearing in the bio too.

Which network a link is on is read off its address rather than trusted from
SoundCloud's own `network` field, so a link written into a bio is filed exactly
as one put on the profile would be, and the field is the fallback for a host
the tool does not know. The badges are lettered monograms in each network's
color rather than the sites' logos, so the panel ships no third-party artwork
and fetches nothing:

| Badge | Network                              |
| ----- | ------------------------------------ |
| IG    | Instagram                            |
| X     | X (Twitter)                          |
| fb    | Facebook                             |
| YT    | YouTube                              |
| TT    | TikTok                               |
| TH    | Threads                              |
| SP    | Spotify                              |
| AM    | Apple Music                          |
| bc    | Bandcamp                             |
| BP    | Beatport                             |
| MC    | Mixcloud                             |
| RA    | Resident Advisor                     |
| DG    | Discogs                              |
| TW    | Twitch                               |
| DC    | Discord                              |
| TG    | Telegram                             |
| SN    | Snapchat                             |
| PT    | Patreon                              |
| LT    | Linktree                             |
| sc    | SoundCloud                           |
| www   | any other website, named by its host |

The catalog is `NETWORKS` in `src/tools/artists/profiles.ts`; adding one is
an entry there.

## How it works, and what it costs SoundCloud

Nothing is asked of SoundCloud. The content script keeps the users the page
loads, the way it keeps tracks (see the Manager's
[How it works](manager.md#how-it-works-and-what-it-costs-soundcloud)): the short form
every track object carries of its uploader, and the whole user object a
profile page loads, which a short one never replaces. The links on a profile
come with the page's own `/users/<id>/web-profiles` answer. The panel asks
`GET_ARTIST_PROFILES` for the paths still missing a profile, or its bio and
links, and the tab answers at once from memory with the ones it has. A
profile counts as whole only when the page has loaded both the user and its
links; anything less is kept as partial, and a whole profile always beats a
partial one when the two meet. The version before this one asked SoundCloud's
API for two requests per artist; this one makes none.

Profiles last the browser session. They are somebody else's account (their
place, their bio, their links), so they live in `chrome.storage.session`
under `artistProfiles`, by path, and go when the browser closes. The list in
`chrome.storage.local` and the exported state file carry each artist with
`profile: null`. A list an older version kept with its profiles in local
storage has them taken off when this version is installed over it
(`src/tools/artists/old-profiles.ts`, run by the background worker), so they
leave the disk without the panel being opened. Reopening the panel on a
SoundCloud tab fills the profiles in again from what that tab has loaded.

What the panel keeps of a profile is the subset above: the bio cut off at a
thousand characters, at most twenty links, and only those that are `http(s)`
addresses.

## Keeping it above board

- Reads only what SoundCloud's own page loaded to draw itself: the public
  profile and the links the uploader chose to put on it. No request, no
  client id, no cookies.
- Profiles are kept for the browser session and are not exported, and email
  addresses in a bio are left in the bio, so the list is not a contact list.
  Nothing about the artists leaves the browser.
- The bio is read as text and never executed; the addresses found in it are
  opened only when a badge is pressed.

## Limitations

- An artist is an uploader. On a playlist of reposts and bootlegs the
  uploader is the channel, not the person who made the track, and that is
  whose profile comes back; the tool does not read artists out of titles the
  way the text tool's "pull the artist out" option does.
- Socials are filled in from a SoundCloud tab in front (any page of it), and
  only for the accounts that tab has loaded: the bio and the links need the
  artist's own profile page to have been opened in it. The list itself is on
  screen on any tab.
- What counts as a link in a bio is a guess at prose: an address with a
  scheme, a `www.`, or a known host with a path. A bare domain with none of
  those is not picked up, and an address a sentence ends with a bracket is
  trimmed of the bracket.
- The networks table above is what gets a lettered badge; anything else is a
  **www** badge named by its host, which is not wrong but is not a name.
- Only tracks rendered in the DOM are read off a SoundCloud page, the same
  rule as the other tools; scroll a long playlist first.
