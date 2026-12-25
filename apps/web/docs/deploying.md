# Configuration and deploying

The settings the app reads, how production is set up, and how to deploy, back up and restore. The [README](../README.md#deploying) has the short version.

Production is one Railway service, `localnetwork`, built from [`Dockerfile`](../Dockerfile) on the `production` branch. CI fast-forwards that branch to `main` once its checks pass. [`.railway/README.md`](../../../.railway/README.md) covers the Railway project and the branch, and [Deployment](diagrams/overview.md#deployment) draws it.

## Configuration

[`.env.example`](../.env.example) describes every setting. A deployment has to set `ROOT_IDENTIFIER`, `ROOT_PASSWORD` and `HAPPYVIEW_URL`. What the comments there don't say:

- `PUBLIC_URL` also decides where space hosts send update notices. A loopback URL uses an atproto loopback OAuth client.
- With `OAUTH_PRIVATE_KEY` the site signs its token requests and publishes the public half at `/oauth/jwks.json`. Without it the site is a public client and warns at boot in production. Adding or changing the key sends everyone back through sign-in.
- If HappyView is down the app still starts, and pages that need the directory say it's offline.
- Without `HAPPYVIEW_API_KEY` nothing is [re-read](directory.md#re-reads), the set picker lists only sets HappyView already has, and `requestIndex` answers `indexed: false`. The hosted instance refuses re-reads, so the same holds there even with the key.
- The HappyView client key and secret go out with each directory query as `X-Client-Key` and `X-Client-Secret`.
- Three settings only reach accounts a flag is on for: `USERINPUT_SPACE` (`userinputReports`), email (`inboxEmail`) and DMs (`inboxDm`). In production without `RESEND_API_KEY`, the settings page says email is off. See [Bug reports](features/bug-reports/) for the first.
- `ACTOR_SEARCH` defaults to [tern](https://tangled.org/jola.dev/tern). Any service that answers `app.bsky.actor.searchActorsTypeahead` works.
- `LOCALLIBRARY_HOST` is [locallibrary's own host](tools.md#tools-pages-and-hosts), and the `GOOGLE_`, `MIXCLOUD_` and `SOUNDCLOUD_` pairs feed the [token exchange](tools.md#token-exchange).

## Deploying

A first deployment takes six steps. After that, a merge to `main` deploys the app, and only step 2 comes up again, when a lexicon changes.

### 1. Create the root account

Create it on a PDS that runs the spaces alpha, such as `ghcr.io/bluesky-social/atproto:pds-spaces-alpha`. The app signs in at whichever PDS the root's DID document names. If the account moves to another PDS, set `ROOT_PASSWORD` to its password there before the next deploy, or the deploy fails its health check.

### 2. Publish the lexicons

```bash
ROOT_IDENTIFIER=localnetwork.computer ROOT_PASSWORD=… CLOUDFLARE_API_TOKEN=… pnpm lexicons:publish
```

This publishes everything in the repo's [`lexicons/computer/`](../../../lexicons/), every tool's included, and checks their `_lexicon` TXT records in the `localnetwork.computer` zone. There's one record per sub-namespace: `_lexicon.localnetwork.computer`, `_lexicon.space.localnetwork.computer`, and so on. The variables can also live in `.env`.

- With `CLOUDFLARE_API_TOKEN` (Zone > DNS > Edit, on that zone only), the script creates or fixes the records and prints what it changed. It touches only `did=` TXT values at `_lexicon` names and is safe to rerun.
- Without the token, it prints the missing records for you to add by hand and exits non-zero until DNS serves them all.

Publish before every deploy that changes a lexicon, and the permission set (`computer.localnetwork.permissions`) above all. PDSes resolve the permission set and the space type declarations when they authorize an OAuth request and again on every token refresh, so sign-in fails with `invalid_scope` until they resolve. A PDS also grants a sign-in the set it last resolved. If the app deploys first, people sign in without the new permissions, and the app has to ask them to sign in again when a follow or announcement needs one.

locallibrary writes `computer.localnetwork.locallibrary.*`, which is its own, and `computer.localnetwork.dj.*`, which Local Network's tools share. Keep this app's lexicons out of `locallibrary.*`, and reuse the `dj.*` defs for tracks and sets.

### 3. Set up HappyView

The directory is the hosted HappyView at `https://happyview.localnetwork.computer`. That's its `PUBLIC_URL`, so it's the app's `HAPPYVIEW_URL`. Create an API key in its dashboard with the permissions listed for `HAPPYVIEW_API_KEY` under [Configuration](#configuration).

CI deploys the scripts and lexicons ([Deploying the scripts](directory.md#deploying-the-scripts)) with a second key, `HPY_HV_API_KEY` in the `happyview` GitHub environment. It needs exactly these permissions:

- `project:deploy`, to read the deployed project and replace it.
- `plugins:read` and `plugins:create`, to list the installed plugins and install the ones `happyview/happyview.lock` pins.
- `scripts:read` and `scripts:manage`, to upload the dashboard's record scripts and read back what HappyView serves.
- `lexicons:read`, to check our lexicons' publishing.

After setting or rotating that key, deploy from main. A run from any other branch skips the deploy, and only main can use the environment.

```bash
gh workflow run happyview-deploy.yml -R cutenode/localnetwork --ref main
```

Set the script variables `ROOT_DID` and `USERINPUT_SPACE` once. Put both in `happyview/.env` (git-ignored) or pass `--env-file`, and sign in as an account with `script-variables:read` and `script-variables:create`. Variables set under System > ENV Variables in the dashboard don't reach the project's scripts.

```bash
hpy happyview login --url https://happyview.localnetwork.computer
hpy happyview env push -C happyview --dry-run   # lists each key as new or replacing one
hpy happyview env push -C happyview
```

HappyView needs `USERINPUT_SPACE` even though the app runs without it. While it's unset the bug report space's record script keeps no space, and every report falls back to GitHub's form.

#### Running the deploy by hand

`pnpm happyview:deploy` and `pnpm happyview:prune` need no key when you run them yourself. Without `HPY_HV_API_KEY` they sign you in through your browser as an admin, and HappyView checks that account's dashboard permissions. The session stays in memory and is revoked when the run ends. The `hpy` steps use the session `hpy happyview login` saved, so sign in there once first.

```bash
hpy happyview login --url https://happyview.localnetwork.computer
HPY_HV_URL=https://happyview.localnetwork.computer pnpm happyview:prune --handle <handle> --dry-run
```

The scripts use HappyView's built-in hpy client, so no client needs registering in the dashboard. To use your own, set `HPY_HV_CLIENT_KEY` and `HPY_HV_OAUTH_CLIENT_ID`, the same overrides `hpy happyview login` reads.

#### Moving to another instance

Before pointing `HAPPYVIEW_URL` at a different instance, compare the two. This syncs the new one the way the app would and lists every directory query they answer differently. `--compare-only` skips the sync and needs no key.

```bash
ROOT_IDENTIFIER=localnetwork.computer HAPPYVIEW_API_KEY=<new key> pnpm happyview:parity <current url> <new url>
```

### 4. Run the container

Production runs on Railway, which builds the image itself. The [README](../README.md#deploying) has the `docker build` line and `pnpm -C apps/web test:docker`, which tries an image the way CI does. To run one anywhere else, give it a persistent volume at `/data`:

```bash
docker run -p 3000:3000 -v localnetwork-data:/data --env-file .env localnetwork
```

### 5. Run exactly one instance

The app uses SQLite and runs its background jobs in process, so there can only be one. Give it a bucket for [backups](#backups) of `/data`, which holds OAuth sessions, the audit outbox, and records that exist nowhere else ([Where state lives](diagrams/overview.md#where-state-lives)).

### 6. Point locallibrary's host at it

Add a DNS record for `locallibrary.localnetwork.computer` and the custom domain on your host, both aimed at the same deployment. It serves [locallibrary's client document](tools.md#tools-pages-and-hosts).

### Health

`/healthz` reports the database, the root account, HappyView and backups. `backup` is `stale` with no backup in two days and `off` without a bucket. The status is 200 whatever it reports, because the app is up.

## Moving projects

Before launch, projects became performers. `scripts/move-projects.ts` moves what's left of them in production, and its header comment says what it moves and what it only lists. Each solo project's DJ gets a performer space of their own, and root writes a public `computer.localnetwork.performer.formerly` record that `/projects/<slug>` redirects through (308) to the DJ's profile. A project it can't give to a DJ, like a group project, is skipped and kept, with a warning.

It runs once, right after the release that removes projects has deployed and HappyView has its scripts. The order matters: production's HappyView never re-reads a record that arrived before its script did, so a redirect written early would stay out of the directory.

The script runs from your Mac against a copy of production's database, so the image doesn't ship it. `railway run` gives it production's root account, HappyView and backup bucket. It prints what it would do unless `--apply` is given, and a second run writes nothing.

Before the deploy, back up production, restore the backup to a copy and do a dry run. Every project should get a DJ.

```bash
railway ssh --service localnetwork -- node scripts/db-backup.ts backup
railway run --service localnetwork -- pnpm -C apps/web db:restore latest data/production.db
railway run --service localnetwork -- env DATABASE_PATH=data/production.db pnpm -C apps/web projects:move --mixes ~/localnetwork-moved-mixes.json
rm apps/web/data/production.db*
```

Right after the deploy, once HappyView has its scripts, run the same four lines with `--apply` added to the third. Start from a fresh backup so the copy has every space record the site synced. From the deploy until this run, old project links are a 404 and press kits that named a project don't show.

Things to know:

- Delete the copy after every run. It holds production's sessions and private records.
- Keep the mixes file until LOC-755 reads it. It's the only copy of the moved projects, and it holds the bytes of every blob a project names, since the PDS drops those with the project.
- `MOVE_SESSIONS=handle:account-password,…` adds sessions. For those accounts the script also rewrites their own profile, follows, shows, planner and booking threads. An app password can't open spaces, so with one the account's planner and threads are listed instead.
- Without a DJ's session, `--apply` writes nothing for them while their profile, as the directory has it, lacks one of the project's fields or is older than the project.

## Logs

The app logs through [evlog](https://www.evlog.dev), one line per request or background job ([ADR 0007](../../../docs/adr/0007-one-log-line-per-request-or-job.md)). In production that's JSON on stdout. What happened along the way is in a line's `notes`, and its first error in `error`. `LOG_LEVEL` sets the lowest level written.

```bash
railway logs --service localnetwork --filter "@level:warn"
railway logs --service localnetwork --filter "space sync failed"
```

## Backups

With `BACKUP_S3_BUCKET` and the other `BACKUP_S3_*` variables set ([`.env.example`](../.env.example)), the app backs the database up once a UTC day, on its hourly check after midnight. It also checks at startup, so a deploy doesn't skip a day.

A backup copies the database with SQLite's online backup, which stays consistent while the app writes. The app checks the copy's integrity, gzips it, encrypts it with AES-256-GCM and uploads it as `localnetwork-db/<time>.sqlite.gz.enc`. Then it deletes backups it no longer keeps, and any unencrypted `.sqlite.gz` ones from before backups were encrypted. It keeps the newest of each of the last `BACKUP_KEEP_DAILY` days (7) and `BACKUP_KEEP_WEEKLY` weeks (8), and never touches other files in the bucket.

`BACKUP_ENCRYPTION_KEY` is 32 random bytes in base64 (`openssl rand -base64 32`), set on Railway and kept in 1Password. Without it each backup fails and uploads nothing. A new key can't read the backups taken with the old one, so keep the old one until they've aged out (8 weeks).

A failed backup is logged and tried again an hour later. The System page shows the last backup's time and the last failure's reason. In production the bucket is `localnetwork-backups`, which [`.railway/railway.ts`](../../../.railway/railway.ts) defines and passes to the service.

`pnpm db:backup` takes one now and `pnpm db:backups` lists them. Both read the same variables, from `.env.local` and `.env` too.

### Restoring

The [README](../README.md#backups) has the three commands: list, restore, restart. Restart because the app keeps some state in memory.

A restore downloads the backup, decrypts it with `BACKUP_ENCRYPTION_KEY` (a wrong key fails before anything is written), checks its integrity, and keeps the database it replaces as `localnetwork.db.before-restore` beside it. It writes the backup in with the same online backup, so it's safe while the app has the database open.

Flags come back as the backup had them, and stay that way until the first sync reads the staff space again. The member rounds at boot run before that sync. So `pauseReconcilers` holds through a restore only if it was on when the backup was taken. If you need it, turn it on again from its page once the app is up.

`pnpm db:restore <key> data/copy.db` restores to another path, to look at a backup locally.
