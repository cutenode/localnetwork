# How data is stored

Who writes each record, where it's kept and who can read it, then the audit log, mix tracklists and how the app syncs spaces. [Where writes go](diagrams/overview.md#where-writes-go) and [Where reads come from](diagrams/overview.md#where-reads-come-from) draw the same thing, and each lexicon's `description` in [`lexicons/`](../../../lexicons/README.md) says it for its own record.

| Data                                                                                                                 | Where                                                             | Who writes                               | Who reads               |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------- | ----------------------- |
| Where old project pages went (`computer.localnetwork.performer.formerly`)                                            | Root account's public repo                                        | Root, once, by the move script           | Everyone, via HappyView |
| DJ stats, sets, Picks and shared playlists (`computer.localnetwork.dj.profile`, `dj.set`, `dj.picks`, `dj.playlist`) | The DJ's own public repo                                          | The DJ, with locallibrary                | Everyone, via HappyView |
| rekordbox settings (`computer.localnetwork.locallibrary.settings`)                                                   | The DJ's own public repo                                          | The DJ, with locallibrary                | Everyone, via HappyView |
| Player keys (`computer.localnetwork.locallibrary.keybinds`)                                                          | The account's own public repo                                     | Its owner, with locallibrary             | Everyone, via HappyView |
| Requests (`computer.localnetwork.moderation.request`)                                                                | Requester's repo in the root's moderation space                   | Requester, or root on their behalf       | Staff (via the app)     |
| Decisions                                                                                                            | Root's repo in the moderation space                               | Root                                     | Staff                   |
| Staff roles (`computer.localnetwork.staff.role`)                                                                     | Root's repo in the staff space                                    | Root                                     | Staff                   |
| Verifications (`app.bsky.graph.verification`)                                                                        | Root account's public repo                                        | Root, after admin action                 | Everyone, via HappyView |
| Private booking details                                                                                              | Root's repo in the performer's booking details space              | Root                                     | Via the app only        |
| Audit entries (`computer.localnetwork.audit.entry`)                                                                  | Both the actor's repo and the root's repo in the audit space      | Actor and root                           | Staff                   |
| Booking threads                                                                                                      | One booking space per thread; each party writes in their own repo | Each party, or root on their behalf      | Thread members only     |
| Planner                                                                                                              | A personal planner space under the promoter's own DID             | The promoter                             | The promoter only       |
| Press kits (`computer.localnetwork.epk`)                                                                             | Root account's public repo                                        | Root, when a press kit manager publishes | Everyone, via HappyView |
| Shows (`community.lexicon.calendar.event` + `computer.localnetwork.show`)                                            | The DJ's public repo                                              | The DJ                                   | Everyone, via HappyView |
| Follows (`computer.localnetwork.follow`)                                                                             | The follower's public repo                                        | The follower                             | Everyone, via HappyView |
| Press kits' private part                                                                                             | One space per press kit under the root                            | Root                                     | Its managers, granted   |
| Press kit requests (`computer.localnetwork.epk.request`)                                                             | The performer's request space under the root                      | Askers, or root on their behalf          | Its press kit managers  |
| Press kit grants (`computer.localnetwork.epk.grant`)                                                                 | The performer's request space under the root                      | Root, when a manager lets someone in     | Its press kit managers  |
| Press kit drafts (`computer.localnetwork.epk.draft`)                                                                 | Each writer's repo in the performer's backstage space             | Managers, or root on their behalf        | Its press kit managers  |
| People in acts, parties and venues (`computer.localnetwork.people.*`)                                                | One space per performer, party or venue under the root            | Root, for its people or staff            | Members (staff via app) |
| Directory listing status (`computer.localnetwork.listing.status`)                                                    | The same space                                                    | Root, after staff action                 | Members (staff via app) |
| Who a performer is (`computer.localnetwork.performer`)                                                               | The performer's space, at the key `self`                          | Root, for page.edit holders or staff     | Members (staff via app) |
| A performer's booking details (`computer.localnetwork.performer.details`)                                            | One booking details space per performer under the root            | Root                                     | Via the app only        |
| Venues (`computer.localnetwork.venue`)                                                                               | The venue's space, at the key `self`                              | Root, for anyone signed in or staff      | Members (staff via app) |
| Parties (`computer.localnetwork.party`)                                                                              | The party's space, at the key `self`                              | Root, for page.edit holders or staff     | Members (staff via app) |
| Events (`computer.localnetwork.event`)                                                                               | The party's space                                                 | Root, for events.manage or staff         | Members (staff via app) |
| Venue approvals (`computer.localnetwork.venue.approval`)                                                             | The venue's space                                                 | Root, for venue.approve or staff         | Members (staff via app) |
| Bluesky display names and pronouns (`app.bsky.actor.profile`)                                                        | The account's own public repo                                     | The account, in any Bluesky app or here  | Everyone, via HappyView |
| Managers' Bluesky follows (`app.bsky.graph.follow`)                                                                  | The manager's public repo                                         | The manager, in any Bluesky app          | The app, via HappyView  |
| The bug report space (`app.userinput.space`)                                                                         | Its owner's public repo on userinput.app                          | userinput.app                            | The app, via HappyView  |

