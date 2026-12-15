# Acts, parties and venues are Atmosphere groups

[0003](0003-profiles-in-repos-performers-in-spaces.md) put everything several people share in a space whose authority is the root account, so an act or party had no identity of its own. Other apps couldn't see who it was, it owned none of its records, and the root wrote everything for everyone. An [Atmosphere group](https://tangled.org/atmospheregroups.org/spec/blob/6bb0f3a81381722e627432a0d3473cc12e31f0a1/spec.md) is an account several people run: it has its own DID and repo on a group host, its members sign in with their own accounts, its roles say who does what, and apps keep their records in modality spaces under it. This supersedes 0003 and [0016](0016-names-repeat-keys-and-handles-identify.md), and amends [0002](0002-shared-press-kits-in-root-owned-spaces.md), [0004](0004-hidden-members-speak-as-the-act.md), [0011](0011-booking-details-stay-out-of-the-performer-space.md), [0012](0012-pages-follow-what-people-look-at-and-link-to-each-other.md), [0014](0014-venue-blocks-are-silent.md) and [0015](0015-private-events-open-from-a-link-token.md).

## What becomes a group

Each act and party is a group, and so is a venue once an owner's claim is confirmed. Its shared records live in Local Network's space under the group (`computer.localnetwork.space.performer`, `space.party` or `space.venue`, key `self`), with the group host as authority. Its public records (shows, press kits, events, documents) go in the group's own repo, so other apps see the act as their author, and attribution's `via` gets a group value. The listing stays a root record keyed by the group DID, since it carries staff approval. The root keeps what a group member mustn't be able to read, because any admin can give themselves a role that reads any group space: booking details, booking threads, press kit grant and request spaces, private event tokens, and the private spaces staff read.

A DJ is already their own DID with their own repo, so a DJ's own backstage space stays root-owned, shared with their managers, as before. Members who hide are left off every public page. The group's roster is readable by every member, so a hidden member is hidden from everyone but the act's group, promoters granted its press kits, and staff.

## Hosting and keys

