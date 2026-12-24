# Security notes

Spaces control who can read what. They don't encrypt anything end to end: the PDSes that host them and this app can read what they handle.

## OAuth and scopes

OAuth uses DPoP-bound tokens and granular scopes. The app asks for a permission set, [`permissions.json`](../../../lexicons/computer/localnetwork/permissions.json), as `include:computer.localnetwork.permissions`. The PDS grants it as the scopes it lists:

- Write-only access to the person's own repos in the audit, moderation, booking, backstage, press kit request and performer spaces, and to a planner space under their own authority.
- Their profile, shows and follows in their public repo, and updates to their sets.
- Blob uploads, limited to PNG, JPEG and WebP avatars and JSON tracklists.

Calendar events and RSVPs (`repo:community.lexicon.calendar.event` and `.rsvp`) are asked for on their own, since a permission set can grant only its own namespace.

The shared spaces the set grants writes to are root's only. `did:web:root.invalid` in the file stands for root, and each network's root publishes the set with its own DID there: `pnpm lexicons:publish` in production, and the dev network and integration tests publish their own.

Nothing lets the app read other people's data with someone's session. Shared spaces are read with credentials issued to the root authority.

### When a PDS grants less

An account without spaces support is asked for `atproto` plus the profile, show, follow, calendar event and RSVP writes and the blob uploads. If its PDS refuses those, the app falls back to plain `atproto`. For these accounts, and for anyone who approves only part of the request, root writes their space records on their behalf.

A session granted before the app asked for a new space or blob scope is sent back through sign-in on its next page load. Other scopes are asked for when they're needed, with a one-click "Sign in again": profile, show, follow, calendar event and RSVP writes, set updates, and drafts in a performer's space. A PDS that still won't grant them gets a plain "your account's server doesn't allow this yet".

Posting bug reports to userinput.app is asked for separately, when someone first sends one. It allows only creating `app.userinput.discussion` records.

## Browser sessions and headers

Browser sessions are opaque random tokens, stored as SHA-256 hashes. Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` on HTTPS. The one exception is `ln_signed_out`, which the page's scripts read. It holds only the DIDs whose drafts to drop.

Pages are served with a CSP with per-request nonces, `frame-ancestors 'none'`, `nosniff`, a strict referrer policy, HSTS on HTTPS, and SvelteKit's CSRF origin checks. The page CSP allows:

- media only from the site, plyr.fm's CDN and archive.org's download hosts
- images only from the site and Bluesky's avatar CDN, for account suggestions
- scripts only from the site and SoundCloud's and Mixcloud's widget hosts

## Requests to hosts other people chose

In production, every request to a host named in a DID document goes through `@atproto-labs/fetch-node`'s safe fetch. It follows no redirects, allows HTTPS only, and refuses private and loopback addresses. The address is checked as it connects, so DNS can't swap it afterward.

- Resolving a DID or handle and fetching another account's avatar use the default port only and read at most 2 MB.
- Everything else allows any port and has no size or time cap of its own, because callers bound what they read and how long they wait. That covers space credential calls, space sync, account status checks, blob downloads and streamed recordings from a PDS, and everything the OAuth client sends.
- The OAuth client sets no time limit on session requests, so the app gives each of its requests 30 seconds. It would also follow redirects, so the app makes its requests refuse them.
- Blob reads from a PDS follow up to three redirects by hand, each through the same guarded fetch (`src/lib/server/atproto/blob.ts`). Bluesky's PDSes redirect them to R2.

ast-grep's [`no-unguarded-fetch`](../../../tools/ast-grep/rules/no-unguarded-fetch.yml) rule fails a plain or passed-in `fetch` in any function that reads such a host.

A did:web host or handle is refused before any request when it's an IP address, carries a port, or uses `localhost` or a reserved TLD. `/@<handle>` lookups that find no account are rate-limited per IP.

## Content people supply

Links people wrote into their own records (profiles, sets, press kits, shows, requests) are clickable only when they're http(s) addresses (`src/lib/web-url.ts`).

Uploaded images are checked by type and magic bytes and capped at 1 MB for avatars and 5 MB for press kit photos. A PDS doesn't check a blob's type, so the app serves a stored image only when its type is one its lexicon accepts (PNG, JPEG or WebP), with a sandboxing CSP and `nosniff`.

`/media/audio/<did>/<cid>` streams a blob only when an indexed `computer.localnetwork.dj.recording` of a performer here references it. It goes out as the type and size that record declares. The limits are the lexicon's: `audio/*` or `video/mp4`, at most 300 MiB. A PDS calls an M4A `video/mp4` when it can't tell it's audio, so that type goes out as `audio/mp4`. The app answers Range itself, since `getBlob` ignores it. It stores nothing, and sends a locked-down CSP and `nosniff`.

ast-grep's [`stored-type-response`](../../../tools/ast-grep/rules/stored-type-response.yml) rule fails any response that takes its content type from data, outside the two helpers that check it for stored images and recordings.

## Rate limits and the token exchange

Sign-in, writes, city search and account suggestions are rate-limited by the `X-Real-IP` that Railway's edge sets. An IPv6 address counts by its /64.

The [token exchange](tools.md#token-exchange) sends requests only to the token endpoints `services.json` lists, and never logs what it relays.
