# The website diagrams: Overview

Where writes go and reads come from, the architecture, deployment, outside services, and where state lives. The rest are listed in the [README](../../README.md#diagrams).

- [Where writes go](#where-writes-go)
- [Where reads come from](#where-reads-come-from)
- [Architecture](#architecture)
- [Deployment](#deployment)
- [External services](#external-services)
- [What the browser reaches](#what-the-browser-reaches)
- [Where state lives](#where-state-lives)
- [Local tables: bookings and press kits](#local-tables-bookings-and-press-kits)
- [Local tables: shared spaces](#local-tables-shared-spaces)
- [Local tables: audit and sync](#local-tables-audit-and-sync)
- [Local tables: inbox](#local-tables-inbox)

## Where writes go

The app writes with each person's OAuth session, the root's session, or a group's shared session, and locallibrary writes to the DJ's own repo.

```mermaid
flowchart LR
  App["Local Network app"]
  Tool["locallibrary"]
  subgraph UserPds["User PDS"]
    UR["User's space repos: requests,<br/>inquiries, messages, drafts,<br/>audit copies"]
    PL[("Planner space")]
    UP["Public repo: profile, shows,<br/>calendar events, follows,<br/>RSVPs, bug reports"]
    DJ["Public repo: stats, sets,<br/>recordings, settings, keys"]
  end
  subgraph RootPds["Root PDS"]
    PUB[("Public repo: performers,<br/>press kits, listings,<br/>verifications, party events' calendar copies")]
    RS["Root's space repos"]
  end
  subgraph GroupHost["Group host"]
    GR["Group's public repo and<br/>Local Network's space under it"]
  end
  App -- "OAuth: createRecord,<br/>putRecord in spaces" --> UR
  App -- "OAuth: reads and writes" --> PL
  App -- "OAuth: repo writes" --> UP
  App -- "root session: putRecord" --> PUB
  App -- "root session: spaces" --> RS
  App -- "group's shared session, once the<br/>group is active and the writer<br/>holds the capability" --> GR
  Tool -- "its own session" --> DJ
```

Source: [`src/lib/server/services/own-repo.ts`](../../src/lib/server/services/own-repo.ts), [`src/lib/server/atproto/repo-client.ts`](../../src/lib/server/atproto/repo-client.ts), [`src/lib/server/services/planner.ts`](../../src/lib/server/services/planner.ts), [`src/lib/server/groups/sessions.ts`](../../src/lib/server/groups/sessions.ts)

## Where reads come from

Most space records come back through the app's own sync, and public records through HappyView. The app reads a press kit's private part, a party's events, a venue's approvals and planners straight from their space, all but planners through the space reader, which stores nothing it reads. Listed events are found from the root's calendar copies through HappyView. A few public reads go straight to a PDS (see [Directory](../directory.md)).

```mermaid
flowchart TD
  App["Local Network app"]
  SH{{"Space host:<br/>the authority's PDS"}}
  UR["User's and root's<br/>space repos"]
  PUB[("Root's<br/>public repo")]
  SETS[("DJs' repos: stats, sets,<br/>recordings, settings, keys,<br/>older press kits")]
  FANS[("Managers' and fans' repos:<br/>profiles, shows, calendar<br/>events, follows")]
  HV[("HappyView")]
  UR -- "notifyRepoUpdate" --> SH
  SH -- "notifySpaceUpdate" --> App
  App -- "space credential:<br/>listWriters" --> SH
  App -- "space credential: listRepoOps,<br/>getRepo, getRecord. OAuth: planners" --> UR
  PUB -- "Jetstream,<br/>or a backfill" --> HV
  SETS -- "Jetstream,<br/>or a backfill" --> HV
  FANS -- "Jetstream,<br/>or a backfill" --> HV
  App -- "directory queries<br/>and record reads" --> HV
```

Source: [`src/lib/server/sync/engine.ts`](../../src/lib/server/sync/engine.ts), [`src/lib/server/sync/space-reader.ts`](../../src/lib/server/sync/space-reader.ts), [`src/lib/server/atproto/credentials.ts`](../../src/lib/server/atproto/credentials.ts), [`src/lib/server/happyview/client.ts`](../../src/lib/server/happyview/client.ts), [`src/routes/xrpc/com.atproto.space.notifySpaceUpdate/+server.ts`](../../src/routes/xrpc/com.atproto.space.notifySpaceUpdate/+server.ts)

## Architecture

The app, what it stores, and the services it depends on.

```mermaid
flowchart TD
  Browser["Browser"]
  Tool["locallibrary"]
  App["Local Network app<br/>SvelteKit on Node"]
  Db[("SQLite on /data")]
  Bucket[("Backup bucket")]
  HV["HappyView<br/>directory and record scripts"]
  Root["Root PDS<br/>public repo and space host"]
  Pds["People's PDSes"]
  Jet["Jetstream"]

  Browser -- "pages, forms, /api" --> App
  Tool -- "token exchange,<br/>requestIndex, getFlags" --> App
  Tool -- "reads its<br/>records back" --> HV
  Tool -- "stats, sets,<br/>recordings" --> Pds
  App -- "the index, sessions,<br/>audit, inboxes" --> Db
  App -- "daily backup" --> Bucket
  App -- "queries, scripts,<br/>re-reads" --> HV
  App -- "root session" --> Root
  App -- "OAuth sessions, space sync,<br/>account status" --> Pds
  Root -- "notifySpaceUpdate" --> App
  Root --> Jet
  Pds --> Jet
  Jet --> HV
```

Source: [`src/lib/server/app.ts`](../../src/lib/server/app.ts), [`src/lib/server/happyview/client.ts`](../../src/lib/server/happyview/client.ts), [`src/routes/xrpc/com.atproto.space.notifySpaceUpdate/+server.ts`](../../src/routes/xrpc/com.atproto.space.notifySpaceUpdate/+server.ts)

## Deployment

How the website reaches production on Railway. HappyView and the root's PDS run outside this Railway project.

```mermaid
flowchart LR
  Build["production, which CI fast-forwards<br/>to main once checks pass:<br/>Railway builds apps/web/Dockerfile"] --> Service["Service localnetwork<br/>one replica"]
  Config[".railway/railway.ts"] -- "railway config apply" --> Service
  Site["localnetwork.computer"] --> Service
  ToolHost["locallibrary.localnetwork<br/>.computer"] --> Service
  Health["Health check"] -- "/healthz" --> Service
  Service -- "/data" --> Volume[("Volume localnetwork-data<br/>with localnetwork.db")]
  Service -- "BACKUP_S3_*" --> Bucket[("Bucket<br/>localnetwork-backups")]
  Service -- "HAPPYVIEW_URL" --> HV["happyview.localnetwork.computer"]
  Publish["pnpm lexicons:publish"] -- "lexicon records" --> RootRepo["Root's repo"]
  Publish -- "_lexicon TXT records" --> Dns["Cloudflare DNS"]
```

Source: [`../../.railway/railway.ts`](../../../../.railway/railway.ts), [`Dockerfile`](../../Dockerfile), [`scripts/publish-lexicons.ts`](../../scripts/publish-lexicons.ts)

## External services

What the server calls, and why.

```mermaid
flowchart LR
  App["Local Network app"]
  App -- "DIDs and handles" --> Identity["PLC directory, did:web hosts,<br/>handle resolution"]
  App -- "OAuth, writes, blobs, space sync,<br/>account status" --> Pds["PDSes"]
  App -- "takedown labels" --> Mod["Bluesky's moderation service"]
  App -- "directory" --> HV["HappyView"]
  App -- "account suggestions" --> Tern["tern (typeahead.cove.town)"]
  App -- "city search" --> Geo["Open-Meteo or Nominatim"]
  App -- "venue search and place details" --> Osm["Photon and Nominatim"]
  App -- "track IDs and records" --> Plyr["api.plyr.fm"]
  App -- "inbox email" --> Resend["Resend"]
  App -- "inbox DMs from the root" --> Chat["Bluesky chat"]
  App -- "token exchange" --> Tokens["Google, Mixcloud and SoundCloud<br/>token endpoints"]
  App -- "backups" --> S3["S3 bucket"]
```

Source: [`src/lib/server/atproto/identity.ts`](../../src/lib/server/atproto/identity.ts), [`src/lib/server/atproto/account-status.ts`](../../src/lib/server/atproto/account-status.ts), [`src/lib/server/atproto/takedown-labels.ts`](../../src/lib/server/atproto/takedown-labels.ts), [`src/lib/server/actor-search.ts`](../../src/lib/server/actor-search.ts), [`src/lib/server/geocode.ts`](../../src/lib/server/geocode.ts), [`src/lib/server/osm-places.ts`](../../src/lib/server/osm-places.ts), [`src/lib/server/plyr.ts`](../../src/lib/server/plyr.ts), [`src/lib/server/notifications/email.ts`](../../src/lib/server/notifications/email.ts), [`src/lib/server/notifications/dm.ts`](../../src/lib/server/notifications/dm.ts), [`src/lib/server/token-exchange/services.json`](../../src/lib/server/token-exchange/services.json), [`src/lib/server/backup/store.ts`](../../src/lib/server/backup/store.ts)

## What the browser reaches

Where a page's browser goes besides this site. The CSP lists the audio, script, frame and image hosts.

```mermaid
flowchart LR
  Browser["Browser"]
  Browser -- "pages, media, /api" --> App["Local Network app"]
  Browser -- "set player audio" --> Audio["audio.plyr.fm,<br/>archive.org download hosts"]
  Browser -- "widget scripts" --> Scripts["widget.mixcloud.com,<br/>w.soundcloud.com"]
  Browser -- "embedded players" --> Frames["SoundCloud, Mixcloud, Bandcamp,<br/>YouTube, plyr.fm"]
  Browser -- "avatars in account suggestions" --> Cdn["cdn.bsky.app"]
  Browser -- "form posts and redirects" --> Auth["The account's PDS,<br/>GitHub's bug form"]
```

Source: [`vite.config.ts`](../../vite.config.ts), [`src/lib/bug-report.ts`](../../src/lib/bug-report.ts)

## Where state lives

Every place the app keeps something, and what rebuilds it. `TABLE_SOURCE` in `schema.ts` marks each SQLite table rebuilt or server-only, and `SERVER_ONLY_COLUMNS` the parts of rebuilt tables a re-sync can't bring back; a test fails when a table has neither.

```mermaid
flowchart TD
  subgraph Network["On the network"]
    Repos["Public repos<br/>root's and people's"]
    Spaces["Spaces<br/>each writer's repo in each space"]
  end
  subgraph Server["On the server"]
    Index[("SQLite, rebuilt by sync:<br/>requests and their answers, threads, grants,<br/>people, performers, flags and flag groups")]
    Only[("SQLite, not rebuilt:<br/>sessions, accounts, groups' sessions, inboxes, email settings,<br/>the geocode and place caches, venue place suggestions, and columns like<br/>deletion marks and booking status as first read")]
    Outbox[("SQLite audit log:<br/>delivered entries rebuilt from the root's copies")]
    Memory["Memory:<br/>rate limits, credentials, caches"]
    Config["Environment:<br/>ADMIN_DIDS, secrets"]
  end
  subgraph Elsewhere["Elsewhere"]
    HV[("HappyView:<br/>public records its record scripts keep")]
    Bucket[("Bucket: database backups")]
  end
  subgraph Client["In the browser"]
    Cookies["Cookies: ln_session, ln_signed_out,<br/>ln_flag_preview, ln_locale,<br/>the city picked last for shows"]
    Local["localStorage: unsent form drafts,<br/>the hotkeys preference"]
  end
  Repos -- "Jetstream, re-reads" --> HV
  Spaces -- "sync, apart from planners" --> Index
  Spaces -- "sync" --> Outbox
  Only -- "daily" --> Bucket
  Index -- "daily" --> Bucket
  Outbox -- "daily" --> Bucket
```

Source: [`src/lib/server/db/schema.ts`](../../src/lib/server/db/schema.ts), [`src/lib/server/sync/engine.ts`](../../src/lib/server/sync/engine.ts), [`src/lib/server/config.ts`](../../src/lib/server/config.ts), [`src/lib/form-draft.page-only.svelte.ts`](../../src/lib/form-draft.page-only.svelte.ts), [`src/lib/server/shows-place.ts`](../../src/lib/server/shows-place.ts), [`src/lib/server/flags/preview.ts`](../../src/lib/server/flags/preview.ts), [`project.inlang/paraglide.config.ts`](../../project.inlang/paraglide.config.ts)

## Local tables: bookings and press kits

The tables that index booking threads, and press kit requests and grants. Only the link from participants to threads is a foreign key; the other lines are columns the rows share.

```mermaid
erDiagram
  booking_thread ||--o{ booking_participant : "space_uri"
  booking_thread ||--o{ booking_event : "space_uri"
  epk_request ||--o| epk_grant : "request_uri"
  booking_thread {
    text space_uri PK
    text performer_uri
    text promoter_did
    text status
  }
  booking_participant {
    text space_uri
    text did
    text role
  }
  booking_event {
    text uri PK
    text space_uri
    text kind
  }
  epk_request {
    text uri PK
    text epk_uri
    text requester_did
    text status
  }
  epk_grant {
    text space_uri
    text subject_did
    text request_uri
  }
```

Source: [`src/lib/server/db/schema.ts`](../../src/lib/server/db/schema.ts), [`src/lib/server/db/migrations.ts`](../../src/lib/server/db/migrations.ts)

## Local tables: shared spaces

The tables that index performer, party and venue spaces, who each performer space is for, and each venue's place. Each line is a column the rows share.

```mermaid
erDiagram
  shared_space ||--o{ space_person : "space_uri"
  shared_space ||--o{ space_invite : "space_uri"
  shared_space ||--o{ space_invite_link : "space_uri"
  shared_space ||--o{ space_join_request : "space_uri"
  shared_space ||--o| performer : "space_uri"
  shared_space ||--o| venue : "space_uri"
  shared_space {
    text space_uri PK
    text kind
    int listed
  }
  space_person {
    text did
    text role
    text capabilities
    int hidden
  }
  space_invite {
    text did
    text role
  }
  space_invite_link {
    text rkey
    text token_hash
  }
  space_join_request {
    text did
  }
  performer {
    text space_uri PK
    text kind
    text did
  }
  venue {
    text space_uri PK
    text skey
    text fsq_place_id UK
    text name_key
    text locality
    text country
  }
```

Source: [`src/lib/server/db/schema.ts`](../../src/lib/server/db/schema.ts), [`src/lib/server/services/shared-spaces.ts`](../../src/lib/server/services/shared-spaces.ts)

## Local tables: audit and sync

The tables behind the audit log and the syncer. Each line is a column the rows share.

```mermaid
erDiagram
  audit_entry ||--o{ audit_copy : "rkey is the entry id"
  space_watch ||--o{ synced_repo : "space_uri"
  space_watch ||--o{ sync_repo_retry : "space_uri"
  space_watch ||--o{ space_record : "space_uri"
  space_record ||--o| pending_projection : "same record"
  audit_entry {
    text id PK
    int seq
    text hash
    text root_status
    text actor_status
  }
  audit_copy {
    text uri PK
    text repo_did
    text rkey
  }
  space_watch {
    text space_uri PK
    text space_rev
  }
  synced_repo {
    text repo_did
    text rev
  }
  sync_repo_retry {
    text repo_did
    int attempts
  }
  space_record {
    text repo_did
    text collection
    text rkey
  }
  pending_projection {
    text repo_did
    text collection
    text rkey
    int attempts
  }
```

Source: [`src/lib/server/db/schema.ts`](../../src/lib/server/db/schema.ts), [`src/lib/server/audit/log.ts`](../../src/lib/server/audit/log.ts), [`src/lib/server/sync/engine.ts`](../../src/lib/server/sync/engine.ts)

## Local tables: inbox

The tables behind the inbox. Deliveries have a foreign key to their item, and the channel is looked up by DID and channel.

```mermaid
erDiagram
  notification ||--o{ notification_delivery : "notification_id"
  notification_channel ||--o{ notification_delivery : "did and channel"
  notification {
    text id PK
    text recipient_did
    text dedupe_key
    text read_at
  }
  notification_channel {
    text did
    text channel
    text status
  }
  notification_delivery {
    text id PK
    text notification_id
    text status
    text batch_id
  }
```

Source: [`src/lib/server/db/schema.ts`](../../src/lib/server/db/schema.ts), [`src/lib/server/notifications/outbox.ts`](../../src/lib/server/notifications/outbox.ts)