Local Network runs [group-host](https://github.com/bluesky-social/group-host/tree/5d2e5d41437ce112ea5bbcbf0f6baaa3c20ec92d) for the groups it creates, and an act or party can bring a group it already has on another host. The host holds one rotation key for every group it creates, kept like the root's. A group's own recovery keys outrank it and can undo its changes for 72 hours, and a group can move to another host, so running the host gives Local Network no hold over a group. Join requests, the moderation queue and app sessions don't move with it, so a group that moves grants Local Network again. This is the key custody answer [0012](0012-pages-follow-what-people-look-at-and-link-to-each-other.md) left to a design doc.

Each group the host creates gets an address under its `HANDLE_DOMAIN`, `groups.localnetwork.computer`, kept for good, and that address is its handle unless the group takes one on its own domain. That's one wildcard DNS record, with certificates issued only for names the host says are its own.

## Venues

A venue is a root record until an owner's claim is confirmed. Then it becomes a group with that owner as admin. Picking a place from OpenStreetMap or a backfill never creates a group, so every group has someone running it. Unclaimed venues merge as before, and a claimed venue absorbs an unclaimed one. Of two claimed venues, the older group stays and the other's DID goes into the survivor's `formerly`.

Groups can't merge, and deleting one needs its own admin. So the absorbed venue's admin confirms the merge. Local Network invites its members to the surviving group, copies its blocks there, writes `formerly`, and the confirmation deletes the absorbed group, which tombstones its DID unless a steward holds a recovery key. A handle on the venue's own domain moves to the survivor once its DNS does. Its address under `HANDLE_DOMAIN` can't move. Anything that still names the old DID is read through `formerly`.

## Capabilities and roles

Every access check asks for a capability, never a role name. A role is only a named set of capabilities, mapped onto a group role, and a person's capabilities are the union of their roles'. A one-off set for one person is a role of its own. Local Network's record for each member under the group keeps only `hidden` and `via`.

A group role's `permissions` take only atproto's permission grammar, and the host refuses Local Network's capability names there (`ScopeNotHeld`). So each role's capability set is a `computer.localnetwork.role` record in Local Network's space under the group, whose record key is the group role's id and whose `capabilities` is an array of capability names such as `presskits.manage`, `shows.manage` and `bookings.answer`. The standard roles (member, manager, host, cohost, door, owner, booking manager) are written from the app's presets when Local Network's space is made, and a custom role's record is written when the role is made. What the host itself enforces (admitting, ejecting, assigning roles, configuring the group) stays in the role's `permissions`, in the host's own vocabulary.

## Local Network's session

Each group Local Network creates grants it a shared session at creation. Local Network checks the person's capabilities before every write through it, since the host only checks its own vocabulary. Staff act through the same session, and the audit log records them; the host's log shows only Local Network. A group that ends the grant loses the features that need it, and the site says Local Network is disconnected.

Local Network's own account joins each group as a member with a `bot` role of its own and approves the grant itself. A grant belongs to whoever approved it and ends when they leave, so a person-approved grant would drop every act whose manager leaves. The bot role can manage members, write Local Network's collections in the group's repo and write Local Network's space. It never holds `group.configure`. Its `canAssign` is `member` and Local Network's roles: admitting someone writes a membership that must hold `member`, and without `admin` in the set it can't take admin from anyone or eject the last admin. Removing the role cuts Local Network off.

The bot never makes spaces. The host lets a role make one only with `space:*?manage=create`, which covers every space type, so a bot role that made Local Network's spaces could make any other app's too. Instead the founder's session, whose admin role already holds that, makes Local Network's space when the group is created, and Local Network uses that session for nothing else. A grant's scopes are fixed when it's approved, and a write scope for a space is kept only once the space exists, so the bot approves its grant after the space is made. Every Local Network space's policy names the permissions of the bot role, since a role's group-wide grants don't reach inside a space. A group brought from another host has its admin admit the bot and approve Local Network once in that host's console, and Local Network makes its space through the session that approval gives it.

## Reading and notifying

Nothing from a group is synced or stored. Pages read group spaces on demand. Local Network registers for each space it reads, and the host then calls its `notifySpaceUpdate` for every write there, from Local Network or any other app.

A notice names a writer and revisions, not a record. Local Network keeps one cursor per registered space, each writer's last revision, and reads what changed since it to decide who to notify. Writes to a group's public repo send no notice, so Local Network follows the records it notifies about there through Jetstream. A registration lasts as long as its ten-minute credential, and the first write after it lapses answers `registrationExpired`, which renews it.

## Publishing from locallibrary

locallibrary publishes a set as an act without the DJ ever seeing groups, sessions or DIDs. It hands the set to the website, which checks the DJ's capability and writes it to the act's repo through Local Network's session. A set played under the DJ's own name still goes to their DJ account.

## Names and addresses

Names repeat, as before: a display name can be shared, and a page's name part is only there to read and redirects after a rename. Acts, parties and claimed venues are identified by their group DID. One with a handle is at `/@<handle>`, the same as a person, and one without is at `/act/<did>/<name>`, `/party/<did>/<name>` or `/venue/<did>/<name>`. An unclaimed venue keeps its key. Wherever two of the same name could be confused, a second line still shows the city and a few member avatars.

## Considered options

- Root-owned spaces, as in 0003: an act has no identity of its own, and other apps can't see or write its records.
- An account per act on an ordinary PDS: several people would share one login. A group gives each of them their own sign-in.
- Only groups on another host, such as Grain's: Local Network couldn't start an act.
- Venues stay root records and can link a group: the venues people run would work differently from acts and parties.
- Every venue a group from the start, with staff as admin until a claim: every map pick mints an empty group, and groups can't merge.
- A DJ's own group: a second identity for every DJ, which nobody asked for.
- Capabilities in a role's `permissions`: the host refuses them. As an extra field on the role: any app or console that rewrites the role drops it.
- Per-person capability changes in the member record: who can do what would live in two places.
- Staff as a `staff` role in every group: they'd show in a roster every member reads.
- A grant approved by a group admin: it ends when they leave, and the host logs Local Network's actions as theirs.
- A bot role with admin powers: it can eject the last human admin.
- The bot making Local Network's spaces: its role would need `space:*?manage=create`, which lets it make spaces of any type ([group-host spike](../research/group-host-spike.md#3-creating-the-group-and-local-networks-space)).
- The root writing an act's public records: the act owns none of them, and other apps see the root as their author.
- Booking details and link tokens in group spaces: any admin can give themselves a role that reads them.
- Copying a group's records into the site's database when its host notifies: a reread costs one request, and a copy is one more thing to keep in step.

## Consequences

- The site needs a group client (signing in as a group, keeping its shared session), a reader for group spaces, the `org.atgrp` lexicons pinned in `lexicons/network.json`, and a fake group host for tests.
- HappyView keeps act and party records from group repos. It can't index group spaces, since it refuses `org.atgrp.policy`.
- The spec and spaces are both in beta. The site reads a small part of `org.atgrp` (declaration, membership, role, policy), pinned in one place, so a breaking change shows up there.
- Approving a grant, acting as the group and creating one for someone are group-host's own internal methods. That's fine on the host Local Network runs. A group on another host is approved in its console.
- A public client's grant lapses after 14 days without a refresh, and the site's client is public. A quiet group's grant needs a refresh before then, or the site becomes a confidential client, whose grants last 90 days.
