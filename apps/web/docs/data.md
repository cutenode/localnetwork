# How data is stored

Local Network keeps almost nothing of its own. Public records live in people's repos and are read through HappyView. Private ones live in spaces, which the app syncs into SQLite. [Where writes go](diagrams/overview.md#where-writes-go) and [Where reads come from](diagrams/overview.md#where-reads-come-from) draw this, and each lexicon's `description` in [`lexicons/`](../../../lexicons/README.md) covers its own record.

Record names below leave off the `computer.localnetwork.` prefix. "Root" is the Local Network root account.

## Public records

Everyone can read these, through HappyView.

| Data                                                                                        | Repo           | Who writes                               |
| ------------------------------------------------------------------------------------------- | -------------- | ---------------------------------------- |
| DJ stats, sets, Picks, shared playlists (`dj.profile`, `dj.set`, `dj.picks`, `dj.playlist`) | The DJ's       | The DJ, with locallibrary                |
| rekordbox settings and player keys (`locallibrary.settings`, `locallibrary.keybinds`)       | The account's  | Its owner, with locallibrary             |
| Shows (`community.lexicon.calendar.event` and `show`)                                       | The DJ's       | The DJ                                   |
| Follows (`follow`)                                                                          | The follower's | The follower                             |
| Press kits (`epk`)                                                                          | Root's         | Root, when a press kit manager publishes |
| Verifications (`app.bsky.graph.verification`)                                               | Root's         | Root, after an admin acts                |
| Where old project pages went (`performer.formerly`)                                         | Root's         | Root, once, by the move script           |
| Bluesky display names and pronouns (`app.bsky.actor.profile`)                               | The account's  | The account, here or in any Bluesky app  |

The app also reads two kinds of record it never shows: press kit managers' Bluesky follows (`app.bsky.graph.follow`), and the bug report space (`app.userinput.space`), which userinput.app writes.

## Records in spaces

Root is the authority of every space in this table except the planner. Staff read these through the app.

| Data                                                               | Space                                            | Who writes                                       | Who reads                       |
| ------------------------------------------------------------------ | ------------------------------------------------ | ------------------------------------------------ | ------------------------------- |
| Requests (`moderation.request`)                                    | Moderation, in the requester's repo              | The requester, or root for them                  | Staff                           |
| Decisions                                                          | Moderation, in root's repo                       | Root                                             | Staff                           |
| Staff roles (`staff.role`)                                         | Staff                                            | Root                                             | Staff                           |
| Audit entries (`audit.entry`)                                      | Audit, in the actor's repo and in root's         | The actor and root                               | Staff                           |
| Booking threads                                                    | One per thread, each party in their own repo     | Each party, or root for them                     | The thread's members            |
| Planner                                                            | The promoter's own, under their DID              | The promoter                                     | The promoter                    |
| A performer's booking details (`performer.details`)                | One per performer                                | Root                                             | The app only                    |
| A press kit's private part                                         | One per press kit                                | Root                                             | Managers and people they let in |
| Press kit requests and grants (`epk.request`, `epk.grant`)         | The performer's request space                    | Askers, or root for them; root writes grants     | Its press kit managers          |
| Press kit drafts (`epk.draft`)                                     | The performer's backstage, in each writer's repo | Managers, or root for them                       | Its press kit managers          |
| Who a performer, party or venue is (`performer`, `party`, `venue`) | Its own space, at the key `self`                 | Root, for the people allowed to edit it or staff | Its members                     |
| Its people (`people.*`) and listing status (`listing.status`)      | The same space                                   | Root, for its people or staff                    | Its members                     |
| Events (`event`)                                                   | The party's space                                | Root, for `events.manage` holders or staff       | Its members                     |
| Venue approvals (`venue.approval`)                                 | The venue's space                                | Root, for `venue.approve` holders or staff       | Its members                     |

Anyone signed in can add a venue. Changing a venue, performer or party takes `page.edit`, and only staff set the listing status.

