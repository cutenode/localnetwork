# group-host against Local Network: a local spike

[ADR 0022](../adr/0022-acts-parties-and-venues-are-atmosphere-groups.md) moves acts, parties and claimed venues onto [Atmosphere groups](https://tangled.org/atmospheregroups.org/spec/blob/6bb0f3a81381722e627432a0d3473cc12e31f0a1/spec.md) on a [group-host](https://github.com/bluesky-social/group-host/tree/5d2e5d41437ce112ea5bbcbf0f6baaa3c20ec92d) that Local Network runs. This spike ran that host in the local dev network ([#1081](https://github.com/cutenode/localnetwork/pull/1081)) and drove it with the website's own OAuth client, space reader and HappyView ([LOC-1209](https://linear.app/localnetwork/issue/LOC-1209)).

Most of ADR 0022 holds up. Local Network's client signs in as a group, its own account can join with a `bot` role and approve its own grant without a browser, a `computer.localnetwork.space.performer` space works under an `org.atgrp.policy`, the website's existing space reader reads it with a delegation token from the group session, and the host calls `notifySpaceUpdate` for group and member writes. Five things change the plan:

1. The bot role has to be able to assign `member`, or it can't admit anyone.
2. Making a space needs `space:*?manage=create` on the role, which lets the bot make spaces of any type, not just Local Network's.
3. A scope that asks for several `manage=` operations is kept only if every one is held, so the group session asks for each on its own.
4. HappyView in the dev network refuses to call group-host, so nothing from a group's repo reached the directory here.
5. A DJ approving a native client as the act sees the host's approval page and gets nothing beyond `atproto`, which confirms that locallibrary should publish through the website.

## How it was run

- group-host 0.8.0 at commit `5d2e5d41` (its `/xrpc/_health`), the image #1081 builds, on `http://localhost:2584` with #1081's settings: `HANDLE_DOMAIN` left at `.test`, no `PROVISIONING_CLIENTS`.
- A second container from the same image on `:2585` with `PROVISIONING_CLIENTS=*` and `HANDLE_DOMAIN=.groups.localnetwork.test`, for `provisionGroup` and a realistic handle domain.
- `tsx scripts/dev-network.ts --group-host` for the rest: the dev PLC and spaces PDS, the seeded accounts and HappyView 3.0.0-beta.25. `ada.test` starts the act, `neon.test` and `milo.test` join it, `pat.test` stands in for staff, and `localnetwork.test` (the root) is Local Network's own account.
- A scratch script, not committed, that calls the host the way the website would. It signs in with `NodeOAuthClient` and the website's `clientMetadata()` from [`oauth.ts`](https://github.com/cutenode/localnetwork/blob/a16df70b9/apps/web/src/lib/server/atproto/oauth.ts) (the loopback client, as in development), writes through `AgentRootClient`, reads spaces with `SpaceCredentialManager` and backfills with `HappyViewClient`. Where the host's console would act for a person, as when approving a sign-in, it calls the same host methods with service auth from that person's dev PDS. That's how the console and the `atgrp` command call them ([authorization.rs L203-L232](https://github.com/bluesky-social/group-host/blob/5d2e5d41437ce112ea5bbcbf0f6baaa3c20ec92d/crates/group-host/src/authorization.rs#L203-L232)).

The console wasn't run. It only signs people in where `CONSOLE_URL` is https at a public name ([config.md L28](https://github.com/bluesky-social/group-host/blob/5d2e5d41437ce112ea5bbcbf0f6baaa3c20ec92d/docs/reference/config.md#L28)), and the dev network isn't. So nothing here shows the approval page as a person sees it, only the data it draws from (`getAuthorization`), and the host's own OAuth leg to the member's PDS wasn't exercised.

The numbers and outputs below are from the fifth run on 2026-12-15 (02:06Z). Earlier runs found bugs in the script and the scope shape in item 3. Outputs are trimmed and tokens left out.

| #   | Item                                              | Result                                                                   | Changes                                                                                                    |
| --- | ------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| 1   | Signing in as a group with Local Network's client | Works, with group scopes                                                 | [LOC-1212](https://linear.app/localnetwork/issue/LOC-1212) needs its own scope set                         |
| 2   | A shared session, and acting for non-members      | Works with a bot role, after two fixes                                   | ADR 0022 "Local Network's session", LOC-1212                                                               |
| 3   | Creating the group and Local Network's space      | Works; `provisionGroup` needs configuration and an `rpc:` scope          | ADR 0022, LOC-1212, [LOC-1211](https://linear.app/localnetwork/issue/LOC-1211)                             |
| 4   | `notifySpaceUpdate`                               | Works for group and member writes                                        | None; [LOC-1213](https://linear.app/localnetwork/issue/LOC-1213) can go ahead                              |
| 5   | Recovery keys and handles                         | Works; handles don't resolve through the dev resolver                    | LOC-1211, [LOC-639](https://linear.app/localnetwork/issue/LOC-639)                                         |
| 6   | A native client holding a group session           | Works technically, not with the UX `llact` b needs                       | Confirms ADR 0022 "Publishing from locallibrary", [LOC-361](https://linear.app/localnetwork/issue/LOC-361) |
| 7   | Capabilities on group roles                       | Refused, as ADR 0022 expected; `computer.localnetwork.role` records work | None                                                                                                       |
| 8   | HappyView and the show and follow gates           | Doesn't work in the dev network; not tried in production                 | A dev-network follow-up to [LOC-1492](https://linear.app/localnetwork/issue/LOC-1492), LOC-1211            |

## 1. Signing in as a group

`NodeOAuthClient.authorize(<group DID>)` resolved the DID through the dev PLC to the host, found the host as its own authorization server, and sent a pushed request. `/oauth/authorize` answered `303` to `http://localhost:2584/authorize?request_uri=...`, the console's approval page, with `loginHint` set to the group DID. `ada.test` approved it with `approveAuthorization`, and the client's callback took the code. The token response names the group in `sub` and the approving member in `member`:

```json
{ "sub": "did:plc:ccifuc4q…", "member": "did:plc:yeba7g4s…", "token_type": "DPoP", "expires_in": 3600 }
```

`com.atproto.server.getSession` through that session answered `{"did": "did:plc:ccifuc4q…", "handle": "neon-tide.test", "active": true}`.

With the scopes the website asks a person for today (`SCOPES.full`), the group session got only `atproto`, the blob scopes and the calendar event and RSVP writes. The host withheld `include:computer.localnetwork.permissions`: it reads another app's permission set through its `_lexicon` DNS record ([signing-in.md L117-L127](https://github.com/bluesky-social/group-host/blob/5d2e5d41437ce112ea5bbcbf0f6baaa3c20ec92d/docs/design/signing-in.md#L117-L127)), and that set names the root's spaces anyway. So signing in as a group needs its own scope set, declared in the client metadata beside the personal one (PAR takes only declared scopes). The one this spike used, approved by the act's admin, was kept whole apart from the performer space writes, which no space existed for yet:

```text
atproto repo:computer.localnetwork.profile repo:computer.localnetwork.show repo:community.lexicon.calendar.event
space:computer.localnetwork.space.performer?collection=* space:computer.localnetwork.space.performer?manage=create
space:computer.localnetwork.space.performer?manage=update
space:org.atgrp.members?skey=self&collection=org.atgrp.membership&collection=org.atgrp.role
include:org.atgrp.authManageMembers include:org.atgrp.authManageAdmin
```

The host expands the `org.atgrp` sets into the scopes they hold, with the group's DID in place of `self`.

## 2. The shared session

ADR 0022's flow ran without a browser:

1. `ada.test`'s session wrote a `localnetwork` role (`bot: true`) and Local Network's roles (`manager`, `booking-manager`, `neon-solo`) to the members space.
2. The root called `org.atgrp.requestJoin` by service auth (`status: pending`), and `ada.test` admitted it with `roles: ["member", "localnetwork"]`.
3. The website's client started a sign-in, and the root approved it with `approveAuthorization` by service auth from its own PDS. The grant's `member` is the root's DID.

Two things had to change from the ADR's description before the bot could do its job:

- **It has to assign `member`.** Admitting someone is writing a membership, which must hold `member` (`MemberRole`, [member_writes.rs L220-L224](https://github.com/bluesky-social/group-host/blob/5d2e5d41437ce112ea5bbcbf0f6baaa3c20ec92d/crates/group-host/src/member_writes.rs#L220-L224)), and every role written must be in the writer's `canAssign` ([L231-L245](https://github.com/bluesky-social/group-host/blob/5d2e5d41437ce112ea5bbcbf0f6baaa3c20ec92d/crates/group-host/src/member_writes.rs#L231-L245)). With only Local Network's roles in `canAssign`, admitting `neon.test` failed with `NotAssignable: not yours to give or take: ["member"]`. With `member` added, the bot admitted `neon.test` as `member`, `manager` and `neon-solo` and `milo.test` as `member`.
- **It has to approve again once the space exists**, as the ADR says. The grant approved before the performer space existed held `space:computer.localnetwork.space.performer?manage=create` but no writes there, and writing failed with `ScopeMissing`. The grant approved after held `space:computer.localnetwork.space.performer?collection=*`.

What the bot couldn't do, with `member` in `canAssign`:

| Attempt                                                 | Answer                                                                               |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| give itself `admin`                                     | `NotAssignable: not yours to give or take: ["admin"]`                                |
| give `milo.test` `admin`                                | `NotAssignable: ["admin"]`                                                           |
| eject `ada.test`, the only admin                        | `NotAssignable: ["admin"]`                                                           |
| rewrite the group's `org.atgrp.about`                   | `ScopeMissing` for `space:org.atgrp.meta?collection=org.atgrp.about&action=update`   |
| add `include:org.atgrp.authManageAdmin` to its own role | `ScopeMissing` for `space:org.atgrp.members?collection=org.atgrp.role&action=update` |
| `addRecoveryKey` by service auth                        | `Forbidden: missing group.configure`                                                 |

**Acting for someone who isn't a member.** The bot's session wrote the act's profile, a show and its calendar event to the group's repo with `pat.test` standing in for staff. The host has no way to know who's behind the app: `listGroupTokens` shows each write as the root's, through the root's grant, and lists the grants by member:

```json
{
	"action": "created computer.localnetwork.show/3mmxo28ufaaa",
	"actor": { "handle": "localnetwork.test" },
	"member": "did:plc:prynubbp…",
	"client": { "name": "An app on this device" }
}
```

So the host lets the session do whatever the bot's roles allow, for anyone, and staff appear only in Local Network's own audit log, as ADR 0022 says. Each grant lasted 14 days (`expiresAt` 2026-12-29 for one made 2026-12-15), since the loopback client is public.

## 3. Creating the group and Local Network's space

`org.atgrp.internal.createGroup`, called as `ada.test` by service auth with `{handle: "neon-tide.test", displayName: "Neon Tide", joinPolicy: "approval"}`, made `did:plc:…` with `meta` and `members` spaces, roles `admin` and `member`, and `ada.test` holding both. Its DID document names the host (`http://localhost:2584`) as its `atproto_pds` and carries an `atproto_kem` key for space MACs. Signed out, `getGroup` answers only the DID and handle.

`provisionGroup`, which makes a group and signs the app in at once:

- On #1081's host it answered `UntrustedApp: http://localhost?scope=… is not an app this host makes groups for` ([provision.rs L72-L76](https://github.com/bluesky-social/group-host/blob/5d2e5d41437ce112ea5bbcbf0f6baaa3c20ec92d/crates/group-host/src/provision.rs#L72-L76)). Local Network's host needs its client id in `PROVISIONING_CLIENTS`, matched as written.
- On the second host it answered the group's `did`, `meta`, `members` and a `session` whose `member` is `ada.test`. The founder signs in to it by service auth, so the website would need `rpc:org.atgrp.internal.provisionGroup?aud=<host DID>` (or `createGroup`'s) in the person's own grant, the same kind of `rpc:` permission LOC-366 is waiting on. The grant it hands back is the founder's, so the bot still joins and approves its own afterwards.
- Its lexicon requires `handle`, so the website picks the group's address.

Then the bot made the performer space with `com.atproto.space.createSpace`:

```json
{
	"spaceType": "computer.localnetwork.space.performer",
	"skey": "self",
	"policy": {
		"$type": "org.atgrp.policy",
		"grants": [
			{ "role": "member", "read": true },
			{ "role": "manager", "read": true, "write": true },
			{
				"role": "localnetwork",
				"read": true,
				"write": true,
				"permissions": ["space:computer.localnetwork.space.performer?collection=*"]
			}
		]
	}
}
```

It answered `at:space/<group>/computer.localnetwork.space.performer/self`, `getSpace` returned the policy, and the host published it as `com.atproto.space.policy` in the space. The host doesn't need Local Network's schema to make a space of its type.

Two refusals came before that worked:

- **`space.create` is group-wide.** A role holds it only with `space:*?manage=create` ([rbac.rs L217](https://github.com/bluesky-social/group-host/blob/5d2e5d41437ce112ea5bbcbf0f6baaa3c20ec92d/crates/group-host/src/rbac.rs#L217)). With only `space:computer.localnetwork.space.performer?manage=create` on the bot role, the host withheld the scope. So a bot that makes Local Network's spaces can make spaces of any type. The other way is for the founder's `provisionGroup` session, which holds it as admin, to make the space at creation, so the bot role never needs it.
- **Each `manage=` operation is its own scope.** The host keeps a `manage=` scope only if the roles hold every operation in it ([oauth_scope.rs L130-L138](https://github.com/bluesky-social/group-host/blob/5d2e5d41437ce112ea5bbcbf0f6baaa3c20ec92d/crates/group-host/src/oauth_scope.rs#L130-L138)). Asking for `manage=create&manage=update` while the bot held only `create` withheld both.

## 4. `notifySpaceUpdate`

The website's `SpaceCredentialManager`, with its delegation tokens taken from the bot's session (`com.atproto.space.getDelegationToken`) and a notify registration for a local endpoint answering the website's two routes, got a credential lasting 10 minutes. Before registering, the host called `confirmRegistration` with the space, the token and a challenge. Then:

| Write                                                | Notice                                                                                  | In `listWriters` |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------- |
| the bot, as the group, in the space                  | `notifySpaceUpdate`, `update.$type: com.atproto.space.defs#repoWrite`, `repo` the group | yes              |
| `neon.test` (`manager`, writes) from their own PDS   | `notifySpaceUpdate`, `repo` neon                                                        | yes              |
| `milo.test` (`member`, read only) from their own PDS | none: the PDS stored it, the host didn't take it                                        | no               |
| the bot to the group's public repo                   | none                                                                                    | n/a              |

The notices match what the website's [`notifySpaceUpdate` route](https://github.com/cutenode/localnetwork/blob/a16df70b9/apps/web/src/routes/xrpc/com.atproto.space.notifySpaceUpdate/%2Bserver.ts) parses (`space`, `token`, `update.$type`). The website's `readRecord` read the group's record in the space from the host and `neon.test`'s from their PDS, both with their MACs checked, and `org.atgrp.internal.listSpaceRecords` returned the host's index of all of them. A lapsed registration (`registrationExpired`) wasn't tried, since it needs the 10-minute credential to run out first.

## 5. Recovery keys and handles

`addRecoveryKey` as `ada.test`, with a fresh secp256k1 `did:key`, answered `{}`. `listRecoveryKeys` then listed the steward's key and the host's, and the group's PLC data put the steward's key first:

```json
"rotationKeys": ["did:key:zQ3shiwm… (steward)", "did:key:zQ3shpgU… (host)"]
```

It needs `group.configure`, so the bot can't add one: a steward's key goes on through an admin.

A group's first handle is its address, one label under `HANDLE_DOMAIN`. On #1081's host that's `neon-tide.test`, and on the second `night-shift.groups.localnetwork.test` (its PLC `alsoKnownAs`). With `HANDLE_DOMAIN=.groups.localnetwork.test`, `checkAddress` takes only a single label (`an address is one label under .groups.localnetwork.test`). The host answers `/.well-known/atproto-did` by the request's `Host` (`did:plc:…` for `Host: neon-tide.test`) and `com.atproto.identity.resolveHandle`, and `GET /` at the address redirects to the console's group page (`302` to `/g/neon-tide.test`).

The website's `IdentityResolver` resolved the group DID to the host (PDS and KEM key) but gave its handle as `null`, and `resolveHandle('neon-tide.test')` returned `null`: in development `HANDLE_RESOLVER_URL` is the dev PDS, which knows only its own accounts. So `/@<handle>` for a group won't work in the dev network until handles resolve through the host. In production, a group's handle resolves as any handle does, through its `.well-known` file over https, which needs the wildcard DNS record and the certificates the host approves through `/tls/ask`.

## 6. A native client

A loopback client registered with a portless redirect (`http://127.0.0.1/oauth/callback`), as locallibrary would register, signed in as the act. The host accepted it. `getAuthorization` as `neon.test` shows what the approval page would draw: the app as "An app on this device", the group by its display name and handle, the DJ's roles (`member`, `manager`, `neon-solo`), and every requested scope listed as `granted` or `withheld`. With only Local Network's roles, which carry no host permissions, the grant was `atproto` alone. `milo.test`'s was the same.

So locallibrary can hold a group session, but the DJ goes through the host's approval page, which names the group, roles and scopes, and the DJ's roles would also need host permissions such as `repo:` writes for the session to publish anything. `llact` b needs the DJ to see only "publish as <act>". This confirms ADR 0022's choice that locallibrary hands the set to the website, which writes through its own session.

## 7. Capabilities on group roles

Writing a role whose `permissions` are capability names failed:

```text
ScopeNotHeld: your roles do not hold presskits.manage, to give it
```

The host reads every permission by atproto's grammar, and a name that isn't one is no scope ([member_writes.rs L271-L285](https://github.com/bluesky-social/group-host/blob/5d2e5d41437ce112ea5bbcbf0f6baaa3c20ec92d/crates/group-host/src/member_writes.rs#L271-L285)). The same role with an extra `capabilities` field was stored, but ADR 0022 already rejects that because any other app or console that rewrites the role drops it. A role made for one person (`neon-solo`) works like any other: the bot gave it to `neon.test` alone.

Local Network's own records worked as the ADR has them: the bot wrote `computer.localnetwork.role` records keyed by role ID in the performer space (`manager`: `page.edit`, `people.manage`, `shows.manage`, `presskits.manage`; `neon-solo`: `presskits.manage`), and the website read them back through the host.

## 8. HappyView

The bot wrote a `computer.localnetwork.profile` at `self`, a `community.lexicon.calendar.event` and a `computer.localnetwork.show` naming `at://<group>/computer.localnetwork.profile/self` to the group's repo. The root wrote a `listing.profile` keyed by the group DID, and `pat.test` followed the act's profile. Backfill jobs for each collection and repo answered `completed`, but HappyView fetched nothing from the group:

```text
WARN happyview_source_jetstream::backfill::crawl: giving up fetching records from PDS: error sending request for url
(http://localhost:2584/xrpc/com.atproto.repo.listRecords?repo=did:plc:…&collection=computer.localnetwork.show&limit=100):
client error (Connect): refusing outbound… pds=http://localhost:2584 kind="connection_failed" attempts=3
```

HappyView refuses private addresses except the PLC, relay and Jetstream it's configured with ([outbound.rs L18-L23](https://github.com/gamesgamesgamesgamesgames/happyview/blob/v3.0.0-beta.25/src/outbound.rs#L18-L23), [L259-L275](https://github.com/gamesgamesgamesgamesgames/happyview/blob/v3.0.0-beta.25/src/outbound.rs#L259-L275)). The dev network gives it the dev PDS as `RELAY_URL` ([happyview.ts L108](https://github.com/cutenode/localnetwork/blob/a16df70b9/apps/web/scripts/lib/happyview.ts#L108)), so the PDS's accounts work and the group host's don't. `listShows`, `searchPerformers`, `getFollowStatus` and `getRecords` all came back without the act. Its Jetstream also reads only the dev PDS, so live writes to a group's repo wouldn't arrive either.

What the gates would do is readable from the scripts. The show gate keeps a show whose `performer` is the profile in its author's own repo ([show.index.ts L88-L90](https://github.com/cutenode/localnetwork/blob/a16df70b9/apps/web/happyview/src/lexicons/computer/localnetwork/show.index.ts#L88-L90)), and the queries need the root's listing keyed by the author's DID. The follow gate keeps a follow of any indexed profile. A group's own profile, shows and listing meet all three, so nothing in the gates singles out a group repo. That's untested until HappyView can reach the host.

In production the group host is public over https, so the guard doesn't apply. Records reach HappyView only if the relays it reads crawl the host, which is `PDS_CRAWLERS` in the host's configuration ([groups.md L80-L96](https://github.com/bluesky-social/group-host/blob/5d2e5d41437ce112ea5bbcbf0f6baaa3c20ec92d/docs/design/groups.md#L80-L96)). For the dev network, HappyView needs `ALLOW_PRIVATE_DESTINATIONS=true` (or the group host's URL among its configured services), and its Jetstream needs the host's firehose too, before this item can be proved here.

## Follow-ups

- ADR 0022, "Local Network's session": the bot role's `canAssign` includes `member`, and it either holds `space:*?manage=create` or Local Network's space is made by the founder's session at creation.
- LOC-1212: declare a group scope set beside the personal one, with one `manage=` operation per scope, and approve the bot's grant again after the space is made.
- LOC-1212 and LOC-366: `rpc:org.atgrp.internal.provisionGroup?aud=<host DID>` (or `createGroup`'s) in the person's own grant.
- LOC-1211: `PROVISIONING_CLIENTS` with the website's client id, `HANDLE_DOMAIN=.groups.localnetwork.computer` with its wildcard DNS and `/tls/ask`, `PDS_CRAWLERS`, and an https `CONSOLE_URL`.
- The dev network (after LOC-1492): let HappyView and its Jetstream reach group-host, and resolve group handles in development, then rerun item 8 and LOC-639's `/@<handle>` against it.
