# localtoolbox

A Chrome extension that helps DJs keep track of the music they find on SoundCloud, part of [Local Network](../../README.md). Clicking its toolbar icon opens a menu of tools that list a page's tracks, show where each one can be downloaded, get the files behind download gates and collect the artists who made them. It has no server and what it saves stays in the browser. [Privacy](#privacy) says what it reads, keeps and sends.

This README is for people building or changing the extension. To use it, start with the [overview](docs/overview.md).

## Install

```
pnpm install         # once, at the repo root (Node 24, pinned by .node-version there)
pnpm build           # in this folder; writes dist/
```

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the **`dist/`** folder, not this
   folder, which has no manifest precisely so that it cannot be loaded by
   mistake.

`pnpm dev` does the same build and rebuilds on every change; Chrome picks
new files up when you hit reload on the extension's card.

[Installing localtoolbox](docs/install.md) has the same steps from a fresh clone, and how to update.

## Tools

Each tool has a short guide for people using it and a reference page that says how every control works and why.

| Tool                 | What it does                                                                                                                | Guide                                                                                | Reference                                              |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| **Playlist to text** | Turns a playlist, Likes page or track page into text: plain lines, CSV, TSV or JSON.                                        | [Playlist to text](docs/playlist-to-text.md)                                         | [Playlist to text](docs/reference/playlist-to-text.md) |
| **Manager**          | Keeps a list of tracks and shows where each one can be downloaded.                                                          | [Marks on SoundCloud pages](docs/marks.md), [Downloads and gates](docs/downloads.md) | [Manager](docs/reference/manager.md)                   |
| **Downloader**       | Gets the files behind Hypeddit, Droploud, Pump Your Sound and Laylo gates, and opens ToneDen, FanLink and Feature.fm links. | [Downloads and gates](docs/downloads.md)                                             | [Downloader](docs/reference/downloader.md)             |
| **Artists**          | Keeps a list of the artists behind your tracks, with the links on their profiles.                                           | [Artists](docs/artists.md)                                                           | [Artists](docs/reference/artists.md)                   |

What the tools share:

