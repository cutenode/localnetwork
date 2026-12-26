# The website diagrams: Requests and routes

The request path, errors, rate limits, and every route family. The rest are listed in the [README](../../README.md#diagrams).

- [Request path](#request-path)
- [Page loads and form actions](#page-loads-and-form-actions)
- [Response caching](#response-caching)
- [Error paths](#error-paths)
- [Rate limits](#rate-limits)
- [Route families](#route-families)
- [Public pages](#public-pages)
- [Dashboard routes](#dashboard-routes)
- [Staff console routes](#staff-console-routes)
- [Endpoints](#endpoints)
- [Smaller pages and endpoints](#smaller-pages-and-endpoints)

## Request path

What runs for each request, in order. SvelteKit makes its origin check before the `handle` hook.

```mermaid
flowchart TD
  In["Request"] --> Csrf["SvelteKit's origin check"]
  Csrf -- "form post from<br/>another origin" --> Blocked["403"]
  Csrf --> Tool["Tool host check"]
  Tool -- "a tool's own host" --> ToolSite["toolSite answers"]
  Tool --> Moved["Moved page check"]
  Moved -- "an old account address,<br/>/for-djs, /for-promoters or /projects" --> Redirect["308 to its new address,<br/>query kept"]
  Moved --> Load["Get the app"]
  Load -- "it can't start" --> Setup["503 setup page"]
  Load --> Limit["Write limit for this address"]
  Limit -- "over it" --> Slow["429"]
  Limit --> Session["ln_session to a viewer,<br/>skipped on /xrpc/"]
  Session --> Flags["Flags for the viewer, a signed-out<br/>visitor's on /xrpc/, and a staff preview<br/>from ln_flag_preview off it"]
  Flags --> Scheme["Colour mode: ln_color_scheme's dark, light or green,<br/>else auto; dark for everyone while lightMode is off"]
  Scheme --> Guard["guardArea by route"]
  Guard -- "/dashboard or /admin,<br/>signed out" --> Login["303 to /login?next="]
  Guard -- "/admin, not staff" --> Refused["403"]
  Guard --> Locale["Locale from ln_locale,<br/>English without it"]
  Locale --> Route["Load, action or endpoint,<br/>page CSP with a nonce,<br/>the page's lang, dir and colour mode"]
  Route --> Out["gzip, security headers,<br/>noindex on unlisted areas,<br/>the one log line for the request"]
```

Source: [`src/hooks.server.ts`](../../src/hooks.server.ts), [`packages/ui/src/color-scheme.ts`](../../../../packages/ui/src/color-scheme.ts), [`src/lib/server/moved-pages.ts`](../../src/lib/server/moved-pages.ts), [`src/lib/server/http.ts`](../../src/lib/server/http.ts), [`src/lib/server/services/flags.ts`](../../src/lib/server/services/flags.ts), [`src/lib/server/compress.ts`](../../src/lib/server/compress.ts), [`src/lib/server/logger.ts`](../../src/lib/server/logger.ts), [`vite.config.ts`](../../vite.config.ts), [`project.inlang/paraglide.config.ts`](../../project.inlang/paraglide.config.ts)

## Page loads and form actions

How a page gets its data, and how a form changes something. Layouts and the page load run alongside each other, unless a load awaits `parent()`, so the `handle` hook does the guarding.

```mermaid
flowchart TD
  Page["Page request"] --> Root["Root layout: a session that has to<br/>sign in again goes to /login"]
  Page --> Area["Area layout: dashboard<br/>or staff console"]
  Page --> Load["Page load"]
  Load --> Now["What the page needs at once"]
  Load --> Stream["Slow directory reads,<br/>streamed in after the page"]
  Post["Form post"] --> Action["Form action checks the viewer again,<br/>since actions skip the layouts"]
  Action --> Act["act() runs a service"]
  Act --> Write["Writes a record"]
  Write -- "space record" --> Index["Indexes it locally"]
  Write -- "public record" --> Wait["Waits for HappyView to serve it"]
  Write -- "planner record" --> Audit["Audit entry"]
  Index --> Audit
  Wait --> Audit
  Audit --> Result["Page data or a redirect"]
```

Source: [`src/routes/+layout.server.ts`](../../src/routes/+layout.server.ts), [`src/routes/dashboard/+layout.server.ts`](../../src/routes/dashboard/+layout.server.ts), [`src/lib/server/http.ts`](../../src/lib/server/http.ts)

## Response caching

What each response lets a browser or a shared cache keep. Pages that show the same thing to everyone use `cacheBriefly`.

```mermaid
flowchart LR
  Responses["Cache-Control"]
  Responses -- "/charts, /artists, party, venue,<br/>event and unclaimed DJ pages: 60 s" --> Brief["cacheBriefly: public with no session<br/>cookie, else private, Vary: Cookie;<br/>no-store for anyone who can edit it"]
  Responses -- "a DJ's mix page: 5 minutes" --> Brief
  Responses -- "/media, recordings, most /og cards,<br/>mix clips" --> Year["public, a year, immutable,<br/>the one kind without Vary: Cookie"]
  Responses -- "/og artist, DJ, event and list cards,<br/>/og/site.png" --> Hour["public, an hour and a day"]
  Responses -- "/og cards drawn without a picture,<br/>tracklist, gig or DJ count that didn't load" --> Partial["public, 10 minutes"]
  Responses -- "public press kit photos" --> Day["public, a day, immutable"]
  Responses -- "private and draft photos" --> Private["private, an hour"]
  Responses -- "/api/actors, /api/places" --> Api["private, 5 minutes"]
  Responses -- "/api/venues,<br/>/api/unclaimed-djs" --> Venues["private, a minute"]
  Responses -- "player.json, chapters.json" --> Sets["public, 1 and 5 minutes"]
  Responses -- "client metadata, did.json" --> Docs["public, 10 and 5 minutes"]
  Responses -- "getFlags without a token" --> Flags["public, a minute,<br/>Vary: Authorization"]
  Responses -- "/healthz, token exchange, audit export,<br/>getFlags with a token, paused cards<br/>and recordings" --> Never["no-store"]
```

Source: [`src/lib/server/http.ts`](../../src/lib/server/http.ts), [`src/routes/charts/+page.server.ts`](../../src/routes/charts/+page.server.ts), [`src/routes/venue/[key]/[[name]]/+page.server.ts`](../../src/routes/venue/[key]/[[name]]/+page.server.ts), [`src/lib/server/mix-page.ts`](../../src/lib/server/mix-page.ts), [`src/routes/media/[did]/[cid]/+server.ts`](../../src/routes/media/[did]/[cid]/+server.ts), [`src/lib/server/og/serve.ts`](../../src/lib/server/og/serve.ts), [`src/lib/server/press-kit-pages.ts`](../../src/lib/server/press-kit-pages.ts), [`src/routes/api/places/+server.ts`](../../src/routes/api/places/+server.ts), [`src/routes/sets/[did]/[rkey]/player.json/+server.ts`](../../src/routes/sets/[did]/[rkey]/player.json/+server.ts), [`src/lib/server/flags/get-flags.ts`](../../src/lib/server/flags/get-flags.ts)

## Error paths

What each kind of failure turns into.

```mermaid
flowchart LR
  Thrown["Something throws"]
  Thrown -- "UserError in an action" --> Fail["fail() with its status,<br/>shown on the form"]
  Thrown -- "ReauthError in an action" --> Again["fail(401), the form<br/>offers Sign in again"]
  Thrown -- "bad record in an action" --> Invalid["fail(400)"]
  Thrown -- "HTTP error or redirect" --> Kit["SvelteKit answers it"]
  Thrown -- "HappyViewError" --> Directory["503: the directory<br/>isn't answering"]
  Thrown -- "SpaceUnavailableError" --> Space["503: the space<br/>can't be read right now"]
  Thrown -- "SpaceNotFoundError" --> Gone["404: the space's authority<br/>says it's gone"]
  Thrown -- "anything else" --> Ours["500, logged with<br/>its request id"]
  Directory --> Page["Error page"]
  Space --> Page
  Gone --> Page
  Ours --> Page
  Listing["HappyView down on a<br/>page that lists records"] -- "unlessOffline" --> Offline["The page says<br/>it's offline"]
  Events["A party's events can't<br/>be read on its page"] -- "SpaceUnavailableError" --> Unread["The page says its events<br/>can't be read right now"]
  Lists["A party's events can't be read<br/>in the Shows list, a venue's page<br/>or its waiting list"] -- "SpaceUnavailableError" --> Rest["The list shows the other<br/>parties' events and notes it"]
  Lists -- "on a link preview card" --> Space
```

Source: [`src/hooks.server.ts`](../../src/hooks.server.ts), [`src/lib/server/http.ts`](../../src/lib/server/http.ts), [`src/lib/server/core.ts`](../../src/lib/server/core.ts), [`src/lib/server/sync/space-reader.ts`](../../src/lib/server/sync/space-reader.ts), [`src/lib/server/happyview/offline.ts`](../../src/lib/server/happyview/offline.ts), [`src/lib/server/services/events.ts`](../../src/lib/server/services/events.ts), [`src/lib/server/events-list.ts`](../../src/lib/server/events-list.ts)

## Rate limits

Every token bucket the app sets. They're held in memory, so a restart resets them. "Per address" is the X-Real-IP header Railway's edge sets (the Dockerfile's `ADDRESS_HEADER`), with an IPv6 address counted by its /64.

```mermaid
flowchart LR
  Limits["Rate limits"]
  Limits -- "write: 30 a minute" --> W1["POST, PUT, PATCH and DELETE,<br/>except /xrpc/, per address"]
  Limits -- "write: 30 a minute" --> W2["Space joins, held record deletes,<br/>venue adds, unclaimed DJ adds and<br/>Keytrace checks, per account"]
  Limits -- "login: 10 a minute" --> L1["/login and /login/create,<br/>per address"]
  Limits -- "flags: 60, then 1 a second" --> F1["getFlags with a token,<br/>per address"]
  Limits -- "search: 60, then 2 a second" --> S1["/api/actors, /api/places,<br/>/api/venues and /api/unclaimed-djs,<br/>per address"]
  Limits -- "Photon: 5, then 1 a second" --> P1["OpenStreetMap place searches,<br/>for the whole app"]
  Limits -- "profileMisses: 30 in 10 minutes" --> M1["/@[handle] and its set pages<br/>naming no account, per address"]
  Limits -- "optIn: 5 in 10 minutes" --> O1["Turning email or DMs on,<br/>per account"]
  Limits -- "testSend: 3 an hour" --> T1["Test messages, per account"]
  Limits -- "email confirmations" --> C1["5 a day per account, 3 a day per<br/>account and email, 10 a day per<br/>email, 100 an hour overall"]
```

Source: [`src/lib/server/app.ts`](../../src/lib/server/app.ts), [`src/lib/server/rate-limit.ts`](../../src/lib/server/rate-limit.ts), [`src/lib/server/osm-places.ts`](../../src/lib/server/osm-places.ts), [`src/lib/server/flags/get-flags.ts`](../../src/lib/server/flags/get-flags.ts), [`src/lib/server/profile-page.ts`](../../src/lib/server/profile-page.ts), [`src/lib/server/notifications/channels.ts`](../../src/lib/server/notifications/channels.ts)

## Route families

Who can reach each family of routes.

```mermaid
flowchart LR
  Routes["Routes"]
  Routes -- "anyone" --> Public["Public pages, media,<br/>previews, players"]
  Routes -- "anyone" --> Signin["/login, /oauth/callback"]
  Routes -- "signed-in account" --> Dash["/dashboard, Follow,<br/>Save, /report"]
  Routes -- "a thread's participants" --> Thread["/dashboard/bookings/[skey]"]
  Routes -- "moderators and admins" --> Console["/admin"]
  Routes -- "admins only" --> Edit["/admin/staff, /admin/system,<br/>/admin/verifications"]
  Routes -- "moderators an admin gave<br/>a grant, and admins" --> Flags["/admin/flags"]
  Routes -- "PDSes, space hosts<br/>and locallibrary" --> Xrpc["/xrpc/*, with service auth<br/>or a space's notify token,<br/>getFlags without either too"]
  Routes -- "anyone, for locallibrary's<br/>loopback sign-ins" --> Exchange["/api/token-exchange/[service]"]
```

Source: [`src/lib/server/http.ts`](../../src/lib/server/http.ts), [`src/lib/server/services/bookings.ts`](../../src/lib/server/services/bookings.ts), [`src/routes/admin/+layout.server.ts`](../../src/routes/admin/+layout.server.ts), [`src/lib/server/forms/flags.ts`](../../src/lib/server/forms/flags.ts), [`src/lib/server/flags/get-flags.ts`](../../src/lib/server/flags/get-flags.ts), [`src/routes/xrpc/com.atproto.space.notifySpaceUpdate/+server.ts`](../../src/routes/xrpc/com.atproto.space.notifySpaceUpdate/+server.ts)

## Public pages

The pages anyone can read. An event never confirmed is a 404 to anyone outside its party, and an old project page redirects to the performer it became.

```mermaid
flowchart LR
  Public["Public pages"]
  Public --> Home["/, /for, /for/djs, /for/promoters,<br/>/about, /privacy"]
  Public --> Find["/djs, /match"]
  Public --> Moved["/projects/[slug]/[...rest]: 308 through<br/>the root's performer.formerly record"]
  Public --> Profile["/@[handle]<br/>/@[handle]/sets/[rkey]<br/>/@[handle]/press-kits/[rkey], /new,<br/>and its editor at ?edit"]
  Public --> Shows["/shows"]
  Public --> Party["/party/[key]/[...rest] (spacePages),<br/>drafts for its people and staff;<br/>/party/new signed in"]
  Party --> Event["/party/[key]/[event]/[name],<br/>drafts for the party's people and staff,<br/>private ones from their link's ?t=;<br/>/party/[key]/new for events.manage"]
  Event --> Rsvp["?/rsvp: Going or Interested,<br/>signed in, on a published public<br/>event until its night is over"]
  Event --> Image["/party/[key]/[event]/image/[cid]:<br/>its images, for whoever can open it"]
  Public --> Venue["/venue/[key]/[[name]] (spacePages)"]
  Public --> Unclaimed["/dj/[rkey]/[[name]] (spacePages):<br/>a lineup DJ with no profile yet, and<br/>Claim it, through sign-in; a claimed<br/>one goes to their profile"]
  Public --> Music["/charts, /artists,<br/>/artists/[id], /artists/name/[[name]]"]
  Public --> Tools["/tools, /tools/[tool],<br/>/tools/[tool]/docs/[page]"]
  Public --> Preview["/mixes/preview"]
  Public --> Signin["/login, /login/create"]
  Public --> Mail["/notifications/confirm,<br/>/notifications/unsubscribe"]
  Public --> Report["/report, which sends signed-out<br/>visitors to GitHub"]
```

Source: [`src/routes/projects/[slug]/[...rest]/+server.ts`](../../src/routes/projects/[slug]/[...rest]/+server.ts), [`src/routes/@[handle]/sets/[rkey]/+page.server.ts`](../../src/routes/@[handle]/sets/[rkey]/+page.server.ts), [`src/routes/report/+page.server.ts`](../../src/routes/report/+page.server.ts), [`src/lib/server/http.ts`](../../src/lib/server/http.ts), [`src/lib/server/party-page.ts`](../../src/lib/server/party-page.ts), [`src/lib/server/event-page.ts`](../../src/lib/server/event-page.ts), [`src/routes/party/[key]/[rkey]/image/[cid]/+server.ts`](../../src/routes/party/[key]/[rkey]/image/[cid]/+server.ts), [`src/routes/venue/[key]/[[name]]/+page.server.ts`](../../src/routes/venue/[key]/[[name]]/+page.server.ts), [`src/routes/dj/[rkey]/[[name]]/+page.server.ts`](../../src/routes/dj/[rkey]/[[name]]/+page.server.ts)

## Dashboard routes

Everything under `/dashboard`. The server hook turns away anyone signed out; pages narrow it from there.

```mermaid
flowchart LR
  Dash["/dashboard<br/>any signed-in account"]
  Dash --> Over["/profile, /inbox"]
  Dash --> Account["/account"]
  Account --> Yours["/activity, /notifications,<br/>/data, /data/[kind]"]
  Account --> Req["/requests, /requests/[did]/[rkey]<br/>the requester or staff"]
  Dash -- "308 from /activity, /data,<br/>/requests, /inbox/settings" --> Account
  Dash --> Book["/bookings, /bookings/new<br/>(sends once promoting is on),<br/>/bookings/[skey] for participants,<br/>and staff to read, audited"]
  Dash --> Promoter["/promoter, in the sidebar<br/>once promoting is on"]
  Dash --> Plan["/planner, /planner/shows/[rkey]<br/>needs promoting on, and spaces"]
  Dash --> Claim["/claim/dj/[rkey] (spacePages),<br/>/venues/[key]/claim,<br/>/settings and /events (peopleSpaces)"]
  Dash --> Access["/access/[rkey]"]
  Dash --> Look["/look, behind themeEditor"]
  Dash --> Own["/profile/booking, /shows/[rkey],<br/>/press-kits, /press-kits/[rkey]/access<br/>a DJ's own"]
```

Source: [`src/routes/dashboard/+layout.server.ts`](../../src/routes/dashboard/+layout.server.ts), [`src/lib/server/moved-pages.ts`](../../src/lib/server/moved-pages.ts), [`src/routes/dashboard/account/requests/[did]/[rkey]/+page.server.ts`](../../src/routes/dashboard/account/requests/[did]/[rkey]/+page.server.ts), [`src/lib/server/planner-page.ts`](../../src/lib/server/planner-page.ts), [`src/routes/dashboard/look/+page.server.ts`](../../src/routes/dashboard/look/+page.server.ts)

## Staff console routes

Everything under `/admin`, by the guard each page or action uses. Services that act for a viewer check the role again.

```mermaid
flowchart LR
  Staff["requireStaff<br/>moderators and admins"]
  Staff --> Over["/admin"]
  Staff --> Requests["/admin/requests, /[did]/[rkey]"]
  Staff --> Listings["/admin/listings/[did]"]
  Staff --> Spaces["/admin/spaces, /[kind]/[skey]"]
  Staff --> Audit["/admin/audit, /[id], /export"]
  Staff --> Places["/admin/venues/places"]
  Admin["requireAdmin<br/>admins"]
  Admin --> People["/admin/staff"]
  Admin --> System["/admin/system"]
  Admin --> Verify["/admin/verifications"]
  Permission["requirePermission<br/>admins, and moderators<br/>an admin gave the permission"]
  Permission -- "flags" --> Flags["/admin/flags, /[key]"]
  Permission -- "flagGroups" --> Groups["/admin/flags/groups, /[rkey]"]
```

Source: [`src/routes/admin/+layout.server.ts`](../../src/routes/admin/+layout.server.ts), [`src/routes/admin/venues/places/+page.server.ts`](../../src/routes/admin/venues/places/+page.server.ts), [`src/routes/admin/system/+page.server.ts`](../../src/routes/admin/system/+page.server.ts), [`src/routes/admin/staff/+page.server.ts`](../../src/routes/admin/staff/+page.server.ts), [`src/routes/admin/verifications/+page.server.ts`](../../src/routes/admin/verifications/+page.server.ts), [`src/lib/server/forms/flags.ts`](../../src/lib/server/forms/flags.ts), [`src/routes/admin/flags/+page.server.ts`](../../src/routes/admin/flags/+page.server.ts), [`src/routes/admin/flags/groups/+page.server.ts`](../../src/routes/admin/flags/groups/+page.server.ts)

## Endpoints

Routes that answer data rather than a page. [Smaller pages and endpoints](#smaller-pages-and-endpoints) has the redirects and `/healthz`.

```mermaid
flowchart LR
  Ep["Endpoints"]
  Ep --> Media["/media/[did]/[cid]<br/>/media/audio/[did]/[cid]"]
  Ep --> Kit["Press kit photos, private ones<br/>for managers and people granted"]
  Ep --> Sets["/sets/[did]/[rkey]/<br/>player.json, chapters.json"]
  Ep --> Og["/og/*.png"]
  Ep --> Api["/api/actors, /api/places,<br/>/api/venues and /api/unclaimed-djs<br/>(spacePages), /api/token-exchange/[service]"]
  Ep --> Docs["/oauth-client-metadata.json<br/>/oauth/jwks.json<br/>/.well-known/did.json"]
  Ep --> Session["/oauth/callback,<br/>POST /logout"]
  Ep --> Xrpc["/xrpc: notifySpaceUpdate,<br/>confirmRegistration,<br/>directory.requestIndex,<br/>flags.getFlags"]
  Ep --> Signed["Viewer checked:<br/>/admin/audit/export"]
```

Source: [`src/routes/media/[did]/[cid]/+server.ts`](../../src/routes/media/[did]/[cid]/+server.ts), [`src/routes/media/audio/[did]/[cid]/+server.ts`](../../src/routes/media/audio/[did]/[cid]/+server.ts), [`src/routes/sets/[did]/[rkey]/player.json/+server.ts`](../../src/routes/sets/[did]/[rkey]/player.json/+server.ts), [`src/routes/og/site.png/+server.ts`](../../src/routes/og/site.png/+server.ts), [`src/routes/api/actors/+server.ts`](../../src/routes/api/actors/+server.ts), [`src/routes/xrpc/computer.localnetwork.flags.getFlags/+server.ts`](../../src/routes/xrpc/computer.localnetwork.flags.getFlags/+server.ts), [`src/routes/xrpc/computer.localnetwork.directory.requestIndex/+server.ts`](../../src/routes/xrpc/computer.localnetwork.directory.requestIndex/+server.ts), [`src/routes/xrpc/com.atproto.space.notifySpaceUpdate/+server.ts`](../../src/routes/xrpc/com.atproto.space.notifySpaceUpdate/+server.ts), [`src/routes/xrpc/com.atproto.space.confirmRegistration/+server.ts`](../../src/routes/xrpc/com.atproto.space.confirmRegistration/+server.ts), [`src/routes/healthz/+server.ts`](../../src/routes/healthz/+server.ts), [`src/routes/.well-known/did.json/+server.ts`](../../src/routes/.well-known/did.json/+server.ts), [`src/routes/oauth/jwks.json/+server.ts`](../../src/routes/oauth/jwks.json/+server.ts)

## Smaller pages and endpoints

What the small routes do, beside the flows above.

```mermaid
flowchart LR
  Small["Small routes"]
  Small -- "/dashboard/account/activity" --> A["The viewer's own audit<br/>entries, 50 a page"]
  Small -- "/sets/[did]/[rkey]/chapters.json" --> D["The set's tracklist as<br/>Podcasting 2.0 chapters, or 404<br/>(410 once deleted) while the<br/>DJ's account isn't active"]
  Small -- "/api/actors" --> E["tern's typeahead, kept<br/>10 minutes in memory"]
  Small -- "/healthz" --> F["200, with HappyView<br/>and backup status"]
  Small -- "/for/djs" --> G["An example listing with the directory's<br/>totals, the next shows and the<br/>month's charts, streamed"]
```

Source: [`src/routes/dashboard/account/activity/+page.server.ts`](../../src/routes/dashboard/account/activity/+page.server.ts), [`src/routes/sets/[did]/[rkey]/chapters.json/+server.ts`](../../src/routes/sets/[did]/[rkey]/chapters.json/+server.ts), [`src/lib/server/actor-search.ts`](../../src/lib/server/actor-search.ts), [`src/routes/healthz/+server.ts`](../../src/routes/healthz/+server.ts), [`src/routes/for/djs/+page.server.ts`](../../src/routes/for/djs/+page.server.ts)