## Space policies

Space policies (every space is a `com.atproto.memberspace.policy` with `publicRead: false`; a public write policy is `publicWrite: true`):

| Space                       | Read policy                       | Write policy                                |
| --------------------------- | --------------------------------- | ------------------------------------------- |
| audit                       | member list (staff)               | public (everyone records their own entries) |
| moderation                  | member list (staff)               | public (everyone can file requests)         |
| staff                       | member list (staff)               | member list (root)                          |
| booking (per thread)        | member list (promoter + managers) | member list                                 |
| planner (personal)          | member list (owner)               | member list                                 |
| epk (per press kit)         | member list (managers, granted)   | member list (root)                          |
| epkRequests (per performer) | member list (press kit managers)  | public (anyone can ask)                     |
| backstage (per performer)   | member list (press kit managers)  | member list (press kit managers)            |
| performer, party, venue     | member list (its people)          | member list (people who write)              |

## The audit log

Every action (sign-in/out, submissions, revisions, withdrawals, decisions, direct edits, visibility changes, manager and role changes, booking messages and status changes, planner changes, system bootstrap) is recorded:

1. Locally first, in an outbox row with a SHA-256 hash chain (`hash = sha256(canonical(entry ∪ {prev}))`).
2. In the actor's own repo inside the root's audit space, written with the actor's OAuth session.
3. In the root account's repo in the same space, with the same record key and the chain fields (`seq`, `prev`, `hash`).

Failed writes retry with exponential backoff. The syncer reads both copies back from the network and marks them _verified_ only if their content matches the chained entry; a copy edited later is flagged _failed_. If the local database is lost, the log is rebuilt from the root's chained copies.

Denied attempts (e.g. a non-moderator trying to approve) are recorded with outcome `denied`. Booking message contents are never copied into the audit log, only metadata.

Staff opening a page they aren't one of the people of in edit mode (Edit as staff) write a `page.editAsStaff` entry before the editor draws, and a page save lists each field it changed with its value before and after, as a revised request does.

Accounts whose PDS doesn't run the spaces alpha can still sign in: the root files their requests and messages on their behalf (`onBehalfOf`), and their audit entries are marked "no spaces support".

They see what the root holds for them at `/dashboard/account/data` (requests, booking inquiries and messages, press kit access requests and drafts) and can delete any of it, one at a time or a kind at once. The server deletes a record only when both the index and the record itself name the signed-in account in `onBehalfOf`, and records a `record.delete` audit entry.

An open request then leaves the index, as if withdrawn; a decided one keeps its row without what it said (`deletedAt`), so its decision stands and a declined press kit request can't be asked again; a booking message leaves its thread. Audit entries can't be deleted there, since the root's copies form the hash chain, and neither can booking status changes, which set the thread's status for both sides.

## Mix tracklists

A tracklist is a JSON blob (`application/json`, at most 1 MB) on a mix in a performer section, following the `locallibrary.mix-report` format, version 1 or 2 (schema in `src/lib/mix/schema.ts`). The form validates it and re-serializes it (dropping unknown fields); a DJ's goes to their own PDS with their profile, and one already saved is kept by CID without being fetched again. Tracklists are read with `com.atproto.sync.getBlob` from the repo that holds them, validated, and cached in memory. Each mix with one has its page under its DJ's profile, `/@<handle>/mixes/<n>` (`src/lib/server/mix-page.ts`), which the Mixes tab's Tracklist button links. The format carries no file paths, comments, or ratings; cover art is embedded as small `data:` images.