| Part                       | What it does                                                                                                                  | Guide                                              | Reference                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------ |
| **Session queue**          | Holds the tracks picked out while working through a page, until the batch is marked or handed to a tool.                      | [The queue button](docs/marks.md#the-queue-button) | [Session queue](docs/reference/session-queue.md)                               |
| **On the SoundCloud page** | Paints **downloaded** and **no link** pills on cover art, adds a queue button and replaces SoundCloud's own download buttons. | [Marks on SoundCloud pages](docs/marks.md)         | [On the SoundCloud page](docs/reference/page.md)                               |
| **Settings**               | The theme, the two page switches, what the Downloader gives a gate, the search sites and Title Case.                          | [Overview](docs/overview.md)                       | [The popup](docs/reference/popup.md#the-header-the-session-queue-and-settings) |
| **Your data**              | Writes the marks, both lists, the queue and the search sites you added to one JSON file, and reads it back.                   | [Saving and restoring everything](docs/saving.md)  | [Saving and restoring it all](docs/reference/saved-state.md)                   |

The [glossary](GLOSSARY.md) defines the words these pages lean on, like mark, gate and walk.

## Privacy

This section is localtoolbox's privacy policy. localtoolbox has no server,
nothing it does reaches one of Local Network's, and it has no analytics or
error reporting.

### What it reads

- **SoundCloud pages**, in every frame of soundcloud.com: the track and user
  data the page itself loaded, from the `window.__sc_hydration` script
  SoundCloud serves and from the answers SoundCloud's web app gets from its
  API while you browse (tracks, playlists, users, likes and profile links). It
  never asks SoundCloud for any of it. From the page it also reads the titles,
  artists, cover art, genre and purchase or download links of the tracks, the
  playlist's title and curator, whether you have liked or reposted each track,
  and your clicks on SoundCloud's own Download file and purchase buttons, which
  it keeps as Downloaded marks.
- **The tab the popup opens over**: its address. On SoundCloud that says which
  page to list; on a Hypeddit, Droploud, Pump Your Sound, Laylo, ToneDen,
  FanLink or Feature.fm page, the Downloader adds that address as a row.
- **Droploud, Pump Your Sound and Laylo pages**: nothing, unless the tab is
  one localtoolbox opened for a download. On that tab it notices when you send
  a Laylo form, so the Downloader's row can say you signed up.
- **Downloads**: while a Droploud, Pump Your Sound or Laylo tab it opened is
  waiting for you, it checks the address and referrer of each download that
  starts, in any tab, to find that site's file, and reads the name of that one
  file to put it in the site's folder. Downloads the extension started itself,
  and every other download, keep the name the browser gave them, and nothing
  about them is kept.

### What it keeps, and for how long

All of it stays in this browser.

| What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Where                                                                                       | How long                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Downloaded marks, with when each was made. The Manager's list: each track's title, artist, cover, where it can be downloaded, genre, the page it was added from, and whether you had liked or reposted it. The artists list: each artist with up to 20 of their tracks and the page they were added from                                                                                                                                                                                                                                                  | the extension's storage                                                                     | until you remove them, or uninstall                   |
| The two page settings (SoundCloud's download buttons, Likes as a list)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | the extension's storage                                                                     | until changed, or uninstall                           |
| On a fresh install, that the first-run notice is still unread, so SoundCloud's download buttons stay as they are                                                                                                                                                                                                                                                                                                                                                                                                                                          | the extension's storage                                                                     | until you press continue on the notice, or uninstall  |
| The session queue, with the same details per track. Which tool is open, with its search, picks, opened rows, scroll position, open drawers and any text pasted into the Downloader. The Downloader's rows: each link, how it went and the name of any file it saved; a row whose address Hypeddit rejected names that address. The Droploud, Pump Your Sound or Laylo pages being worked through. A search site you are halfway through adding. The public profiles of the artists on the list (name, place, followers, track count, bio, links, picture) | the extension's session storage, which its own content scripts can read and web pages can't | until the browser closes, or the extension is updated |
| A copy of the session queue and of which tool is open, so the popup can draw them at once                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | the popup's local storage                                                                   | until the popup first opens after the browser closed  |
| The email address and name from Settings, the panels' options, the theme, Title Case, the search sites you added and which badges show, whether a saved file marks its track, and whether you have read the first-run notice                                                                                                                                                                                                                                                                                                                              | the popup's local storage                                                                   | until changed, or uninstall                           |
| What SoundCloud loaded about tracks and artists not on a list                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | the SoundCloud tab's memory                                                                 | until the tab closes or reloads                       |

**export**, under "your data" in Settings, downloads the marks, the Manager's
list, the artists list, the queue, the search sites you added and three panel
options as `manager-<date>.json`, only when you press it. The file never holds
the email address, the name or anyone's profile.

Each list has its own remove and unmark buttons, and the queue can be
cleared. Uninstalling the extension deletes everything in the table. Files
you exported or downloaded stay where they were saved, and SoundCloud keeps
the List view if the extension pressed it. Installing or updating the
extension deletes details that older versions kept for longer.

### What leaves the browser, and where to

- **Hypeddit.** When you press **Get** on a Hypeddit link in the Downloader,
  or the Download button localtoolbox puts on a SoundCloud track that links to
  one, the extension loads that gate page and posts back to it as the page's
  own buttons would, with your Hypeddit cookies: the visit, then the email
  address and name from Settings if the gate asks for them, then the download
  request. Hypeddit's privacy policy says it shares that address with the
  artist, with the service it checks addresses with, and with its marketing
  providers. In the Downloader the row says when a gate was given it. The
  file is then downloaded from the address Hypeddit gives, which can be on
  another host. If a walk started from a SoundCloud page ends anywhere but a
  saved file, the gate, or the file's address, opens in a new tab beside it.
- **Spotify, through Hypeddit.** For a Hypeddit gate with a Spotify step, the
  extension opens the Spotify sign-in link from the gate page in a background
  tab, and closes it once it is back on Hypeddit, or after about 12 seconds.
  Once you have said yes to Hypeddit's Spotify app, Hypeddit follows the
  artist and saves the track on your own Spotify account. In the Downloader
  the row names the artist. From the Download button on a SoundCloud page, a
  note on the page says "followed the artist on Spotify". Those words are on
  SoundCloud's page, so SoundCloud can read them.
- **Droploud, Pump Your Sound and Laylo.** **Get**, or the Download button on
  a SoundCloud track that links to one, opens the gate in a tab, and the next
  one opens in that tab by itself after a file lands. On Droploud and Laylo
  the extension types the email address from Settings into an empty email
  field. The page's own scripts can see it from then on, and the site gets it
  when you send the form.
- **SoundCloud.** The lists show cover art and artist pictures from the
  addresses SoundCloud gave for them, and copying a track's cover art fetches
  it at full size. The Download button localtoolbox puts on a track presses
  SoundCloud's own Download file where the track has one, opens its purchase
  link in a tab where it has that, and hands gate links to the Downloader's
  walk above; each press also adds the track to the session queue, unless a
  Hypeddit walk ends in a saved file. With the
  Likes setting on, the extension presses the List button on your Likes page,
  which SoundCloud remembers.
- **Links you open** from the panels open in a tab like any link: track and
  artist pages, download and purchase links, the links on an artist's
  profile, ToneDen, FanLink and Feature.fm pages and failed gates from the
  Downloader, and the search sites, whose addresses carry the artist or title.
- **Report a bug** opens GitHub's issue form with the extension's version and
  build, the browser, its major version, the operating system and the open
  tool filled in. Opening it sends those to GitHub in the page's address;
  nothing is filed unless you submit the form.

Nothing is sold, used for ads, or used for anything but the tools above.
localtoolbox's use of this data follows the Chrome Web Store User Data
Policy, including its Limited Use requirements.

The popup says the Hypeddit, Spotify, Droploud and Laylo parts in a short
notice the first time it opens, with one button to carry on. On a fresh
install, the Download buttons on SoundCloud pages stay SoundCloud's own until
that button has been pressed. Questions go to
[GitHub issues](https://github.com/cutenode/localnetwork/issues), and every
change to this section is in the repository's history.

## Permissions

The manifest asks for `activeTab` (to read the active tab's URL when you click the
icon), `clipboardWrite` (for the Copy button), `storage` (the Manager tool's own
list of tracks and its set of downloaded ones; see [Manager](docs/reference/manager.md)), `downloads` (the Downloader
saves the files it unlocks), and `offscreen` (the page the background
worker walks a gate in, and reads settings from; see
[Walking a gate from the page](docs/reference/page.md#walking-a-gate-from-the-page)). The host patterns are the content
scripts' matches, `soundcloud.com` for the tools and `droploud.com`,
`pumpyoursound.com` and `laylo.com` for the help on a gate's own page, plus one
`host_permissions` entry, `hypeddit.com`, the one site the Downloader fetches
from. Chrome reports those as site access on exactly those sites. No other
host access, no remote code. [What the manifest declares](#what-the-manifest-declares) draws it.

## Structure

All of it is TypeScript. The popup is a [Svelte](https://svelte.dev) app, styled with Tailwind CSS on the Local Network theme and built with Vite. The scripts that run inside a page are plain classic scripts: the build blanks out their types and comments and ships each under a `.js` name. The manifest is in `src/` and names the built files, which exist only in `dist/`.

```
content.ts, page-data.ts   the content scripts on SoundCloud (styles in content.css)
gate-page.ts               the content script on Droploud, Pump Your Sound and Laylo
downloaded-store.ts        the downloaded marks, shared by the page and the popup
state-transfer.ts          export and import of the saved state
theme-prepaint.ts          puts the saved theme on the popup before it paints
src/
  manifest.json            the extension manifest
  background.ts            the worker that walks a gate for the page's Download
                           button, in the page offscreen.ts runs
  App.svelte               the shell: the tool menu, and whichever tool is open
  lib/                     what the panels share: the registry (tools.ts), the
                           stores and the components
  tools/<id>/              one folder per tool: Panel.svelte and its own logic
docs/                      the guides the website publishes, diagrams/ and
                           reference/
scripts/                   what `pnpm validate:state` and the build run
test/                      the test suite
dist/                      the built extension, what Chrome loads
```

- [Structure](docs/reference/structure.md) describes the files, and why the page scripts are built the way they are.
- [The popup](docs/reference/popup.md) covers the header, how the popup opens fast and what it remembers.
- [On the SoundCloud page](docs/reference/page.md) covers what the content script does.
- [Diagrams](#diagrams) draw how the parts connect.

### Adding a tool

1. Create `src/tools/<id>/Panel.svelte`. It takes two props, `tool` and
   `onback`, and wraps its content in `PanelShell`, which draws the header,
   the way back, and the scrolling body.
2. Register it in `TOOLS` in `src/lib/tools.ts`: id, name, description, a
   [Lucide](https://lucide.dev) icon, a `tone`, and a `load` that
   imports the panel: `() => import('../tools/<id>/Panel.svelte')`, which is
   what makes it a chunk of its own. If the panel opens by waiting on
   something slow, give the entry a `warm` that starts it (`warmPage` for a
   read of the page, `warmActiveTab` for the tab alone); the shell calls it
   before the panel is fetched.
3. If the tool needs a content script or new permissions, add them to
   `src/manifest.json`, which names files as they will be in `dist/`. A file
   that must not be compiled goes in `unbundled` in `vite.config.ts`; a classic
   script goes in `pageScripts` there instead, under the `.js` name the
   manifest gives it, and ships with its types and comments blanked out and
   nothing else.

To add a **site** to the Downloader: write
`src/tools/third-party-downloads/sites/<id>.ts` exporting the shape the others
do (see `sites/index.ts` for the contract: `how` says whether the panel walks
it, the person does it on its own page, or it is only opened), and add it to
`SITES` there. A walked site also needs its walk in `walks/` and its id in
`WalkedId`. A walked site's hostnames go in `host_permissions` in
`src/manifest.json`, without which every fetch it makes is blocked; a page
site's go in the `matches` of the `gate-page.js` content script. A test in
`test/consistency.test.ts` checks those agree.

The tone is the only thing a panel says about its own look: a `bg-*` class
for one of the DJ-data colors in `packages/tokens/colors.json`, which is
the background of the tool's icon tile (`ToolTile`), the way the website puts
a DJ's monogram on a track color. The Local Network theme has no brand
accent, so the buttons, the focus ring and the headers are the same in every
tool. The sheets have no tone at all: their tiles are plain, because a sheet
opens over whichever tool is in front.

Panels reach the shared state through `$lib`: `downloaded` (the marks, a
reactive mirror of `downloaded-store.ts`), `queue` (the session queue),
`createFilter()` (the search and "Hide downloaded" toggle behind `FilterBar`),
`createSelection()` (the ticked tracks behind **Select**, and the Shift-click
that takes in a run of rows),
`readPage()` (asks the content script for the active tab's tracks, or hands
back the sentence explaining why it cannot), `flagPref`/`choicePref`/`textPref`
(options remembered in localStorage), and `toasts` (the messages that slide in
at the bottom; one saying something went wrong stays about six seconds and has
a close button, and none counts down while it is under the pointer or holds
focus).

## Tests

Vitest and jsdom. The page scripts are loaded the way Chrome loads them and driven through messages, clicks and storage changes. The popup's panels are mounted as the components they are and asserted on through what a user would see. Every file is held to 100% of statements, branches, functions and lines.

```
pnpm test            # run the suite
pnpm test:coverage   # run it with coverage; the report is in coverage/
pnpm lint            # oxlint, type-aware, with the repo's shared rules, then
                     # the block-edge space check
pnpm format          # oxfmt, with the repo's shared settings
pnpm check           # strict TypeScript, by svelte-check over both tsconfigs
pnpm -w knip         # unused files, exports and dependencies, repo-wide
pnpm test:shuffle    # the same suite in a random order, to catch tests that
                     # only pass because of the ones before them
pnpm test:repeat     # every test twice, to catch state kept between runs
pnpm verify          # format, lint, types, coverage, shuffled, repeated
                     # and the build: the whole gate
pnpm test:mutation   # Stryker; slow, so CI runs it weekly. The report is in
                     # reports/mutation/
pnpm zip             # the release build, zipped as localtoolbox.zip
pnpm validate:state <file.json>   # check an exported state file
```

[Tests](docs/reference/tests.md) says what each kind of test is for and describes every file under `test/`. The README and the reference pages are tested too: `test/docs.test.ts` checks them against the code they describe.

## Diagrams

How the extension fits together.

- Overview: [Parts and how they connect](#parts-and-how-they-connect), [Messages between the parts](#messages-between-the-parts), [What the manifest declares](#what-the-manifest-declares), [Building into dist](#building-into-dist), [The three build commands](#the-three-build-commands), [What the popup loads and when](#what-the-popup-loads-and-when), [Declaring a tool in the registry](#declaring-a-tool-in-the-registry), [Opening the popup](#opening-the-popup), [Views and sheets](#views-and-sheets)
- [Reading pages](docs/diagrams/reading-pages.md): what the panels ask a tab, and Playlist to text
- [The Manager](docs/diagrams/manager.md): adding, filing and acting on rows, filters and search badges
- [The downloader](docs/diagrams/downloader.md): gate links, row life, walks, gates done on their own page, and gate sites
- [Artists, the queue and settings](docs/diagrams/artists-and-queue.md): artist rows, the session queue and the settings sheet
- [The content script](docs/diagrams/content-script.md): repaints, pills, replaced buttons, walks and the likes list
- [What the page has loaded](docs/diagrams/page-data.md): what page-data.ts passes on, the hello handshake, the details and profile answers, and what older versions left
- [State](docs/diagrams/state.md): every store, what lasts the session or the tab, marks, export and import
- [Outside requests](docs/diagrams/outside-requests.md): what is read from SoundCloud's page, what each gate host is asked, and what else leaves the browser

### Parts and how they connect

The five kinds of context the extension runs in, the three stores they share, and what each talks to.

```mermaid
flowchart TD
  Popup["Popup<br/>menu, tool panels, sheets"]
  PageData["page-data.js<br/>the page's own world, every frame"]
  Content["Content script<br/>every frame of soundcloud.com"]
  GatePage["Gate page script<br/>droploud.com, pumpyoursound.com, laylo.com"]
  Worker["Background worker"]
  Offscreen["Offscreen page"]
  Local[("chrome.storage.local")]
  Session[("chrome.storage.session")]
  Web[("localStorage<br/>extension origin")]
  SoundCloud["SoundCloud's web app<br/>its own API requests"]
  Gates["Hypeddit"]
  Downloads["chrome.downloads"]

  Popup -->|"asks the active tab"| Content
  Content -->|"Download button on a gate"| Worker
  Popup -->|"page gates to open"| Worker
  GatePage <-->|"what to help with, what was done"| Worker
  Worker -->|"opens, sends the walk, reads settings"| Offscreen
  Popup <--> Local
  Popup <--> Session
  Popup <--> Web
  Content <--> Local
  Content <--> Session
  GatePage -->|"marks a saved file's track"| Local
  Worker <--> Session
  Offscreen -->|"reads email, name, mark"| Web
  PageData -.->|"listens to the answers"| SoundCloud
  PageData -->|"tbx:page-data events"| Content
  Popup -->|"walks gates"| Gates
  Offscreen -->|"walks gates"| Gates
  Popup -->|"saves files"| Downloads
  Worker -->|"saves files, files a page gate's"| Downloads
```

Source: [`src/manifest.json`](src/manifest.json), [`src/background.ts`](src/background.ts), [`src/offscreen.ts`](src/offscreen.ts), [`content.ts`](content.ts), [`page-data.ts`](page-data.ts), [`gate-page.ts`](gate-page.ts), [`src/tools/third-party-downloads/on-page.ts`](src/tools/third-party-downloads/on-page.ts)

### Messages between the parts

Every message type the parts send each other. Only the top frame's content script answers the panels, and it answers each at once from what the tab holds.

```mermaid
sequenceDiagram
  participant D as page-data.js
  participant P as Popup
  participant C as Content script
  participant W as Background worker
  participant O as Offscreen page
  participant G as Gate page script
  C->>D: tbx:page-data-hello
  D--)C: tbx:page-data, held answers then each as it lands
  P->>C: EXTRACT_TRACKS
  C-->>P: the tracks the page renders
  P->>C: GET_DOWNLOAD_DETAILS
  C-->>P: tracks with what the page loaded
  P->>C: GET_ARTIST_PROFILES
  C-->>P: the profiles the page loaded
  C->>W: SAVE_GATE
  W->>O: WALK_GATE
  O->>W: ROUND_TRIP, a sign-in tab
  W-->>O: whether the tab came back
  O-->>W: file to save and whether it followed, or where to open
  W-->>C: saved, mark, followed
  P->>W: OPEN_GATES
  G->>W: GATE_PAGE_HELLO
  W->>O: READ_PREFS
  O-->>W: email, mark
  W-->>G: what to help with, or nothing
  W->>G: GATE_PAGE_SAVED
  G->>W: GATE_PAGE_SIGNED_UP, GATE_PAGE_NEXT, GATE_PAGE_STOP
```

Source: [`src/lib/types.d.ts`](src/lib/types.d.ts), [`content.ts`](content.ts), [`page-data.ts`](page-data.ts), [`gate-page.ts`](gate-page.ts), [`src/background.ts`](src/background.ts), [`src/offscreen.ts`](src/offscreen.ts), [`src/tools/third-party-downloads/Panel.svelte`](src/tools/third-party-downloads/Panel.svelte)

### What the manifest declares

Each permission and entry point in the manifest, and what it is there for.

```mermaid
flowchart LR
  Manifest["src/manifest.json"]
  Manifest --> Tab["activeTab<br/>the active tab's URL"]
  Manifest --> Clip["clipboardWrite<br/>the Copy buttons"]
  Manifest --> Store["storage<br/>chrome.storage areas"]
  Manifest --> Dl["downloads<br/>saving what a walk unlocks"]
  Manifest --> Off["offscreen<br/>the page a walk runs in, and settings are read in"]
  Manifest --> Hosts["host_permissions<br/>hypeddit.com, the one site walked"]
  Manifest --> Pd["content_scripts<br/>soundcloud.com, all frames, main world,<br/>document_start: page-data.js"]
  Manifest --> Cs["content_scripts<br/>soundcloud.com, all frames,<br/>downloaded-store.js then content.js,<br/>content.css"]
  Manifest --> Gp["content_scripts<br/>droploud.com, pumpyoursound.com, laylo.com,<br/>downloaded-store.js then gate-page.js"]
  Manifest --> Bg["background<br/>background.js, a module worker"]
  Manifest --> Act["action<br/>popup.html"]
```

Source: [`src/manifest.json`](src/manifest.json)

### Building into dist

`pnpm build` makes three kinds of file, and `dist/` is the folder Chrome loads.

```mermaid
flowchart TD
  Pages["src/popup.html, src/offscreen.html,<br/>src/background.ts"]
  Classic["content.ts, page-data.ts, gate-page.ts,<br/>downloaded-store.ts, state-transfer.ts,<br/>theme-prepaint.ts"]
  Static["src/manifest.json,<br/>content.css, icons"]
  Vite["vite build<br/>Svelte, Tailwind"]
  Blank["ts-blank-space<br/>types become spaces"]
  Copy["copied as they are"]
  Mjs["assets/: the page entries, core, ui, shared,<br/>panel-shell, a chunk per Panel and sheet,<br/>CSS and fonts"]
  Html["popup.html with the theme's and the store's<br/>script tags, offscreen.html, background.js"]
  Js["content.js, page-data.js, gate-page.js,<br/>downloaded-store.js, state-transfer.js,<br/>theme-prepaint.js<br/>same lines and columns as the source"]
  Dist["dist/, loaded unpacked in Chrome"]

  Pages --> Vite
  Classic --> Blank
  Static --> Copy
  Vite --> Mjs
  Vite --> Html
  Blank --> Js
  Mjs --> Dist
  Html --> Dist
  Js --> Dist
  Copy --> Dist
```

Source: [`vite.config.ts`](vite.config.ts), [`package.json`](package.json), [`src/main.ts`](src/main.ts), [`src/app.css`](src/app.css), [`theme-prepaint.ts`](theme-prepaint.ts)

### The three build commands

All three run `vite build`. Only `pnpm dev` keeps `dist/` between rebuilds, so the loaded extension keeps its files while it rebuilds.

```mermaid
flowchart TD
  Dev["pnpm dev<br/>vite build --mode development --watch"]
  Build["pnpm build<br/>vite build"]
  Zip["pnpm zip<br/>vite build, then zip dist/"]
  Watch["dist/ kept, sourcemaps on,<br/>rebuilt on every change"]
  Release["dist/ emptied first,<br/>no sourcemaps"]
  File["localtoolbox.zip"]

  Dev --> Watch
  Build --> Release
  Zip --> Release
  Zip --> File
```

Source: [`package.json`](package.json), [`vite.config.ts`](vite.config.ts)

### What the popup loads and when

The shell boots on its own. Everything heavy is a chunk fetched at most once per popup.

```mermaid
flowchart TD
  Html["popup.html"]
  Theme["theme-prepaint.js<br/>classic script, the light class"]
  Store["downloaded-store.js<br/>classic script, TbxDownloaded"]
  Shell["The shell<br/>main.ts, App.svelte, the registry, the stores"]
  Panel["The tool's Panel chunk"]
  QueueSheet["QueueSheet chunk"]
  SettingsSheet["SettingsSheet chunk"]
  Transfer["state-transfer.js<br/>classic script, TbxState"]

  Html --> Theme
  Html --> Store
  Html --> Shell
  Shell -->|"a tool opens, or was left open"| Panel
  Shell -->|"something is queued, the queue opens,<br/>or the sheet was left open"| QueueSheet
  Shell -->|"settings opens,<br/>or was left open"| SettingsSheet
  SettingsSheet -->|"loaded beside it"| Transfer
```

Source: [`src/App.svelte`](src/App.svelte), [`src/lib/tools.ts`](src/lib/tools.ts), [`src/lib/queue-sheet.ts`](src/lib/queue-sheet.ts), [`src/lib/settings-sheet.ts`](src/lib/settings-sheet.ts), [`src/lib/globals.ts`](src/lib/globals.ts), [`theme-prepaint.ts`](theme-prepaint.ts), [`vite.config.ts`](vite.config.ts)

### Declaring a tool in the registry

One `TOOLS` entry is all the shell needs to list a tool, open it and start its first read.

```mermaid
flowchart LR
  Entry["A TOOLS entry<br/>src/lib/tools.ts"]
  Words["name, description,<br/>icon, tone"]
  Load["load"]
  Warm["warm"]
  Menu["ToolMenu, PanelShell<br/>and PanelGhost draw it"]
  Report["bug-report fills in<br/>the tool's name"]
  Send["QueueSheet labels<br/>its send button"]
  Chunk["loadPanel imports the chunk,<br/>once per id"]
  Page["warmPage EXTRACT_TRACKS<br/>Playlist to text, Manager, Artists"]
  ActiveTab["warmActiveTab<br/>Downloader"]

  Entry --> Words
  Entry --> Load
  Entry --> Warm
  Words --> Menu
  Words --> Report
  Words --> Send
  Load --> Chunk
  Warm --> Page
  Warm --> ActiveTab
```

Source: [`src/lib/tools.ts`](src/lib/tools.ts), [`src/lib/components/ToolMenu.svelte`](src/lib/components/ToolMenu.svelte), [`src/lib/components/PanelGhost.svelte`](src/lib/components/PanelGhost.svelte), [`src/lib/components/QueueSheet.svelte`](src/lib/components/QueueSheet.svelte), [`src/lib/bug-report.ts`](src/lib/bug-report.ts)

### Opening the popup

Nothing waits for a round trip before drawing: the synchronous mirrors give the first frame, the menu or a tool's ghost, and the session corrects them. The Downloader warms the tab alone. The menu warms the page read, sums it up in the line under its header, and hands that read to the tool opened next.

```mermaid
sequenceDiagram
  participant A as App.svelte
  participant L as localStorage
  participant S as storage.session
  participant B as storage.local
  participant C as Content script
  A->>L: view:open, queue:items
  L-->>A: last seen
  Note over A: first frame
  par started together
    A->>S: setAccessLevel
  and
    A->>S: read queue, view
  and
    A->>B: read marks, settings
  and
    A->>A: fetch Panel chunk
  and
    A->>C: warm the first read
  end
  S-->>A: what the session holds
  A->>L: correct the mirrors
  Note over A: panel replaces ghost
```

Source: [`src/App.svelte`](src/App.svelte), [`src/lib/view.svelte.ts`](src/lib/view.svelte.ts), [`src/lib/queue.svelte.ts`](src/lib/queue.svelte.ts), [`src/lib/settings.svelte.ts`](src/lib/settings.svelte.ts), [`downloaded-store.ts`](downloaded-store.ts)

### Views and sheets

The view underneath. A chunk that never lands leaves the ghost up, with a line saying so.

```mermaid
stateDiagram-v2
  state "Tool menu" as Menu
  state "Ghost of the panel" as Ghost
  state "Tool panel" as Panel
  state "Before you start notice, in the menu" as Notice
  [*] --> Notice: nothing left open, pref:notice-read unset
  Notice --> Menu: continue
  [*] --> Menu: nothing left open
  [*] --> Ghost: view:open names a tool
  Ghost --> Menu: session says a new browsing session
  Menu --> Ghost: pick a tool, or send from the queue sheet
  Menu --> Panel: same tool again, chunk here
  Panel --> Ghost: queue sheet sends to another tool
  Ghost --> Panel: chunk here and session read
  Ghost --> Menu: back arrow
  Panel --> Menu: back arrow
```

Source: [`src/lib/view.svelte.ts`](src/lib/view.svelte.ts), [`src/App.svelte`](src/App.svelte), [`src/lib/components/QueueSheet.svelte`](src/lib/components/QueueSheet.svelte), [`src/lib/components/ToolMenu.svelte`](src/lib/components/ToolMenu.svelte), [`src/lib/components/FirstRun.svelte`](src/lib/components/FirstRun.svelte)

The sheet over it. `view.svelte.ts` keeps it to one at a time, and a sheet left open comes back with the session.

```mermaid
stateDiagram-v2
  state "No sheet" as None
  state "Queue sheet" as Queue
  state "Settings sheet" as Settings
  [*] --> None
  [*] --> Queue: left open this session
  [*] --> Settings: left open this session
  None --> Queue: queue button
  None --> Settings: settings button, Manager footer
  None --> Settings: add email
  Queue --> None: close, or send to a tool
  Settings --> None: close
```

Source: [`src/lib/view.svelte.ts`](src/lib/view.svelte.ts), [`src/lib/components/Sheet.svelte`](src/lib/components/Sheet.svelte), [`src/lib/components/QueueSheet.svelte`](src/lib/components/QueueSheet.svelte)