## Space policies

Every space is a `com.atproto.memberspace.policy` with `publicRead: false`. Reads always go by member list. Writes do too, except where anyone may write (`publicWrite: true`).

| Space                       | Who reads                  | Who writes                |
| --------------------------- | -------------------------- | ------------------------- |
| audit                       | staff                      | anyone, their own entries |
| moderation                  | staff                      | anyone, to file a request |
| staff                       | staff                      | root                      |
| booking (per thread)        | the promoter and managers  | the same members          |
| planner (personal)          | its owner                  | its owner                 |
| epk (per press kit)         | managers and people let in | root                      |
| epkRequests (per performer) | press kit managers         | anyone, to ask            |
| backstage (per performer)   | press kit managers         | press kit managers        |
| performer, party, venue     | its people                 | the people who write      |

## The audit log

The app records every action: signing in and out, requests and their revisions, withdrawals and decisions, direct edits, visibility, manager and role changes, booking messages and status changes, planner changes, and its own bootstrap. Each entry is written three times:

1. Locally, in an outbox row with a SHA-256 hash chain (`hash = sha256(canonical(entry ∪ {prev}))`).
2. In the actor's repo in root's audit space, with the actor's OAuth session.
3. In root's repo in the same space, under the same record key, with the chain fields (`seq`, `prev`, `hash`).

Failed writes retry with exponential backoff. The syncer reads both copies back and marks each verified only when it matches the chained entry, so a copy edited later shows as failed. If the local database is lost, the log is rebuilt from root's copies.

A refused attempt, like someone who isn't a moderator approving a request, is recorded with the outcome `denied`. Booking messages are recorded without what they say. Staff who open someone else's page in edit mode write a `page.editAsStaff` entry before the editor draws, and a page save lists each changed field with its value before and after.

### Accounts without spaces

An account whose PDS doesn't run the spaces alpha can still sign in. Root files its requests and messages for it (`onBehalfOf`), and its audit entries say its server can't keep a copy.

`/dashboard/account/data` shows these people what root holds for them: requests, booking inquiries and messages, press kit access requests and drafts. They can delete any of it, one record or a whole kind. The server deletes a record only when both the index and the record name the signed-in account in `onBehalfOf`, and writes a `record.delete` audit entry.

What a deletion leaves behind:

- An open request leaves the index, as if withdrawn.
- A decided request keeps its row without what it said (`deletedAt`). The decision stands, and a declined press kit request can't be asked again.
- A booking message leaves its thread.

Audit entries can't be deleted, because root's copies form the hash chain. Booking status changes can't either, since they set the thread's status for both sides.

## Mix tracklists

A tracklist is a JSON blob on a mix in a performer section, at most 1 MB, in the `locallibrary.mix-report` format, version 1 or 2 (`src/lib/mix/schema.ts`). The format carries no file paths, comments or ratings, and cover art is embedded as small `data:` images.

The form validates a tracklist and writes it back out without unknown fields. A DJ's goes to their own PDS with their profile. One that's already saved is kept by CID and not fetched again. To show one, the app reads it with `com.atproto.sync.getBlob` from the repo that holds it, validates it, and caches it in memory. Each mix with a tracklist has a page at `/@<handle>/mixes/<n>` (`src/lib/server/mix-page.ts`).

### Linked sets

A mix can link one of the DJ's sets: `set` is a `com.atproto.repo.strongRef` to a `dj.set` in their repo. The profile form lists the DJ's sets from HappyView and posts the chosen set's URI and CID, and the CID pins that version. When the profile is saved, each newly linked set has to be one the directory serves, by that DJ (`SetService.assertLinkable`). Later the profile says when a linked set has changed or is gone.

### plyr.fm recordings

