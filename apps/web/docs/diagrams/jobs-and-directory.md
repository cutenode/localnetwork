# The website diagrams: Jobs and the directory

Startup, scheduled jobs and HappyView. The rest are listed in the [README](../../README.md#diagrams).

- [Startup](#startup)
- [Scheduled jobs](#scheduled-jobs)
- [Directory sync](#directory-sync)
- [HappyView re-reads](#happyview-re-reads)
- [requestIndex](#requestindex)
- [HappyView record scripts](#happyview-record-scripts)
- [Directory queries](#directory-queries)

## Startup

What happens when the process starts. A failed start leaves the setup page up, and the next request tries again. While the `pauseReconcilers` flag is on for every account (everyone, or 100%), bootstrap skips the reconcile steps that write to the root's repo, logging each one it skips. `reconcileBlocks` and the unclaimed DJs' reconcile still run: they only read the root's records into the index. On a new or restored database the member steps run before `syncAll` has read the flag's record, so they read it as the database had it: off on a fresh one, as the backup had it after a restore.

```mermaid
flowchart TD
  Init["init hook, or the first request"] --> Db["Open SQLite, run migrations"]
  Db --> Root["Connect the root account,<br/>reusing its saved session"]
  Root --> Wire["Build the services"]
  Wire --> Dir["Directory sync"]
  Dir --> Boot["bootstrap, in the background"]
  Dir --> Timers["Start the scheduled jobs,<br/>resume notification delivery"]
  Boot --> Spaces["ensureRootSpaces,<br/>list every space, watch them"]
  Spaces --> Members["Reconcile staff, manager<br/>and shared space members"]
  Members --> Sync["syncAll"]
  Sync --> Listings["listings.reconcile"]
  Listings --> Blocks["venues.reconcileBlocks"]
  Blocks --> Unclaimed["unclaimedDjs.reconcile"]
  Unclaimed --> Copies["events.reconcileCalendarCopies"]
```

Source: [`src/hooks.server.ts`](../../src/hooks.server.ts), [`src/lib/server/app.ts`](../../src/lib/server/app.ts), [`src/lib/server/bootstrap.ts`](../../src/lib/server/bootstrap.ts), [`src/lib/server/db/migrations.ts`](../../src/lib/server/db/migrations.ts)

## Scheduled jobs

The jobs the app schedules, all in one process. A job still running skips its next turn. While the `pauseReconcilers` flag is on for every account (everyone, or 100%), the rounds that write to the root's repo (staff-spaces, manager-spaces, shared-spaces, listings and calendar-copies) skip their turn and log that they did. venue-blocks and unclaimed-djs only read the root's records into the index, so they keep running: a block index left empty would show blocked promoters as confirmed.

```mermaid
flowchart LR
  Poll["SYNC_POLL_INTERVAL_MS,<br/>60 s by default"] --> P1["sync: syncAll, or bootstrap<br/>until that has worked"]
  Poll --> P2["directory-sync: retry a failed sync,<br/>else script re-reads"]
  Quick["15 s"] --> Q1["audit-retry: 25 due entries"]
  Quick --> Q2["notification-delivery, also<br/>woken when an item comes due"]
  Five["5 minutes"] --> F1["staff-spaces"]
  Hour["1 hour"] --> H1["oauth-state-cleanup"]
  Hour --> H2["manager-spaces"]
  Hour --> H3["shared-spaces"]
  Hour --> H4["listings"]
  Hour --> H5["venue-blocks"]
  Hour --> H10["unclaimed-djs"]
  Hour --> H9["calendar-copies"]
  Hour --> H7["inbox-retention"]
  Hour --> H8["db-backup, with a bucket:<br/>once a UTC day"]
```

Source: [`src/lib/server/app.ts`](../../src/lib/server/app.ts), [`src/lib/server/backup/backups.ts`](../../src/lib/server/backup/backups.ts), [`src/lib/server/notifications/notifier.ts`](../../src/lib/server/notifications/notifier.ts)

## Directory sync

What `syncDirectory` does with `HAPPYVIEW_API_KEY` set, at boot and from the System page. It uploads nothing: CI's HappyView deploy sends the scripts and lexicons. A failed root re-read is kept for the System page and retried. A refused one (the hosted instance refuses every re-read of an account) is logged and counts as synced, since asking again gets the same answer. The re-reads after it only log a failure or a refusal. While the `pauseBackfills` flag is on for every account (everyone, or 100%), the shows and refreshRecords re-reads are skipped and logged, here and on the directory-sync round; the root's DJ listings and listings are still re-read, since the directory lists nothing without them.

```mermaid
flowchart TD
  Root["Re-read the root's DJ listings<br/>and listings, wait up to 30 s each"] --> Shows["Every performer's shows,<br/>one batch, in the background"]
  Root --> Refresh["refreshRecords: older records,<br/>once per version of each record<br/>script HappyView serves"]
  Refresh --> Kv["Version kept in kv once every<br/>re-read has started or was refused"]
```

Source: [`src/lib/server/happyview/sync.ts`](../../src/lib/server/happyview/sync.ts), [`src/lib/server/happyview/deployed.ts`](../../src/lib/server/happyview/deployed.ts), [`src/lib/server/happyview/refresh.ts`](../../src/lib/server/happyview/refresh.ts), [`src/lib/server/app.ts`](../../src/lib/server/app.ts)

## HappyView re-reads

What makes the app ask HappyView to read repos again through `/admin/backfill`, up to 500 accounts a job, or with none named, every account the relay lists as holding the collection. Jetstream only brings new writes, so these fill the gaps on a HappyView that crawls PDSes; the hosted instance refuses each one that names accounts (a 400, "backfilled as a whole, not per account"), which the app logs and counts as nothing read. The `pauseBackfills` flag stops all of them but the root's DJ listings and listings at boot, which the directory needs to list anything.

```mermaid
flowchart LR
  Backfill["/admin/backfill"]
  Backfill -- "new record script" --> R1["That collection, for the<br/>people who perform here and root"]
  Backfill -- "new record script" --> R2["Follows press kits read,<br/>root's verifications, DJ listings,<br/>listings, formerly records,<br/>unclaimed DJs and city points,<br/>bug report space"]
  Backfill -- "new record script" --> R10["Local Network follows,<br/>from every account<br/>the relay lists"]
  Backfill -- "a performer gains a manager,<br/>once HappyView serves it" --> R3["Their records"]
  Backfill -- "boot" --> R4["The root's DJ listings and listings,<br/>every performer's shows"]
  Backfill -- "the set picker opens" --> R5["Their sets, every<br/>10 minutes at most"]
  Backfill -- "requestIndex" --> R6["The caller's<br/>four collections"]
  Backfill -- "a late write, except a performer's,<br/>an InvalidSwap on a press kit, show<br/>or verification, or a record HappyView lacks" --> R7["That collection<br/>from that account"]
  Backfill -- "a first press kit<br/>that reads follows" --> R8["Its DJ's follows"]
  Backfill -- "staff list a DJ" --> R9["Their profile"]
```

Source: [`src/lib/server/happyview/refresh.ts`](../../src/lib/server/happyview/refresh.ts), [`src/lib/server/happyview/backfills.ts`](../../src/lib/server/happyview/backfills.ts), [`src/lib/server/happyview/indexed.ts`](../../src/lib/server/happyview/indexed.ts), [`src/lib/server/services/sets.ts`](../../src/lib/server/services/sets.ts), [`src/lib/server/services/epk.ts`](../../src/lib/server/services/epk.ts)

## requestIndex

locallibrary asks for its own records to be read again before it replaces them.

```mermaid
sequenceDiagram
  participant L as locallibrary
  participant A as App
  participant H as HappyView
  L->>A: POST directory.requestIndex<br/>with service auth
  A->>A: Check audience,<br/>method and signature
  alt Check fails
    A-->>L: 401
  else pauseRequestIndex is on
    A-->>L: indexed: false
  else
    par sets, recordings, stats, settings, keys, all at once
      A->>H: Backfill the issuer's repo,<br/>unless done in the last 10 minutes
      A->>H: Wait up to 5 s
    end
    A-->>L: indexed: true when all finished,<br/>false without HAPPYVIEW_API_KEY<br/>or when HappyView refused one
  end
```

Source: [`src/routes/xrpc/computer.localnetwork.directory.requestIndex/+server.ts`](../../src/routes/xrpc/computer.localnetwork.directory.requestIndex/+server.ts), [`src/lib/server/happyview/request-index.ts`](../../src/lib/server/happyview/request-index.ts), [`src/lib/server/happyview/backfills.ts`](../../src/lib/server/happyview/backfills.ts)

## HappyView record scripts

What each record script keeps of what Jetstream, or on the hosted instance the shared Network store, sends. Anyone can write these collections, so the record scripts decide what the directory holds. On the store a record script hides what it skips, and only from records it has run over.

```mermaid
flowchart LR
  Jet["Jetstream or<br/>the Network store"]
  Jet -- "the root's only" --> Root["listing, listing.profile,<br/>performer.unclaimed, performer.formerly,<br/>verification, city"]
  Jet -- "the root's, as party events'<br/>public copies" --> Copies["calendar event"]
  Jet -- "every account's" --> All["profile, dj.set, dj.recording,<br/>dj.profile, dj.picks, dj.playlist,<br/>locallibrary.settings,<br/>locallibrary.keybinds, Keytrace proofs"]
  Jet -- "accounts with a profile" --> Events["calendar event"]
  Jet -- "a DJ's own, naming their profile<br/>and their event under its key" --> Shows["show"]
  Jet -- "managers, accounts the root<br/>verified, and accounts with a profile" --> Names["Bluesky display names<br/>and pronouns"]
  Jet -- "the root's, naming<br/>a DJ's profile" --> Kits["press kit"]
  Jet -- "of the root's performers,<br/>and of others' profiles" --> Follows["computer.localnetwork.follow"]
  Jet -- "a DJ with a press kit<br/>that reads follows" --> Bsky["Bluesky follows"]
  Jet -- "USERINPUT_SPACE alone" --> Input["app.userinput.space"]
  Jet -- "any app's, answering the<br/>root's calendar events" --> Rsvps["community.lexicon.calendar.rsvp"]
```

Source: [`happyview/src/lexicons/computer/localnetwork/listing.index.ts`](../../happyview/src/lexicons/computer/localnetwork/listing.index.ts), [`happyview/src/lexicons/computer/localnetwork/show.index.ts`](../../happyview/src/lexicons/computer/localnetwork/show.index.ts), [`happyview/src/lexicons/computer/localnetwork/epk.index.ts`](../../happyview/src/lexicons/computer/localnetwork/epk.index.ts), [`happyview/src/lexicons/computer/localnetwork/follow.index.ts`](../../happyview/src/lexicons/computer/localnetwork/follow.index.ts), [`happyview/dashboard/app.bsky.actor.profile.ts`](../../happyview/dashboard/app.bsky.actor.profile.ts), [`happyview/dashboard/app.bsky.graph.follow.ts`](../../happyview/dashboard/app.bsky.graph.follow.ts), [`happyview/dashboard/app.userinput.space.ts`](../../happyview/dashboard/app.userinput.space.ts), [`happyview/dashboard/community.lexicon.calendar.event.ts`](../../happyview/dashboard/community.lexicon.calendar.event.ts), [`happyview/dashboard/community.lexicon.calendar.rsvp.ts`](../../happyview/dashboard/community.lexicon.calendar.rsvp.ts), [`happyview/src/lib/record-scripts/`](../../happyview/src/lib/record-scripts/)

## Directory queries

Which query answers which page. Each is a query script in the HappyView project ([`happyview/src/lexicons/computer/localnetwork/directory/`](../../happyview/src/lexicons/computer/localnetwork/directory/)), and `getRecords` and `listRecords` also back `IndexedRepo`.

```mermaid
flowchart LR
  Pages["Pages and services"]
  Pages -- "home, /for, /for/djs, /for/promoters,<br/>staff overview" --> Q1["getStats"]
  Pages -- "/djs, home, /for/djs,<br/>/for/promoters" --> Q2["searchPerformers"]
  Pages -- "/match, /for/promoters" --> Q3["matchPerformers"]
  Pages -- "home, /shows, /for/djs,<br/>calendar, Overview" --> Q5["listShows"]
  Pages -- "waiting on a show write" --> Q11["getShows"]
  Pages -- "mixes, the set picker" --> Q6["getSets, listSets"]
  Pages -- "Follow on performers<br/>and profiles" --> Q7["getFollowStatus"]
  Pages -- "Going and Interested<br/>on event pages" --> Q12["getRsvpStatus"]
  Pages -- "home, /charts, /artists, /for/djs" --> Q8["getCharts, getArtist,<br/>searchArtists"]
  Pages -- "stats, press kits, profiles,<br/>verifications, bug report space,<br/>dashboard checklist, set pages,<br/>plyr.fm tracks, listed party events<br/>from their calendar copies,<br/>your plans on the calendar" --> Q9["getRecords, listRecords"]
  Pages -- "claiming an unclaimed DJ" --> Q13["listProofs, which asks<br/>the account's PDS"]
```

Source: [`src/lib/server/happyview/client.ts`](../../src/lib/server/happyview/client.ts), [`src/lib/server/happyview/indexed.ts`](../../src/lib/server/happyview/indexed.ts), [`src/lib/server/services/performers.ts`](../../src/lib/server/services/performers.ts), [`src/lib/server/services/shows.ts`](../../src/lib/server/services/shows.ts), [`src/lib/server/services/follows.ts`](../../src/lib/server/services/follows.ts), [`src/lib/server/services/rsvps.ts`](../../src/lib/server/services/rsvps.ts), [`src/lib/server/services/events.ts`](../../src/lib/server/services/events.ts), [`src/lib/server/services/recordings.ts`](../../src/lib/server/services/recordings.ts), [`src/lib/server/services/supports.ts`](../../src/lib/server/services/supports.ts), [`src/routes/+page.server.ts`](../../src/routes/+page.server.ts), [`src/routes/for/+page.server.ts`](../../src/routes/for/+page.server.ts), [`src/routes/for/djs/+page.server.ts`](../../src/routes/for/djs/+page.server.ts), [`src/lib/server/landing.ts`](../../src/lib/server/landing.ts), [`src/routes/for/promoters/+page.server.ts`](../../src/routes/for/promoters/+page.server.ts)
