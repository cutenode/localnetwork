# Configuration and deploying

Every setting the app reads, how production is set up, and how to run a deploy, a backup or a restore. The [README](../README.md#deploying) has the short version.

Production is one Railway service, `localnetwork`, built from [`Dockerfile`](../Dockerfile) on the `production` branch, which CI fast-forwards to `main` once its checks pass. [`.railway/README.md`](../../../.railway/README.md) covers the Railway project and that branch, and [Deployment](diagrams/overview.md#deployment) draws it.

## Configuration

See [`.env.example`](../.env.example) for every option. The essentials:

- `PUBLIC_URL`: the app's origin. OAuth client metadata (`/oauth-client-metadata.json`) and the app's `did:web` (`/.well-known/did.json`) are derived from it, and space hosts send update notifications to it. Loopback URLs use an atproto loopback OAuth client.
- `OAUTH_PRIVATE_KEY`: the OAuth client's signing key, a private ES256 JWK with a `kid`, as JSON. With it the site signs in as a confidential client: it signs its token requests with the key and publishes the public half at `/oauth/jwks.json`, and PDSes keep its sessions past the two weeks they give a public client. Optional, and ignored on a loopback `PUBLIC_URL`; without it the site signs in as a public client and warns at boot in production. Changing it, or adding it, sends everyone back through sign-in.
- `ROOT_IDENTIFIER` / `ROOT_PASSWORD`: the Local Network root account. Use a dedicated account and its account password. Space methods refuse app passwords ("Bad token scope").
- `ADMIN_DIDS`: accounts that are always admins. Everyone else is managed in-app.
- `HAPPYVIEW_URL`: the HappyView instance that serves the directory. Use its public URL: HappyView only answers the host its own `PUBLIC_URL` names. If HappyView is down, the app still starts, and pages that need the directory say it's offline.
- `HAPPYVIEW_API_KEY`: a HappyView API key with `scripts:read`, `backfill:create`, `backfill:read`, `stats:read`, `dead-letters:read`, and `metrics:read`. Optional; without it, and on the hosted instance with it, nothing is re-read for new record scripts, the set picker only lists sets HappyView already has, and `requestIndex` answers `indexed: false`.
- `HAPPYVIEW_CLIENT_KEY` and `HAPPYVIEW_CLIENT_SECRET`: a HappyView API client's key and secret, sent with each directory query (`X-Client-Key`, `X-Client-Secret`) so it counts as that client's. Optional, set together; needed once the instance refuses anonymous XRPC calls.
- `LOCALLIBRARY_HOST`: [locallibrary's own host](tools.md#tools-pages-and-hosts) (default `locallibrary.localnetwork.computer`).
- `USERINPUT_SPACE`: Local Network's space on [userinput.app](https://userinput.app), as `at://<did>/app.userinput.space/<rkey>`. See [Bug reports](features/bug-reports/). Optional; without it, "Report a bug" opens GitHub's issue form. With it, reports go there only for accounts `userinputReports` is on for.
- `RESEND_API_KEY` (and optionally `EMAIL_FROM`, `EMAIL_PROVIDER`): sends inbox email through [Resend](https://resend.com) for people who turn it on and `inboxEmail` is on for. Optional; in production without it, email is off and the settings page says so. Outside production, email goes to the log.
- `DM_PROVIDER` (and optionally `CHAT_SERVICE_DID`): `bluesky` sends inbox DMs from the root account through Bluesky chat, to accounts `inboxDm` is on for. Off in production until set; first check that Bluesky's relay and AppView know the root account and that it can call `chat.bsky.convo.getConvoAvailability`. Outside production, DMs go to the log.
- `ACTOR_SEARCH`: the service every account field's suggestions come from, [tern](https://tangled.org/jola.dev/tern) at `https://typeahead.cove.town` by default, any other service that answers `app.bsky.actor.searchActorsTypeahead`, or `none`.
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, `MIXCLOUD_CLIENT_ID` / `MIXCLOUD_CLIENT_SECRET`, `SOUNDCLOUD_CLIENT_ID` / `SOUNDCLOUD_CLIENT_SECRET`: Local Network's clients at the services locallibrary plugins sign in to through the [token exchange](tools.md#token-exchange). Optional; a service without both answers that it isn't set up yet.

## Deploying

1. Create the root account on a PDS that runs the spaces alpha (e.g. `ghcr.io/bluesky-social/atproto:pds-spaces-alpha`). The app signs in at whichever PDS the root's DID document names, so when the account moves to another PDS, set `ROOT_PASSWORD` to its password there before the next deploy, or the deploy fails its health check.
2. Publish the lexicons (`pnpm lexicons:publish` publishes every tool's, all of the repo's `lexicons/computer/`) and their `_lexicon` TXT records in the `localnetwork.computer` zone. With `CLOUDFLARE_API_TOKEN` (Zone > DNS > Edit on that zone only) the script creates or fixes those records through the Cloudflare API and prints what it changed; it's safe to rerun, and it only touches `did=` TXT values at `_lexicon` names. Without the token it prints the missing ones for you to add by hand and exits non-zero until DNS serves them all. The variables can also live in `.env`. The lexicons are `computer.localnetwork.*` (`src/lib/nsid.ts` and the repo's [`lexicons/`](../../../lexicons/)), so there's one record per sub-namespace (`_lexicon.localnetwork.computer`, `_lexicon.space.localnetwork.computer`, and so on). PDSes resolve the app's permission set (`computer.localnetwork.permissions`) and the space type declarations while authorizing OAuth requests and again on every token refresh, so sign-in fails with `invalid_scope` until they resolve. Publish before every deploy that changes them, the permission set above all: a PDS grants a sign-in the set it last resolved, so if the app goes first, people sign in without the new permissions (the app asks them to sign in again when a follow or announcement needs one). locallibrary writes `computer.localnetwork.locallibrary.*` (its own) and `computer.localnetwork.dj.*` (DJ profiles and sets, shared by Local Network's tools); keep this app's lexicons out of `locallibrary.*`, and reuse the `dj.*` defs rather than redefining tracks or sets.
   ```bash
   ROOT_IDENTIFIER=localnetwork.computer ROOT_PASSWORD=… CLOUDFLARE_API_TOKEN=… pnpm lexicons:publish
   ```
3. The directory is Local Network's hosted HappyView at `https://happyview.localnetwork.computer`, which is its `PUBLIC_URL` and so `HAPPYVIEW_URL`. Create an API key in its dashboard with the permissions [Configuration](#configuration) lists for `HAPPYVIEW_API_KEY`: the app starts its re-reads on boot (see [Directory](directory.md)). CI deploys its scripts and lexicons with another key, `HPY_HV_API_KEY` in the `happyview` GitHub environment, with exactly these permissions:
   - `project:deploy`: `hpy happyview deploy` reads the deployed project and replaces it.
   - `plugins:read` and `plugins:create`: the deploy lists the installed plugins, then installs or moves the ones `happyview/happyview.lock` pins.
   - `scripts:read` and `scripts:manage`: `pnpm happyview:deploy` uploads the dashboard's record scripts, then reads what HappyView serves.
   - `lexicons:read`: it checks our lexicons' publishing.

   After setting or rotating that key, deploy from main with `gh workflow run happyview-deploy.yml -R cutenode/localnetwork --ref main`: a run from any other branch skips the deploy, and only main can use the environment.

   Run by hand, `pnpm happyview:deploy` and `pnpm happyview:prune` take no key. Without `HPY_HV_API_KEY` they sign in through your browser as an admin, and HappyView checks that account's dashboard permissions. They use HappyView's built-in hpy client with a redirect to a server on 127.0.0.1 that runs only until you sign in. The session stays in memory and is revoked when the run ends. The `hpy` steps use the session `hpy happyview login` saved, so sign in there once first. No client needs registering in the dashboard. To use one of your own instead, set `HPY_HV_CLIENT_KEY` and `HPY_HV_OAUTH_CLIENT_ID`, the same overrides `hpy happyview login` reads.

   ```bash
   hpy happyview login --url https://happyview.localnetwork.computer
   HPY_HV_URL=https://happyview.localnetwork.computer pnpm happyview:prune --handle <handle> --dry-run
   ```

   Set the script variables `ROOT_DID` and `USERINPUT_SPACE` once, with `hpy happyview env push`. Variables set under System > ENV Variables in the dashboard don't reach the project's scripts. Put both in `happyview/.env` (gitignored), or pass `--env-file`, then sign in as an account with `script-variables:read` and `script-variables:create`:

   ```bash
   hpy happyview login --url https://happyview.localnetwork.computer
   hpy happyview env push -C happyview --dry-run   # lists each key as new or replacing one
   hpy happyview env push -C happyview
   ```

   HappyView needs `USERINPUT_SPACE` even though the app runs without it: the bug report space's record script keeps no space while it's unset, so every report falls back to GitHub's form.

   If the instance refuses anonymous XRPC calls, it needs an API client for `HAPPYVIEW_CLIENT_KEY` and `HAPPYVIEW_CLIENT_SECRET`. Before pointing `HAPPYVIEW_URL` at another instance, `ROOT_IDENTIFIER=localnetwork.computer HAPPYVIEW_API_KEY=<new key> pnpm happyview:parity <current url> <new url>` syncs the new one the way the app would and lists every directory query the two answer differently (`--compare-only` skips the sync and needs no key).

4. Run the container at `https://localnetwork.computer` (`PUBLIC_URL`) with a persistent volume for `/data`. Build it from the repo root, which holds the workspace and lockfile, with `apps/web/Dockerfile`:
   ```bash
   docker build -f apps/web/Dockerfile -t localnetwork .
   ```
   ```bash
   docker run -p 3000:3000 -v localnetwork-data:/data --env-file .env localnetwork
   ```
   To try an image first, `pnpm -C apps/web test:docker` runs the one tagged `localnetwork` against the local network with an empty volume and fetches a few pages, as CI does.
5. Run exactly one instance (SQLite and in-process background jobs). Give it a bucket for [backups](#backups) of `/data`: it holds OAuth sessions, the audit outbox, and records that exist nowhere else ([Where state lives](diagrams/overview.md#where-state-lives)).
6. Point `locallibrary.localnetwork.computer` at the same deployment (a DNS record, plus the custom domain on your host) for [its client document](tools.md#tools-pages-and-hosts).

`/healthz` reports database, root-account, HappyView, and backup status (`backup` is `stale` with no backup in two days, `off` without a bucket). It answers 200 either way.

## Moving projects

Before launch, projects became performers. `scripts/move-projects.ts` moves what's left of them in production, once, right after the release that removes projects deploys and HappyView has its scripts (production's HappyView never reads a record again that arrived before its script did, so a redirect written earlier would stay out of the directory): each solo project's DJ gets a performer space of their own under a fresh key (or the one they have), naming the project in its `formerly`, with the project's other managers as their managers.

A project it can't turn into a DJ's (a group project, or one whose DJ isn't known) is skipped and kept, with a warning.

The root writes a public `computer.localnetwork.performer.formerly` record keyed by the old address, which `/projects/<slug>` redirects through (308) to the DJ's profile. Then:

- Press kits, shows, follows, planner saves and booking threads that named the project are rewritten where the run can write them, and listed where it can't.
- Press kit requests and drafts are copied into the spaces keyed by the performer, drafts with their photos, and what the root can't write as it is is listed.
- Booking details and fee amounts go to the performer's booking details space and the project's fields, its name included, onto the DJ's profile when the run holds their session (each one their profile holds differently is listed).
- An active solo project's DJ is listed in Find DJs if they aren't yet.
- DJs' profiles that still show what their fees cost are listed, and with a DJ's session the amounts move to their booking details, leaving the tiers.
- Open project requests are turned down with a note.
- The mixes are saved to a JSON file for LOC-755, with the whole project.
- The project record goes last.

Without the DJ's session it compares with their profile as the directory has it, and `--apply` writes nothing while that lacks one of the project's fields or is older than the project.

It prints what it would do unless `--apply` is given, with what it looked through (only the planners of accounts it has sessions for), and a second run writes nothing.

It runs from your Mac, against a copy of production's database restored from a backup, so the image doesn't ship it. `railway run` gives it production's root account, HappyView and backup bucket. Before the deploy, back up production, restore the backup to a copy and do a dry run, which should give every project a DJ. Then delete the copy:

```bash
railway ssh --service localnetwork -- node scripts/db-backup.ts backup
railway run --service localnetwork -- pnpm -C apps/web db:restore latest data/production.db
railway run --service localnetwork -- env DATABASE_PATH=data/production.db pnpm -C apps/web projects:move --mixes ~/localnetwork-moved-mixes.json
rm apps/web/data/production.db*
```

Right after the deploy, once HappyView has its scripts, run the same four lines with `--apply` added to the third, from a fresh backup so the copy has every space record the site synced. Delete the copy after the run too, since it holds production's sessions and private records. Keep the mixes file until LOC-755 reads it: it's the only copy of the moved projects.

`DATABASE_PATH` is the copy, opened read-only for the space records the site synced. `MOVE_SESSIONS=handle:account-password,…` adds sessions whose own profile, follows, shows, planner and booking threads it rewrites too. An app password's session can't open spaces, so with one that account's planner and threads are listed instead. The mixes file also keeps the bytes of every blob a project names, since the PDS drops them with it. From the deploy until the run, old project links are a 404 and the press kits that named the project don't show.

## Logs

The app logs through [evlog](https://www.evlog.dev), one line per request or background job ([ADR 0007](../../../docs/adr/0007-one-log-line-per-request-or-job.md)). In production that's JSON on stdout, so `railway logs --service localnetwork --filter "@level:warn"` finds warnings and `--filter "space sync failed"` finds a message. What happened along the way is in the line's `notes`, and its first error in `error`. `LOG_LEVEL` sets the lowest level written.

## Backups

With `BACKUP_S3_BUCKET` and the other `BACKUP_S3_*` variables set ([`.env.example`](../.env.example)), the app backs the database up once a UTC day, on its hourly check after midnight. It copies the database with SQLite's online backup, which stays consistent while the app writes, checks the copy's integrity, and uploads it gzipped as `localnetwork-db/<time>.sqlite.gz`. Then it deletes the backups it no longer keeps: it keeps the newest of each of the last `BACKUP_KEEP_DAILY` days (7) and `BACKUP_KEEP_WEEKLY` weeks (8), and never touches other files in the bucket.

It also checks when the app starts, so a deploy doesn't skip a day. A failed backup is logged and tried again an hour later, and the System page shows the last backup's time and the last failure's reason. In production the bucket is `localnetwork-backups`, which [`.railway/railway.ts`](../../../.railway/railway.ts) defines and passes to the service.

`pnpm db:backup` takes one now and `pnpm db:backups` lists them, reading the same variables (from `.env.local` and `.env` too). To restore production, run the script in the running container, then restart it, since the app keeps some state in memory:

```bash
railway ssh --service localnetwork -- node scripts/db-backup.ts list
railway ssh --service localnetwork -- node scripts/db-backup.ts restore latest   # or a key from the list
railway service restart --service localnetwork --yes
```

A restore downloads the backup, checks its integrity, keeps the database it replaces as `localnetwork.db.before-restore` beside it, and writes the backup in with the same online backup, so it's safe while the app has the database open.

Flags come back as the backup had them until the first sync reads the staff space again, and the member rounds at boot run before it. So `pauseReconcilers` holds through a restore only if it was on when the backup was taken; turn it on again from its page once the app is up. `pnpm db:restore <key> data/copy.db` restores to another path instead, to look at a backup locally.
