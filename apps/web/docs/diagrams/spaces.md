# The website diagrams: Spaces

Credentials, sync, notifications, projections and member lists. The rest are listed in the [README](../../README.md#diagrams).

- [Space types](#space-types)
- [Space credentials](#space-credentials)
- [Reads outside the sync](#reads-outside-the-sync)
- [Space sync pass](#space-sync-pass)
- [Repo sync lifecycle](#repo-sync-lifecycle)
- [Write notifications](#write-notifications)
- [Record projections](#record-projections)
- [Member list upkeep](#member-list-upkeep)
- [Group notices](#group-notices)

## Space types

Every kind of space, what creates it, and how the app reads it.

```mermaid
flowchart LR
  App["App"]
  App -- "bootstrap" --> Three["audit, moderation,<br/>staff"]
  App -- "a booking inquiry" --> Booking["booking,<br/>one per thread"]
  App -- "first press kit publish" --> Epk["epk,<br/>one per press kit"]
  App -- "first request or grant" --> Requests["epkRequests,<br/>one per performer"]
  App -- "a DJ's space starts" --> Backstage["backstage,<br/>one per performer"]
  App -- "SharedSpaces.create or createAct,<br/>no page calls them yet" --> Shared["performer, party, venue"]
  App -- "first planner read or write" --> Planner["planner, under the<br/>person's own DID"]
  App -- "a DJ's first booking<br/>details save" --> Details["bookingDetails, one per<br/>performer, root only"]
  Three --> Watch["Syncer watches it,<br/>reading with the<br/>root's credential"]
  Booking --> Watch
  Epk --> Watch
  Requests --> Watch
  Backstage --> Watch
  Shared --> Watch
  Planner --> Session["Read with their session,<br/>no copy kept"]
```

Source: [`src/lib/server/bootstrap.ts`](../../src/lib/server/bootstrap.ts), [`src/lib/server/atproto/spaces.ts`](../../src/lib/server/atproto/spaces.ts), [`src/lib/nsid.ts`](../../src/lib/nsid.ts), [`src/lib/server/services/space-members.ts`](../../src/lib/server/services/space-members.ts), [`src/lib/server/services/performer-teams.ts`](../../src/lib/server/services/performer-teams.ts), [`src/lib/server/services/bookings.ts`](../../src/lib/server/services/bookings.ts), [`src/lib/server/services/planner.ts`](../../src/lib/server/services/planner.ts)

## Space credentials

How the app syncs a space. The root's session gets a delegation token, the space host trades it for a credential, and each repo host proves its answer with a MAC.

```mermaid
sequenceDiagram
  participant A as App
  participant R as Root PDS
  participant H as Space host
  participant W as Writer's repo host
  A->>R: getDelegationToken with the root's session
  R-->>A: Delegation token
  A->>A: New P-256 key, kept in memory
  A->>H: authorizeSpaceSync with the token and the key's did:key
  H-->>A: Credential bound to that key
  A->>H: listWriters, signed with the key
  H-->>A: Writers and their revs, and removed writers
  A->>W: listRepoOps, signed, with a one-time KEM share
  W-->>A: Ops and the commit, with a MAC, on each page
  A->>A: Check the MAC and the LtHash
  alt MAC fails
    A->>A: Refresh the writer's DID document, read once more
  else Credential rejected
    A->>H: Mint a fresh credential, retry once
  end
```

Source: [`src/lib/server/atproto/credentials.ts`](../../src/lib/server/atproto/credentials.ts), [`src/lib/server/sync/engine.ts`](../../src/lib/server/sync/engine.ts), [`src/lib/server/atproto/repo-client.ts`](../../src/lib/server/atproto/repo-client.ts)

## Reads outside the sync

What the app reads from a space directly, without going through the local copy. The space reader stores nothing it reads. A host that's down, refuses, or fails a MAC check fails the read with `SpaceUnavailableError` (503), never an empty list. A space its authority says is deleted or not there fails with `SpaceNotFoundError` (404). A party's events, and the approvals in a venue's space that confirm them, are read through it, and only the root's records count. A venue's waiting list and the calendar copy upkeep read every party's events, one read per party. The public calendar and venue pages find what's listed from the root's calendar copies through HappyView, then read each of those events. A party's page whose events can't be read still shows the party and says its events can't be read right now. The Shows list, a venue's page and its waiting list leave out a party whose space can't be read right now (its host is down, or its group's session is gone), log it, and say so in one line: a published party by name, a draft only as a count. A venue's or the Shows list's link preview card fails instead, since a card is kept. Every list, a card's too, leaves out a party whose group account isn't active, with no line, as the directory does for a person's (ADR 0020). A space whose authority isn't the root is a group's, read from the group's host through its shared session, which registers it for the host's notices ([Group notices](#group-notices)). While the `pauseGroupReads` flag is on, a group space read fails with `SpaceUnavailableError` without asking the host.

```mermaid
flowchart LR
  Reads["Direct space reads"]
  Reads -- "a press kit's private part,<br/>one of a party's events" --> R1["Space reader: getRecord with the root's<br/>space credential, checked against its MAC"]
  Reads -- "a party's events, and the<br/>approvals in a venue's space" --> R6["Space reader: listWriters, then each<br/>writer's getRepo, checked as the syncer checks it.<br/>Writers whose account is down are left out"]
  Reads -- "private and draft photos,<br/>events' images" --> R2["getBlob with the root's<br/>space credential"]
  Reads -- "the root's own records: grants,<br/>people, opening records" --> R3["Root session: listSpaceRecords,<br/>getSpaceRecord"]
  Reads -- "who's in a space" --> R4["Root session: listMembers"]
  Reads -- "planners" --> R5["The person's OAuth session"]
  Reads -- "a group's members, roles and<br/>capability sets, and any space<br/>under a group" --> R7["Space reader with a credential<br/>from the group's shared session,<br/>unless pauseGroupReads is on"]
```

Source: [`src/lib/server/app.ts`](../../src/lib/server/app.ts), [`src/lib/server/atproto/credentials.ts`](../../src/lib/server/atproto/credentials.ts), [`src/lib/server/sync/space-reader.ts`](../../src/lib/server/sync/space-reader.ts), [`src/lib/server/sync/repo-archive.ts`](../../src/lib/server/sync/repo-archive.ts), [`src/lib/server/services/epk.ts`](../../src/lib/server/services/epk.ts), [`src/lib/server/services/events.ts`](../../src/lib/server/services/events.ts), [`src/lib/server/services/requests.ts`](../../src/lib/server/services/requests.ts), [`src/lib/server/services/manager-spaces.ts`](../../src/lib/server/services/manager-spaces.ts), [`src/lib/server/services/planner.ts`](../../src/lib/server/services/planner.ts), [`src/lib/server/groups/sessions.ts`](../../src/lib/server/groups/sessions.ts)

## Space sync pass

One pass over one space. A second request while it runs queues one more pass.

```mermaid
flowchart TD
  Trigger["Poll, notifySpaceUpdate, or watchSpace"] --> List["listWriters from spaceRev,<br/>500 a page, 100 pages a pass"]
  List -- "a repo left<br/>the writer set" --> Keep["Read past it, keep<br/>its synced records"]
  List -- "authority says<br/>it's gone" --> Drop["Drop the local copy<br/>and what came from it"]
  List --> Ops["Each repo that's behind, 4 at a time<br/>across all spaces: listRepoOps since local rev"]
  List -- "never synced" --> Star["getRepo: verified STAR archive,<br/>256 MiB at most"]
  Ops -- "fails, not on a MAC or credential,<br/>or runs past 100 pages" --> Star
  Ops -- "writer taken down,<br/>suspended or deactivated" --> Skip["Skip, retry on backoff"]
  Star -- "same errors" --> Skip
  Ops --> Apply["Transaction: space_record, pending_projection,<br/>synced_repo"]
  Star --> Apply
  Apply --> Project["Project each change.<br/>A failure stays in pending_projection"]
  Project --> Due["Repos and projections whose retry<br/>is due, then save spaceRev"]
```

Source: [`src/lib/server/sync/engine.ts`](../../src/lib/server/sync/engine.ts), [`src/lib/server/sync/repo-archive.ts`](../../src/lib/server/sync/repo-archive.ts)

## Repo sync lifecycle

One writer's repo in one space. A failure stays in `sync_repo_retry`, since `listWriters` won't list that repo again until it changes.

```mermaid
stateDiagram-v2
  [*] --> Unsynced
  Unsynced --> Synced: full download verifies
  Unsynced --> Failing: read fails
  Synced --> Synced: oplog matches the commit
  Synced --> Synced: oplog fails, full download verifies
  Synced --> Failing: read fails
  Failing --> Failing: fails again, wait doubles from 1 minute to 1 hour
  Failing --> Synced: retry works
  Synced --> [*]: space dropped
  Failing --> [*]: space dropped
```

Source: [`src/lib/server/sync/engine.ts`](../../src/lib/server/sync/engine.ts), [`src/lib/server/db/schema.ts`](../../src/lib/server/db/schema.ts)

## Write notifications

How a write reaches the app without waiting for the poll, with `SYNC_NOTIFY` on. Without it, or if the host can't confirm the app's endpoint, writes wait for the poll.

```mermaid
sequenceDiagram
  participant W as Writer's PDS
  participant H as Space host
  participant A as App
  A->>H: authorizeSpaceSync, notify at PUBLIC_URL with the space's token
  H->>A: POST confirmRegistration with the token and a challenge
  alt The token is the one kept for that watched space
    A-->>H: The challenge
    H-->>A: Credential, registered for as long as it lasts
  else Any other token
    A-->>H: 401
    H-->>A: RegistrationNotConfirmed
    A->>H: authorizeSpaceSync without notify, then poll
  end
  W->>H: notifyRepoUpdate
  H->>A: POST notifySpaceUpdate with the token and the update
  alt Bad body
    A-->>H: 400
  else Not the space's token
    A-->>H: 401
  else repoWrite or repoRemoved
    A-->>H: 200
    A->>A: Sync the space in the background
  else spaceDeleted or registrationExpired
    A-->>H: 200
    A->>A: Drop the credential, sync in the background
    A->>H: authorizeSpaceSync for a fresh credential
    H-->>A: SpaceDeleted if the space is gone, and the app drops its copy
  end
```

Source: [`src/routes/xrpc/com.atproto.space.notifySpaceUpdate/+server.ts`](../../src/routes/xrpc/com.atproto.space.notifySpaceUpdate/+server.ts), [`src/routes/xrpc/com.atproto.space.confirmRegistration/+server.ts`](../../src/routes/xrpc/com.atproto.space.confirmRegistration/+server.ts), [`src/lib/server/sync/engine.ts`](../../src/lib/server/sync/engine.ts), [`src/lib/server/atproto/credentials.ts`](../../src/lib/server/atproto/credentials.ts)

## Record projections

Where each synced record lands. Every record is checked against its lexicon first, and an invalid one is skipped. A delete takes its row with it, except that a deleted open request reads as withdrawn and a deleted audit copy marks the entry failed.

```mermaid
flowchart LR
  Sync["Synced change"]
  Sync -- "audit.entry" --> A1["audit_copy, and marks the<br/>entry verified or failed"]
  Sync -- "moderation.request" --> A2["request"]
  Sync -- "moderation.decision,<br/>root only" --> A3["request's decision"]
  Sync -- "staff.role, root only" --> A4["staff_role"]
  Sync -- "booking.inquiry, message, status,<br/>participants and the root" --> A6["booking_thread, booking_event,<br/>inbox items"]
  Sync -- "epk.request, and epk.grant<br/>from the authority only" --> A7["epk_request, declined for someone<br/>declined before; epk_grant"]
  Sync -- "epk.decision in a request space,<br/>root only" --> A11["the request's answer,<br/>its row if it has none; a decline<br/>also answers the asker's waiting ones"]
  Sync -- "epk.draft in a backstage" --> A8["epk_draft"]
  Sync -- "people.*, listing.status,<br/>performer, venue, party,<br/>root only" --> A9["shared space tables,<br/>performer, venue or party,<br/>then its listing"]
  Sync -- "staff.flag, staff.group,<br/>root only" --> A10["feature_flag, flag_group"]
```

Source: [`src/lib/server/sync/projections.ts`](../../src/lib/server/sync/projections.ts), [`src/lib/server/services/bookings.ts`](../../src/lib/server/services/bookings.ts), [`src/lib/server/services/epk.ts`](../../src/lib/server/services/epk.ts), [`src/lib/server/services/flags.ts`](../../src/lib/server/services/flags.ts)

## Member list upkeep

What keeps each space's member list right. Every run compares with the live list, so a run that failed part way is finished by the next.

```mermaid
flowchart TD
  Managers --> Threads["Booking spaces: who stops answering<br/>its bookings goes, who starts joins live<br/>threads, the promoter and a DJ stay"]
  Managers --> Back["backstage: press kit managers<br/>read and write"]
  Managers --> Asks["epkRequests: press kit managers read"]
  Managers --> Kits["epk spaces: press kit managers read,<br/>granted people read and join if missing"]
  Hourly["Startup, hourly, System page"] --> Shared["SharedSpaces:<br/>members follow people records"]
  People["A change to a space's people"] --> Shared
  Shared -- "a DJ's space" --> Teams["PerformerTeams.syncSpaces"]
  Teams --> Managers
  Boot["Startup, every 5 minutes,<br/>System page"] --> Staff["audit, moderation and<br/>staff spaces: staff join,<br/>leavers go"]
  Threads -. "only where the root's opening<br/>record names the performer" .-> Root["Opening record"]
```

Source: [`src/lib/server/services/manager-spaces.ts`](../../src/lib/server/services/manager-spaces.ts), [`src/lib/server/services/performer-teams.ts`](../../src/lib/server/services/performer-teams.ts), [`src/lib/server/services/space-members.ts`](../../src/lib/server/services/space-members.ts), [`src/lib/server/services/shared-spaces.ts`](../../src/lib/server/services/shared-spaces.ts), [`src/lib/server/services/staff.ts`](../../src/lib/server/services/staff.ts)

## Group notices

How a write in a group space reaches the inbox ([ADR 0022](../../../../docs/adr/0022-acts-parties-and-venues-are-atmosphere-groups.md#reading-and-notifying)). Reading a group space through the group's shared session registers it, with a token kept in `group_space`. A notice names a writer, not a record, so the app keeps each writer's last revision in `group_space_cursor` and reads what changed since. Nothing from a record is stored. One file in `groups/tellers/` per collection decides who hears about it.

```mermaid
sequenceDiagram
  participant H as Group host
  participant A as App
  A->>H: getRecord through the group's session, registering the space with its token
  H->>A: POST confirmRegistration with the token and a challenge
  A-->>H: The challenge
  H->>A: POST notifySpaceUpdate with the token and the update
  alt Not the token registered for that space
    A-->>H: 401
  else pauseGroupNotifications on
    A-->>H: 200, nothing read
  else A group without a session or an active account
    A-->>H: 200, nothing read
  else repoWrite from an active group with a session
    A-->>H: 200
    A->>H: listRepoOps for the writer since its cursor, or only the write named without one
    A->>H: getRecord for each changed record a teller wants, checked against its MAC
    A->>A: The teller says who to tell. An unreadable record tells nobody
    A->>A: Save the writer's cursor
  else registrationExpired
    A->>H: authorizeSpaceSync, registering again with the same token
  else spaceDeleted
    A->>A: Forget the registration
  end
```

Source: [`src/routes/xrpc/com.atproto.space.notifySpaceUpdate/+server.ts`](../../src/routes/xrpc/com.atproto.space.notifySpaceUpdate/+server.ts), [`src/lib/server/groups/notices.ts`](../../src/lib/server/groups/notices.ts), [`src/lib/server/groups/sessions.ts`](../../src/lib/server/groups/sessions.ts), [`src/lib/server/groups/tellers/membership.ts`](../../src/lib/server/groups/tellers/membership.ts)
