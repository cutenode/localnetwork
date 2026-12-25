# Structure

The files in `apps/localtoolbox`, and why the scripts that run in a page are built differently from the popup. The short version, and how to add a tool, is in the [README](../../README.md#structure).

All of it is TypeScript. The popup is a [Svelte](https://svelte.dev) app,
styled with Tailwind CSS on the Local Network theme (`packages/tokens/theme.css`,
which the website uses too) and built with Vite into ES modules (`assets/*.mjs` in
`dist/`, which Chrome serves as JavaScript). Its components come from
[shadcn-svelte](https://shadcn-svelte.com), which copies them into the project
rather than pulling them from a package, so they can be read and changed like
any other file here. Everything that runs **inside the SoundCloud page** is
still a plain classic script (a content script has no imports, and the marks
have to be written by the same code on both sides), so it is not bundled at
all. The build only blanks its types and comments out (ts-blank-space puts
spaces where the annotations were, `scripts/page-script.mts` takes the comments
away) and ships each file under a `.js` name: `content.ts` as `content.js`,
`page-data.ts` as `page-data.js` and the others likewise. Every line and
column of code stays where it was, so an error on soundcloud.com points at the
same place in the source, and there is no sourcemap to carry. The manifest
names the `.js` files, which exist only in `dist/`.

```
content.ts             SoundCloud content script (see docs/reference/page.md);
                       ships as content.js
gate-page.ts           the content script on Droploud, Pump Your Sound and Laylo:
                       helps with a gate in a tab the extension opened;
                       ships as gate-page.js
page-data.ts           runs in the SoundCloud page's own world and hands
                       content.ts the answers the page's API client receives
content.css            styles for what the content script adds to the page:
                       the markers, the queue button, the download button
downloaded-store.ts    the set of downloaded tracks (extension storage), shared by
                       content.ts and the popup as the TbxDownloaded global
state-transfer.ts      import/export of the whole saved state as JSON: the
                       marks, the two lists, the queue, the search sites
                       added in settings and the panel options (the TbxState
                       global). Adds by default; replacing is an opt-in the
                       settings sheet asks for
theme-prepaint.ts      puts the saved theme on the popup's <html> before it
                       first paints
src/
  manifest.json        extension manifest (under src/, so this folder is not
                       loadable as an extension: it names files the build makes)
  popup.html           the page the toolbar icon opens; main.ts mounts App
  background.ts        the background worker: saves a gate the page's Download
                       button was pressed on (see docs/reference/page.md),
                       opens and runs the gates done on their own page and
                       files their downloads, clears what an older version
                       kept on install, and sets the first-run flag on a
                       fresh install
  offscreen.html, offscreen.ts  the page that worker walks the gate in
  app.css              the shared Local Network theme and fonts, plus what only
                       the popup needs (its width, in rem so it grows with
                       Chrome's font size, `field`, `icon-btn`)
  App.svelte           the shell: the tool menu, and whichever tool is open
  lib/                 what the panels share
    tools.ts           the registry: one entry per tool (name, icon, tone, and
                       how to load its panel and start what that panel waits on)
    types.d.ts         the shapes that cross a module boundary, a track at each
                       hop, the page's messages, what is kept, for both sides
    queue.svelte.ts    the session queue, shared by the tools that fill and read it
    queue-sheet.ts     fetches the queue sheet's chunk, the way tools.ts does a panel's
    settings.svelte.ts the extension's own settings, in chrome.storage.local so
                       the content script can read them too
    downloader.svelte.ts  the Downloader's settings: the address a gate is
                       given, the name beside it, whether saving marks the
                       track; set in the settings sheet and read by the panel
    search-sites.json  the sites a link-less track offers a search on: a list of
                       plain objects, which is all adding one takes
    search-sites.schema.json  the JSON Schema that file names in `$schema`
    search-sites.ts    reads that file and fills a search URL's {variables} in
    search-sites.svelte.ts  which of those badges are switched on, and the sites
                       added in settings, read by the Manager panel
    components/SearchSiteForm.svelte  the settings sheet's form for adding or
                       editing a search site
    settings-sheet.ts  fetches the settings sheet's chunk
    bug-report.ts      the settings sheet's report a bug link: GitHub's bug
                       form, with the version, browser and open tool filled in
    source.ts          which of the two a panel is reading: the page, or the queue
    components/        PanelShell, PanelGhost, TrackRow, FilterBar, SourcePicker,
                       QueueButton and SettingsButton (in every header),
                       QueueSheet and SettingsSheet (over every view) in the
                       Sheet shell that moves focus in and back out, Badge,
                       HintSwitch, …
    components/StateTransfer.svelte  the settings sheet's backup section: the
                       whole saved state out to a JSON file and back
    components/SettingsSection.svelte  a settings sheet section that folds
                       away from its title
    components/ui/     shadcn-svelte's components, copied in
    selection.svelte.ts  the tracks ticked in a list, and the mode that shows
                       the tick boxes: the batch a marker is then put on
    motion.ts          every transition's parameters, with no duration when the
                       browser asks for reduced motion
    frame-height.svelte.ts  how tall a panel's frame may be: 580px, or less once
                       the popup is seen to have less room (zoomed, a short screen)
    painting.svelte.ts which rows of a long list are in the DOM yet: a frame's
                       worth more each frame, for the Manager and artists lists
    chrome.ts soundcloud.ts downloaded.svelte.ts prefs.svelte.ts filter.ts …
  tools/<id>/          one folder per tool: Panel.svelte and its own logic
    manager/listed.svelte.ts   the Manager's own list of tracks, kept for good
                       in chrome.storage.local: what is on it, where each
                       track came in from, and when
    manager/AddBar.svelte      what the Manager can add right now (the tab in
                       front and the session queue) and the buttons that do it
    third-party-downloads/sites/   the sites the Downloader knows, a module
                       each (toneden.ts holds ToneDen and FanLink): the one
                       it walks, the ones done on their own page and the
                       ones it only opens
    third-party-downloads/walks/   the walk itself, for the site that is
                       walked: Hypeddit
    third-party-downloads/walked.svelte.ts   the Downloader's list, kept for
                       the session: what became of every link it has walked
    artists/artists.svelte.ts  the artists tool's own list of uploaders, kept
                       for good in chrome.storage.local, and each one's
                       profile, kept for the session in chrome.storage.session
    artists/profiles.ts        who is behind a track, which network an address
                       is on, and the links written into a bio
    artists/lookup.ts          asking a SoundCloud tab for the profiles it has loaded
    artists/old-profiles.ts    taking an older version's stored profiles off the
                       list, run by the background worker on install
    artists/AddBar.svelte      the three sources (the tab, the Manager's list,
                       the session queue) and the buttons that add from them
docs/                  the guides the website publishes, the JSON Schema for
                       the exported state file, diagrams/ and reference/
scripts/               validate-state.mts, behind `pnpm validate:state`,
                       run by Node as it is, which strips the types itself;
                       page-script.mts, what the build makes of a page script
test/                  the test suite (see docs/reference/tests.md)
package.json           the scripts; the workspace and its lockfile are
                       at the repo root
.oxlintrc.json         the lint config: the repo's shared rules, extended
tsconfig.json          what the type check holds the browser code to: src/ and
                       the six page scripts, strict, against Chrome's types
tsconfig.node.json     the same for what runs in Node: the configs, scripts/
                       and the tests
dist/                  the built extension, what Chrome loads
```

## The classic scripts

`downloaded-store.ts` and `state-transfer.ts` stay classic scripts: they define
page globals, which only a classic script can do, and the content script loads
the first of them too. The build ships them as `downloaded-store.js` and
`state-transfer.js`. `theme-prepaint.ts` is a classic script for another
reason: the bundle is a module, which runs after the page could already have
painted, so it ships as `theme-prepaint.js` and goes first in `popup.html`,
putting `light` on `<html>` when that is the saved theme (or, with nothing
saved, the browser's). The store goes into `popup.html` ahead of the bundle; the
state file's script is only needed by the settings sheet, so
`src/lib/globals.ts` adds it to the page when the sheet first opens. That file
is the one place that reaches either of them by name.

## `pnpm dev` and the loaded extension

The watch build writes into the same `dist/` Chrome has loaded, and Chrome
reads an unpacked extension's files from disk as it needs them. So the watch
must not empty that folder between writes: with `emptyOutDir` on, every rebuild
took the extension out from under the browser for a moment, and clicking the
action in that window opened nothing at all (no popup, just the icon's pressed
state) until the files came back. `emptyOutDir` is therefore on only for a
release build. If the popup ever fails to appear while developing, stop the
watch, run `pnpm build`, and reload the extension: that is the difference
between a folder being rewritten under Chrome and one that is simply there.
