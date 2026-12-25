# Tests

How the suite is put together and what each kind of test is for. The commands are in the [README](../../README.md#tests).

The extension is two kinds of code, and the tests treat it as such (Vitest +
jsdom). What runs in the page is loaded the way Chrome loads it: a plain
script against a prepared `document`, `chrome` API mock and `TbxDownloaded`
global, with its types blanked out by the same call the build makes. So what
is tested is the file that ships plus the comments the build takes out
(coverage reads its `v8 ignore` hints from them). It is driven through its
messages, clicks and storage changes. The popup is compiled by the same plugin that builds it, so a
panel is tested as the component it is: mounted into jsdom with the chrome
APIs mocked, and asserted on through what a user would see.

## Coverage

Every file, components included, is held to 100% of statements, branches,
functions and lines, file by file. Svelte compiles a value interpolated next to
other text to `value ?? ''`, and no test can take the `''` half of one whose
type is never null, so components write such values in forms the compiler
leaves alone: a class array, a style directive, a template literal, or an
expression alone in its text node (see `vitest.config.ts`). The few branches in
the logic that no caller can reach, defensive guards, carry a `v8 ignore` hint
next to a comment saying why.

## Kinds of test

Coverage says every line ran. It does not say the line was right, that it is
still right at five hundred rows, that the page it read was the page
SoundCloud served, or that what shipped is what was tested. So the suite asks
in several other ways as well:

- **Examples**: `content/`, `panels/`, `lib/`, `tools/`. One layout, one
  option, one click at a time: what the code does, said in cases.
- **Properties** (`property/`, fast-check): what must hold for _every_ input.
  Some are round-trips (a CSV, a JSON state file, a base64 payload, a Next.js
  flight payload all come back as what went in); some are robustness (fed
  arbitrary bytes, lone surrogates and truncated markup, nothing throws). A
  failure prints the smallest input that causes it.
- **Integration** (`integration/`): the content script and a panel in one
  document, talking over a real `chrome.tabs.sendMessage`, sharing one storage.
  Everywhere else one of the two is a fixture, and two fixtures can agree with
  each other while both being wrong.
- **The artifact** (`build.test.ts`): runs the real build and inspects `dist/`:
  the manifest against a Manifest V3 schema, every file it names, the page
  scripts (their sources with the types and comments blanked out, every node
  still on its line and column), the popup's asset paths (relative, or the
  extension origin breaks them), no `eval` the V3 policy would refuse, no
  sourcemap, no absolute path from the machine that built it, icons that really
  are PNGs of the size they claim, and the popup's type set on `body` outside every CSS layer, where
  Chrome's own `body { font-family: system-ui; font-size: 75% }` for extension
  pages cannot beat it.
- **Accessibility** (`a11y.test.ts`): every panel, in every state a test can
  put it in, in the light theme and the dark one, through an audit and axe's
  naming rules: a name for every control, a title or tooltip on every button
  that is only an icon, a state attribute for every toggle, no duplicate ids,
  nothing focusable hidden from a screen reader, no tab stop that is not a
  control. Rows here are icons and color; without this none of that is
  checked. It also follows focus: into a sheet as it comes up and back to its
  button, and to the heading of the view a click opened.
- **Spoken output** (`spoken.test.ts`): what a screen reader says reading
  through the popup and opening settings from the keyboard, in order, from
  Guidepup's Virtual Screen Reader through the helper the website's tests
  use (`apps/web/src/lib/testing/spoken.ts`).
- **Contrast** (`contrast.test.ts`): jsdom paints nothing, so the colors are
  read where they are written instead. Every text color on every surface in
  both themes, the content script's buttons and pills on SoundCloud, and every
  badge's letters, at 4.5:1 or better.
- **Failure** (`resilience.test.ts`): storage that will not read or write,
  a tab that has gone, site data blocked, a clipboard that refuses, a content
  script left over from before an update. Each panel has to draw something a
  person can read and leave no promise rejected.
- **Size** (`scale.test.ts`): five hundred rows. The assertions are on work
  done (searches of the page, one marker per marked row, writes that do not
  grow with tracks), because that is the part that goes wrong.
- **The exact bytes** (`golden.test.ts`): snapshots of every output format,
  every saved filename and the whole exported state file, so a file exported
  last year still reads.
- **Agreement** (`consistency.test.ts`, `docs.test.ts`): the manifest, the
  build config, the tool registry, the stylesheets, the README and these reference pages, checked
  against each other and against the code.
- **Mutation** (`stryker.config.mjs`, weekly): the logic changed one small
  edit at a time (a `<` made `<=`, a branch emptied) and the tests rerun
  against each change. A change no test notices is behavior nothing pins down.

