# The website diagrams: Profiles, requests and bookings

Listings, moderation, search, the planner and booking threads. The rest are listed in the [README](../../README.md#diagrams).

- [Profiles and DJ listings](#profiles-and-dj-listings)
- [Moderation requests](#moderation-requests)
- [Request lifecycle](#request-lifecycle)
- [Performer status](#performer-status)
- [Search and the show matcher](#search-and-the-show-matcher)
- [Planner flow](#planner-flow)
- [Booking inquiry](#booking-inquiry)
- [Booking thread messages](#booking-thread-messages)
- [Booking lifecycle](#booking-lifecycle)

## Profiles and DJ listings

How someone gets a profile, and how a DJ gets into Find DJs.

```mermaid
flowchart TD
  First["No profile yet: the first step of<br/>the /dashboard checklist, filled<br/>from their Bluesky profile"] --> Edit["/dashboard/profile"]
  Edit --> Save["Writes computer.localnetwork.profile<br/>to their repo over the version the form opened"]
  Save --> Wait["Waits up to 5 s for HappyView to serve it"]
  Wait --> Page["/@[handle] shows it,<br/>sections decide the sidebar"]
  Edit -- "DJ section on" --> Ask["list request in the moderation space"]
  Ask --> Review["Staff review the profile as it is now"]
  Review -- "approved" --> Listing["Root writes listing.profile,<br/>asks for a re-read of the profile"]
  Listing --> Find["searchPerformers shows them"]
  Find --> Out["/admin/listings/[did] can take them out"]
  Find --> Off["Turning the DJ section off hides<br/>them too, the listing stays"]
```

Source: [`src/lib/server/services/profiles.ts`](../../src/lib/server/services/profiles.ts), [`src/lib/onboarding/steps/profile.ts`](../../src/lib/onboarding/steps/profile.ts), [`src/routes/dashboard/profile/+page.server.ts`](../../src/routes/dashboard/profile/+page.server.ts), [`src/lib/server/services/dj-listings.ts`](../../src/lib/server/services/dj-listings.ts), [`src/routes/admin/listings/[did]/+page.server.ts`](../../src/routes/admin/listings/[did]/+page.server.ts)

## Moderation requests

A request from filing to decision. `create`, `claim` and `update` publish a performer; `list` lists a DJ; a `claim` on a venue makes the claimant an owner; a `claim` on an unclaimed DJ gives the DJ to the claimant.

```mermaid
sequenceDiagram
  participant R as Requester
  participant A as App
  participant S as Moderation space
  participant T as Staff
  participant P as Root's repo
  R->>A: Send the form
  A->>S: Request in their repo,<br/>files as blobs
  Note over A,S: Without spaces, the root files it<br/>with onBehalfOf
  A->>A: Index it,<br/>audit request.submit
  T->>A: Open /admin/requests/[did]/[rkey]
  A->>S: Read proposed files<br/>with the space credential
  T->>A: Decide
  alt Approved
    A->>S: Copy and check<br/>avatar and tracklists
    A->>P: Publish the performer<br/>or the DJ listing, add a venue's<br/>owner, or mark an unclaimed DJ claimed
  end
  A->>S: Root writes the decision
  A->>A: Audit the decision
```

Source: [`src/lib/server/services/requests.ts`](../../src/lib/server/services/requests.ts), [`src/routes/admin/requests/[did]/[rkey]/+page.server.ts`](../../src/routes/admin/requests/[did]/[rkey]/+page.server.ts), [`src/routes/dashboard/projects/new/+page.server.ts`](../../src/routes/dashboard/projects/new/+page.server.ts), [`src/routes/dashboard/claim/[slug]/+page.server.ts`](../../src/routes/dashboard/claim/[slug]/+page.server.ts), [`src/routes/dashboard/claim/dj/[rkey]/+page.server.ts`](../../src/routes/dashboard/claim/dj/[rkey]/+page.server.ts), [`src/routes/dashboard/venues/[key]/claim/+page.server.ts`](../../src/routes/dashboard/venues/[key]/claim/+page.server.ts)

## Request lifecycle

The status of a moderation request. Nobody can decide their own, and only staff decide. A rejection or a call for changes needs a reason. Revising a `list` request takes only a note, since staff review the profile as it is.

```mermaid
stateDiagram-v2
  [*] --> pending: submitted
  pending --> pending: requester revises
  pending --> approved: staff approve
  pending --> rejected: staff reject
  pending --> changes_requested: staff ask for changes
  changes_requested --> pending: requester revises
  pending --> withdrawn: requester withdraws, or their record is deleted
  changes_requested --> withdrawn: requester withdraws, or their record is deleted
  approved --> [*]
  rejected --> [*]
  withdrawn --> [*]
```

Source: [`src/lib/server/services/requests.ts`](../../src/lib/server/services/requests.ts), [`src/lib/server/sync/projections.ts`](../../src/lib/server/sync/projections.ts), [`src/lib/server/db/schema.ts`](../../src/lib/server/db/schema.ts)

## Performer status

The `status` on a `computer.localnetwork.project` record. Moderators can hide and show a performer; only admins can archive.

```mermaid
stateDiagram-v2
  [*] --> active: request approved, or an admin adds it
  active --> hidden: staff
  hidden --> active: staff
  active --> archived: admin
  hidden --> archived: admin
  archived --> active: staff
  archived --> hidden: staff
```

Source: [`src/lib/server/services/project-admin.ts`](../../src/lib/server/services/project-admin.ts), [`src/lib/types.ts`](../../src/lib/types.ts), [`src/routes/admin/projects/[slug]/+page.server.ts`](../../src/routes/admin/projects/[slug]/+page.server.ts)

## Search and the show matcher

How a promoter finds a performer and starts a booking.

```mermaid
flowchart TD
  Find["/djs: Find DJs"] --> Search["searchPerformers:<br/>active performers and listed DJs"]
  Match["/match: describe the night"] --> Rank["matchProjects: ranked,<br/>with reason codes"]
  City["City search"] --> Places["/api/places, cached in SQLite"]
  Places --> Find
  Places --> Match
  City -- "typed, not picked" --> Lookup["/djs looks it up once,<br/>same cache"]
  Lookup --> Search
  Search --> Dj["/@[handle] for a listed DJ"]
  Search --> Page["/projects/[slug]"]
  Rank --> Page
  Rank --> Dated["Inquire from a result:<br/>/dashboard/bookings/new with the night's date"]
  Rank --> Night["Save the night and ticked DJs<br/>as a planned show"]
  Page --> Save["Save to the planner"]
  Page --> Inquire["/dashboard/bookings/new"]
  Dj -- "if they take inquiries" --> Inquire
  Dj --> Save
```

Source: [`src/routes/djs/+page.server.ts`](../../src/routes/djs/+page.server.ts), [`src/routes/match/+page.server.ts`](../../src/routes/match/+page.server.ts), [`src/lib/server/services/performers.ts`](../../src/lib/server/services/performers.ts), [`src/routes/@[handle]/+page.svelte`](../../src/routes/@[handle]/+page.svelte), [`src/lib/server/geocode.ts`](../../src/lib/server/geocode.ts), [`happyview/src/lib/directory.ts`](../../happyview/src/lib/directory.ts)

## Planner flow

The promoter's private planner. Only a profile with the promoter sections on has one, and the space is under their own DID, so it needs a PDS with spaces.

```mermaid
flowchart TD
  Save["Save on a DJ's profile"] --> Promoter{"Their profile has<br/>I put on shows on?"}
  Night["/match: Save show to planner"] --> Promoter
  Show["/dashboard/planner/shows/[rkey]"] --> Promoter
  Promoter -- "no" --> TurnOn["Link to their profile to turn it on;<br/>a planned show sends them to /dashboard/planner"]
  Promoter -- "yes" --> Client{"spacesCapable,<br/>with a session?"}
  Show --> Inquire["Inquire from a planned show,<br/>filled in from its details"]
  Inquire --> Named["The inquiry names the planner show,<br/>read back from their own planner"]
  Show --> Booked["Opens the booking for a DJ<br/>already asked from this show"]
  Client -- "no" --> Off["Planner unavailable"]
  Client -- "yes" --> Ensure["Create the planner space if it's missing"]
  Ensure --> Records["planner.save and planner.show<br/>in their own repo"]
  Records --> Audit["Audit planner.*"]
  Page["/dashboard/planner"] --> Promoter
  Client -- "yes, for the page" --> Read["Reads them with their session"]
  Read --> Names["Names performers from HappyView"]
```

Source: [`src/lib/server/services/planner.ts`](../../src/lib/server/services/planner.ts), [`src/lib/server/planner-page.ts`](../../src/lib/server/planner-page.ts), [`src/routes/dashboard/bookings/new/+page.server.ts`](../../src/routes/dashboard/bookings/new/+page.server.ts), [`src/routes/dashboard/planner/shows/[rkey]/+page.server.ts`](../../src/routes/dashboard/planner/shows/[rkey]/+page.server.ts)

## Booking inquiry

Opening a booking thread with a DJ Find DJs lists who turned on Take inquiries. Only a promoter sends one: a sender whose profile doesn't have I put on shows on is refused before anything is written, and the form shows them a link to their profile instead. The DJ answers for themself, as the thread's performer, with the people in their space who answer bookings, read from the root's own repo in that space, so someone just added is already in the thread.

```mermaid
sequenceDiagram
  participant B as Promoter
  participant A as App
  participant R as Root's repo
  participant H as HappyView
  participant S as Thread's space
  participant D as SQLite
  B->>A: Send the inquiry
  A->>H: The promoter's profile
  alt I put on shows is off
    A-->>B: Refused: turn it on first
  end
  A->>H: Their listing, and a profile<br/>with Take inquiries on
  A->>R: The people in their space who<br/>answer bookings, from the root's repo
  A->>S: Root creates the space, adds<br/>the promoter, then who<br/>answers for the performer
  A->>D: Thread and<br/>participant rows
  A->>S: Root writes the<br/>opening status record
  A->>S: Inquiry in the<br/>promoter's repo
  Note over A,S: Without spaces, the root<br/>writes it with onBehalfOf
  alt A write fails
    A->>S: Delete the space
    A-->>B: Not sent
  else Sent
    A->>D: Index the inquiry,<br/>inbox items
    A->>A: Watch the space,<br/>audit booking.create
    A-->>B: The thread
  end
```

Source: [`src/lib/server/services/bookings.ts`](../../src/lib/server/services/bookings.ts), [`src/lib/server/services/booking-performers.ts`](../../src/lib/server/services/booking-performers.ts), [`src/routes/dashboard/bookings/new/+page.server.ts`](../../src/routes/dashboard/bookings/new/+page.server.ts), [`src/routes/dashboard/bookings/[skey]/+page.server.ts`](../../src/routes/dashboard/bookings/[skey]/+page.server.ts)

## Booking thread messages

What happens in a thread once it's open.

```mermaid
sequenceDiagram
  participant P as Participant
  participant A as App
  participant S as Thread's space
  participant D as SQLite
  P->>A: Open /dashboard/bookings/[skey]
  A->>D: Mark their inbox items<br/>for it read
  alt Not a participant
    A-->>P: 404
  else Participant
    A->>D: Thread and events,<br/>leaving out the root's
    A->>D: The promoter's planner show (theirs only),<br/>the show the root noted as announced
    A-->>P: The thread
  end
  P->>A: Send a message
  A->>S: Message in their repo, or<br/>the root's with onBehalfOf
  A->>D: Index it, inbox items for<br/>the other participants
  A->>D: Audit booking.message,<br/>its length, never its text
  Note over P,A: A confirmed thread offers the booked side<br/>Announce this show, until the show is announced
```

Source: [`src/lib/server/services/bookings.ts`](../../src/lib/server/services/bookings.ts), [`src/routes/dashboard/bookings/[skey]/+page.server.ts`](../../src/routes/dashboard/bookings/[skey]/+page.server.ts), [`src/routes/dashboard/bookings/[skey]/+page.svelte`](../../src/routes/dashboard/bookings/[skey]/+page.svelte), [`src/routes/dashboard/+layout.server.ts`](../../src/routes/dashboard/+layout.server.ts)

## Booking lifecycle

The status of a booking thread. The side being booked is the DJ and the people in their space who answer bookings. The site refuses any other change with a 409 and audits it as denied. A status record a participant writes to the space from elsewhere waits as unapplied until the thread's rules allow that move. The root's own status records, opening the thread and noting the show announced from it, never move it.

```mermaid
stateDiagram-v2
  [*] --> open: inquiry sent
  open --> negotiating: booked side
  open --> confirmed: booked side, or promoter once it wrote
  open --> declined: booked side
  open --> cancelled: promoter withdraws
  negotiating --> confirmed: either side
  negotiating --> declined: booked side
  negotiating --> cancelled: promoter withdraws
  confirmed --> cancelled: either side
  declined --> [*]
  cancelled --> [*]
```

Source: [`src/lib/bookings.page-only.ts`](../../src/lib/bookings.page-only.ts), [`src/lib/server/services/bookings.ts`](../../src/lib/server/services/bookings.ts)
