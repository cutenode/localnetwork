# Scripts and tests

Every script in `apps/web`, and how the slower suites work. Run them in `apps/web`, or from the repo root with `pnpm -C apps/web <script>`. [CONTRIBUTING](../../../.github/CONTRIBUTING.md#checks) has the repo-wide `pnpm verify` scripts and what CI adds to them. The git hooks (lefthook, from the root `lefthook.yml`) format and lint staged files on commit, and run the type check and unit tests on push.

| Script                              | What it does                                                                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                          | Local atproto network, HappyView, group-host, and the dev server                                                                                        |
| `pnpm dev:network` / `pnpm dev:app` | The network, HappyView and group-host only / the dev server only (reads `.env.local`)                                                                   |
| `pnpm generate`                     | The generated files the app reads (SvelteKit, Paraglide, flags, notification kinds, lexicon types, HappyView project); `pnpm install` runs it too       |
| `pnpm build` / `pnpm start`         | Production build (adapter-node) / run it                                                                                                                |
| `pnpm check`                        | `svelte-check` with TypeScript 6, after `pnpm lexicons:types`; a warning fails it                                                                       |
| `pnpm lint`                         | Oxlint (type-aware, tsgolint, anti-slop plugin, failing on warnings), then the story and block-edge space checks                                        |
| `pnpm i18n:check`                   | `inlang check` on the message catalogs ([Translation](translation.md))                                                                                  |
| `pnpm format` / `pnpm format:check` | Oxfmt                                                                                                                                                   |
| `pnpm test`                         | Unit tests (Node) + component tests (Vitest browser mode, Chromium), files and unit tests in a random order; a console error fails one                  |
| `pnpm test:repeat`                  | The unit tests twice over, to catch state one test leaves for the next                                                                                  |
| `pnpm test:integration`             | Full flows against an in-process spaces PDS and a HappyView container                                                                                   |
| `pnpm test:coverage`                | Unit + component + desktop story + integration tests with `@vitest/coverage-v8`; needs Docker                                                           |
| `pnpm test:build`                   | Production build, checked for sourcemaps and measured for the client bundle budgets                                                                     |
| `pnpm storybook`                    | The design system in Storybook, at localhost:6006                                                                                                       |
| `pnpm test:storybook`               | Every story at both widths; fails on a WCAG 2.2 AA violation, a console error, a phone page that scrolls sideways or, with Docker, a changed screenshot |
| `pnpm screenshots:pull <run id>`    | Puts the screenshots a `web-screenshots.yml` run drew in place and commits them (`--no-commit` to leave them)                                           |
| `pnpm fixtures:captures`            | Encodes the tools' captures for the stories in a Linux container (with Docker), after adding or changing one                                            |
| `pnpm build-storybook`              | Static Storybook in `storybook-static/`                                                                                                                 |
| `pnpm test:e2e`                     | Playwright (desktop browsers and phones) on an isolated network; axe and page errors fail it                                                            |
| `pnpm test:lighthouse`              | Lighthouse CI on the production build (`lighthouserc.cjs`)                                                                                              |
| `pnpm test:lighthouse:full`         | Lighthouse on every page, phone and desktop, against its history ([Lighthouse](#lighthouse))                                                            |
| `pnpm fuzz`                         | Jazzer.js on the byte parsers, 30 seconds a target ([Fuzzing](#fuzzing))                                                                                |
| `pnpm -w knip`                      | Unused files, exports, and dependencies across the repo (the root `knip.jsonc`)                                                                         |
| `pnpm lexicons:publish`             | Publish lexicons from the root account and check or set their DNS                                                                                       |
| `pnpm lexicons:install`             | Install the other authorities' lexicons from the network, as `lexicons/network.json` pins them                                                          |
| `pnpm lexicons:update`              | Move those pins to what their authorities publish now                                                                                                   |
| `pnpm lexicons:types`               | Types from the lexicons in `src/lib/lexicons` (git-ignored), to check the readers against                                                               |
| `pnpm happyview:check`              | The HappyView project, checked by hpy against `happyview.lock` ([Directory](directory.md))                                                              |
| `pnpm happyview:types`              | Its scripts, type-checked strictly against the types hpy writes                                                                                         |
| `pnpm happyview:test`               | Its `.test.ts` files, run in HappyView's own runtime                                                                                                    |
| `pnpm db:backup`                    | Back the database up to the bucket now ([Backups](deploying.md#backups))                                                                                |
| `pnpm db:backups`                   | List the bucket's backups                                                                                                                               |
| `pnpm db:restore <key> [path]`      | Restore a backup (or `latest`) over the database, or to `path`                                                                                          |
| `pnpm projects:move [--apply]`      | Move the root's last projects onto performers, once, saving them to `--mixes <file>` ([Moving projects](deploying.md#moving-projects))                  |
| `pnpm verify`                       | CI's quick checks, in order                                                                                                                             |

## Lint

`pnpm lint`'s block-edge space check (`scripts/block-edge-spaces.ts`) fails where Svelte would run text together. Svelte drops the whitespace just inside `{#if}`, `{#each}`, `{#key}` and `{#await}` and their `{:else}` branches, so `Neon Tide{#if by} by {by}{/if}` renders "Neon Tideby" and `{#if i}, {/if}{name}` renders "a,b". It names the file and line; put the space outside the block or write `{' '}`. localtoolbox's `pnpm lint` runs it too.

## Component tests

Component tests check what a screen reader says with `listen` and `readThrough` from `src/lib/testing/spoken.ts`, which run Guidepup's [Virtual Screen Reader](https://github.com/guidepup/virtual-screen-reader) over the rendered page and return its phrases ("combobox, Your handle, invalid, required"). localtoolbox's tests import the same helper. Component tests load no app CSS, so the reader also reads parts that Tailwind hides at that width.

## End-to-end tests

Pull requests run the e2e tests in Chromium and on the Pixel 7 (`--project chromium`, `--project android`), a job each; the weekly run adds Firefox, WebKit and the iPhone, also a job each. A test that only passes on its retry fails the run (`failOnFlakyTests`).

The e2e network takes ports 5199 (the app), 2682 (PLC) and 2683 (PDS). To run two checkouts at once, or when something else holds one, set `E2E_APP_PORT`, `E2E_PLC_PORT` and `E2E_PDS_PORT`.

## Fuzzing

`fuzz/` holds [Jazzer.js](https://github.com/CodeIntelligenceTesting/jazzer.js) targets for the parsers that read raw bytes from outside: `mix-report` (`parseMixReportText`), `image` (`sniffImage` and the press kit's photo size) and `range` (`parseRange`). Each throws when the parser breaks a rule its callers rely on, and libFuzzer mutates its seeds (`seeds` in the target) looking for an input that does. [`scripts/fuzz.ts`](../scripts/fuzz.ts) bundles them with esbuild, since Jazzer instruments JavaScript only, and runs them in turn:

```bash
pnpm fuzz                                              # every target, 30 seconds each
pnpm fuzz --seconds 300 range                          # one target, five minutes
pnpm fuzz range --input fuzz/artifacts/range/crash-…   # replay a crash
pnpm fuzz --coverage                                   # replay each corpus once, with its coverage
```

What reaches new code is kept in `fuzz/corpus/<target>/` and a crash's input in `fuzz/artifacts/<target>/` (both ignored by git). A crash is a bug in the parser: fix it there and add the input as a test beside the parser's others. `--coverage` mutates nothing: it reports how much of each target's bundle its corpus reaches, against the numbers in `fuzz/coverage.json`, then writes its own there.

The Web scheduled workflow runs each target for five minutes, then keeps the corpus and its coverage as the `web-fuzz-corpus` artifact, which the next run starts from. Its summary shows each target's coverage against the last kept corpus's, and a drop warns. A pull request that changes a file a target bundles (ci.yml's `web_fuzz` paths, which [`scripts/lib/fuzz.test.ts`](../scripts/lib/fuzz.test.ts) holds to esbuild's list) replays that corpus the same way. A crash in either uploads its input as the `web-fuzz-artifacts` artifact.

## Lighthouse

[`lighthouse/pages.json`](../lighthouse/pages.json) lists the pages Lighthouse measures, each signed out or signed in as `neon.test` (`dj`) or `ada.test` (`admin`).

Pull requests that change what the pages are built from measure the ones marked `pr` against the budgets in `lighthouserc.cjs`, five runs each: timing on each metric's median, and layout shift on the worst run. Merge queue groups check the same pages for layout shift, accessibility, best practices and SEO, which don't depend on the runner's speed. A pull request's scores also show on its Artifacts tab as "Lighthouse" (`pr-artifacts.yml`).

`pnpm test:lighthouse:full` measures all of them on a phone and a desktop, three runs each, and keeps each page's medians in `lighthouse-history.jsonl`. Each run is held against the median of the last five recorded runs, and against the twenty before those to catch a slow creep. A regression past a metric's tolerance (in [`scripts/lib/lighthouse.ts`](../scripts/lib/lighthouse.ts)) fails the run, as does a bad result: a failed run, a page that redirected or answered an error, or a failed budget (signed-in pages have no SEO budget, since search engines never see them). Runs that spread wide, and a new Lighthouse or a faster or slower machine, are noted too.

The Web scheduled workflow does the same weekly, one job per form factor, and keeps main's history as its `lighthouse-history` artifact. A week that changed nothing the website is built from skips it, and only uploads the history again so it doesn't expire. Its report is in the run's summary, with every run's report in the `lighthouse-mobile` and `lighthouse-desktop` artifacts.

To find the commit behind a regression, record a baseline of only the pages that moved on the last good commit (each history line names its commit), then let `git bisect` measure each commit against it, failing only on a regression (commits from before this suite landed lack its scripts):

```bash
git checkout <good>
pnpm build && pnpm exec tsx scripts/lighthouse.ts --page /charts && node scripts/lighthouse-history.ts --record --history lighthouse-history-bisect.jsonl
git bisect start <bad> <good>
git bisect run sh -c 'pnpm build && pnpm exec tsx scripts/lighthouse.ts --page /charts && node scripts/lighthouse-history.ts --history lighthouse-history-bisect.jsonl --regressions-only'
```