A mix whose link is a plyr.fm track (`https://plyr.fm/track/<id>`) gets a `recording`, a strongRef to the track's `fm.plyr.track` record, when the profile is saved (`withRecordings` in `src/lib/server/services/mix-recordings.ts`). The app asks plyr.fm's API for the track's record and keeps it only when it's in the DJ's repo, so the DJ hosts the audio. A link that's already published keeps its recording without asking again.

The tracklist page plays the first of these it has: the mix's recording, its linked set's recording, its link. So the tracklist follows a plyr.fm mix in the page's own player. The player reads the record through HappyView at the version the mix points at and plays its `audioUrl` from plyr's CDN. It asks plyr.fm's API only for the ID plyr's own player takes, for a track whose file isn't public.

## Sync

The app is a space syncer. For each space it watches:

1. It asks the space's host (the authority's PDS) for a credential with `authorizeSpaceSync`. The request carries a fresh delegation token from root's PDS and the `did:key` of a new P-256 key. The credential is bound to that key, and the app signs every request with it (RFC 9421).
2. It lists the space's writers with `listWriters`.
3. It pulls each writer's oplog with `listRepoOps` and checks the result against the repo's LtHash commit. When that can't work, it downloads the whole repo with `getRepo`, a STAR archive of at most 256 MiB.

A record nested more than 32 levels deep is left out of the local copy. A repo that has left the writer list keeps the records already synced from it.

### What the app checks

Commits and records aren't signed. The repo's host adds a MAC (an HTTP message signature) to the commit or record header of each response, keyed with a secret for that one request and derived from the author's `#atproto_kem` key. When a MAC fails, the app fetches the author's DID document once more, in case the key rotated. An account with no KEM key in its DID document can't be synced, and the System page says so.

### Deleted spaces and failures

A deleted space is dropped with everything derived from it. One recreated under the same URI syncs from scratch.

One failing repo doesn't hold back the rest of its space. The pass carries on, and the repo is retried alone, after a minute at first and doubling up to an hour. A writer whose account is taken down, suspended or deactivated is skipped the same way, and the System page shows why. When it's the space's authority that is taken down or deactivated, the space is only suspended and its local copy stays.

A record can sync but fail to reach the app's tables, like an inquiry read while the directory is down. It waits on the same schedule and shows on the System page until it goes through ([ADR 0009](../../../docs/adr/0009-synced-records-queue-for-projection.md)).

### Notifications

The app polls, and it also registers for each space's updates. Each credential request names the app's `PUBLIC_URL` and a random token the app keeps for that space. The host checks both with `confirmRegistration` before registering. A registration lasts as long as its credential, so polling keeps it alive.

The host posts each update to `notifySpaceUpdate` with the token, and the app syncs the space. If the notice says the space was deleted or the registration lapsed, the app asks for a fresh credential first, and drops the space only when the authority refuses with `SpaceDeleted`. A host that can't confirm the endpoint leaves the space on polling.

### Group spaces

Group spaces are never synced. Pages read them from the group's host through the group's shared session, and that read registers the space for notices. A notice makes the app read what the writer changed since the last one and tell whoever each collection's teller in `src/lib/server/groups/tellers/` names. Nothing from the records is kept ([diagram](diagrams/spaces.md#group-notices)).

Two flags turn this off. With `pauseGroupReads` on, pages say those spaces can't be read right now and don't ask the host. With `pauseGroupNotifications` on, notices are answered and nothing is read.

### Authority rules

Records are validated against their lexicons, and a record only counts from an author allowed to write it:

- Decisions, roles and booking details count only from root.
- A press kit's grants count only from their space's authority. In a performer's request space, they count only for that performer's press kits.
- Drafts count only from the performer's current press kit managers.
- A booking thread's performer comes from root's opening record, whatever the inquiry says. The show announced from a thread comes only from root's status records.
- Booking records from people outside the thread are ignored.
- A booking status record counts only when the thread's rules allow its author that move ([ADR 0008](../../../docs/adr/0008-booking-status-follows-the-rules-not-record-dates.md)).
