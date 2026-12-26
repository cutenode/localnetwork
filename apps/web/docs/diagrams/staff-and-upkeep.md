# The website diagrams: Staff and upkeep

Bug reports, the audit log, staff actions, listings and backups. The rest are listed in the [README](../../README.md#diagrams).

- [Bug report flow](#bug-report-flow)
- [Audit delivery](#audit-delivery)
- [Audit copy lifecycle](#audit-copy-lifecycle)
- [Staff actions](#staff-actions)
- [Bluesky verifications](#bluesky-verifications)
- [Records the root holds](#records-the-root-holds)
- [People in shared spaces](#people-in-shared-spaces)
- [Public listings](#public-listings)
- [Backup and restore](#backup-and-restore)
- [Link previews and page heads](#link-previews-and-page-heads)

## Bug report flow

Where "Report a bug" goes. A report that goes to userinput.app comes from the person's own account.

```mermaid
flowchart TD
  Link["/report"] --> Ready{"Signed in, with<br/>USERINPUT_SPACE set?"}
  Ready -- "no" --> Github["GitHub's bug form, prefilled"]
  Ready -- "yes" --> Scope{"Session allows<br/>posting?"}
  Scope -- "no" --> Allow["Sign in again for<br/>app.userinput.discussion"]
  Allow --> Form["The form"]
  Scope -- "yes" --> Form
  Form --> Pin["Current space version from HappyView"]
  Pin --> Post["app.userinput.discussion in their repo,<br/>tagged bug and web"]
  Post -- "posted" --> There["Link to it on userinput.app"]
  Post -- "failed" --> Github
```

Source: [`src/routes/report/+page.server.ts`](../../src/routes/report/+page.server.ts), [`src/lib/server/services/bug-reports.ts`](../../src/lib/server/services/bug-reports.ts), [`src/lib/bug-report.ts`](../../src/lib/bug-report.ts)

## Audit delivery

How one action becomes a chained entry and two copies.

```mermaid
sequenceDiagram
  participant S as Service
  participant L as AuditLog
  participant D as SQLite
  participant R as Root's copy
  participant U as Actor's copy
  S->>L: record
  L->>D: Next seq, hash over<br/>the previous hash
  L->>R: Write to the audit space<br/>with the chain fields
  alt Actor has spaces, and isn't the root
    L->>U: Write with their session,<br/>same key
  end
  L->>D: Copy statuses, next attempt
  loop Every 15 s for what's due
    L->>R: Retry
    L->>U: Retry
    Note over L,U: Each pending copy, from 5 s doubling<br/>to an hour, 12 attempts by default
  end
  R-->>D: Sync reads the copy<br/>back and compares it
  U-->>D: Sync reads the copy<br/>back and compares it
```

Source: [`src/lib/server/audit/log.ts`](../../src/lib/server/audit/log.ts), [`src/lib/server/audit/chain.ts`](../../src/lib/server/audit/chain.ts), [`src/lib/server/sync/projections.ts`](../../src/lib/server/sync/projections.ts)

## Audit copy lifecycle

The status of one copy of an entry. If the database is lost, entries come back from the root's copies: the root's copy as verified, the actor's as pending until sync finds it.

```mermaid
stateDiagram-v2
  [*] --> pending: the root's copy, or an actor with spaces
  [*] --> self: the actor is the root
  [*] --> unsupported: the actor has no spaces
  pending --> written: write works
  pending --> pending: retry
  pending --> failed: 12 attempts
  pending --> verified: sync finds a match
  written --> verified: sync finds a match
  failed --> verified: sync finds a match
  written --> failed: copy differs or is deleted
  verified --> failed: copy differs or is deleted
```

Source: [`src/lib/server/audit/log.ts`](../../src/lib/server/audit/log.ts), [`src/lib/server/db/schema.ts`](../../src/lib/server/db/schema.ts), [`src/lib/server/sync/projections.ts`](../../src/lib/server/sync/projections.ts)

## Staff actions

What each part of the staff console changes. Changes to records go in the audit log.

```mermaid
flowchart LR
  Console["Staff console"]
  Console -- "/admin/requests" --> T1["Decision, and the listing<br/>or claim it approves"]
  Console -- "/admin/listings/[did]" --> T3["Deletes listing.profile"]
  Console -- "/admin/spaces" --> T4["People records,<br/>list and unlist"]
  Console -- "/admin/staff" --> T5["staff.role with a moderator's permissions,<br/>and membership of the three root spaces"]
  Console -- "/admin/flags" --> T9["staff.flag and staff.group<br/>in the staff space, a preview cookie"]
  Console -- "/admin/verifications" --> T6["app.bsky.graph.verification<br/>in the root's repo"]
  Console -- "/admin/system" --> T7["Bootstrap, resync,<br/>retry audit delivery"]
  Console -- "/admin/audit" --> T8["Read only: filter, verify<br/>the chain, export JSONL"]
```

Source: [`src/routes/admin/+layout.server.ts`](../../src/routes/admin/+layout.server.ts), [`src/lib/server/services/staff.ts`](../../src/lib/server/services/staff.ts), [`src/lib/server/services/flags.ts`](../../src/lib/server/services/flags.ts), [`src/lib/server/services/verifications.ts`](../../src/lib/server/services/verifications.ts), [`src/lib/server/services/requests.ts`](../../src/lib/server/services/requests.ts)

## Bluesky verifications

How an admin verifies a performer's account from the root. Apps that trust the root show a badge while the handle and display name still match.

```mermaid
flowchart TD
  Claim["An approved claim on an<br/>unclaimed DJ that says it's them"] -- "link" --> Verify["/admin/verifications"]
  Verify --> Admin["requireAdmin: 403 for anyone else"]
  Admin --> Who["Performs here,<br/>or is verified already?"]
  Who -- "no" --> Refused["Only performers can be verified"]
  Who -- "yes" --> Live["Handle from their DID document,<br/>display name from HappyView"]
  Live -- "either is missing,<br/>or nothing changed" --> Stop["Error on the form"]
  Live --> Write["Root writes the verification,<br/>a re-issue over the version HappyView serves"]
  Write --> Wait["Waits for HappyView, audits it"]
  Admin -- "revoke" --> Delete["Root deletes each one it issued<br/>for them, audits it"]
```

Source: [`src/lib/server/services/verifications.ts`](../../src/lib/server/services/verifications.ts), [`src/routes/admin/verifications/+page.server.ts`](../../src/routes/admin/verifications/+page.server.ts), [`src/routes/admin/requests/[did]/[rkey]/+page.server.ts`](../../src/routes/admin/requests/[did]/[rkey]/+page.server.ts)

## Records the root holds

How someone deletes what the root wrote for them at `/dashboard/account/data/<kind>`. Audit entries and booking status changes aren't offered.

```mermaid
flowchart TD
  Pick["One record, or a kind at once"] --> Limit["Per-account write limit"]
  Limit --> Check["Do the index and the record's<br/>onBehalfOf both name them?"]
  Check -- "no" --> No["That isn't one of yours"]
  Check -- "yes" --> Delete["Root deletes the record"]
  Delete -- "a decided request" --> Keep["Row stays without its content,<br/>so the decision stands"]
  Delete -- "anything else" --> Gone["Row goes"]
  Keep --> Audit["Audit record.delete"]
  Gone --> Audit
```

Source: [`src/lib/server/services/held-records.ts`](../../src/lib/server/services/held-records.ts), [`src/routes/dashboard/account/data/[kind]/+page.server.ts`](../../src/routes/dashboard/account/data/[kind]/+page.server.ts)

## People in shared spaces

How people join a performer, party or venue space. `SpaceJoins` and the self-service parts of `SharedSpaces` exist without pages; today only the staff console adds, changes and removes people, and an approved venue claim adds the venue's owner, hidden. Starting a party at `/party/new` adds its creator as host; no page starts an act yet (`createAct` has no caller). A DJ's own space starts, with them in it, the first time they save their booking details, and each change to its people reaches the DJ's booking threads. Whichever way someone comes in, they become a performer space's member only when their own profile has I play out as a DJ on; otherwise they're told to turn it on, and their invite or request stays.

```mermaid
flowchart TD
  Staff["Staff, at /admin/spaces"] --> DJ{"Becoming a performer space's member<br/>without I play out as a DJ on?"}
  Invite["Invite to an account, 30 days"] -- "accepted" --> DJ
  Link["Invite link, 7 days, token hashed,<br/>never people.manage"] -- "opened" --> DJ
  Ask["Request to join"] -- "people.manage approves" --> DJ
  DJ -- "yes" --> Refused["Not added: told to turn it on"]
  DJ -- "no" --> Person["people.person, written by the root"]
  Person --> Members["Members follow people:<br/>everyone reads, writers write"]
  Person --> Listing["Public listing refreshed"]
  Person --> Audit["Audit people.*"]
```

Source: [`src/lib/server/services/shared-spaces.ts`](../../src/lib/server/services/shared-spaces.ts), [`src/lib/server/services/space-joins.ts`](../../src/lib/server/services/space-joins.ts), [`src/routes/admin/spaces/[kind]/[skey]/+page.server.ts`](../../src/routes/admin/spaces/[kind]/[skey]/+page.server.ts)

## Public listings

How a listed act, party or venue reaches the directory. Acts, published parties and venues have something to list, from the root's performer, party or venue record in their space, and a venue is listed from the moment it's added; a DJ's own space and a draft party have nothing to show, so they're never listed. A listing points at a public page, so none is written until the `spacePages` flag is on for signed-out visitors. HappyView keeps only the root's listings.

```mermaid
flowchart TD
  Status["Staff list or unlist:<br/>listing.status in the space"] --> Refresh["ListingWriter.refresh"]
  People["A people, performer,<br/>party or venue record syncs"] --> Refresh
  Hourly["Startup and hourly reconcile"] --> Refresh
  Refresh --> Source{"Listed, with a<br/>page to show?"}
  Source -- "no" --> Delete["Delete any listing"]
  Source -- "yes" --> Flag{"spacePages on<br/>for everyone?"}
  Flag -- "no" --> Delete
  Flag -- "yes" --> Build["Public fields, plus people in a<br/>listed role and a performer's<br/>managers, if they haven't hidden"]
  Build --> Same{"Differs from<br/>the published one?"}
  Same -- "no" --> Skip["No write"]
  Same -- "yes" --> Put["Root writes computer.localnetwork.listing"]
```

Source: [`src/lib/server/services/listings.ts`](../../src/lib/server/services/listings.ts), [`src/lib/server/services/performer-index.ts`](../../src/lib/server/services/performer-index.ts), [`src/lib/server/services/party-index.ts`](../../src/lib/server/services/party-index.ts), [`src/lib/server/services/flags.ts`](../../src/lib/server/services/flags.ts), [`happyview/src/lexicons/computer/localnetwork/listing.index.ts`](../../happyview/src/lexicons/computer/localnetwork/listing.index.ts), [`src/lib/server/sync/projections.ts`](../../src/lib/server/sync/projections.ts), [`../../docs/adr/0003-profiles-in-repos-performers-in-spaces.md`](../../../../docs/adr/0003-profiles-in-repos-performers-in-spaces.md)

## Backup and restore

The database's daily backup and how it comes back. See [Backups](../../README.md#backups).

```mermaid
flowchart TD
  Check["Startup and hourly: runIfDue"] --> Due{"None yet this UTC day?"}
  Due -- "no" --> Wait["Next hour"]
  Due -- "yes" --> Copy["SQLite online backup to a temp file"]
  Copy --> Integrity["Integrity check, gzip"]
  Integrity --> Encrypt["Encrypt with BACKUP_ENCRYPTION_KEY"]
  Encrypt --> Upload["localnetwork-db/[time].sqlite.gz.enc"]
  Upload --> Prune["Delete past BACKUP_KEEP_DAILY<br/>and BACKUP_KEEP_WEEKLY, and unencrypted ones"]
  Copy -- "any step fails" --> Status["Logged, shown on the System page,<br/>tried again next hour"]
  Restore["scripts/db-backup.ts restore"] --> Download["Download, decrypt, gunzip, integrity check"]
  Download --> Keep["Keep the old one as<br/>localnetwork.db.before-restore"]
  Keep --> Write["Write in with online backup,<br/>then restart the app"]
```

Source: [`src/lib/server/backup/backups.ts`](../../src/lib/server/backup/backups.ts), [`src/lib/server/backup/encryption.ts`](../../src/lib/server/backup/encryption.ts), [`src/lib/server/backup/retention.ts`](../../src/lib/server/backup/retention.ts), [`scripts/db-backup.ts`](../../scripts/db-backup.ts)

## Link previews and page heads

What a public page tells crawlers and link previews.

```mermaid
flowchart TD
  Load["A public page's load"] --> Meta["meta: title, description,<br/>preview image"]
  Load -- "listed in search" --> Records["meta-records: at:canonical,<br/>at:alternate, at:author"]
  Load -- "listed in search" --> Json["JSON-LD: performer, press kit,<br/>profile, mix, set playlist, artist, event"]
  Records --> Head["crawlerHead"]
  Json --> Head
  Head --> Hook["Server hook swaps it for the<br/>marker in app.html"]
  Meta -- "a profile's picture" --> Avatar["/media/[did]/[cid]"]
  Meta -- "other pages" --> Card["/og/... PNG"]
  Meta -- "pauseOgCards on" --> Site["/og/site.png"]
  Meta -- "a tool with a clip" --> Clip["og:video: its MP4 from src/lib/tools/clips/,<br/>the site's card as poster"]
  Meta -- "its card's loop made,<br/>pauseOgClips off" --> Video["og:video: the card's loop"]
  Video --> Clip
  Card -- "a DJ's, their mix's, set's or press kit's,<br/>the DJ's account not active" --> Hidden["404, or 410 once<br/>the account was deleted"]
  Card --> Cached{"Kept in memory?"}
  Cached -- "yes" --> Png["Served"]
  Cached -- "no" --> Draw["Drawn from a Svelte card at 2400×1260<br/>(1200×630 when too heavy), then kept,<br/>or 503 when too many are waiting"]
  Draw -- "a picture, tracklist, next gig or the<br/>site's DJ count doesn't load in 3 s" --> Partial["Drawn without it,<br/>kept 10 minutes"]
  Partial --> Png
  Cached -- "no, pauseOgCards on" --> Site
  Site --> Png
  Draw --> Png
  Draw -- "the site's card or a performer's, set's,<br/>artist's, venue's, party's or press kit's,<br/>nothing missing,<br/>pauseOgClips off" --> Loop["Its loop made in the background: its words<br/>over its backdrop going round, then ffmpeg"]
  Loop --> Clip
  Load -- "a mix's page, its clip not made,<br/>pauseOgClips off" --> Warm["Clip made in the background, one at a time:<br/>a frame per track change, then ffmpeg"]
  Draw -- "a list page's card,<br/>pauseOgClips off" --> ListWarm["Its 2 s loop made in the background:<br/>the card at each frame as it moves, then ffmpeg"]
  Warm --> Clip["/og/... mp4 on the volume, 2 GB,<br/>least recently used out first"]
  ListWarm --> Clip
  Clip -- "whole or a range" --> Mp4["Served, kept a year"]
```

Source: [`src/lib/server/meta.ts`](../../src/lib/server/meta.ts), [`src/lib/server/meta-records.ts`](../../src/lib/server/meta-records.ts), [`src/lib/server/structured-data.ts`](../../src/lib/server/structured-data.ts), [`src/lib/server/crawler-head.ts`](../../src/lib/server/crawler-head.ts), [`src/lib/server/og/serve.ts`](../../src/lib/server/og/serve.ts), [`src/lib/server/og/clips.ts`](../../src/lib/server/og/clips.ts), [`src/lib/server/og/mix-clip.ts`](../../src/lib/server/og/mix-clip.ts), [`src/lib/server/og/loops.ts`](../../src/lib/server/og/loops.ts), [`src/lib/server/og/list-loop.ts`](../../src/lib/server/og/list-loop.ts), [`src/hooks.server.ts`](../../src/hooks.server.ts)