A mix can also link a set (`set`, a `com.atproto.repo.strongRef` to a `computer.localnetwork.dj.set` in the DJ's own repo), alongside its tracklist. The profile form offers the DJ's own sets, which it reads from HappyView, and posts the set's URI and CID; the CID pins the version that was picked. When a profile is saved, each newly linked set must be one the directory serves, by the DJ (`SetService.assertLinkable`). The profile looks the sets up in HappyView and says when one has changed since it was linked (a different CID) or is gone.

A mix whose link is a plyr.fm track (`https://plyr.fm/track/<id>`) also gets a `recording` (a strongRef to the track's `fm.plyr.track` record) when a profile is saved (`withRecordings`, `src/lib/server/services/mix-recordings.ts`). The app asks plyr.fm's API for the track's record and keeps it only when it's in the DJ's repo, so the DJ hosts the audio. A link that's already published keeps its recording without asking again, and any other mix has none. The tracklist page plays the mix's recording first, then its linked set's, then its link, so the tracklist follows a plyr.fm mix in the page's own player. The player reads the record from the DJ's repo through HappyView, at the version the mix points at, and plays its `audioUrl` from plyr's CDN; plyr.fm's API is asked only for the ID its own player takes, for a track whose file isn't public.

## Sync

The app is a space syncer. For each watched space it asks the space host (the authority's PDS) for a space credential with `authorizeSpaceSync`, sending a fresh delegation token from the root's PDS and the `did:key` of a new P-256 key the credential is bound to, and signs every request with that key (RFC 9421).

It enumerates writers with `listWriters`, pulls each repo's oplog with `listRepoOps`, and checks the result against the repo's LtHash commit, falling back to a full download (`getRepo`, a STAR archive, read up to 256 MiB) when needed. A record nested deeper than 32 levels is left out of the local copy, whichever way it arrives.

A repo the listing says left the writer set (a member removed, or no longer allowed to write) keeps the records already synced from it.

### What the app checks

Commits and records aren't signed: the repo host MACs the commit or record header of each response (an HTTP message signature) with a secret shared for that one request, derived from the author's `#atproto_kem` key. When a MAC fails, the app refetches the author's DID document once, in case the key rotated. Accounts whose DID document has no KEM key can't be synced, and the system page says so.

### Deleted spaces and failures

A deleted space is dropped with everything derived from it, however often the authority says so, and a space recreated under the same URI syncs from scratch.

A repo that fails doesn't hold back the others: the pass carries on through the space's later pages, and the repo is retried on its own, after a minute at first and at most an hour once it keeps failing. A writer whose account is taken down, suspended, or deactivated is skipped the same way without failing the pass, and the system page shows why. A space whose authority is taken down or deactivated is only suspended, so its local copy stays.

A record whose projection into the app's tables fails, such as an inquiry read while the directory is down, waits on the same schedule and shows on the system page until it goes through ([ADR 0009](../../../docs/adr/0009-synced-records-queue-for-projection.md)).

### Notifications

It also registers for each watched space's updates, and polls. Each credential request names the app's `PUBLIC_URL` and a random token the app keeps for that space; the host checks both with `confirmRegistration` before registering, and the registration lasts as long as the credential, so polling keeps it up. The host posts each update to `notifySpaceUpdate` with that token, and the app syncs the space. A notice that the space was deleted or the registration lapsed makes the app ask for a fresh credential first, and only the authority refusing it with `SpaceDeleted` drops the space. A host that can't confirm the endpoint leaves the space on polling.

### Group spaces

Group spaces are never synced: reading one through the group's shared session registers it the same way, and a notice for it reads what its writer changed since the last one, telling whoever each collection's teller in `src/lib/server/groups/tellers/` says, without keeping anything from the records ([diagram](diagrams/spaces.md#group-notices)). Pages read a group's spaces the same way, from the group's host through its session, and while the `pauseGroupReads` flag is on they say those spaces can't be read right now without asking the host. While the `pauseGroupNotifications` flag is on, those notices are answered and nothing is read.

### Authority rules

Records are validated against the lexicons, and authority rules are enforced: only root-authored decisions, roles, and details count, a press kit's grants count only from their space's authority (in a performer's request space, only for a press kit of that performer) and drafts only from its current press kit managers, a booking thread's performer comes from the root's opening record rather than the inquiry, the show announced from it only from the root's status records, booking records from non-participants are ignored, and a booking status record counts only when the thread's rules allow its author that move ([ADR 0008](../../../docs/adr/0008-booking-status-follows-the-rules-not-record-dates.md)).
