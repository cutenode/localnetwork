# The directory

The app doesn't serve public records itself. [HappyView](https://happyview.dev) 3 does: root's listings, DJs' stats, sets, shows and press kits, calendar events, follows, RSVPs, and the few records from other apps the site reads. Production uses Local Network's hosted instance at `https://happyview.localnetwork.computer`, and the host picks its upgrades.

Two things about the hosted instance shape the rest of this page:

- Its shared store reads fast only by account, so every query filters on `did`. Its SQL parser (sqlparser's generic dialect) also treats SQL it can't read as a write and refuses it. `WITH ... AS MATERIALIZED` is one case. A cast before `COLLATE` is another, so write `(?::text) COLLATE "C"`.
- It refuses to re-read a single account. See [Re-reads](#re-reads).

## The HappyView project

The scripts are a HappyView project in TypeScript, in [`happyview/`](../happyview/). Each sits beside its lexicon in `happyview/src/lexicons/<nsid path>/`, with tests in `<name>.test.ts`:

- A record script, `<name>.index.ts`, has HappyView follow Jetstream for that collection and decides what it keeps. Indexing another collection takes one new record script.
- A query script, `<name>.ts`, answers one `computer.localnetwork.directory.*` query ([`lexicons/computer/localnetwork/directory/`](../../../lexicons/computer/localnetwork/directory/)).

Each script default-exports `handle(input, ctx)` and imports HappyView's libraries: `happyview.db` for record reads, `happyview.sql` for SQL, `happyview.http` for PDS reads, and `internal.logging`. Shared code is in `happyview/src/lib/`.

Other apps' lexicons aren't in the project, so their record scripts are dashboard scripts. Each `happyview/dashboard/<nsid>.ts` is a thin wrapper over `happyview/src/lib/record-scripts/`.

`pnpm happyview:project` writes two git-ignored things, and `pnpm install` runs it too:

- Our lexicons, copied into `happyview/src/lexicons/`, without the queries and procedures the web app answers itself.
- `happyview/src/lib/taxonomy.ts`, the genre taxonomy and fee tiers from `src/lib/taxonomy/`, so the app's TypeScript stays their source.

`happyview/happyview.toml` pins the HappyView version and plugins (with `happyview.lock`), and turns indexing off for each of our record lexicons that no script reads. Other authorities' lexicons come from the network: [`lexicons/README.md`](../../../lexicons/README.md) says how they're pinned and installed. The deploy sends HappyView only ours and has it track the others it needs (`[network_lexicons]` in `happyview.toml`).

## Record scripts

Jetstream filters by collection and anyone can write a record, so each script decides what to keep. Paths are under `happyview/src/lexicons/computer/localnetwork/` unless they start with `dashboard/`.

Root's records only:

| Script                                                        | Keeps                                                                                                                 |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `listing.index.ts`                                            | Act, party and venue listings, when their name, people, managers and update time have the types the directory reads   |
| `listing/profile.index.ts`                                    | DJ listings, each keyed by the DID it names                                                                           |
| `performer/formerly.index.ts`, `performer/unclaimed.index.ts` | Where old project pages went, and lineup DJs with no profile yet. No query reads them. They're there for `getRecords` |
| `city.index.ts`                                               | City points, which `searchPerformers` and `matchPerformers` join to a profile's city                                  |
| `epk.index.ts`                                                | Press kits that name a performer: a DJ's profile or one of root's listings                                            |
| `dashboard/app.bsky.graph.verification.ts`                    | Verifications                                                                                                         |
| `dashboard/app.userinput.space.ts`                            | Only `USERINPUT_SPACE`, whose version each bug report pins                                                            |

Every account's records, since anyone can come to be listed:

| Script                                                                                    | Keeps                                                                                                                                   |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `profile.index.ts`                                                                        | The Local Network profile at `self`, as written, when each field the site reads has the right type and its places fit their lexicon     |
| `dj/profile.index.ts`, `locallibrary/settings.index.ts`, `locallibrary/keybinds.index.ts` | DJ stats, rekordbox settings and player keys at `self`, as written                                                                      |
| `dj/picks.index.ts`, `dj/playlist.index.ts`                                               | Picks at `self` and shared playlists, tracks as written                                                                                 |
| `dj/set.index.ts`                                                                         | Sets. See below                                                                                                                         |
| `dj/recording.index.ts`                                                                   | A set recording's audio blob, its length and `createdAt`. One without an audio blob isn't kept                                          |
| `dashboard/app.bsky.actor.profile.ts`                                                     | The Bluesky profile at `self`, as written                                                                                               |
| `dashboard/dev.keytrace.claim.ts`                                                         | Keytrace proofs, as written. Whoever claims an unclaimed DJ may have no profile here, and the app checks each proof's signature and CID |

Records that point at something HappyView already keeps:

| Script                                          | Keeps                                                                                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `show.index.ts`                                 | A DJ's shows of their own profile, whose `event` is the author's calendar event under the show's own record key. Only the performer, that strongRef and `createdAt` |
| `follow.index.ts`                               | Follows of profiles HappyView keeps and of root's party listings. An account following itself is left out                                                           |
| `dashboard/community.lexicon.calendar.event.ts` | Root's events (the public copies of party events) and events by an account with a Local Network profile, as written                                                 |
| `dashboard/community.lexicon.calendar.rsvp.ts`  | RSVPs to root's calendar events from any calendar app: the event and the answer                                                                                     |
| `dashboard/app.bsky.graph.follow.ts`            | The subject and date of follows by the people behind a performer whose press kit treats people they follow differently                                              |

The calendar event script checks the event's author, so it doesn't matter whether HappyView hears of a show or its event first. `listShows` and `getShows` join each show to its event by record key, and the show's strongRef says when the event has changed since.

### Sets

`dj/set.index.ts` stores what the site shows of a set, plus each named track's title, first eight artists, IDs and start, which the support queries count. Its header comment has the full list. A few rules are easy to trip over:

- A set whose date isn't `YYYY-MM-DD` isn't kept.
- The address, sources and `createdAt` are kept as written, because locallibrary reads its own sets back before replacing them. Set views leave out who it was played as, the sources and `createdAt`.
- An address the site couldn't show isn't kept: a field that isn't a string, or a country outside 2 to 10 bytes.
- MusicBrainz IDs are stored as bare lowercase UUIDs, whether the set writes `mbid:<uuid>` or the UUID. Placeholder credits (ID, Unknown Artist, Various Artists) aren't stored.

The queries read only sets by DJs root lists.

### Bluesky profiles and follows

The hosted instance backfills every account's Bluesky profile and keeps it current, so an account that's listed or verified later already has one. The site reads only display names and pronouns. Profile pages show the pronouns, and verification compares the names. The profile form can change both once the person allows `repo:app.bsky.actor.profile?action=update`, an optional scope asked for at their first edit.

These two collections are busy. On 2026-10-24 Bluesky carried about 42 follow events and 1.3 profile changes a second, and HappyView runs a script for each. The profile script only checks the record key. The follow script makes one read keyed by root, which finds nothing for nearly every follow. HappyView 3 writes an event log row per run only with verbose event logging on, so keep that off.

On the shared store a record script hides only records it has run over. An account's raw follows show in `listRecords` until then. The site reads follows only for a performer's people, for press kits that use them.

## Re-reads

Jetstream brings only records written after HappyView started keeping a collection. For older ones the app asks HappyView to re-read accounts from their PDS.

The hosted instance refuses every such request. Since [HappyView 3.0.0-beta.43](https://github.com/gamesgamesgamesgamesgames/happyview/releases/tag/v3.0.0-beta.43) it answers 400, "<collection> is backfilled as a whole, not per account", because its shared store crawls the network for each of our collections whole ([LOC-1129](https://linear.app/localnetwork/issue/LOC-1129)). So in production, records Jetstream didn't bring arrive only with that crawl. The app logs the refusal and treats it as nothing re-read: the directory sync still succeeds, and nothing waiting on a re-read counts it as done. A HappyView that crawls PDSes itself, like the one in Docker, does re-read.

When the app asks:

- Once per version of each record script, for root and the directory's DJs: their sets, recordings, stats, press kits, calendar events, profiles and Bluesky profiles. One job covers 500 accounts of one collection and is retried until all start. The version is kept in the app database.
- Once per script version: root's verifications, DJ listings and listings, the bug report space, the Bluesky follows of people behind performers whose press kits read follows, and every account's Local Network follows. Follows come last, since their scripts keep only follows of what HappyView already has.
- On boot: root's DJ listings and listings, and the app waits for them. Then every performer's shows in one batch.
- When the edit form's set picker opens: its accounts' sets, each account at most every ten minutes.
- When a profile is saved: that account's Bluesky profile.
- When a profile or the bug report space is needed and HappyView doesn't have it yet. The app waits for it.
- After publishing a listing, show, follow, RSVP or press kit, the app waits up to 5 seconds for HappyView to index it so the next page shows it. If it doesn't show up in time, the app asks for a re-read of that collection from that one account.

All of this needs `HAPPYVIEW_API_KEY`. The `pauseBackfills` flag stops every re-read without a deploy, except the boot re-read of root's DJ listings and listings, since the directory lists nothing without them.

### requestIndex

locallibrary reads its account's sets, recordings, stats, settings and keys back from HappyView before replacing them. So it first calls `computer.localnetwork.directory.requestIndex`, a procedure this app answers itself (`src/routes/xrpc/`) with inter-service auth from the account's PDS.

The app asks HappyView to re-read those five collections from the caller's repo only, at most every ten minutes per account and collection, and waits up to 5 seconds. `indexed` says whether it finished, so on the hosted instance it's always false. A call inside the ten minutes answers from the last re-read. With the `pauseRequestIndex` flag on, it answers `indexed: false` and re-reads nothing.

## Queries

Each query's lexicon in [`lexicons/computer/localnetwork/directory/`](../../../lexicons/computer/localnetwork/directory/) describes what it answers. How they're built:

- `getFollowStatus` and `getRsvpStatus` page through `happyview.db`. Anyone can follow or RSVP, so SQL keyed by account wouldn't help.
- `searchPerformers`, `matchPerformers` and `getStats` share `happyview/src/lib/performers.ts`, and search and match share their filters and ranking (`happyview/src/lib/search.ts`). Match results carry reason codes, which the app turns into text.
- `getRecords` and `listRecords` read a record as its script stored it. For calendar events, the bug report space and DJ stats, a record HappyView lacks is read from the account's own PDS (`happyview/src/lib/pds.ts`), without being stored or run through a record script, so those don't wait for a backfill. These reads go only to https on a named public host (`happyview/src/lib/fetchable.ts`).
- `listProofs` always asks the account's own PDS and fails when it doesn't answer, since a claim rests on its Keytrace proofs.
- `getCharts`, `getArtist` and `searchArtists` group every stored play by track and artist in SQL on each request, about a third of a second for 2,000 sets of 25 tracks on a laptop (measured on SQLite). No counts are stored. The app reuses an answer for a minute, and the pages may be cached as long.

### When HappyView is down

The app's `IndexedRepo` (`src/lib/server/happyview/indexed.ts`) wraps these queries. A HappyView that's down reads as nothing for pages that only list things. A read that a change or an access decision depends on fails: opening a press kit, counting a performer's press kits, syncing their spaces' members, a press kit's "people you follow" rule, editing a show, verifying, posting a bug report.

A press kit draft and a show edit save only over the version their form opened on. Publishing a press kit or re-issuing a verification swaps on the version HappyView serves. So nobody overwrites a change they haven't seen. They're asked to reload.

## Inactive accounts

HappyView follows Jetstream's account events. It removes the records of an account that's deleted, taken down or suspended, keeps a deactivated account's, and brings a taken-down account's records back only with a re-read. So the app asks each account's PDS itself ([ADR 0020](../../../docs/adr/0020-inactive-accounts-are-asked-of-their-pds.md)):

- It calls `com.atproto.sync.getRepoStatus` and keeps each answer in memory for half an hour (`src/lib/server/atproto/account-status.ts`).
- An account its PDS calls active is also looked up in the moderation labeler (`MODERATION_LABELER`, Bluesky's by default) with `com.atproto.label.queryLabels`, for its DID and its profile record. A `!takedown` or `!suspend` label in force reads as taken down or suspended (`withTakedowns` in `src/lib/server/atproto/account-status.ts`). A labeler that can't be asked leaves the account as last seen.
- It checks the people who perform here: listed DJs, DJs with a space of their own, and everyone in a performer's space. Checks run eight at a time in the background once the list is half an hour old, so pages never wait.
- An inactive answer is checked against a freshly fetched DID document, so an account that just moved PDS isn't taken for gone.
- A PDS that can't be asked leaves the account as last seen, or active.

`searchPerformers`, `matchPerformers`, `getStats`, `getCharts`, `getArtist`, `searchArtists`, `getSets` and `listShows` take an `inactive` list of up to 100 DIDs and leave out those accounts' sets, shows and listed profiles. The app sends the deactivated, taken-down and suspended ones.

After a restart, inactive accounts can show until the first check finishes, usually within seconds. When a taken-down or suspended account is active again, the app asks HappyView to re-read it.

## Checking the scripts

Pull requests run three scripts in the `happyview` job of `web-ci.yml`, with no key:

- `pnpm happyview:check` runs `hpy happyview check --locked`.
- `pnpm happyview:types` writes hpy's types, then runs a strict `tsrs -p happyview`.
- `pnpm happyview:test` runs the `.test.ts` files in HappyView's own QuickJS runtime.

`SCRIPT_INSTRUCTION_LIMIT=1000000 SCRIPT_WALL_CLOCK_SECONDS=10` gives the tests production's limits. CI runs them again at 750,000, so a script fails once its largest input takes over three quarters of the budget. The directory queries' SQL needs Postgres, so `tests/integration/script-budgets.test.ts` holds them to 750,000 in HappyView in Docker.

Locally these need hpy (`brew install happyproto/tap/hpy`).

The app's unit tests run the project's scripts in Node over PGlite (`FakeHappyView` in `src/lib/server/testing/happyview.ts`). Dev and the integration tests load the project into HappyView in Docker (`scripts/lib/happyview.ts`) and upload the network lexicons from `lexicons/network/`, so it starts without the internet.

## Deploying the scripts

The app uploads nothing to HappyView. CI runs the `happyview-deploy.yml` workflow on a push to main that changes what it sends. The workflow runs `pnpm happyview:deploy` (`scripts/happyview-deploy.ts`), which:

1. Bundles the dashboard scripts and uploads them.
2. Runs `hpy happyview deploy`, which sends the project, installs the plugins `happyview.lock` pins, and has HappyView track the network lexicons.
3. Checks what HappyView serves, that our lexicons are published, and that the queries answer with root's data.

The queries read root's DID and the bug report space from the script variables `ROOT_DID` and `USERINPUT_SPACE`. [Deploying](deploying.md#deploying) has the keys, the variables and how to run a deploy by hand. The directory queries are lexicons too, so `pnpm lexicons:publish` publishes a new one with the rest.

### Pruning

Until `pnpm happyview:prune` runs on production, HappyView still keeps the dashboard copies of scripts and lexicons the project replaced, and the `happyview-lua` interpreter. The prune removes them, along with the Lua scripts and lexicons in our namespace the project no longer has (the old project collection and its queries). Run it after the projects move ([Moving projects](deploying.md#moving-projects)), once a parity run comes back clean.

It refuses while HappyView serves any other script in Lua, which would be left with no interpreter. Afterward it asks HappyView to re-read root's records of our collections, because HappyView drops what arrives while their lexicons are gone. The hosted instance refuses that re-read, so records that arrive between the two deploys can be lost, and the prune won't run without `--accept-gap`.

## Reads that don't go through HappyView

The app reads public records only from HappyView. It doesn't read them from a PDS (`com.atproto.repo.getRecord` or `listRecords`, `com.atproto.sync.getRecord` or `getRepo`) or from Bluesky's AppView. These are the exceptions:

- Space records and their blobs, which the app syncs itself ([Sync](data.md#sync)).
- Blobs in public repos, with `com.atproto.sync.getBlob`, until HappyView serves blobs: party pictures and avatars at `/media/<did>/<cid>`, tracklists and recordings at `/media/audio/<did>/<cid>`. Another account's avatar is served only when its indexed profile names it.
- A draft party's picture, which only its space holds. It comes through `com.atproto.space.getBlob`, only for people who can see the page, and isn't cached.
- A performer's people, from root's repo in its space, when deciding who's in a booking thread. An index that's behind could let someone removed back in.
- Root's own unclaimed DJs (at startup and hourly) and its own calendar events. One HappyView lacked would be added twice, or stay public after its event is unlisted.
- Keytrace's keys, from its own server (`src/lib/server/keytrace/proofs.ts`). The proofs they sign come through HappyView.
- DID and handle resolution, OAuth, and root's session.
- Whether an account is active ([Inactive accounts](#inactive-accounts)).
- HappyView's own re-reads (`/admin/backfill`), which it makes from the account's PDS.
- Tooling: the integration tests, the dev network and `pnpm lexicons:publish`.

`pnpm exec ast-grep scan` at the repo root fails any other read. Its [`no-direct-pds-read`](../../../tools/ast-grep/rules/no-direct-pds-read.yml) rule lists these, and each line of app code it allows carries an `ast-grep-ignore` comment saying why.
