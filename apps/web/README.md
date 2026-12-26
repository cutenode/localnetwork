# Local Network

The website at [localnetwork.computer](https://localnetwork.computer). Promoters find local DJs who fit their shows, DJs keep a profile built around what promoters book on (sound, distance, slot, room size and budget), and fans follow DJs to see where they play next.

It's a SvelteKit app on Node with a SQLite database, and its data lives on the AT Protocol. Public records are read through [HappyView](https://happyview.dev), an AppView, and written to each account's PDS. Requests, booking threads, staff roles and the audit log live in [atproto spaces](https://atproto.com/blog/atproto-spaces-alpha), which the app syncs itself. [How data is stored](#how-data-is-stored) has more.

> Atproto spaces is an alpha. The app is built against `@atproto/*@0.0.0-spaces-alpha-20261124235736` and the [0016 spaces proposal](https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data), with every version pinned. Expect breaking changes upstream.

## Run it locally

You need Node.js 24 (`.node-version` at the repo root; with [fnm](https://github.com/Schniz/fnm), `fnm install && fnm use`), [pnpm](https://pnpm.io/installation), and Docker or OrbStack running. The HappyView scripts' checks also need hpy (`brew install happyproto/tap/hpy`).

The app is in `apps/web` of a pnpm workspace whose root is the repo root. Run the commands in this README in `apps/web`, unless they say otherwise.

```bash
pnpm install   # the whole workspace, the git hooks, and the generated files
pnpm dev       # a local network and the dev server
```

From the repo root, `pnpm bootstrap:web` checks for hpy and Docker first, then installs and generates everything.

`pnpm dev` starts a local AT Protocol network with spaces (a PLC directory and a PDS), HappyView and its Postgres in Docker, [group-host](../../docs/adr/0022-acts-parties-and-venues-are-atmosphere-groups.md) at http://localhost:2584, and the app at http://127.0.0.1:5173. It writes `.env.local`. The first run takes a few minutes, since it builds group-host and downloads HappyView's plugins.

Sign in with a handle. The PDS asks for the password:

| Handle      | Password    | Who                                                                              |
| ----------- | ----------- | -------------------------------------------------------------------------------- |
| `ada.test`  | `ada-pass`  | An admin (through `ADMIN_DIDS`)                                                  |
| `milo.test` | `milo-pass` | A regular account. Make them a moderator under Staff                             |
| `neon.test` | `neon-pass` | A DJ at `/@neon.test`, listed in Find DJs, with three sets, shows and press kits |
| `pat.test`  | `pat-pass`  | A promoter who follows neon.test                                                 |

There are more demo DJs, so `/charts` has tracks several of them played. The dev network prints every account when it starts.

The network is temporary. Ctrl-C stops it, and starting it again resets everything, the dev database included. To restart the app and keep the network, run `pnpm dev:network` in one terminal and `pnpm dev:app` in another.

Inbox email and DMs go to the log locally, and bug reports go to a stand-in space, once their flags are on for you. Turn `inboxEmail`, `inboxDm` and `userinputReports` on at `/admin/flags` as ada.test, or start with `FLAG_OVERRIDES=inboxEmail=on,inboxDm=on,userinputReports=on`.

## Test and check

| Script                  | What it runs                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------- |
| `pnpm verify`           | CI's quick checks in order: format, lint, the message catalogs, types, unit and story tests, and a build      |
| `pnpm check`            | `svelte-check`, after generating the lexicon types. A warning fails it                                        |
| `pnpm lint`             | Oxlint, where a warning fails too, then the checks that every component has a story and no text runs together |
| `pnpm format`           | Oxfmt (`pnpm format:check` only checks)                                                                       |
| `pnpm test`             | Unit tests in Node and component tests in Chromium                                                            |
| `pnpm test:integration` | Whole flows against an in-process PDS and a HappyView container. Needs Docker                                 |
| `pnpm test:storybook`   | Every story at desktop and phone widths, with its accessibility checks and [screenshots](#screenshots)        |
| `pnpm test:e2e`         | Playwright, on a network of its own. Needs Docker                                                             |
| `pnpm test:coverage`    | Unit, component, desktop story and integration tests under the coverage thresholds. Needs Docker              |

[Scripts and tests](docs/testing.md) lists the other scripts, and covers the end-to-end ports, fuzzing and Lighthouse. The repo-wide scripts (`pnpm verify`, `pnpm verify:changed`) and what CI adds to them are in [CONTRIBUTING](../../.github/CONTRIBUTING.md#checks).

The git hooks format and lint staged files on commit, and run the type check and unit tests on push.

## HappyView scripts

The scripts HappyView runs for the directory are a TypeScript project in [`happyview/`](happyview/), each beside its lexicon. After changing one, run:

```bash
pnpm happyview:check   # hpy checks the project against happyview.lock
pnpm happyview:types   # hpy writes its types, then a strict tsrs over the scripts
pnpm happyview:test    # the .test.ts files, in HappyView's own runtime
```

All three need hpy. CI runs them in the `happyview` job of `web-ci.yml`, and `happyview-deploy.yml` sends the project to HappyView on a push to main that changes it. [The directory](docs/directory.md) covers what each script keeps, the queries, and how they deploy.

## Screenshots

Each story is compared with its saved screenshots, one per width, in `__screenshots__/` beside it. They're drawn in a Chromium from Playwright's Docker image, so the pixels match on every x64 machine and in CI. Without Docker, or on a machine that isn't x64 such as an Apple silicon Mac, the stories' other tests still run in the machine's own Chromium and nothing is compared. There CI's run is the screenshot check.

After a change that's meant to look different, save them again one of two ways:

```bash
pnpm test:storybook --update   # with Docker on an x64 machine. Run it twice: the second pass redraws any the first caught mid-paint

gh workflow run web-screenshots.yml --ref <branch>   # or draw them in CI,
pnpm screenshots:pull <run id>                       # then put them in place and commit them (--no-commit to leave them)
```

The diff shows what moved. A pull request's Artifacts tab also shows the changed stories side by side. [Design system](docs/design-system.md#screenshots) has the rest: story widths, what makes a story fail, and the `no-screenshot` tag.

## Configuration

[`.env.example`](.env.example) lists every setting, and `pnpm dev` writes a working `.env.local`. A deployment has to set `ROOT_IDENTIFIER`, `ROOT_PASSWORD` and `HAPPYVIEW_URL`, and wants `PUBLIC_URL` and `ADMIN_DIDS`. [Configuration](docs/deploying.md#configuration) explains the ones that need explaining.

## Deploying

Production is one Railway service, `localnetwork`, built from [`Dockerfile`](Dockerfile). Railway deploys the `production` branch, which CI fast-forwards to `main` once its checks pass. [`.railway/README.md`](../../.railway/README.md) covers the Railway project.

- Run exactly one instance. SQLite and the background jobs live in one process, and the database is on the `/data` volume.
- Publish the lexicons before every deploy that changes them, the permission set above all. PDSes resolve it at sign-in, so if the app goes first, people sign in without the new permissions.
  ```bash
  ROOT_IDENTIFIER=localnetwork.computer ROOT_PASSWORD=… CLOUDFLARE_API_TOKEN=… pnpm lexicons:publish
  ```
- The HappyView scripts deploy on their own, from `happyview-deploy.yml`.
- `/healthz` reports the database, the root account, HappyView and the backups. It answers 200 either way.

To build and try the image yourself, from the repo root:

```bash
docker build -f apps/web/Dockerfile -t localnetwork .
pnpm -C apps/web test:docker   # runs that image against the local network and fetches a few pages, as CI does
```

[Configuration and deploying](docs/deploying.md) has the full steps: the root account, DNS, HappyView's keys and script variables, logs, and the one-time project move.

### Backups

With the `BACKUP_S3_*` variables and `BACKUP_ENCRYPTION_KEY` set, the app encrypts a backup of the database and uploads it to a bucket once a UTC day, and keeps 7 daily and 8 weekly backups. `pnpm db:backup` takes one now, `pnpm db:backups` lists them, and `pnpm db:restore <key> [path]` restores one. To restore production, run the script in the running container, then restart it:

```bash
railway ssh --service localnetwork -- node scripts/db-backup.ts list
railway ssh --service localnetwork -- node scripts/db-backup.ts restore latest   # or a key from the list
railway service restart --service localnetwork --yes
```

A restore also needs the encryption key the backup was made with. In production that's the `BACKUP_ENCRYPTION_KEY` variable on Railway, and its only other copy is in the maintainers' 1Password. The bucket never holds it. Without the encryption key no backup can be decrypted, so losing it loses every backup. To restore on another machine, put the same key in `.env.local` before `pnpm db:restore`.

[Backups](docs/deploying.md#backups) says what a restore keeps and what to turn back on after one.

### Tools' pages and hosts

Each tool in `apps/` has an entry in `src/lib/tools/` and a page at `/tools/<id>`, with its README and `docs/*.md` as its guides. A tool with a host of its own, like `locallibrary.localnetwork.computer`, names it in its entry, and this app answers that host with the tool's OAuth client document. [Tools' pages, hosts and the token exchange](docs/tools.md) covers both, and the token exchange locallibrary's plugins sign in through.

## How data is stored

Public records (profiles, sets, shows, follows, press kits, listings) are ordinary atproto records in each account's repo or the root account's. The app reads them only through HappyView, with a few listed exceptions, and writes them to the PDS. Everything else is in spaces, where each space's read policy decides who can read it. The app keeps a SQLite index of space data, which it can rebuild from the network, next to what exists only on the server: sessions, notifications and caches.

- [How data is stored](docs/data.md): every record, where it's kept and who reads it, the audit log, mix tracklists, and sync
- [The directory](docs/directory.md): HappyView, its scripts and queries, and the reads that don't go through it
- [Security notes](docs/security.md): OAuth scopes, sessions, the guarded fetch, uploads and rate limits
- [Design system](docs/design-system.md): tokens, stories, screenshots, Light mode and page transitions
- [Edit mode](docs/edit-mode.md): how pages are edited in place
- [Translation](docs/translation.md): the message catalogs and the pseudo-locale
- The decisions behind these are in [`docs/adr/`](../../docs/adr/), and the words in [GLOSSARY.md](../../GLOSSARY.md)

## Features

Each feature has a file in [`docs/features/`](docs/features/), in a folder for each part of the site:

- [Signing in](docs/features/signing-in/)
- [Dashboard](docs/features/dashboard/)
- [Promoters](docs/features/promoters/)
- [DJs](docs/features/djs/)
- [Fans](docs/features/fans/)
- [Artists and charts](docs/features/artists-and-charts/)
- [Tools](docs/features/tools/)
- [Bug reports](docs/features/bug-reports/)
- [Flags](docs/features/flags/)
- [Staff](docs/features/staff/)

## Project layout

```
happyview/                      The HappyView project: record and query scripts beside their lexicons, and the dashboard's record scripts
messages/                       The message catalogs: en.json, and en-XA.json generated from it
project.inlang/                 The inlang project Paraglide compiles the catalogs from
scripts/                        The dev network, lexicon publishing, seed data, backups, and the other package scripts
scripts/lib/                    Their shared code: the local HappyView container and the Jetstream stand-in
src/lib/                        Shared code: matching, the genre taxonomy, geo, formatting, components
src/lib/ui/                     The design system's stories and tests (its theme and components are packages/ui)
src/lib/components/edit/        Edit mode
src/lib/tools/                  One entry per tool, with its guides bundled from apps/<tool>/
src/lib/tui/                    locallibrary's terminal widgets as stories
src/lib/og/cards/               The link-preview pictures, one Svelte component each, with a story and a test
src/lib/server/atproto/         Identity, OAuth, the root session, repo clients, space credentials, service auth
src/lib/server/audit/           The hash-chained audit log
src/lib/server/backup/          Daily database backups to a bucket, and restoring them
src/lib/server/flags/           The flag catalog, the rule that decides a flag, and the method locallibrary asks
src/lib/server/happyview/       The HappyView client, what it serves, and the re-reads
src/lib/server/meta.ts          What each public page tells link previews and search engines (meta-records.ts and structured-data.ts add its at-tags and JSON-LD)
src/lib/server/og/              Draws the link-preview pictures as PNGs, and the looping clips for mixes and list pages; `pnpm og:gallery <out>` draws every story card through it, and a pull request's changed ones show on its Artifacts tab as "Link previews"
src/lib/server/services/        Performers, requests, staff, bookings, the planner, press kits
src/lib/server/sync/            The space syncer and record projections
src/lib/server/token-exchange/  The token exchange for locallibrary's plugins
src/lib/server/tools/           The tools' own hosts, and their guides rendered to HTML
src/routes/                     Pages, form actions and endpoints
tests/integration/              Flows against an in-process spaces PDS and a HappyView container
tests/e2e/                      Playwright
.storybook/                     Storybook's config
```

A few files are meant to be edited by hand: `src/lib/headline.json` holds the homepage headline's words, `src/lib/hosts.json` the hosts "Make an account" offers, and each file in `src/lib/onboarding/steps/` is one step of the Overview checklist.

The small components and modules several pages use go out as one shared file that every page loads (`SHARED` in [`vite.config.ts`](vite.config.ts)). A module in `src/lib` that only some pages load ends in `.page-only` before its extension (`FollowButton.page-only.svelte`, `bookings.page-only.ts`) and stays out of it, as do `src/lib/components/tools/` and `src/lib/components/edit/`.

## Known limitations

- Oxfmt doesn't format `.svelte` files yet. It formats everything else.
- The spaces alpha has no relay, so sync load falls on PDSes. Notifications and incremental sync keep it down.
- The app doesn't follow account events itself. It asks an account's PDS whether it's active and keeps the answer for half an hour, so a deactivated account leaves Find DJs, the charts and listings, and comes back, up to half an hour late. A taken-down or suspended account's records come back only if this server saw it go and come back, since HappyView drops them and the app has them re-read only then.
- The directory scripts' SQL is written for Postgres, so the records it reads must live on Postgres. The hosted instance's own database is SQLite, but the records and our SQL run on the shared Network store's Postgres.
- HappyView handles public records only. Spaces stay on PDSes, and HappyView's own spaces stay off on the hosted instance ([ADR 0021](../../docs/adr/0021-happyview-handles-public-records-only.md)).
- HappyView drops a Jetstream cursor older than 72 hours. The boot backfill recovers the root's new and changed records after a longer outage, but not deletions, and recovers nothing on the hosted instance, which refuses it and leaves recovery to its crawl.

## Diagrams

These cover what the app does, as drawn from the code. Each names its sources.

- [Overview](docs/diagrams/overview.md): where writes go and reads come from, the architecture, deployment, outside services, and where state lives
- [Requests and routes](docs/diagrams/requests-and-routes.md): the request path, errors, rate limits, and every route family
- [Sign-in and roles](docs/diagrams/accounts.md): OAuth, scopes, sessions, token exchange, roles and capabilities
- [Spaces](docs/diagrams/spaces.md): credentials, sync, notifications, projections and member lists
- [Jobs and the directory](docs/diagrams/jobs-and-directory.md): startup, scheduled jobs and HappyView
- [Profiles, requests and bookings](docs/diagrams/profiles-and-bookings.md): listings, moderation, search, the planner and booking threads
- [Press kits](docs/diagrams/press-kits.md): drafts, grants, views, moves and deletes
- [Shows and the inbox](docs/diagrams/shows-and-inbox.md): shows, follows, inbox delivery and channels
- [Mixes, sets and charts](docs/diagrams/mixes-and-sets.md): tracklists, sets, recordings, stats and artist pages
- [Staff and upkeep](docs/diagrams/staff-and-upkeep.md): bug reports, the audit log, staff actions, listings and backups
- [Feature flags](docs/diagrams/flags.md): deciding a flag, page requests, getFlags, the staff console and the flag tables
