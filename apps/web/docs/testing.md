# Scripts and tests

Every script in `apps/web`, and how the slower suites work. Run them in `apps/web`, or from the repo root with `pnpm -C apps/web <script>`. [CONTRIBUTING](../../../.github/CONTRIBUTING.md#checks) covers the repo-wide `pnpm verify` scripts and what CI adds.

The git hooks (lefthook, in the root `lefthook.yml`) format and lint staged files on commit, and run the type check and unit tests on push.

## Scripts

The [README](../README.md#test-and-check) has the everyday scripts: `verify`, `check`, `lint`, `format`, `test`, `test:integration`, `test:storybook`, `test:e2e` and `test:coverage`. These are the rest.

| Script                              | What it does                                                                                              |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `pnpm dev:network` / `pnpm dev:app` | `pnpm dev` without the dev server / only the dev server, which reads `.env.local`                         |
| `pnpm generate`                     | The generated files the app reads. `pnpm install` runs it too                                             |
| `pnpm build` / `pnpm start`         | Production build (adapter-node) / run it                                                                  |
| `pnpm storybook`                    | The design system in Storybook, at localhost:6006 (`pnpm build-storybook` for a static copy)              |
| `pnpm i18n:check`                   | `inlang check` on the message catalogs ([Translation](translation.md))                                    |
| `pnpm -w knip`                      | Unused files, exports and dependencies across the repo (the root `knip.jsonc`)                            |
| `pnpm test:repeat`                  | The unit tests twice over, to catch state one test leaves for the next                                    |
| `pnpm test:build`                   | The production build, checked for sourcemaps and measured against the client bundle budgets               |
| `pnpm test:lighthouse`              | Lighthouse CI on the production build ([Lighthouse](#lighthouse))                                         |
| `pnpm test:lighthouse:full`         | Lighthouse on every page, phone and desktop, against its history                                          |
| `pnpm fuzz`                         | Jazzer.js on the byte parsers, 30 seconds a target ([Fuzzing](#fuzzing))                                  |
| `pnpm fixtures:captures`            | Encodes the tools' captures for the stories and the e2e tests ([Design system](design-system.md#stories)) |
| `pnpm screenshots:pull <run id>`    | Puts the screenshots a CI run drew in place ([Screenshots](design-system.md#screenshots))                 |
| `pnpm lexicons:install`             | Installs other authorities' lexicons from the network, as `lexicons/network.json` pins them               |
| `pnpm lexicons:update`              | Moves those pins to what their authorities publish now                                                    |
| `pnpm lexicons:types`               | Writes types from the lexicons to `src/lib/lexicons` (git-ignored)                                        |

The `happyview:*` scripts are in [The directory](directory.md#checking-the-scripts). `lexicons:publish`, `db:backup`, `db:backups`, `db:restore` and `projects:move` are in [Configuration and deploying](deploying.md).

In `pnpm test`, files and tests run in a random order, and a console error fails a test.

## Lint

`pnpm lint` ends with a block-edge space check (`scripts/block-edge-spaces.ts`), which fails where Svelte would run words together. Svelte drops the whitespace just inside `{#if}`, `{#each}`, `{#key}` and `{#await}` blocks and their `{:else}` branches. So `Neon Tide{#if by} by {by}{/if}` renders "Neon Tideby", and `{#if i}, {/if}{name}` renders "a,b".

The check names the file and line. Put the space outside the block or write `{' '}`. localtoolbox's `pnpm lint` runs it too.

## Component tests

Component tests check what a screen reader says. `listen` and `readThrough` in `src/lib/testing/spoken.ts` run Guidepup's [Virtual Screen Reader](https://github.com/guidepup/virtual-screen-reader) over the rendered page and return its phrases, like "combobox, Your handle, invalid, required". localtoolbox's tests import the same helper.

Component tests load no app CSS, so the reader also reads parts Tailwind would hide at that width.

## End-to-end tests

Pull requests run the e2e tests in Chromium and on the Pixel 7 (`--project chromium`, `--project android`), a job each. The weekly run adds Firefox, WebKit and the iPhone. A test that passes only on its retry fails the run (`failOnFlakyTests`).

The e2e network takes ports 5199 (the app), 2682 (PLC) and 2683 (PDS). To run two checkouts at once, or when something else holds a port, set `E2E_APP_PORT`, `E2E_PLC_PORT` and `E2E_PDS_PORT`.

The e2e dev server takes the tools' captures as the stories do, from the committed files (`CAPTURES=committed` in `playwright.config.ts`), since vite-imagetools' dev server encodes a capture again on every request.

## Fuzzing

`fuzz/` holds [Jazzer.js](https://github.com/CodeIntelligenceTesting/jazzer.js) targets for the parsers that read raw bytes from outside:

- `mix-report`: `parseMixReportText`
- `image`: `sniffImage` and the press kit's photo size
- `range`: `parseRange`

Each target throws when its parser breaks a rule its callers rely on, and libFuzzer mutates the target's `seeds` looking for an input that does. [`scripts/fuzz.ts`](../scripts/fuzz.ts) bundles the targets with esbuild, since Jazzer instruments JavaScript only, and runs them in turn:

```bash
pnpm fuzz                                              # every target, 30 seconds each
pnpm fuzz --seconds 300 range                          # one target, five minutes
pnpm fuzz range --input fuzz/artifacts/range/crash-…   # replay a crash
pnpm fuzz --coverage                                   # replay each corpus once, with its coverage
```

Inputs that reach new code are kept in `fuzz/corpus/<target>/`, and a crash's input in `fuzz/artifacts/<target>/`. Git ignores both. A crash is a bug in the parser: fix it there and add the input as a test beside the parser's others.

`--coverage` mutates nothing. It reports how much of each target's bundle its corpus reaches, against the numbers in `fuzz/coverage.json`, then writes its own there.

In CI:

- The Web scheduled workflow runs each target for five minutes, then keeps the corpus and its coverage as the `web-fuzz-corpus` artifact, which the next run starts from. Its summary compares each target's coverage with the last kept corpus's and warns on a drop.
- A pull request that changes a file a target bundles replays that corpus the same way. The paths are ci.yml's `web_fuzz` list, which [`scripts/lib/fuzz.test.ts`](../scripts/lib/fuzz.test.ts) holds to esbuild's.
- A crash in either uploads its input as the `web-fuzz-artifacts` artifact.

## Lighthouse

[`lighthouse/pages.json`](../lighthouse/pages.json) lists the pages Lighthouse measures, each signed out or signed in as `neon.test` (`dj`) or `ada.test` (`admin`).

### On pull requests

A pull request that changes what the pages are built from measures the pages marked `pr` against the budgets in `lighthouserc.cjs`, five runs each. Timing is judged on each metric's median and layout shift on the worst run. The scores also show on the pull request's Artifacts tab as "Lighthouse" (`pr-artifacts.yml`).

Merge queue groups check the same pages for layout shift, accessibility, best practices and SEO, which don't depend on the runner's speed.

### The full run

`pnpm test:lighthouse:full` measures every page on a phone and a desktop, five runs each (the count `lighthouserc.cjs` sets), and keeps each page's medians in `lighthouse-history.jsonl`. Each run is held against the median of the last five recorded runs, and against the twenty before those to catch a slow creep.

The run fails on a regression past a metric's tolerance (in [`scripts/lib/lighthouse.ts`](../scripts/lib/lighthouse.ts)) and on a bad result: a failed run, a page that redirected or answered an error, or a failed budget. Signed-in pages have no SEO budget, since search engines never see them. It also notes runs that spread wide, a new Lighthouse version, and a faster or slower machine.

The Web scheduled workflow does this weekly, one job per form factor, and keeps main's history as its `lighthouse-history` artifact. A week that changed nothing the website is built from skips the measuring and only uploads the history again so it doesn't expire. The report is in the run's summary, with every run's report in the `lighthouse-mobile` and `lighthouse-desktop` artifacts.

### Finding the commit behind a regression

On the last good commit, record a baseline of only the pages that moved. Each history line names its commit. Then let `git bisect` measure each commit against the baseline, failing only on a regression. Commits from before this suite landed lack its scripts.

```bash
git checkout <good>
pnpm build && pnpm exec tsx scripts/lighthouse.ts --page /charts && node scripts/lighthouse-history.ts --record --history lighthouse-history-bisect.jsonl
git bisect start <bad> <good>
git bisect run sh -c 'pnpm build && pnpm exec tsx scripts/lighthouse.ts --page /charts && node scripts/lighthouse-history.ts --history lighthouse-history-bisect.jsonl --regressions-only'
```