Every test is also watched for a promise nobody handled (`setup.ts`): a panel
whose load rejected draws nothing and says nothing, and an assertion on what it
_did_ draw would pass.

## Lint and types

`pnpm lint` is one of two checks that read the code rather than run it. It runs
oxlint with the configuration the whole repo shares (`.oxlintrc.json` at its
root, which this folder's extends): type-aware rules and the vendored anti-slop
plugin, the same set the website is held to. Then it runs the website's
block-edge space check (`apps/web/scripts/block-edge-spaces.ts`), which fails
where Svelte would drop the space just inside an `{#if}` or `{#each}` and run
two words together.

The other is `pnpm check`: svelte-check over the TypeScript (the `.ts`
files and the components' `<script lang="ts">`), with `strict` on, so a
`| null` in a type is enforced rather than taken on trust. It runs twice,
because the code runs in two places: `tsconfig.json` holds what runs in the
browser (`src/` and the six page scripts, against Chrome's types), and
`tsconfig.node.json` what runs in Node (the configs, `scripts/` and the tests,
which bring `src/` in through their imports and are checked against it).
Nothing about the types reaches the build: Vite compiles the popup's away,
and the page scripts' are blanked out. The shapes that cross a module boundary
are in `src/lib/types.d.ts`; everything else is typed where it lives.

## The files

```
test/
  setup.ts               fresh chrome mock, clean document, and an unhandled
                         rejection fails the test it happened in
  helpers/chrome.ts      in-memory chrome.storage/runtime/tabs
  helpers/dom.ts         SoundCloud page builders (playlist, Likes, track pages,
                         hydration, and the answers page-data.ts hands over)
  helpers/api.ts         fetch stub, to check the content script asks SoundCloud
                         for nothing
  helpers/load.ts        loads the classic scripts fresh, with cleanup of
                         listeners/observers
  helpers/panel.ts       mounts a panel (or the whole popup) against a mocked
                         chrome, and reads it back
  helpers/a11y.ts        the accessibility audit, axe's naming rules, and what a
                         keyboard reaches
  content/               page detection, extraction, what the page has loaded
                         (page-data.ts and content.ts), download details,
                         artist profiles, markers, the queue button, the
                         replaced download buttons, and the Likes page's view
  panels/                one file per tool panel, and one for what they all
                         remember between openings of the popup
  lib/, tools/           the logic each panel is built on, on its own
                         (tools/listed.test.ts is the Manager's list: what an
                         entry keeps, and which of two answers about a track
                         wins when a page is added twice; tools/artists.test.ts,
                         tools/profiles.test.ts and tools/lookup.test.ts are the
                         artists tool's list, its reading of a profile, and its
                         reading a tab for them)
  property/pure-logic.test.ts   every parser and formatter, over generated input
  property/state.test.ts        the state file and the marks, over generated documents
  property/dom-fuzz.test.ts     the content script over generated and truncated pages
  integration/page-to-panel.test.ts  page → content script → panel, and back
  a11y.test.ts           every panel through the accessibility audit
  spoken.test.ts         what a screen reader says, item by item
  contrast.test.ts       text against what it is written on, in both themes
  resilience.test.ts     every panel against a browser that says no
  scale.test.ts          five hundred rows: reading, writes, markers, rows
  storage-budget.test.ts every list full, against the local storage quota
  stepping-past-a-timeout.test.ts  a timed-out test can't reach the next one
  golden.test.ts         snapshots of every output the extension hands over
  build.test.ts          the real build, inspected as Chrome would load it
  page-script.test.ts    each page script as it ships: no comments, and every
                         token where the source had it
  docs.test.ts           the README and the reference pages against the code
                         they describe
  chrome-stub.test.ts    the chrome mock fails a question a listener threw on
  app.test.ts            the tool menu, the routing between tools, where the
                         popup was left, the theme
  queue-sheet.test.ts    the session queue's sheet and the button that opens it:
                         marking, taking out, clearing, handing a batch on
  settings-sheet.test.ts the settings sheet: what the page obeys, what the
                         Downloader asks for, the search badges, title case,
                         the report a bug link
  background.test.ts     the worker behind the page's Download button: the file
                         saved, or the gate opened, one walk at a time
  offscreen.test.ts      the page it walks a gate in: which links, which settings
  saved-state.test.ts    the settings sheet's backup section: what it exports,
                         what it says about a file before importing it, and the
                         difference adding and replacing make
  state-transfer.test.ts the JSON state file: what it exports, what it refuses
  state-schema.test.ts   the same documents through Ajv and through the importer,
                         which must agree (see docs/reference/saved-state.md)
  downloaded-store.test.ts, consistency.test.ts
```
