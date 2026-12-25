# Playlist to text

Extracts all song titles and artist names
from a SoundCloud playlist page, Likes page or track page as plain text, CSV,
TSV, or JSON. The short guide for users is [Playlist to text](../playlist-to-text.md), and the other reference pages are listed in the [README](../../README.md#tools).

Lives in `src/tools/soundcloud-playlist-to-text/`. Works on playlist pages, on
Likes pages (your own or any user's) and on a single track's own page. It is a
**pure DOM observer**: the content script (`content.ts`, shipped as
`content.js`) runs in Chrome's isolated world, and for this tool it only reads
the already-rendered elements. That read executes nothing in the page's own
JavaScript context, changes nothing on the page, and makes no network requests.
All post-processing happens inside the extension popup.

## Use

1. Open a SoundCloud playlist page (`soundcloud.com/<user>/sets/<playlist>`,
   including auto-generated ones under `soundcloud.com/discover/sets/…`), a
   Likes page, your own at `soundcloud.com/you/likes` (either the **Badges**
   grid or the **List** view) or any user's public likes at
   `soundcloud.com/<user>/likes`, or a track's own page
   (`soundcloud.com/<user>/<track>`), which offers the one track it is about.
2. **Scroll to the bottom of the list first if it is long**. The extension
   assumes the page is fully loaded and does not scroll or trigger
   lazy-loading itself. SoundCloud only renders more rows (or tiles) as you
   scroll; this applies to Likes pages just as much as to playlists.
3. Click the extension icon and pick **Playlist to text**. The
   panel shows the extracted track list.

## Options

- **This page / Session queue**: which tracks to turn into text, the ones on
  the page in the active tab or the ones in the
  [session queue](session-queue.md). The choice is remembered, and shared with the Downloader tool.
- **Format**: `artist - title` lines, `title - artist`, `title only`, a
  `numbered list`, CSV, TSV, or JSON.
- **Pull the artist out of "Artist - Title"**: many SoundCloud uploads are
  posted by channels/promoters, with the real artist embedded in the track
  title (e.g. uploader `Twisted`, title
  `Justin Timberlake ft. Timbaland - Sexyback (EDIT)`). When enabled, titles
  containing a dash separator (a hyphen, an en dash or an em dash) are split, and the embedded
  artist replaces the uploader name.
- **Drop duplicates**: drops repeated artist+title pairs
  (case-insensitive).

**Copy** puts the current output on the clipboard; **Download** saves it as a
file named after the playlist (or `your likes` / `Likes by <user>` on Likes
pages, or `session-queue` when the queue is the source) with the extension
matching the format.

## How it works

`content.ts` first works out what kind of page is on screen. SoundCloud is a
single-page app, and its address bar and its content do not always agree:
the URL can already (or still) name another page while something else is
rendered: `/you/insights` has been seen showing the Likes page. So the page
type is read from the rendered layout, and the URL is only consulted when
nothing recognizable is rendered (yet):

| Page                                | Recognized by                                                                                                                                                                                                                   | Identified by                                                                                                                                                                                                                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Playlist (regular, album or system) | the hero's tracks summary (`.fullHero .fullHero__tracksSummary`) or the rendered track list (`.listenDetails .trackList`, `.systemPlaylistDetails`)                                                                             | the `?in=<user>/sets/<name>` query on every row's title link (`?in_system_playlist=<id>` on system playlists, i.e. `/discover/sets/<id>`)                                                                                                           |
| Likes, `/<user>/likes`              | the active **Likes** tab in the page's tab bar: `a.g-tabs-link.active` whose `href` is `/<user>/likes` (`li.networkTabs__likes` in `ul.userNetworkTabs`, next to `h1.userNetworkTop__title`)                                    | the tab's `href`                                                                                                                                                                                                                                    |
| Likes, `/you/likes`                 | the active tab, when the Library's tab bar renders it as `a.g-tabs-link.active` with `href="/you/likes"`; otherwise the Library layout itself: `.collectionSection` with the Badges/List **View** toggle (`.listDisplayToggle`) | the signed-in user                                                                                                                                                                                                                                  |
| Track                               | the hero without a tracks summary (`.l-listen-hero .fullHero`) or the engagement bar (`.listenEngagement`)                                                                                                                      | the URL, accepted only when it is a `/<user>/<track>` path under the uploader the hero names (`.fullHero .soundTitle__username a`); it is the one track the page offers, and it attributes a download made from the page and marks the hero artwork |
| Anything else                       | none                                                                                                                                                                                                                            | the URL as a last resort: `/sets/` in the path means a playlist, `/<anything>/likes` a Likes page                                                                                                                                                   |

Row selectors alone never decide the page type: profile pages embed the same
`.sound` rows and `.trackItem` previews as Likes and playlist pages. The
response carries `pageType` (`playlist`, `likes`, `track` or `other`),
`pageKey` (the playlist, Likes page or track as a path) and `pageDetectedBy`
(`dom` or `url`).

It then reads these elements (selectors verified against soundcloud.com in
September 2026):

**Playlist pages**

| Data              | Selector                                                                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Track row         | `li.trackList__item .trackItem` (regular playlists) or `li.systemPlaylistTrackList__item .trackItem` (system playlists)                                     |
| Artist            | `.trackItem__username` within the row                                                                                                                       |
| Title             | `.trackItem__trackTitle` within the row                                                                                                                     |
| Artwork thumbnail | inline `background-image` of `.trackItem__image span.image__full` within the row (used to copy the cover art)                                               |
| Playlist title    | `.fullHero .soundTitle__title` (regular) or `.fullHero .fullHero__titleTextTitle` (system)                                                                  |
| Curator           | `.fullHero .soundTitle__username a` (regular; direct text nodes only, to skip the "Verified" badge) or `.fullHero .fullHero__titleTextLineSmall a` (system) |

If no rows match on a `/sets/` page (e.g. SoundCloud renames the list
wrappers), it falls back to any `.trackItem` on the page; the fallback is
skipped on non-playlist pages, whose feeds embed playlist previews with their
own `.trackItem` rows.

**Likes pages** come in two layouts. Public `/<user>/likes` and the **List**
view of `/you/likes` render a "sound list" of rows (layout A); the default
**Badges** view of `/you/likes` renders a grid of tiles (layout B). Only one
is on the page at a time, but both are scanned.

| Data                  | Selector                                                                                                                                                         |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Liked item (A)        | `li.soundList__item > div > .sound`                                                                                                                              |
| Artist (A)            | `.soundTitle__usernameText` within the row (the display artist, which can differ from the uploader account in the link), falling back to `.soundTitle__username` |
| Title (A)             | `.soundTitle__title` within the row                                                                                                                              |
| Artwork thumbnail (A) | inline `background-image` of `.sound__coverArt .image__full` within the row                                                                                      |
| Genre (A)             | `.soundTitle__tagContainer .sc-tagContent` within the row, the tag SoundCloud renders beside the title, which is the track's genre                               |
| Liked item (B)        | `li.badgeList__item > .audibleTile` (empty grid fillers are `.audibleTilePlaceholder`, so they never match)                                                      |
| Artist (B)            | `.playableTile__usernameHeading` within the tile                                                                                                                 |
| Title (B)             | `.playableTile__mainHeading` within the tile (direct text nodes only, to skip the nested icon span)                                                              |
| Artwork thumbnail (B) | inline `background-image` of `.playableTile__image .image__full` within the tile                                                                                 |
| Genre (B)             | none: a tile renders no tag, so the genre is unknown from the page there                                                                                         |
| Page title            | `h1.userNetworkTop__title` ("Likes by <user>") on `/<user>/likes`; `/you/likes` shows no username, so the fixed title `your likes` is used                       |

Likes pages have no `.fullHero`, so the curator is always empty there.

A Likes page can mix liked tracks with liked **playlists**. Liked playlists
are skipped, and the panel reports how many were skipped. In layout A a
playlist row carries the `playlist` class (`.sound.playlist`); the title
link's `href` is checked for a `/sets/` segment as well, in case that class
goes away. In layout B track and playlist tiles share exactly the same
classes, so the only tell is a `/sets/` segment in the heading or artwork
link `href`. A liked playlist row also embeds a preview of its tracks as
`ul.trackList__item > li.compactTrackList__item > .trackItem`, the same
`.trackItem` structure as a playlist page, but under a `ul`, not an `li`, so
the playlist selectors above cannot match it, and the Likes selectors only
read the row's own `.soundTitle` block, which sits above the preview. Those
nested rows are therefore never picked up.

**Track pages** (`/<user>/<track>`) list nothing: the page is about one song,
and the hero is the only thing on it that names that song. It is read as a
list of the one, so a page with a single track answers in the shape a page
with fifty does and everything downstream (the count, the download details, the
Manager's list) works on it without knowing which kind of page it came off.

| Data                 | Selector                                                                                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Track                | `.l-listen-hero .fullHero`, the hero itself, one per page                                                                                                                  |
| Artist               | `.soundTitle__username` within the hero (the uploader)                                                                                                                     |
| Title                | `.soundTitle__title` within the hero                                                                                                                                       |
| Artwork              | inline `background-image` of `.listenArtworkWrapper__artwork .image__full` within the hero (320 px, not a thumbnail)                                                       |
| Genre                | `.sc-tagContent` within the hero, the same tag a Likes row carries, without a tag container of its own                                                                     |
| Liked / reposted     | `.sc-button-like` / `.sc-button-repost` in `.listenEngagement`, which is a sibling _below_ the hero rather than inside it                                                  |
| Purchase link        | `a.soundActions__purchaseLink` (legacy `.sc-buylink`) in `.listenEngagement`, unwrapped from `gate.sc`; its label is the `aria-label`, falling back to the link's own text |
| Page title / curator | the hero's `.soundTitle__title` and `.soundTitle__username a`, read as every hero is, so the page's title is the track's, and its curator the uploader                     |

The track's permalink is the page's own key: the URL, accepted only when the
uploader in it is the one the hero names (see the table above). Where the two
disagree the track is still reported, with an empty permalink, exactly as a
Likes row whose title is not a link is. A track with no permalink has no
identity, so the Manager's list will not hold it and does not count it as
something to add. A hero that has not rendered yet, or one that names neither
a title nor an artist, offers no track at all rather than an empty one.

The panel asks the content script for the data via
`chrome.tabs.sendMessage`, so extraction happens on demand against the
current DOM: client-side (SPA) navigation between playlists and Likes pages
is handled naturally, and so is a URL that lags behind or runs ahead of the
content, since the page type comes from the content.

The permissions the extension asks for are listed in the
[README](../../README.md#permissions).

## Limitations

- Only rows present in the DOM are extracted; long playlists must be scrolled
  to the end manually first (SoundCloud renders roughly 15 rows up front,
  and roughly 10 liked items on Likes pages).
- On Likes pages, liked playlists are skipped (and counted), not expanded:
  their embedded track previews are partial, and the page's subject is the
  liked items, not their contents.
- The **Filter** box on `/you/likes` narrows what SoundCloud renders, so
  only the filtered items are extracted while a filter is active.
- `/you/likes` shows no username on the page, so its title (and the download
  file name) is the fixed `your likes`.
- SoundCloud class names are not a public API and may change; the selectors
  above are documented so they are easy to fix.
- Page detection reads SoundCloud's layout. Should another Library page
  render the same `.collectionSection` + **View** toggle as `/you/likes`
  without a tab bar to tell them apart, it would be read as a Likes page
  (verified on `/you/likes` itself; the other Library pages were not checked).
- On playlist pages the "artist" is the uploader's SoundCloud account name
  (Likes pages show SoundCloud's display artist, which can differ from the
  uploader); use the split option when lists are full of channel uploads.
