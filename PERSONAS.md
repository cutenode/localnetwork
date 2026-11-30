# Personas

These are the people Local Network serves or plans to serve, written down so a change can be checked against the person it's for. The contributor personas each have a different stake in Local Network, so a review gets more than one point of view. Every persona uses the role names in the [glossary](GLOSSARY.md) and links the docs, decisions and code behind its claims. Anything marked planned exists only in the glossary, a decision or an issue, and not yet in code.

When a change adds a role, capability or tool, or builds something marked planned here, update the persona in the same pull request, as [CONTRIBUTING](.github/CONTRIBUTING.md#pull-requests) asks for the glossaries and decisions.

## How the layers work

Personas build on each other. The base is the [signed-out visitor](#signed-out-visitor), who can read every public page ([glossary: Public page](GLOSSARY.md#site-areas)). Signing in with an Atmosphere account makes a [signed-in person](#signed-in-person), and every account has exactly one profile ([glossary: Atmosphere account, Profile](GLOSSARY.md#people-and-acts)).

Three kinds of layer sit on a signed-in person:

- Sections a profile turns on. Being a DJ or a promoter adds to the same profile ([glossary: Profile, Section](GLOSSARY.md#people-and-acts)).
- Something one account is given: an RSVP, a press kit grant or a staff role.
- A role in a space. Performers, parties and venues each have a kind of space with its own roles. A role is a starting set of capabilities, held on top of the person's own account ([glossary: Role, Capability](GLOSSARY.md#people-and-acts), [capabilities.ts](apps/web/src/lib/capabilities.ts), [ADR 0003](docs/adr/0003-profiles-in-repos-performers-in-spaces.md)).

Contributors have their own base, the [contributor](#contributor), and every contributor persona builds on it.

A layered persona says what it builds on and lists only what it adds. To add a role, find what it needs first (an account, a profile section or a kind of space), put it under that, and write only what's new. A role in an existing kind of space goes with that kind's roles. A new kind of space gets its own group.

## The tables

Each persona has a one-row table right under its heading:

- **Builds on**: links to the personas it builds on, `(base)` for a base, or `(none)` for one outside the layers.
- **Uses**: the tools this persona adds, from Web, locallibrary, localtoolbox and Plugins, in that order, `(inherited only)` when it adds none, or `(no tools)` when it neither lists nor inherits one, like the contributor base. Plugins means locallibrary's plugins in [plugins/](plugins/). For a contributor, Uses names the parts they work on, and Web includes the lexicons. In the matrix, `inherited` marks a tool that comes from a persona this one builds on, at any depth.
- **Status**: `built`, `planned` or `indirect` (the site shows them, but they hold no role), then `behind flags` and `partly planned` where they apply, in that order.
- **Areas**: the pull request labels whose changes reach this persona, each named for its file in [.github/labeler/](.github/labeler/), like `web-bookings` for the `web: bookings` label, or `(none)`. These are the labels [pr-labels.yml](.github/workflows/pr-labels.yml) adds from the files a pull request changes. A persona lists only its own areas, since `show` already brings in the personas it builds on.
- **Flags**: the flags that change what this persona gets, each named for its file in [flags/catalog/](flags/catalog/), like `spacePages`, or `(none)`.

Each persona also has an `**Ask of a change**` section with at least one bullet. A bullet that starts `Blocks: ` names something a change must not do to this persona, and one that starts `Note: ` names something a review should mention. The section ends at the next bold line or heading.

The tables are the source of truth, and the matrix and the personas by area below are written from them. Edit a table, then run `node tools/personas/cli.ts write`. The tools' tests run `node tools/personas/cli.ts check`, which fails when either block is out of date, a table breaks these rules, a table lists a tool it already inherits, a Builds on link isn't a persona, personas build on each other in a circle, an Areas or Flags name has no file or comes twice, or an Ask of a change has no bullet or a bullet that starts any other way ([personas.ts](tools/personas/personas.ts)).

<!-- personas matrix: written by `node tools/personas/cli.ts write` from the tables below -->

| Persona                                                                            | Builds on                                 | Web       | locallibrary | localtoolbox | Plugins   | Status                |
| ---------------------------------------------------------------------------------- | ----------------------------------------- | --------- | ------------ | ------------ | --------- | --------------------- |
| [Signed-out visitor](#signed-out-visitor)                                          | (base)                                    | yes       |              |              |           | built                 |
| [Signed-in person](#signed-in-person)                                              | [Signed-out visitor](#signed-out-visitor) | inherited |              |              |           | built, partly planned |
| [DJ](#dj)                                                                          | [Signed-in person](#signed-in-person)     | inherited | yes          | yes          | yes       | built                 |
| [Promoter](#promoter)                                                              | [Signed-in person](#signed-in-person)     | inherited |              |              |           | built                 |
| [Guest](#guest)                                                                    | [Signed-in person](#signed-in-person)     | inherited |              |              |           | built, partly planned |
| [Granted viewer](#granted-viewer)                                                  | [Signed-in person](#signed-in-person)     | inherited |              |              |           | built                 |
| [Staff](#staff)                                                                    | [Signed-in person](#signed-in-person)     | inherited |              |              | yes       | built, partly planned |
| [Act member](#act-member)                                                          | [DJ](#dj)                                 | inherited | inherited    | inherited    | inherited | built, partly planned |
| [Manager](#manager)                                                                | [Signed-in person](#signed-in-person)     | inherited |              |              |           | built                 |
| [Party host and cohost](#party-host-and-cohost)                                    | [Signed-in person](#signed-in-person)     | inherited |              |              |           | built, behind flags   |
| [Door](#door)                                                                      | [Signed-in person](#signed-in-person)     | inherited |              |              |           | planned               |
| [Venue owner and booking manager](#venue-owner-and-booking-manager)                | [Signed-in person](#signed-in-person)     | inherited |              |              |           | built, behind flags   |
| [Artist](#artist)                                                                  | (none)                                    | yes       |              |              |           | indirect              |
| [Keyboard and screen reader user](#keyboard-and-screen-reader-user)                | [Signed-out visitor](#signed-out-visitor) | inherited | yes          | yes          |           | built                 |
| [Contributor](#contributor)                                                        | (base)                                    |           |              |              |           | built                 |
| [First-time contributor](#first-time-contributor)                                  | [Contributor](#contributor)               | yes       | yes          | yes          | yes       | built                 |
| [Gigging DJ who codes](#gigging-dj-who-codes)                                      | [Contributor](#contributor), [DJ](#dj)    | inherited | inherited    | inherited    | inherited | built                 |
| [Plugin writer](#plugin-writer)                                                    | [Contributor](#contributor)               |           | yes          |              | yes       | built, partly planned |
| [Downstream developer](#downstream-developer)                                      | [Contributor](#contributor)               | yes       | yes          |              |           | built, partly planned |
| [Windows-first contributor](#windows-first-contributor)                            | [Contributor](#contributor)               |           | yes          |              |           | built, partly planned |
| [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor) | [Contributor](#contributor)               | yes       | yes          | yes          | yes       | built                 |
| [Contributor from another scene](#contributor-from-another-scene)                  | [Contributor](#contributor)               | yes       |              |              |           | built, partly planned |
| [Docs and accessibility contributor](#docs-and-accessibility-contributor)          | [Contributor](#contributor)               | yes       | yes          | yes          | yes       | built                 |
| [Maintainer](#maintainer)                                                          | [Contributor](#contributor)               | yes       | yes          | yes          | yes       | built                 |

<!-- end of personas matrix -->

The personas by area say which personas a pull request with each label is for, so a review knows whose eyes to read it with.

<!-- personas by area: written by `node tools/personas/cli.ts write` from the tables below -->

| Area                        | Personas                                                                                                                                                                                                                                                                                            |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| accessibility               | [Keyboard and screen reader user](#keyboard-and-screen-reader-user), [Docs and accessibility contributor](#docs-and-accessibility-contributor)                                                                                                                                                      |
| ci                          | [Windows-first contributor](#windows-first-contributor), [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor), [Maintainer](#maintainer)                                                                                                                              |
| dependencies                | [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor), [Maintainer](#maintainer)                                                                                                                                                                                       |
| documentation               | [First-time contributor](#first-time-contributor), [Docs and accessibility contributor](#docs-and-accessibility-contributor)                                                                                                                                                                        |
| lexicons                    | [Downstream developer](#downstream-developer)                                                                                                                                                                                                                                                       |
| locallibrary                | [DJ](#dj), [Gigging DJ who codes](#gigging-dj-who-codes), [Windows-first contributor](#windows-first-contributor)                                                                                                                                                                                   |
| locallibrary-analysis       | [Gigging DJ who codes](#gigging-dj-who-codes)                                                                                                                                                                                                                                                       |
| locallibrary-cli            | [Gigging DJ who codes](#gigging-dj-who-codes)                                                                                                                                                                                                                                                       |
| locallibrary-core           | [Gigging DJ who codes](#gigging-dj-who-codes), [Plugin writer](#plugin-writer), [Downstream developer](#downstream-developer), [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor)                                                                                   |
| locallibrary-drives         | [Gigging DJ who codes](#gigging-dj-who-codes), [Downstream developer](#downstream-developer), [Windows-first contributor](#windows-first-contributor)                                                                                                                                               |
| locallibrary-interop        | [Plugin writer](#plugin-writer), [Downstream developer](#downstream-developer)                                                                                                                                                                                                                      |
| locallibrary-mixes          | [Gigging DJ who codes](#gigging-dj-who-codes), [Downstream developer](#downstream-developer)                                                                                                                                                                                                        |
| locallibrary-player         | [Keyboard and screen reader user](#keyboard-and-screen-reader-user), [Gigging DJ who codes](#gigging-dj-who-codes), [Docs and accessibility contributor](#docs-and-accessibility-contributor)                                                                                                       |
| locallibrary-plugins        | [Plugin writer](#plugin-writer)                                                                                                                                                                                                                                                                     |
| locallibrary-publishing     | [Plugin writer](#plugin-writer), [Downstream developer](#downstream-developer)                                                                                                                                                                                                                      |
| locallibrary-release        | [Maintainer](#maintainer)                                                                                                                                                                                                                                                                           |
| locallibrary-sidecar        | [Downstream developer](#downstream-developer)                                                                                                                                                                                                                                                       |
| locallibrary-tracklists     | [Downstream developer](#downstream-developer), [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor)                                                                                                                                                                   |
| localtoolbox                | [DJ](#dj)                                                                                                                                                                                                                                                                                           |
| localtoolbox-content-script | [Keyboard and screen reader user](#keyboard-and-screen-reader-user)                                                                                                                                                                                                                                 |
| localtoolbox-core           | [Keyboard and screen reader user](#keyboard-and-screen-reader-user), [Docs and accessibility contributor](#docs-and-accessibility-contributor)                                                                                                                                                      |
| performance                 | [Gigging DJ who codes](#gigging-dj-who-codes)                                                                                                                                                                                                                                                       |
| security                    | [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor)                                                                                                                                                                                                                  |
| tests                       | [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor)                                                                                                                                                                                                                  |
| tooling                     | [First-time contributor](#first-time-contributor), [Windows-first contributor](#windows-first-contributor), [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor), [Maintainer](#maintainer)                                                                           |
| web                         | [Contributor from another scene](#contributor-from-another-scene), [Docs and accessibility contributor](#docs-and-accessibility-contributor)                                                                                                                                                        |
| web-accounts                | [Signed-out visitor](#signed-out-visitor), [Signed-in person](#signed-in-person), [Plugin writer](#plugin-writer), [Contributor from another scene](#contributor-from-another-scene)                                                                                                                |
| web-bookings                | [DJ](#dj), [Promoter](#promoter), [Act member](#act-member), [Manager](#manager)                                                                                                                                                                                                                    |
| web-directory               | [Signed-out visitor](#signed-out-visitor), [Signed-in person](#signed-in-person), [Promoter](#promoter), [Artist](#artist), [Downstream developer](#downstream-developer), [Contributor from another scene](#contributor-from-another-scene)                                                        |
| web-epk                     | [Signed-out visitor](#signed-out-visitor), [DJ](#dj), [Granted viewer](#granted-viewer), [Manager](#manager)                                                                                                                                                                                        |
| web-events                  | [Signed-out visitor](#signed-out-visitor), [DJ](#dj), [Guest](#guest), [Party host and cohost](#party-host-and-cohost), [Door](#door), [Venue owner and booking manager](#venue-owner-and-booking-manager), [Contributor from another scene](#contributor-from-another-scene)                       |
| web-mixes                   | [Signed-out visitor](#signed-out-visitor), [DJ](#dj)                                                                                                                                                                                                                                                |
| web-notifications           | [Signed-in person](#signed-in-person), [Promoter](#promoter)                                                                                                                                                                                                                                        |
| web-planner                 | [Promoter](#promoter)                                                                                                                                                                                                                                                                               |
| web-projects                | [Signed-out visitor](#signed-out-visitor), [DJ](#dj), [Act member](#act-member), [Manager](#manager), [Artist](#artist)                                                                                                                                                                             |
| web-server                  | [Signed-out visitor](#signed-out-visitor), [Staff](#staff), [Act member](#act-member), [Manager](#manager), [Party host and cohost](#party-host-and-cohost)                                                                                                                                         |
| web-staff                   | [Signed-in person](#signed-in-person), [Staff](#staff), [Venue owner and booking manager](#venue-owner-and-booking-manager)                                                                                                                                                                         |
| web-tools                   | [Signed-out visitor](#signed-out-visitor)                                                                                                                                                                                                                                                           |
| web-ui                      | [Signed-out visitor](#signed-out-visitor), [Signed-in person](#signed-in-person), [Keyboard and screen reader user](#keyboard-and-screen-reader-user), [Contributor from another scene](#contributor-from-another-scene), [Docs and accessibility contributor](#docs-and-accessibility-contributor) |

<!-- end of personas by area -->

The layers describe the website. locallibrary's built-in plugins work signed out ([locallibrary ADR 0008](apps/locallibrary/docs/adr/0008-plugins-install-from-a-reviewed-registry.md#installing-needs-an-atmosphere-account)), and localtoolbox has no account to sign in to ([overview](apps/localtoolbox/docs/overview.md)). Each tool stands on its own ([README](README.md)), so a DJ might use one and never touch the others.

## Reviewing a change as a persona

A pull request can be reviewed as each persona it reaches, one reviewer per persona ([personas.ts](tools/personas/personas.ts)).

1. Get the pull request's labels with `gh pr view <n> --json labels --jq '.labels[].name'`, and pass them to `node tools/personas/cli.ts pick`, quoting a label with a space: `pick "web: bookings" web`. It prints the personas whose Areas hold any of them.
2. Give each reviewer the output of `node tools/personas/cli.ts show <persona>`: the persona's section, the sections of the personas it builds on, and this section.
3. Review only as that persona. Check the change against its Ask of a change, and say nothing about what it leaves alone.
4. Report each finding with:
   - the persona
   - the Ask of a change bullet it fails, or "new" when none covers it
   - the file and line, as a link
   - Blocks or Note
   - what to change
   - the persona it clashes with, if any

Findings go back to the person running the review. They aren't posted on the pull request.

## The base

### Signed-out visitor

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| (base) | Web | built | web-directory, web-projects, web-mixes, web-events, web-epk, web-ui, web-accounts, web-server, web-tools | spacePages, socialHome, pauseRecordingStream, pauseOgCards |

Anyone reading a public page without signing in ([glossary: Public page, View as visitor](GLOSSARY.md#site-areas)). Every persona below can do what this one does.

**Comes to**

- Read the public page that every profile, act, party, venue, event, set, mix, press kit, artist and track has ([glossary: Public page](GLOSSARY.md#site-areas)).
- Play sets while the tracklist follows along ([set player](apps/web/docs/features/djs/set-player.md)).
- Browse charts and artist pages ([charts](apps/web/docs/features/artists-and-charts/charts.md), [artist pages](apps/web/docs/features/artists-and-charts/artist-pages.md)).
- Find shows near a city ([shows](apps/web/docs/features/fans/shows.md)).
- Pick a side of the booth at `/for` ([for](apps/web/docs/features/promoters/for.md)).
- Report a bug on GitHub ([report a bug](apps/web/docs/features/bug-reports/report-a-bug.md)).

**How they use it**

- Follow, RSVP and booking send them to sign in ([profile pages](apps/web/docs/features/dashboard/profile-pages.md), [ADR 0012](docs/adr/0012-pages-follow-what-people-look-at-and-link-to-each-other.md)).

**Uses today instead**

- SoundCloud, Mixcloud, YouTube and plyr.fm players ([set player](apps/web/docs/features/djs/set-player.md)).

**Worries**

- Having to sign up. "Make an account" lists hosts to pick from ([make an account](apps/web/docs/features/signing-in/make-an-account.md)).
- What signing in lets the site do, which "How signing in works" spells out ([how signing in works](apps/web/docs/features/signing-in/how-signing-in-works.md)).
- What they type into the handle box. It goes only to the site's own server while it suggests accounts ([login](apps/web/docs/features/signing-in/login.md)).
- New features reach them last ([ADR 0018](docs/adr/0018-signed-out-visitors-come-last.md)).

**Ask of a change**

- Blocks: Does a release flag reach signed-out visitors before every signed-in account has it? Guarded by [flags.test.ts](apps/web/src/lib/server/services/flags.test.ts), [its signed-out visitor tests](apps/web/src/lib/server/services/flags.test.ts) and [the flags page test](apps/web/src/routes/admin/flags/page.server.test.ts).
- Blocks: Does a public page set a cookie, or vary by visitor, so a shared cache can no longer keep one copy for everyone signed out? Guarded by [hooks.server.test.ts](apps/web/src/hooks.server.test.ts), [its Vary tests](apps/web/src/hooks.server.test.ts) and [http.test.ts](apps/web/src/lib/server/http.test.ts).
- Blocks: Does what they type in the sign-in handle box go anywhere but the site's own server? Guarded by the CSP's `connect-src 'self'` in [vite.config.ts](apps/web/vite.config.ts) and [the /api/actors test](apps/web/src/routes/api/actors/server.test.ts).
- Blocks: Does the app ask for a scope that "How signing in works" doesn't explain, or explain one it never asks for? Guarded by [sign-in.test.ts](apps/web/src/lib/server/sign-in.test.ts) and [its test for scopes never asked for](apps/web/src/lib/server/sign-in.test.ts).
- Note: Does Follow, Going or a booking fail for them, instead of sending them to sign in and back? Guarded by [the event page test](apps/web/src/routes/party/[key]/[...rest]/event-page.server.test.ts) and [the e2e sign-up test](apps/web/tests/e2e/app.e2e.ts).
- Note: Does a public page stop working without scripts, drop a link the link matrix asks for, or lose its title in a link preview? Guarded by [app.e2e.ts](apps/web/tests/e2e/app.e2e.ts), [its link preview test](apps/web/tests/e2e/app.e2e.ts) and [link-matrix.svelte.test.ts](apps/web/src/routes/link-matrix.svelte.test.ts).

**Clashes with**

- [Party host and cohost](#party-host-and-cohost), whose party and event pages get no directory listing until signed-out visitors have `spacePages`, since a listing sends them to the page ([ADR 0018](docs/adr/0018-signed-out-visitors-come-last.md#consequences)).

**Leaves alone**

- What signed-in people see on the same page: edit mode, the edit bar, Follow counts for the viewer.
- The dashboard and the staff console.

**Words**

| They say | Glossary term |
| --- | --- |
| "public view" | view as visitor |
| "profile view" | public page |
| "song", "tune" | track |
| "upload" | mix |

From the [glossary](GLOSSARY.md#site-areas) and its [music](GLOSSARY.md#music) section.

### Signed-in person

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Signed-out visitor](#signed-out-visitor) | (inherited only) | built, partly planned | web-accounts, web-notifications, web-directory, web-ui, web-staff | socialHome, inboxEmail, inboxDm, userinputReports |

Anyone signed in with an Atmosphere account, at Bluesky or any other host. The account has exactly one profile, and that's who others follow ([glossary: Atmosphere account, Profile](GLOSSARY.md#people-and-acts)). Every persona below builds on this one, apart from the [artist](#artist) and the contributors.

**Adds**

- Following profiles and acts (the docs still call acts projects) and seeing their shows ([follows](apps/web/docs/features/fans/follows.md), [shows](apps/web/docs/features/fans/shows.md)). The home page for this is behind `socialHome` ([home page](apps/web/docs/features/fans/social-home.md)).
- The dashboard, with the inbox, plans and onboarding ([glossary: Dashboard, Onboarding](GLOSSARY.md#site-areas), [inbox](apps/web/docs/features/dashboard/inbox.md)).
- Asking to see a press kit's private part, which can be open to anyone signed in ([press kits](apps/web/docs/features/djs/press-kits.md)).
- Sending a booking inquiry, which anyone can do ([glossary: Promoter](GLOSSARY.md#people-and-acts)).
- Starting a party or adding a venue ([glossary: Party](GLOSSARY.md#people-and-acts), [spaces](apps/web/docs/features/djs/spaces.md)).
- Posting a bug report from their own account ([report a bug](apps/web/docs/features/bug-reports/report-a-bug.md)).

**Uses today instead**

- Bluesky. Onboarding starts from their Bluesky profile ([ADR 0012](docs/adr/0012-pages-follow-what-people-look-at-and-link-to-each-other.md#onboarding)).

**Worries**

- A follow is a public record in their own repo ([follows](apps/web/docs/features/fans/follows.md)).
- Their email address. The inbox reads it only after they approve it ([inbox](apps/web/docs/features/dashboard/inbox.md)).

**Planned**

- A feed of their network, with a For you tab ([glossary: Feed](GLOSSARY.md#site-areas), [ADR 0012](docs/adr/0012-pages-follow-what-people-look-at-and-link-to-each-other.md)).
- The switcher, for acting as an act, party or venue they have capabilities for ([glossary: Switcher](GLOSSARY.md#site-areas)).

**Ask of a change**

- Blocks: Does the site read their email address before they approve it, or email an address before they open the link sent to it? Guarded by [channels.test.ts](apps/web/src/lib/server/notifications/channels.test.ts), [its unopened link test](apps/web/src/lib/server/notifications/channels.test.ts) and [oauth.test.ts](apps/web/src/lib/server/atproto/oauth.test.ts).
- Blocks: Does an email or DM go out by a channel whose flag is off for them? Guarded by [outbox.test.ts](apps/web/src/lib/server/notifications/outbox.test.ts) and [the notifications page test](apps/web/src/routes/dashboard/account/notifications/page.server.test.ts).
- Note: Does a new feature widen everyone's sign-in grant, where email and bug reports ask for their own scope? Guarded by [oauth.test.ts's bug report test](apps/web/src/lib/server/atproto/oauth.test.ts) and [its email test](apps/web/src/lib/server/atproto/oauth.test.ts).
- Note: Does a follow stop being a record in their own repo, or let them follow their own profile? Guarded by [follows.test.ts](apps/web/src/lib/server/services/follows.test.ts) and [its test against following yourself](apps/web/src/lib/server/services/follows.test.ts).
- Note: Do inbox items stay past 90 days read or 180 unread? Guarded by [notifier.test.ts](apps/web/src/lib/server/notifications/notifier.test.ts).

**Leaves alone**

- Profile sections, roles in a space and staff roles, which their own personas cover.
- The public half of a page, which the [signed-out visitor](#signed-out-visitor) covers.

**Words**

| They say | Glossary term |
| --- | --- |
| "Bluesky account", "PDS account" | Atmosphere account |
| "account", "user page", "DJ page" | profile |
| "fan", "subscribe" | follow |
| "friends", "following" | network |
| "timeline" | feed |
| "app", "my page" | dashboard |
| "account switcher" | switcher |

From the [glossary](GLOSSARY.md#site-areas) and its [people and acts](GLOSSARY.md#people-and-acts) section.

## Profile sections

### DJ

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Signed-in person](#signed-in-person) | locallibrary, localtoolbox, Plugins | built | web-projects, web-epk, web-bookings, web-mixes, web-events, locallibrary, localtoolbox | pauseRecordingStream, pauseRequestIndex, pauseSoundcloudTokenExchange, pauseMixcloudTokenExchange, pauseGoogleTokenExchange |

Adds the performer sections to their profile ([glossary: DJ, Section](GLOSSARY.md#people-and-acts)). Plays from rekordbox USB drives on CDJs or XDJs ([locallibrary](apps/locallibrary/README.md)) and digs for music on SoundCloud ([localtoolbox](apps/localtoolbox/docs/overview.md)). A DJ under their own name keeps a space for backstage work, shared with their [managers](#manager) ([ADR 0003](docs/adr/0003-profiles-in-repos-performers-in-spaces.md)).

**Comes to**

- Keep a profile that promoters search: genres, city and travel radius, set types, formats, room sizes, fee levels and mixes ([profiles](apps/web/docs/features/djs/profiles.md)).
- Ask staff to list them in Find DJs ([listing requests](apps/web/docs/features/dashboard/listing-requests.md)).
- Take booking inquiries and answer them in a private thread ([booking inquiries](apps/web/docs/features/promoters/booking-inquiries.md)).
- Announce shows ([shows](apps/web/docs/features/djs/shows.md)) and keep press kits ([press kits](apps/web/docs/features/djs/press-kits.md)).
- Keep drives in sync, backed up and edited, and check them before a set ([locallibrary](apps/locallibrary/README.md#everyday-use)).
- Turn player histories into sets and tracklists ([sets](apps/locallibrary/docs/sets.md)).
- Publish playing stats and sets to their DJ account, the Atmosphere account locallibrary publishes to. This is alpha ([account](apps/locallibrary/docs/account.md), [locallibrary glossary: DJ account](apps/locallibrary/GLOSSARY.md#accounts)).
- Track what they've downloaded and get free downloads on SoundCloud ([localtoolbox](apps/localtoolbox/docs/overview.md)).

**How they use it**

- locallibrary comes with built-in plugins ([plugins](apps/locallibrary/docs/plugins.md)).

**Uses today instead**

- rekordbox. locallibrary only reads its collection so far ([What you need](apps/locallibrary/README.md#what-you-need), [limitations](apps/locallibrary/docs/how-it-works.md#limitations)).
- Traktor, Serato and Engine DJ ([other software](apps/locallibrary/docs/other-software.md)).
- SoundCloud, Mixcloud and YouTube for mixes ([profiles](apps/web/docs/features/djs/profiles.md)).
- Tracklists for Mixcloud, YouTube or a CUE sheet ([locallibrary](apps/locallibrary/README.md)).
- Links to Resident Advisor, Instagram and similar sites ([link kinds](apps/web/src/lib/taxonomy/options.ts)).
- Press kits sent around by email ([press kit pages](apps/web/docs/features/djs/press-kit-pages.md)).
- SoundCloud's own download buttons, and gate sites such as Hypeddit and Droploud ([downloads](apps/localtoolbox/docs/downloads.md)).

**Worries**

- Someone else claiming to be them or to manage them. Staff confirm every claim, and the profile lives in the DJ's own repo, so nobody else can edit it ([glossary: Review request](GLOSSARY.md#people-and-acts), [reviewed changes](apps/web/docs/features/djs/reviewed-changes.md), [ADR 0003](docs/adr/0003-profiles-in-repos-performers-in-spaces.md)).
- Their rates and rider leaking. Booking details sit in the industry space, one of the [private spaces](GLOSSARY.md#site-areas), which only the root account writes and only staff are members of, so members and managers see them only through the site ([bootstrap.ts](apps/web/src/lib/server/bootstrap.ts), [projects.ts](apps/web/src/lib/server/services/projects.ts)). Someone let into a press kit sees them there, and each of those views leaves a receipt, but a manager's or staff member's doesn't ([receipts](apps/web/docs/features/djs/press-kit-receipts.md)). A booking details space for each performer, with only the root account in it, is planned ([ADR 0011](docs/adr/0011-booking-details-stay-out-of-the-performer-space.md)).
- Being credited with a b2b they never played ([ADR 0005](docs/adr/0005-b2b-partners-confirm-in-their-own-repo.md)).
- A drive breaking, or rekordbox exporting over their edits, the night before a set ([Is it safe?](apps/locallibrary/README.md#is-it-safe)).
- A player that won't load a track ([sets](apps/locallibrary/docs/sets.md#before-a-set)).
- locallibrary has no release yet and is built from source, and Linux and Windows are experimental ([Install](apps/locallibrary/README.md#install), [Platforms](apps/locallibrary/README.md#platforms)).
- localtoolbox isn't in the Chrome Web Store yet ([overview](apps/localtoolbox/docs/overview.md)).

**Planned**

- Confirming a b2b credit from the inbox ([ADR 0005](docs/adr/0005-b2b-partners-confirm-in-their-own-repo.md), [glossary: Credit](GLOSSARY.md#people-and-acts)).
- Making an alias its own act ([glossary: Alias](GLOSSARY.md#people-and-acts)).
- Edits written to rekordbox's collection itself. That happens only while rekordbox and its agent are closed and Cloud Library Sync is off, over a backup made and read back first ([locallibrary ADR 0007](apps/locallibrary/docs/adr/0007-the-collection-is-written-only-over-a-fresh-backup.md)).
- Installing plugins from a reviewed registry, signed in with an Atmosphere account ([locallibrary ADR 0008](apps/locallibrary/docs/adr/0008-plugins-install-from-a-reviewed-registry.md)).

**Ask of a change**

- Blocks: Can a claim on them, or a change to their page, be approved by someone who isn't staff, or by the person who asked? Guarded by [requests.ts](apps/web/src/lib/server/services/requests.ts) and [requests.test.ts](apps/web/src/lib/server/services/requests.test.ts).
- Blocks: Do their booking details reach anyone but their managers, staff and people let into a press kit? Guarded by [the press kit page test](apps/web/src/routes/projects/[slug]/press-kits/[rkey]/page.server.test.ts), [its test for someone who only asked](apps/web/src/routes/projects/[slug]/press-kits/[rkey]/page.server.test.ts) and [profile.svelte.test.ts](apps/web/src/lib/components/profile.svelte.test.ts).
- Blocks: Does a b2b partner named in `playedWith` get linked or credited before they confirm? Guarded in part by [DjSets.svelte](apps/web/src/lib/components/DjSets.svelte), which prints the names as text, and [mix-list.svelte.test.ts](apps/web/src/lib/components/mix-list.svelte.test.ts). Nothing checks the partner's profile or the charts.
- Blocks: Does a drive write skip its plan, apply a plan after the drive changed, or write outside `PIONEER/`, `Contents/` and `.locallibrary/`? Guarded by [edit.rs](crates/locallibrary/tests/it/edit.rs), [props_cov_sync.rs](crates/locallibrary/tests/it/props_cov_sync.rs) and [props_paths.rs](crates/locallibrary/tests/it/props_paths.rs).
- Blocks: Does an edit made in place lose its backup, or `sync` write over an archive drive or the newer drive? Guarded by [restore.rs](crates/locallibrary/tests/it/restore.rs), [props_syncconv2_fleet.rs](crates/locallibrary/tests/it/props_syncconv2_fleet.rs) and [props_sync.rs](crates/locallibrary/tests/it/props_sync.rs).
- Note: Does localtoolbox start asking SoundCloud for anything itself, or fetch anything at runtime? Guarded by [details.test.ts](apps/localtoolbox/test/content/details.test.ts) and [build.test.ts](apps/localtoolbox/test/build.test.ts).

**Clashes with**

- [Staff](#staff), who read the industry space, where booking details still live, from any client. [ADR 0011](docs/adr/0011-booking-details-stay-out-of-the-performer-space.md) moves them to a space only the root is in, which isn't built yet ([projects.ts](apps/web/src/lib/server/services/projects.ts), [glossary: Private spaces](GLOSSARY.md#site-areas)).

**Leaves alone**

- Promoter tools (Find DJs, the matcher, the planner), which the [promoter](#promoter) covers.
- Act spaces and their people, which the [act member](#act-member) covers.
- How plugins are written, which the contributor personas cover.

**Words**

| They say | Glossary term |
| --- | --- |
| "gig" | show, or the booking that leads to one |
| "stage name" | alias |
| "project" | DJ, act or performer (the code and the web README still say project) |
| "EPK" | press kit |
| "played with" | credit |
| "USB", "stick" | drive |
| "backup" | snapshot or undo copy |
| "set prep" | prepare |
| "basket" | session queue |

From the [glossary](GLOSSARY.md#people-and-acts), the [locallibrary glossary](apps/locallibrary/GLOSSARY.md#drives-and-the-vault) and the [localtoolbox glossary](apps/localtoolbox/GLOSSARY.md#tracks).

### Promoter

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Signed-in person](#signed-in-person) | (inherited only) | built | web-directory, web-planner, web-bookings, web-notifications | dashboardCalendar, inboxEmail, inboxDm |

Adds the promoter sections to their profile: the cities they book in, their parties and the venues they work with. Press kits can be shared with promoters as a group ([glossary: Promoter](GLOSSARY.md#people-and-acts), [press kits](apps/web/docs/features/djs/press-kits.md)). In code, any signed-in person can use the booking tools below. The glossary calls whoever books a promoter ([glossary: Booking](GLOSSARY.md#people-and-acts)).

**Comes to**

- Find DJs by sound, distance, fee, slot and format ([Find DJs](apps/web/docs/features/promoters/find-djs.md)).
- Describe a night and get a ranked shortlist ([show matcher](apps/web/docs/features/promoters/show-matcher.md)).
- Work out shows privately ([planner](apps/web/docs/features/promoters/planner.md)).
- Follow bookings by whose turn it is ([bookings](apps/web/docs/features/promoters/bookings.md)).
- See the year's nights, behind `dashboardCalendar` ([calendar](apps/web/docs/features/promoters/calendar.md)).
- Read press kits they're let into, as a [granted viewer](#granted-viewer) ([press kits](apps/web/docs/features/djs/press-kits.md)).

**How they use it**

- They start from [/for/promoters](apps/web/docs/features/promoters/for-promoters.md).
- Inbox items can come by email or Bluesky DM if they opt in, behind `inboxEmail` and `inboxDm` ([inbox](apps/web/docs/features/dashboard/inbox.md)).

**Uses today instead**

- Email and press kit PDFs ([press kit pages](apps/web/docs/features/djs/press-kit-pages.md)).

**Worries**

- A private booking leaking. Neither its planner show nor the announced show names it ([glossary: Planner](GLOSSARY.md#people-and-acts), [ADR 0013](docs/adr/0013-a-booking-names-its-shows-in-its-own-space.md)).
- The other side writing a status out of turn. The thread applies a status only when its rules allow that move ([ADR 0008](docs/adr/0008-booking-status-follows-the-rules-not-record-dates.md)).
- A slow directory. Bookings render from the site's own index ([bookings](apps/web/docs/features/promoters/bookings.md)).

**Planned**

- Saying how they relate to each venue: owner, booking manager, resident or regular promoter ([glossary: Venue](GLOSSARY.md#people-and-acts)). Only owner claims exist in code ([claim options](apps/web/src/lib/taxonomy/options.ts)).

**Ask of a change**

- Blocks: Does a public show, or the planner show an inquiry came from, name its booking? Guarded by [show.json](lexicons/computer/localnetwork/show.json), which has no field for one, and [bookings.test.ts](apps/web/src/lib/server/services/bookings.test.ts), which links the planner show for the promoter only.
- Blocks: Can an inquiry name a planner show that isn't the sender's? Guarded by [the new inquiry test](apps/web/src/routes/dashboard/bookings/new/page.server.test.ts).
- Blocks: Can either side apply a status the thread's rules don't allow from where it stands, or reopen a settled thread? Guarded by [bookings.test.ts](apps/web/src/lib/server/services/bookings.test.ts), [its settled thread test](apps/web/src/lib/server/services/bookings.test.ts) and [booking-status.test.ts](apps/web/tests/integration/booking-status.test.ts).
- Note: Does the calendar stop flagging two unconfirmed bookings on one night, or show while `dashboardCalendar` is off? Guarded by [the calendar test](apps/web/src/routes/dashboard/calendar/page.svelte.test.ts) and [the calendar server test](apps/web/src/routes/dashboard/calendar/page.server.test.ts).
- Note: Do bookings wait on a slow directory before they render? Guarded by [the bookings server test](apps/web/src/routes/dashboard/bookings/page.server.test.ts) and [the bookings page test](apps/web/src/routes/dashboard/bookings/page.svelte.test.ts).

**Clashes with**

- [Manager](#manager): rival moves that really were simultaneous, like a decline and a withdrawal, go to whichever is read first, and a rebuilt index can take a status planted after a thread settled ([ADR 0008](docs/adr/0008-booking-status-follows-the-rules-not-record-dates.md)).

**Leaves alone**

- The performer's side of a thread: announcing shows, booking details, press kit drafts.
- Party and venue roles, even when the promoter holds one.

**Words**

| They say | Glossary term |
| --- | --- |
| "booker", "organizer" | promoter |
| "gig" | show or booking |
| "inquiry" | booking (the inquiry only opens one) |
| "needs reply" | turn |
| "draft show" | planner show |
| "EPK" | press kit |

From the [glossary](GLOSSARY.md#people-and-acts).

## Given to one account

### Guest

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Signed-in person](#signed-in-person) | (inherited only) | built, partly planned | web-events | spacePages, socialHome |

Adds an RSVP: they're going, interested, can't go, waitlisted or waiting for approval for an event, here or in another AT Protocol app ([glossary: Guest](GLOSSARY.md#people-and-acts)).

**Comes to**

- Say Going or Interested on a listed event ([spaces](apps/web/docs/features/djs/spaces.md)).

**Uses today instead**

- Other AT Protocol calendar apps such as Smoke Signal, whose RSVP records the site writes too ([shows](apps/web/docs/features/djs/shows.md), [spaces](apps/web/docs/features/djs/spaces.md)).

**Worries**

- Who can see they're going. An RSVP is a public record in their own repo, so private events don't offer one ([spaces](apps/web/docs/features/djs/spaces.md)).
- There are no email or push notifications for shows yet ([shows](apps/web/docs/features/fans/shows.md)).

**Planned**

- Waitlists and approval to attend ([glossary: Guest](GLOSSARY.md#people-and-acts)).
- Posting community photos ([glossary: Community photo](GLOSSARY.md#people-and-acts)).
- Showing the events they went to on their profile ([glossary: Guest](GLOSSARY.md#people-and-acts)).

**Ask of a change**

- Blocks: Does a private event, a draft, a cancelled event or one whose night is over offer or take an RSVP? Guarded by [rsvps.test.ts](apps/web/src/lib/server/services/rsvps.test.ts) and [the event page test](apps/web/src/routes/party/[key]/[...rest]/event-page.server.test.ts).
- Blocks: Is an RSVP written anywhere but the guest's own repo, or as a record other calendar apps can't read? Guarded by [rsvps.test.ts](apps/web/src/lib/server/services/rsvps.test.ts).
- Note: Does a guest count twice, or does an RSVP from another app stop counting? Guarded by [rsvps.test.ts](apps/web/src/lib/server/services/rsvps.test.ts).
- Note: Does an event under Venue approves take RSVPs before the venue confirms it? Guarded by [rsvps.test.ts](apps/web/src/lib/server/services/rsvps.test.ts).
- Note: Do Going and Interested stop working without scripts, or stop sending someone signed out to sign in and back? Guarded in part by [the event page test](apps/web/src/routes/party/[key]/[...rest]/event-page.server.test.ts). Nothing checks the no-scripts case.

**Clashes with**

- [Party host and cohost](#party-host-and-cohost): a private event takes no RSVPs, since an RSVP in a guest's public repo would show anyone who's going ([spaces](apps/web/docs/features/djs/spaces.md)).

**Leaves alone**

- Editing events and parties, and the venue's approval.
- Waitlists, approval to attend and community photos, which are planned.

**Words**

| They say | Glossary term |
| --- | --- |
| "attendee", "ticket holder" | guest |
| "RSVP", "saved show" | plan |

From the [glossary](GLOSSARY.md#people-and-acts).

### Granted viewer

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Signed-in person](#signed-in-person) | (inherited only) | built | web-epk | (none) |

Most often a [promoter](#promoter). Adds a grant, which lets one account read one press kit's private part ([glossary: Press kit, Grant, Press kit request](GLOSSARY.md#people-and-acts)).

**Comes to**

- Read a performer's full bio, on-request mixes and photos, press quotes, contact and rider ([press kits](apps/web/docs/features/djs/press-kits.md)).
- Save the press kit as a PDF ([press kit pages](apps/web/docs/features/djs/press-kit-pages.md)).

**How they use it**

- They ask for access. Each group is approved at once, sent for review, or not taken: people the performer booked with, people a manager follows on Bluesky, promoters, and anyone signed in ([press kits](apps/web/docs/features/djs/press-kits.md)).

**Uses today instead**

- Press kits by email ([press kit pages](apps/web/docs/features/djs/press-kit-pages.md)).

**Worries**

- Their views being tracked. Each view through the site leaves a receipt the managers can see, at most one every 30 minutes and kept 90 days by default. Reading the private part from another client leaves none, though the booking details show only on the site ([receipts](apps/web/docs/features/djs/press-kit-receipts.md)).
- Nobody let in can see who else is ([press kits](apps/web/docs/features/djs/press-kits.md)).
- Someone declined can't ask again ([glossary: Press kit request](GLOSSARY.md#people-and-acts)).

**Ask of a change**

- Blocks: Can someone let into a press kit see who else was let in, or who asked? Guarded by [press-kits.test.ts's grants test](apps/web/tests/integration/press-kits.test.ts) and [its requests test](apps/web/tests/integration/press-kits.test.ts).
- Blocks: Does a view receipt put the viewer's DID in the audit log, or outlive its retention? Guarded by [epk-views.test.ts's audit chain test](apps/web/src/lib/server/services/epk-views.test.ts) and [its retention test](apps/web/src/lib/server/services/epk-views.test.ts).
- Blocks: Does someone read the private part before a manager approves them, or the rules approve them at once? Guarded by [epk.test.ts](apps/web/src/lib/server/services/epk.test.ts), [its test for approving at once](apps/web/src/lib/server/services/epk.test.ts) and [the press kit page test](apps/web/src/routes/projects/[slug]/press-kits/[rkey]/page.server.test.ts).
- Note: Can someone declined ask again? Guarded by [epk.test.ts](apps/web/src/lib/server/services/epk.test.ts).
- Note: Does the press kit stop printing to PDF? Guarded by [app.e2e.ts](apps/web/tests/e2e/app.e2e.ts).

**Clashes with**

- [Manager](#manager), who sees who viewed which press kit and when, for 90 days by default ([receipts](apps/web/docs/features/djs/press-kit-receipts.md)).

**Leaves alone**

- Drafting and publishing press kits, which the [manager](#manager) covers.
- The public part of a press kit, which the [signed-out visitor](#signed-out-visitor) covers.

**Words**

| They say | Glossary term |
| --- | --- |
| "EPK", "media kit" | press kit |
| "access", "approval" | grant |

From the [glossary](GLOSSARY.md#people-and-acts).

### Staff

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Signed-in person](#signed-in-person) | Plugins | built, partly planned | web-staff, web-server | pauseReconcilers, pauseBackfills |

Adds a staff role, a record keyed by their account's DID that only the root writes ([staff role lexicon](lexicons/computer/localnetwork/staff/role.json)). A moderator decides review requests, hides what shouldn't show and changes who's in a space. An admin can do all that, edit directly and decide who's staff ([glossary: Staff, Permission](GLOSSARY.md#behind-the-site)). Staff are members of the private spaces ([glossary: Private spaces](GLOSSARY.md#site-areas)).

**Comes to**

- Review creates, claims and changes ([moderation](apps/web/docs/features/staff/moderation.md)).
- List people in the directory ([listing requests](apps/web/docs/features/dashboard/listing-requests.md), [listings](apps/web/docs/features/djs/listings.md)).
- Verify managers' accounts ([verifications](apps/web/docs/features/staff/verifications.md)).
- Set who flags are on for. A moderator needs the `flags` or `flagGroups` permission for that, stored as `grants` ([glossary: Permission](GLOSSARY.md#behind-the-site), [flags](apps/web/docs/features/flags/flags.md)).
- Read the audit log ([audit log](apps/web/docs/features/staff/audit-log.md)).
- Watch sync on the System page ([system page](apps/web/docs/features/staff/system-page.md)).

**How they use it**

- The staff console at `/admin` and the edit bar ([glossary: Staff console, Edit bar](GLOSSARY.md#site-areas)).
- Reviewing plugin releases for the registry is planned ([ADR 0008](apps/locallibrary/docs/adr/0008-plugins-install-from-a-reviewed-registry.md), [locallibrary glossary: Listing](apps/locallibrary/GLOSSARY.md#the-plugin-registry)).

**Uses today instead**

- Not stated in the repo.

**Worries**

- A verification Bluesky's own app doesn't show, since it shows only verifiers it trusts ([verifications](apps/web/docs/features/staff/verifications.md)).
- A decision with no record. Every action is audited, and nobody reviews their own request ([moderation](apps/web/docs/features/staff/moderation.md)).
- A removed staff member staying in a private space ([staff spaces](apps/web/docs/features/staff/staff-spaces.md)).
- A feature breaking in production. A kill switch or `pauseReconcilers` stops it without a deploy ([glossary: Kill switch](GLOSSARY.md#site-areas), [spaces](apps/web/docs/features/djs/spaces.md)).

**Ask of a change**

- Blocks: Can a staff action, or a change to who's staff or who a flag is on for, happen without an audit entry? Guarded by [flags.test.ts](apps/web/src/lib/server/services/flags.test.ts), [events.test.ts](apps/web/src/lib/server/services/events.test.ts) and [log.test.ts](apps/web/src/lib/server/audit/log.test.ts). Nothing checks that every new staff action is audited.
- Blocks: Can anyone review their own request? Guarded by [requests.ts](apps/web/src/lib/server/services/requests.ts) and [requests.test.ts](apps/web/src/lib/server/services/requests.test.ts).
- Blocks: Does a removed moderator stay a member of a private space? Guarded by [staff-spaces.test.ts](apps/web/tests/integration/staff-spaces.test.ts).
- Blocks: Can a moderator set flags without the `flags` permission, open the groups pages without `flagGroups`, or set anyone's permissions? Guarded by [the flags page test](apps/web/src/routes/admin/flags/page.server.test.ts), [its groups pages test](apps/web/src/routes/admin/flags/page.server.test.ts) and [staff.test.ts](apps/web/src/lib/server/services/staff.test.ts).
- Note: Does a new round that writes to the root's repo ignore `pauseReconcilers`, or a new feature ship with no way to stop it without a deploy? Guarded in part by [app.test.ts](apps/web/src/lib/server/app.test.ts) for the rounds there now. Nothing checks new features for a kill switch.

**Clashes with**

- [Venue owner and booking manager](#venue-owner-and-booking-manager): staff see a venue's blocks in the staff console, so they can tell a silent block from a venue that never answers ([ADR 0014](docs/adr/0014-venue-blocks-are-silent.md#consequences)).

**Leaves alone**

- What a page shows its own people in edit mode, apart from the edit bar's staff part.
- Plugin registry review, which is planned.

**Words**

| They say | Glossary term |
| --- | --- |
| "mod", "team", "superuser" | staff |
| "admin panel" | staff console |
| "feature toggle" | flag |
| "segment", "cohort" | flag group |
| "override" | flag preview |
| "percentage" | rollout |
| "badge", "blue check" | verification |

From the [glossary](GLOSSARY.md#site-areas) and its [behind the site](GLOSSARY.md#behind-the-site) section.

## Roles in a space

Each of these personas holds a role in a performer's, party's or venue's space, on top of their own account. A role is where someone's capabilities start, and they can be changed after it's given ([glossary: Role](GLOSSARY.md#people-and-acts), [capabilities.ts](apps/web/src/lib/capabilities.ts)).

Whoever starts an act or a party gets its first role, member or host (`CREATOR_ROLE` in [capabilities.ts](apps/web/src/lib/capabilities.ts)). Adding a venue puts nobody in its space, and an owner comes in by a claim staff confirm ([spaces](apps/web/docs/features/djs/spaces.md)). Everyone else comes in by invite, invite link or join request, and someone who can manage the space's people approves them ([joining a space](apps/web/docs/features/djs/joining-a-space.md)).

### Performer space

#### Act member

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [DJ](#dj) | (inherited only) | built, partly planned | web-projects, web-server, web-bookings | spacePages, peopleSpaces |

The glossary defines a member as a DJ, though the code lets any signed-in person hold the role ([glossary: Member](GLOSSARY.md#people-and-acts), [capabilities.ts](apps/web/src/lib/capabilities.ts)). Adds the `member` role in an act's space (a duo, group or collective). The role starts with every performer capability, and members get the credit ([glossary: Act, Member](GLOSSARY.md#people-and-acts)).

**Comes to**

- Run the act's page, people, press kits, bookings and shows with the other members. The `member` role holds those capabilities, and no screen uses them for an act's space yet ([capabilities.ts](apps/web/src/lib/capabilities.ts)).

**How they use it**

- An act's page at `/act/<key>/<name>` is planned ([ADR 0016](docs/adr/0016-names-repeat-keys-and-handles-identify.md)). Acts' pages are still at `/projects/<slug>` ([flags README](flags/README.md)).

**Uses today instead**

- Not stated in the repo.

**Worries**

- Being named as the person behind an act. Members can hide ([glossary: Join request](GLOSSARY.md#people-and-acts)), and inbox items name the act, never who wrote ([booking.ts](apps/web/src/lib/server/notifications/booking.ts)). Booking messages still name their writer: either their own account writes them, or the root account writes them with `onBehalfOf` naming them ([own-repo.ts](apps/web/src/lib/server/services/own-repo.ts), [bookings.ts](apps/web/src/lib/server/services/bookings.ts)). A hidden member's messages going out as the act is planned ([ADR 0004](docs/adr/0004-hidden-members-speak-as-the-act.md)).
- A hidden member is still seen by the act's other members, promoters granted its press kits, and staff ([glossary: Act](GLOSSARY.md#people-and-acts)).
- Another act taking the same name. Names repeat, but an act's address is first come, first served: starting one at an address another act has is refused ([shared-spaces.ts](apps/web/src/lib/server/services/shared-spaces.ts)). Finding an act by its space key, with only a linked account's handle unique, is planned ([ADR 0016](docs/adr/0016-names-repeat-keys-and-handles-identify.md)).

**Planned**

- Bringing people in by invite, invite link or join request. The services exist, and only staff add people so far, from the staff console ([joining a space](apps/web/docs/features/djs/joining-a-space.md), [space-joins.ts](apps/web/src/lib/server/services/space-joins.ts), [admin spaces](apps/web/src/routes/admin/spaces/)).

**Ask of a change**

- Blocks: Does a listing or public page name a member who chose to hide? Guarded by [listings.test.ts](apps/web/src/lib/server/services/listings.test.ts), [its act listing test](apps/web/src/lib/server/services/listings.test.ts) and [shared-spaces.test.ts](apps/web/src/lib/server/services/shared-spaces.test.ts).
- Blocks: Does a hidden member's booking message or inbox item show who in the act wrote it? Guarded in part by [bookings.test.ts](apps/web/src/lib/server/services/bookings.test.ts) for inbox items. Nothing checks the message itself, which [bookings.ts](apps/web/src/lib/server/services/bookings.ts) writes with the member's own session.
- Blocks: Can an invite link let someone manage the act's people, or an invite make someone a member before they accept? Guarded by [space-joins.test.ts's invite link tests](apps/web/src/lib/server/services/space-joins.test.ts) and [its invite tests](apps/web/src/lib/server/services/space-joins.test.ts).
- Note: Can the last person who manages the act's people be removed without staff deciding so? Guarded by [shared-spaces.test.ts](apps/web/src/lib/server/services/shared-spaces.test.ts) and [its concurrent removals test](apps/web/src/lib/server/services/shared-spaces.test.ts).
- Note: Does a page find an act, party or venue by its name instead of its space key? Guarded for parties by [the party page test](apps/web/src/routes/party/[key]/[...rest]/page.server.test.ts) and for venues by [the venue page test](apps/web/src/routes/venue/[key]/[[name]]/page.server.test.ts). Acts still take a unique address ([shared-spaces.ts](apps/web/src/lib/server/services/shared-spaces.ts)).

**Clashes with**

- [Granted viewer](#granted-viewer) and [Staff](#staff): a hidden member is still seen by promoters granted the act's press kits, and by staff ([glossary: Act](GLOSSARY.md#people-and-acts)).

**Leaves alone**

- The DJ's own profile and drives, which the [DJ](#dj) covers.
- Party and venue spaces.

**Words**

| They say | Glossary term |
| --- | --- |
| "project", "side project", "artist" | act |
| "team", "roster" | people |
| "owner" | member |
| "add" | invite |
| "join link" | invite link |

From the [glossary](GLOSSARY.md#people-and-acts).

#### Manager

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Signed-in person](#signed-in-person) | (inherited only) | built | web-projects, web-epk, web-bookings, web-server | dashboardCalendar |

Adds the `manager` role in a performer's space, either an act's or a DJ's own. A manager works for a performer without playing as it, like a manager or booking agent, and never gets the credit ([glossary: Manager](GLOSSARY.md#people-and-acts), [capabilities.ts](apps/web/src/lib/capabilities.ts)). Claims offer "I'm their manager" and "I'm their booking agent" ([claim options](apps/web/src/lib/taxonomy/options.ts)).

**Comes to**

- Use the `manager` role's capabilities: edit the performer's page and press kits, ask for a listing, answer bookings and announce shows ([capabilities.ts](apps/web/src/lib/capabilities.ts)).
- See who viewed which press kit ([receipts](apps/web/docs/features/djs/press-kit-receipts.md)).
- Decide press kit requests ([press kits](apps/web/docs/features/djs/press-kits.md)).

**Uses today instead**

- Email for press kits ([press kit pages](apps/web/docs/features/djs/press-kit-pages.md)).

**Worries**

- Losing track of threads when managers change. The site adds and removes managers from them ([manager changes](apps/web/docs/features/djs/manager-changes.md)).
- Another manager's edits clashing with theirs. A draft publishes only what it changed ([press kits](apps/web/docs/features/djs/press-kits.md)).
- Two unconfirmed bookings for one night. The calendar flags them, behind `dashboardCalendar` ([calendar](apps/web/docs/features/promoters/calendar.md), [home.ts](apps/web/src/lib/server/home.ts)).

**Ask of a change**

- Blocks: When managers change, does a removed manager stay in a booking thread, the backstage or a press kit space, or a new one miss the live threads? Guarded by [manager-spaces.test.ts's removal test](apps/web/src/lib/server/services/manager-spaces.test.ts), [its backstage and press kit spaces test](apps/web/src/lib/server/services/manager-spaces.test.ts) and [its new manager test](apps/web/src/lib/server/services/manager-spaces.test.ts).
- Blocks: Does publishing a draft overwrite a field another manager published since, without asking? Guarded by [epk-drafts.test.ts](apps/web/src/lib/server/services/epk-drafts.test.ts) and [its test for a field published since](apps/web/src/lib/server/services/epk-drafts.test.ts).
- Blocks: Does a manager get credited, listed on the performer's page, or given `people.manage`? Guarded by [capabilities.ts](apps/web/src/lib/capabilities.ts), [capabilities.test.ts's people.manage test](apps/web/src/lib/capabilities.test.ts) and [its test for who's listed](apps/web/src/lib/capabilities.test.ts).
- Note: Can anyone but the performer's managers delete a view receipt? Guarded by [epk-views.test.ts](apps/web/src/lib/server/services/epk-views.test.ts) and [its test for everyone else](apps/web/src/lib/server/services/epk-views.test.ts).
- Note: Can someone who isn't a manager announce a show, or announce one for a performer that isn't listed? Guarded by [shows.test.ts](apps/web/src/lib/server/services/shows.test.ts).

**Clashes with**

- [Granted viewer](#granted-viewer), whose every look at a press kit through the site leaves a receipt the managers read ([receipts](apps/web/docs/features/djs/press-kit-receipts.md)).
- [Promoter](#promoter), over rival status moves read in either order ([ADR 0008](docs/adr/0008-booking-status-follows-the-rules-not-record-dates.md)).

**Leaves alone**

- The DJ's drives and locallibrary.
- Who's in an act's space, which `people.manage` holders decide.

**Words**

| They say | Glossary term |
| --- | --- |
| "agent", "admin", "owner" | manager |
| "team space", "workspace" | backstage |
| "revision" | draft |
| "access", "approval" | grant |

From the [glossary](GLOSSARY.md#people-and-acts).

### Party space

#### Party host and cohost

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Signed-in person](#signed-in-person) | (inherited only) | built, behind flags | web-events, web-server | spacePages, peopleSpaces |

Anyone can start a party ([glossary: Party](GLOSSARY.md#people-and-acts)). Adds the `host` role, which starts with every party capability, or `cohost`, which has all of them except managing people ([capabilities.ts](apps/web/src/lib/capabilities.ts)).

**Comes to**

- Build the party's page in place and publish it ([ADR 0017](docs/adr/0017-pages-are-edited-in-place.md)).
- Make, edit, publish and cancel events with a venue, times and a lineup ([spaces](apps/web/docs/features/djs/spaces.md)).
- Share a private event by its link ([ADR 0015](docs/adr/0015-private-events-open-from-a-link-token.md)).

**How they use it**

- Party pages ship behind `spacePages` ([party-page.ts](apps/web/src/lib/server/party-page.ts), [spaces](apps/web/docs/features/djs/spaces.md)).
- Listed events get a public calendar copy that other AT Protocol calendar apps read ([spaces](apps/web/docs/features/djs/spaces.md)).

**Uses today instead**

- Partiful and apps like it, which build the page as you fill it in ([ADR 0017](docs/adr/0017-pages-are-edited-in-place.md)).

**Worries**

- An event waiting on a venue that never confirms. It becomes Never confirmed when its night ends ([glossary: Event, Night](GLOSSARY.md#people-and-acts)).
- A private event's guests being visible. That's why private events take no RSVPs ([spaces](apps/web/docs/features/djs/spaces.md)).

**Planned**

- Sending booking inquiries for the party (`bookings.send`) and approving guests, running the waitlist and messaging guests (`guests.manage`). Both capabilities exist with no screen yet ([capabilities.ts](apps/web/src/lib/capabilities.ts), [people defs](lexicons/computer/localnetwork/people/defs.json)).
- Approving community photos ([glossary: Community photo](GLOSSARY.md#people-and-acts)).

**Ask of a change**

- Blocks: Does a private event get listed or a calendar copy, open without its link's token, or keep opening after its link is reset? Guarded by [events.test.ts's link token test](apps/web/src/lib/server/services/events.test.ts), [its calendar copy test](apps/web/src/lib/server/services/events.test.ts), [its link reset test](apps/web/src/lib/server/services/events.test.ts) and [the event page test](apps/web/src/routes/party/[key]/[...rest]/event-page.server.test.ts).
- Blocks: Can a cohost, or anyone else without `people.manage`, change the party's people? Guarded by [capabilities.test.ts](apps/web/src/lib/capabilities.test.ts) and [shared-spaces.test.ts](apps/web/src/lib/server/services/shared-spaces.test.ts).
- Blocks: Does an event show as confirmed before the venue confirms it, or stay listed once it's Never confirmed? Guarded by [events.test.ts's venue approval test](apps/web/src/lib/server/services/events.test.ts) and [its Never confirmed test](apps/web/src/lib/server/services/events.test.ts).
- Note: Does a save write field by field, or over someone else's newer save? Guarded by [the event page test](apps/web/src/routes/party/[key]/[...rest]/event-page.server.test.ts) and [the party page test](apps/web/src/routes/party/[key]/[...rest]/page.server.test.ts).
- Note: Does a draft party or event open for anyone outside its people and staff? Guarded by [events.test.ts](apps/web/src/lib/server/services/events.test.ts) and [the party page test](apps/web/src/routes/party/[key]/[...rest]/page.server.test.ts).

**Clashes with**

- [Venue owner and booking manager](#venue-owner-and-booking-manager): a block is never announced, so a blocked party's event just waits for the venue and its hosts get no inbox item ([ADR 0014](docs/adr/0014-venue-blocks-are-silent.md)).
- [Signed-out visitor](#signed-out-visitor): the party gets no directory listing until signed-out visitors have `spacePages` ([ADR 0018](docs/adr/0018-signed-out-visitors-come-last.md#consequences)).

**Leaves alone**

- The venue's approval mode and block list.
- Sending booking inquiries and running guests, which are planned.

**Words**

| They say | Glossary term |
| --- | --- |
| "series", "brand" | party |
| "collective" | act (collectives are acts, not parties) |
| "gig" | event |
| "attendee" | guest |
| "banner", "cover" | host picture |
| "date" | night |

From the [glossary](GLOSSARY.md#people-and-acts).

#### Door

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Signed-in person](#signed-in-person) | (inherited only) | planned | web-events | (none) |

Adds the `door` role in a party's space, which holds only `guests.checkin`, for checking guests in at the door ([capabilities.ts](apps/web/src/lib/capabilities.ts), [people defs](lexicons/computer/localnetwork/people/defs.json)). The role and capability exist, but no check-in screen does.

**Comes to**

- Check guests in at the door.

**Worries**

- Not stated in the repo. Door staff aren't listed on the party's page ([capabilities.ts](apps/web/src/lib/capabilities.ts)).

**Ask of a change**

- Note: Does the `door` role start with anything beyond `guests.checkin`? Guarded by [capabilities.ts](apps/web/src/lib/capabilities.ts) and [capabilities.test.ts](apps/web/src/lib/capabilities.test.ts).
- Note: Does the door become a writing member of the party's space? Guarded by [capabilities.ts](apps/web/src/lib/capabilities.ts), where `guests.checkin` doesn't write, and [capabilities.test.ts](apps/web/src/lib/capabilities.test.ts).
- Note: Are door staff listed on the party's page? Guarded by [capabilities.test.ts](apps/web/src/lib/capabilities.test.ts).
- Note: Does a check-in screen land without this persona's status moving off planned? Nothing checks this yet.

**Leaves alone**

- Everything outside checking guests in, since the role holds nothing else.

**Words**

| They say | Glossary term |
| --- | --- |
| "ticket holder", "attendee" | guest |

From the [glossary](GLOSSARY.md#people-and-acts).

### Venue space

#### Venue owner and booking manager

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Signed-in person](#signed-in-person) | (inherited only) | built, behind flags | web-events, web-staff | spacePages, peopleSpaces |

Adds a role in a venue's space. An owner comes in with a claim staff confirm. A booking manager (stored as `booker`) comes in through an owner and can only approve events ([glossary: Venue](GLOSSARY.md#people-and-acts), [claim options](apps/web/src/lib/taxonomy/options.ts), [capabilities.ts](apps/web/src/lib/capabilities.ts)). There's one venue per real place.

**Comes to**

- Claim the venue ([moderation](apps/web/docs/features/staff/moderation.md)).
- Choose Anyone can list or Venue approves, and approve events that name the venue ([moderation](apps/web/docs/features/staff/moderation.md)).
- Block profiles, acts and parties ([moderation](apps/web/docs/features/staff/moderation.md)).

**How they use it**

- The venue's page is behind `spacePages`, and its claim and settings are behind `peopleSpaces` ([spaces](apps/web/docs/features/djs/spaces.md), [moderation](apps/web/docs/features/staff/moderation.md)).

**Uses today instead**

- Not stated in the repo.

**Worries**

- Events they never agreed to showing under their name. A block is silent, and a blocked side's event only ever shows as waiting for the venue ([ADR 0014](docs/adr/0014-venue-blocks-are-silent.md)).
- Being shown on the venue's page. Owners stay off it until they can choose to show ([spaces](apps/web/docs/features/djs/spaces.md)).

**Planned**

- Merging duplicate venues ([glossary: Venue](GLOSSARY.md#people-and-acts)).

**Ask of a change**

- Blocks: Does a blocked profile, act or party learn of the block, through an inbox item or an event that shows as anything but waiting for the venue? Guarded by [venue-rules.test.ts](apps/web/src/lib/server/services/venue-rules.test.ts) and [events.test.ts](apps/web/src/lib/server/services/events.test.ts). Nothing checks the inbox, though [kinds/](apps/web/src/lib/server/notifications/kinds/) has no kind for a block.
- Blocks: Does an event naming the venue show as confirmed, or show at all under Venue approves, before someone with `venue.approve` confirms it? Guarded by [events.test.ts](apps/web/src/lib/server/services/events.test.ts), [its Venue approves test](apps/web/src/lib/server/services/events.test.ts) and [the venue page test](apps/web/src/routes/venue/[key]/[[name]]/page.server.test.ts).
- Blocks: Does an owner show on the venue's page, or does anyone without `venue.block` see the block list? Guarded by [capabilities.ts](apps/web/src/lib/capabilities.ts), [capabilities.test.ts](apps/web/src/lib/capabilities.test.ts) and [the settings page test](apps/web/src/routes/dashboard/venues/[key]/settings/page.server.test.ts).
- Blocks: Can someone become an owner without a claim staff approve? Guarded by [venue-claims.test.ts](apps/web/src/lib/server/services/venue-claims.test.ts) and [its declined claim test](apps/web/src/lib/server/services/venue-claims.test.ts).
- Note: Can a booking manager do more than approve events? Guarded by [capabilities.ts](apps/web/src/lib/capabilities.ts) and [the settings page test](apps/web/src/routes/dashboard/venues/[key]/settings/page.server.test.ts).
- Note: Does a block go when the venue's space is forgotten? Guarded by [venue-rules.test.ts](apps/web/src/lib/server/services/venue-rules.test.ts).

**Clashes with**

- [Party host and cohost](#party-host-and-cohost), who is never told about a block ([ADR 0014](docs/adr/0014-venue-blocks-are-silent.md)).
- [Staff](#staff), who see the block list in the staff console ([ADR 0014](docs/adr/0014-venue-blocks-are-silent.md#consequences)).

**Leaves alone**

- The party's own page and events, apart from whether the venue confirmed them.
- Merging duplicate venues, which is planned.

**Words**

| They say | Glossary term |
| --- | --- |
| "club", "location" | venue |
| "booker" | booking manager |
| "pending", "unconfirmed" | waiting for the venue |

From the [glossary](GLOSSARY.md#people-and-acts).

## Outside the layers

### Artist

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| (none) | Web | indirect | web-projects, web-directory | pauseOgCards |

A producer credited in DJs' tracklists. An artist isn't a DJ or an act and has no account role ([glossary: Artist](GLOSSARY.md#music)). Their page is a public page like any other.

**Comes to**

- See who played their tracks, when and where ([artist pages](apps/web/docs/features/artists-and-charts/artist-pages.md)).
- See where they rank ([charts](apps/web/docs/features/artists-and-charts/charts.md)).

**How they use it**

- Through public pages only.

**Uses today instead**

- 1001Tracklists. The charts count like its Top 101 Producers ([charts](apps/web/docs/features/artists-and-charts/charts.md)).

**Worries**

- Not stated in the repo. A collaboration counts for each of its artists only when one of them is credited alone somewhere ([artist pages](apps/web/docs/features/artists-and-charts/artist-pages.md)).

**Ask of a change**

- Blocks: Does a chart count a DJ more than once per track, chart a track fewer than three DJs support, or give an artist more than five supports from one DJ? Guarded by [directory.test.ts's chart test](apps/web/src/lib/server/happyview/directory.test.ts) and [its five supports test](apps/web/src/lib/server/happyview/directory.test.ts).
- Blocks: Does a collaboration count for each artist when none of them is credited alone anywhere? Guarded by [directory.test.ts](apps/web/src/lib/server/happyview/directory.test.ts).
- Blocks: Do sets from accounts that aren't active, or from DJs who no longer manage an active performer, still count? Guarded by [directory.test.ts's inactive accounts test](apps/web/src/lib/server/happyview/directory.test.ts) and [its active performer test](apps/web/src/lib/server/happyview/directory.test.ts).
- Note: Does a page for an artist no set credits get indexed by search engines? Guarded by [the artist page test](apps/web/src/routes/artists/[id]/page.server.test.ts).

**Leaves alone**

- Anything behind an account. An artist has no role.
- How DJs publish sets, which the [DJ](#dj) covers.

**Words**

| They say | Glossary term |
| --- | --- |
| "DJ", "act" | artist (who is neither) |

From the [glossary](GLOSSARY.md#music).

## Across the layers

A persona any of the people above can also be, whatever role they hold.

### Keyboard and screen reader user

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Signed-out visitor](#signed-out-visitor) | locallibrary, localtoolbox | built | accessibility, web-ui, locallibrary-player, localtoolbox-core, localtoolbox-content-script | (none) |

Anyone above who reads and works the tools with a screen reader, or with a keyboard and no pointer. They can hold any role, so the persona adds no layer of its own. It builds on the signed-out visitor so its reviewer reads the public pages too, and adds the two tools a website account doesn't cover.

**Comes to**

- Whatever their other persona comes to. Every web page in the end-to-end tests runs axe for WCAG 2.1 A and AA ([axe.ts](apps/web/tests/e2e/axe.ts)), and every Storybook story fails its test on an axe violation, WCAG 2.2 AA included ([preview.ts](apps/web/.storybook/preview.ts)).
- localtoolbox's panels, which are audited in every state and both themes ([a11y.ts](apps/localtoolbox/test/helpers/a11y.ts), [Tests](apps/localtoolbox/README.md#tests)).
- locallibrary's player, where every key is listed with `?` and every command is in the palette with `:` ([player](apps/locallibrary/docs/player.md)).

**How they use it**

- On the website, a skip link goes to the main content ([+layout.svelte](apps/web/src/routes/+layout.svelte)), and single-key shortcuts can be turned off and never fire while typing in a field ([hotkeys.svelte.test.ts](apps/web/src/lib/hotkeys.svelte.test.ts)).
- Pickers work from the keyboard as comboboxes ([place-picker.svelte.test.ts](apps/web/src/lib/components/place-picker.svelte.test.ts), [venue-picker.svelte.test.ts](apps/web/src/lib/components/venue-picker.svelte.test.ts)), and the set player skips tracks from the keyboard ([set-player.svelte.test.ts](apps/web/src/lib/components/mix/set-player.svelte.test.ts)).
- A refused save hands focus to the reason ([form-actions.svelte.test.ts](apps/web/src/lib/components/form/form-actions.svelte.test.ts)). In edit mode, View as visitor is an icon button labelled for screen readers ([edit mode](apps/web/docs/edit-mode.md#the-edit-bar)).
- In localtoolbox, focus moves to the heading of the view a click opened ([a11y.test.ts](apps/localtoolbox/test/a11y.test.ts)), and the queue button on a track's cover art shows when it has keyboard focus ([README](apps/localtoolbox/README.md)).
- In locallibrary, `NO_COLOR` says with reverse video, borders, marks and numbers what colour says otherwise, and `LOCALLIBRARY_REDUCED_MOTION=1` stops the animations ([player](apps/locallibrary/docs/player.md)). Commands take `--ascii`, `--color never` and `--format tsv` or `csv` ([commands](apps/locallibrary/docs/commands.md#output)). The mouse is optional.
- Using the player with a screen reader: Not stated in the repo.

**Uses today instead**

- Not stated in the repo.

**Worries**

- A control with no name, or a state shown only by colour. The audits check both ([a11y.ts](apps/localtoolbox/test/helpers/a11y.ts), [axe.ts](apps/web/tests/e2e/axe.ts)).
- Motion they can't stop. Web pages follow reduced motion ([HeroHeadline.svelte.test.ts](apps/web/src/lib/components/HeroHeadline.svelte.test.ts)), and the player needs its own variable ([player](apps/locallibrary/docs/player.md)).
- Pages no audit reaches. Neither the end-to-end axe run nor Lighthouse opens a party, event or venue page, or the calendar, though their stories run axe ([app.e2e.ts](apps/web/tests/e2e/app.e2e.ts), [pages.json](apps/web/lighthouse/pages.json)).

**Planned**

- Not stated in the repo.

**Ask of a change**

- Blocks: Does a web page or story fail axe, or a measured page score under 100 on Lighthouse's accessibility check? Guarded by [axe.ts](apps/web/tests/e2e/axe.ts), [preview.ts](apps/web/.storybook/preview.ts) and [lighthouserc.cjs](apps/web/lighthouserc.cjs).
- Blocks: Does a localtoolbox panel ship a control with no name, a toggle whose state is only a colour, a tab stop that isn't a control, or something focusable hidden from a screen reader? Guarded by [a11y.ts](apps/localtoolbox/test/helpers/a11y.ts) and [a11y.test.ts](apps/localtoolbox/test/a11y.test.ts).
- Blocks: Does a player action become reachable only by mouse, or drop out of the help and the palette? Guarded by [the keymap's help and palette test](apps/locallibrary/src/tui/keymap/tests.rs) and [its palette name test](apps/locallibrary/src/tui/keymap/tests.rs).
- Note: Does a single-key web shortcut fire while shortcuts are off, while typing in a field, or with a modifier held? Guarded by [hotkeys.svelte.test.ts's shortcuts-off test](apps/web/src/lib/hotkeys.svelte.test.ts), [its typing test](apps/web/src/lib/hotkeys.svelte.test.ts) and [its modifier test](apps/web/src/lib/hotkeys.svelte.test.ts).
- Note: Does a refused form, or a newly opened view, leave focus where it was? Guarded by [form-actions.svelte.test.ts](apps/web/src/lib/components/form/form-actions.svelte.test.ts) and [a11y.test.ts](apps/localtoolbox/test/a11y.test.ts).
- Note: Does the player or a web page say something only in colour or motion when `NO_COLOR` or reduced motion is set? Guarded by [theme tests](apps/locallibrary/src/tui/theme/tests.rs), [ui tests](apps/locallibrary/src/tui/ui/tests.rs) and [mix-motion.svelte.test.ts](apps/web/src/lib/components/mix/mix-motion.svelte.test.ts).

**Clashes with**

- [Maintainer](#maintainer): pull requests measure four pages with Lighthouse, and the rest are measured weekly, so a regression elsewhere can land first ([Lighthouse](apps/web/README.md#lighthouse)).
- [DJ](#dj): localtoolbox's rows are icons and colour so a long list stays short, which is why its accessibility audit exists ([Tests](apps/localtoolbox/README.md#tests)).

**Leaves alone**

- What a feature does, apart from whether they can reach and read it.
- Visual design that axe, Lighthouse and the contrast tests pass.

**Words**

| They say | Glossary term |
| --- | --- |
| "command menu", "launcher" | palette |
| "context menu" | actions |
| "shortcuts bar", "tips" | hints |
| "editor", "admin mode" | edit mode |
| "preview" | view as visitor |

From the [glossary](GLOSSARY.md#site-areas) and the [locallibrary glossary](apps/locallibrary/GLOSSARY.md#the-player).

## People who contribute

Read a change as each of these people to see who it helps and who it costs. They come from what [CONTRIBUTING](.github/CONTRIBUTING.md), the tools' docs and the checks ask of contributors and invite them to work on.

### Contributor

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| (base) | (no tools) | built | (none) | (none) |

Anyone who opens a pull request. Every contributor persona below builds on this one.

**Stake**

- A change that lands.

**Touches**

- Whatever the change needs.

**Every pull request**

- An issue first for anything past a small fix, and a linked issue, which the PR issue check enforces.
- One concern, with the template filled in.
- Conventional Commit subjects, checked by commitlint.
- The READMEs, diagrams, glossaries, personas and ADRs kept true in the same pull request.
- Each new test broken once.
- Screenshots at 390 and 1280 px, in light and dark, for UI changes.
- Approvals dismissed on every push.
- Merging, never rebasing or force-pushing.

All of these are in CONTRIBUTING [Pull requests](.github/CONTRIBUTING.md#pull-requests) and [Merging main](.github/CONTRIBUTING.md#merging-main).

**Checks and gates**

- `pnpm verify:changed`, which runs only what the change calls for ([README](README.md#working-on-it)).
- Git hooks that format and lint what you commit, and type-check and test each TypeScript app a push changes ([Setup](.github/CONTRIBUTING.md#setup), [lefthook.yml](lefthook.yml)).
- Coverage of every changed line, the budgets, release flags' `removeBy` dates and the area labels ([Gates](.github/CONTRIBUTING.md#gates)). The [template](.github/pull_request_template.md) asks for a locallibrary changelog line, and no check sees it.
- Flaky tests fixed at their cause ([Flaky tests](.github/CONTRIBUTING.md#flaky-tests)).

**Ask of a change**

- Blocks: Does the pull request lack a linked issue (`Fixes LOC-123`, `Part of LOC-123`, `Fixes #123`, or a `bnb/loc-123-` branch)? Guarded by [the PR issue check](.github/workflows/pr-issue.yml).
- Blocks: Is a commit subject not a Conventional Commit? Guarded by [the commits job](.github/workflows/repo-checks.yml) and [the commit-msg hook](lefthook.yml).
- Blocks: Does it leave a line it adds or changes uncovered by tests? Guarded by [patch.json's 100%](tools/coverage/patch.json), which [locallibrary-ci.yml](.github/workflows/locallibrary-ci.yml), [web-ci.yml](.github/workflows/web-ci.yml), [localtoolbox-ci.yml](.github/workflows/localtoolbox-ci.yml) and [repo-checks.yml](.github/workflows/repo-checks.yml) apply.
- Blocks: Does it grow a budget without a `Budget-Raise:` trailer? Guarded by [locallibrary's budgets check](.github/workflows/locallibrary-ci.yml) and [the website's sizes check](.github/workflows/web-ci.yml).
- Blocks: Does it add a file no label rule covers, or a code file with no area label? Guarded by [labels.rego](tools/policy/labels.rego) and [its area rule](tools/policy/labels.rego).
- Blocks: Does it mix concerns, leave out the 390 and 1280 px screenshots in light and dark for a UI change, or add a test nobody broke once? Nothing checks this yet.

**Leaves alone**

- Format and lint findings that oxfmt, rustfmt, oxlint and clippy already settle.
- What each part needs on its own: the personas below review their parts.

### First-time contributor

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Contributor](#contributor) | Web, locallibrary, localtoolbox, Plugins | built | documentation, tooling | (none) |

**Stake**

- Landing one fix without learning the whole toolchain first.

**Pushes for**

- Fewer tools to install.
- Failures that say what to do, the way a budget failure gives the exact trailer line ([Gates](.github/CONTRIBUTING.md#gates)).

**Pushes back on**

- The tool table, and Docker for the website's tests ([Setup](.github/CONTRIBUTING.md#setup)).
- A pre-push hook that takes minutes and can drop an SSH push with exit 141 ([Setup](.github/CONTRIBUTING.md#setup)).
- Regenerated files after a merge ([Setup](.github/CONTRIBUTING.md#setup)).

**Clashes with**

- [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor) and [Docs and accessibility contributor](#docs-and-accessibility-contributor), whose rules add work to a small fix.
- [Maintainer](#maintainer), who asks for an issue first.

**Hit hardest by**

- The [contributor](#contributor)'s rules, all at once and before they know them.

**Ask of a change**

- Note: Does a new check or error fail without saying what to do, the way a budget failure gives the exact trailer line? Nothing checks this yet.
- Note: Does it add a tool to install, or a need for Docker, without a row in the Setup table? Nothing checks this yet.
- Note: Does a new hook job fail when its tool isn't installed, where shellcheck, typos and taplo skip? Nothing checks this yet.
- Note: Does it make the pre-push hook run more, for example a shared file that sends every app's tests? Nothing checks this yet.
- Blocks: Does it leave a file the tests write in full (the RPC contract, the player's screenshots, the schemas) uncommitted after a merge? Guarded by [the pre-push regen job](lefthook.yml).

**Leaves alone**

- Whether a small fix should have been a bigger one.
- The rules the [Contributor](#contributor) reviewer already asks about.

### Gigging DJ who codes

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Contributor](#contributor), [DJ](#dj) | (inherited only) | built | locallibrary, locallibrary-player, locallibrary-drives, locallibrary-mixes, locallibrary-analysis, locallibrary-core, locallibrary-cli, performance | (none) |

**Stake**

- locallibrary doing what their own nights need on the gear they play. That runs from checking drives for a player model ([sets](apps/locallibrary/docs/sets.md#before-a-set), [loclib-equipment](crates/loclib-equipment)) to the terminal player ([player](apps/locallibrary/docs/player.md)).

**Touches**

- [apps/locallibrary](apps/locallibrary), the `loclib-*` crates in [crates/](crates/), and the player's docs.

**Pushes for**

- Support for the players and workflow they use.
- Fewer steps the night before a set ([Everyday use](apps/locallibrary/README.md#everyday-use)).

**Pushes back on**

- Being asked for a property model or fuzz target on a small player change.
- Covering every changed line of TUI code ([Gates](.github/CONTRIBUTING.md#gates)).

**Clashes with**

- [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor), who wants every drive write modelled.
- [Windows-first contributor](#windows-first-contributor), when a drive feature is only ever tried on macOS. locallibrary is developed there, and no Linux or Windows drive has been tried on hardware ([Platforms](apps/locallibrary/docs/install.md#platforms)).
- [Downstream developer](#downstream-developer), whose apps read the shapes their features change.
- [Docs and accessibility contributor](#docs-and-accessibility-contributor), who wants the player's docs kept true with each player change ([player](apps/locallibrary/docs/player.md)).

**Hit hardest by**

- The performance budgets ([benchmarks](benchmarks/README.md)).
- The changelog line in [apps/locallibrary/changes/](apps/locallibrary/changes/README.md).
- The player screenshots the hooks regenerate after a merge ([Setup](.github/CONTRIBUTING.md#setup)).

**Ask of a change**

- Blocks: Does it leave a changed player or drive line uncovered? Guarded by [the Rust patch coverage](.github/workflows/locallibrary-ci.yml), which leaves out only [the audio device](tools/coverage/patch.json).
- Blocks: Does it grow locallibrary's binary size, allocations or instructions past a budget without a `Budget-Raise:` trailer? Guarded by [the budgets check](.github/workflows/locallibrary-ci.yml).
- Blocks: Does a widget draw something other than its capture, or a loclib-waveform widget have no story? Guarded by [the_stories_are_what_the_player_draws](apps/locallibrary/src/tui/ui/tests/stories.rs).
- Note: Does a change a DJ will notice lack its line in `apps/locallibrary/changes/`? Nothing checks this yet. The [template](.github/pull_request_template.md) only asks.
- Note: Does a drive or player change leave out which player models, rekordbox version or drives it was tried on? Nothing checks this yet.
- Note: Does it add a step or a question to getting a drive ready the night before a set? Nothing checks this yet.

**Leaves alone**

- Asking for a property model or a fuzz target on a small player change. The tests persona asks that for drive writes and parsers.
- How a drive feature behaves on Windows and Linux. The Windows-first persona reviews that.

### Plugin writer

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Contributor](#contributor) | locallibrary, Plugins | built, partly planned | locallibrary-plugins, locallibrary-publishing, locallibrary-interop, locallibrary-core, web-accounts | pauseGoogleTokenExchange, pauseMixcloudTokenExchange, pauseSoundcloudTokenExchange |

Someone who writes a plugin for one service. SoundCloud, Mixcloud, YouTube, Discogs, the Internet Archive, plyr.fm and MusicBrainz each have one in [plugins/](plugins/), and their account types are manifests in [plugins/accounts/](plugins/accounts/). All of those are built-in plugins, whose publisher is Local Network ([locallibrary glossary: Built-in plugin, Publisher](apps/locallibrary/GLOSSARY.md#plugins)). Until the registry exists, a plugin of their own runs with `--dev-plugin` ([writing one](apps/locallibrary/docs/plugins.md#writing-one)).

**Stake**

- Their service working in locallibrary, and their plugin still working after locallibrary changes.

**Touches**

- `plugins/<id>/`, a crate on [loclib-plugin](crates/loclib-plugin)'s SDK.
- An account plugin's manifest ([account plugins](apps/locallibrary/docs/plugins.md#account-plugins), [ADR 0001](apps/locallibrary/docs/adr/0001-account-plugins-are-manifests.md)).

**Pushes for**

- The hooks their service needs.
- A protocol that stays compatible. Each family of hooks is an optional feature, which allows that ([writing one](apps/locallibrary/docs/plugins.md#writing-one), [loclib-plugin](crates/loclib-plugin/README.md)).

**Pushes back on**

- Narrower `net:` capabilities and scopes, and fetching no more often than the manifest says each server allows.
- A copy of rekordbox's database that leaves out its sign-in tokens unless the plugin holds that capability too ([locallibrary ADR 0006](apps/locallibrary/docs/adr/0006-sign-in-tokens-in-copies-are-their-own-capability.md)).
- The rules for plugins locallibrary doesn't ship: no place on the command line, no `library:delete-unbacked` and no token exchange ([safety](apps/locallibrary/docs/plugins.md#safety), [writing one](apps/locallibrary/docs/plugins.md#writing-one)).

**Clashes with**

- [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor), over what a plugin may touch.
- [Maintainer](#maintainer), who reviews and ships every built-in plugin in the binary ([locallibrary CONTRIBUTING](apps/locallibrary/CONTRIBUTING.md)).

**Hit hardest by**

- `plugin check`, which exits 4 on a manifest that breaks the rules, for a plugin of their own tried with `--dev-plugin` ([writing one](apps/locallibrary/docs/plugins.md#writing-one)). A built-in plugin's manifest is held by locallibrary's tests instead ([tests.rs](apps/locallibrary/src/plugins/tests.rs)).
- Tests through `FakeHost` ([loclib-plugin](crates/loclib-plugin/README.md)).
- The area label each plugin names in its `Cargo.toml` for `pnpm policy` ([Gates](.github/CONTRIBUTING.md#gates)).
- Registering it in the places [NEW_PROJECT](.github/NEW_PROJECT.md) lists.

**Planned**

- Publishing releases from their own Atmosphere account to a reviewed plugin registry ([ADR 0008](apps/locallibrary/docs/adr/0008-plugins-install-from-a-reviewed-registry.md)).

**Ask of a change**

- Blocks: Does a manifest locallibrary ships fail `manifest.schema.json` or `validate(true)`? Guarded by [the_manifests_locallibrary_ships_are_valid](apps/locallibrary/src/plugins/tests.rs).
- Blocks: Is a new plugin crate named other than `locallibrary-plugin-<id>`, publishable, or not a dependency of locallibrary? Guarded by [cargo.rego's name rule](tools/policy/cargo.rego), [its publish rule](tools/policy/cargo.rego) and [build.rs](apps/locallibrary/build.rs).
- Blocks: Is a built-in plugin missing from `docs/plugins.md`? Guarded by [every_shipped_plugin_is_documented](apps/locallibrary/tests/it/plugins.rs).
- Blocks: Does a plugin's `Cargo.toml` name a label `.github/labels.yml` doesn't have, or leave its code with no area label? Guarded by [labels.rego](tools/policy/labels.rego) and [its area rule](tools/policy/labels.rego).
- Note: Does a change to loclib-plugin break plugins on `protocol = "^0.2"`, where a new optional feature would keep them working? Nothing checks this yet. [cargo-semver-checks](.github/workflows/locallibrary-ci.yml) lists a break in the crate's API in the run's summary and never fails.
- Note: Does a plugin ask for a `net:` capability, an account scope or a fetch rate it doesn't use? Nothing checks this yet.

**Leaves alone**

- Whether locallibrary should ship and support another built-in plugin. That's the Maintainer's call.
- How the player or the sidecar shows a view, past what the plugin sends.

**Words**

| They say | Glossary term |
| --- | --- |
| "author", "developer", "vendor", "maintainer" | publisher |
| "extension", "add-on" | plugin |
| "permission" | capability |
| "marketplace" | plugin registry |
| "auth plugin" | account plugin |
| "version", "build" | release |

From the [locallibrary glossary](apps/locallibrary/GLOSSARY.md#plugins) and its [registry](apps/locallibrary/GLOSSARY.md#the-plugin-registry) section.

### Downstream developer

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Contributor](#contributor) | Web, locallibrary | built, partly planned | lexicons, locallibrary-sidecar, locallibrary-core, locallibrary-tracklists, locallibrary-mixes, locallibrary-interop, locallibrary-drives, locallibrary-publishing, web-directory | (none) |

Someone whose own app uses the `loclib-*` crates, the sidecar's JSON-RPC contract or the `computer.localnetwork.*` lexicons ([Crates for other DJ tools](apps/locallibrary/README.md#crates-for-other-dj-tools), [sidecar](apps/locallibrary/docs/sidecar.md), [lexicons](lexicons/README.md)). The glossary has no word for this person.

**Stake**

- Their app keeps building and reading records when this repo changes.

**Touches**

- [crates/](crates/), [docs/rpc/](apps/locallibrary/docs/rpc/) and [lexicons/computer/](lexicons/computer/).

**Pushes for**

- Versioned crate releases ([Releasing crates](apps/locallibrary/CONTRIBUTING.md#releasing-crates)).
- No breaking lexicon changes.
- Crates that never depend on locallibrary, with README examples that run as doctests ([locallibrary CONTRIBUTING](apps/locallibrary/CONTRIBUTING.md)).

**Pushes back on**

- A sidecar change that breaks existing clients. That's the only kind of change that moves its `protocol` number ([sidecar](apps/locallibrary/docs/sidecar.md)).

**Clashes with**

- [Gigging DJ who codes](#gigging-dj-who-codes), whose features change the shapes they read.
- [Contributor from another scene](#contributor-from-another-scene). A change to the genre families changes which close subgenres a `searchPerformers` genre search matches ([Find DJs](apps/web/docs/features/promoters/find-djs.md), [searchPerformers](lexicons/computer/localnetwork/directory/searchPerformers.json), [genres.ts](apps/web/src/lib/taxonomy/genres.ts)).

**Hit hardest by**

- `pnpm lexicons:goat breaking` ([README](README.md#working-on-it)).
- The crates.io name check and `cargo package` on a pull request that changes a crate's `Cargo.toml` ([Releasing crates](apps/locallibrary/CONTRIBUTING.md#releasing-crates)).
- The oldest supported Rust, 1.91 ([locallibrary CONTRIBUTING](apps/locallibrary/CONTRIBUTING.md)).

**Planned**

- The crates on crates.io. release-plz is set up, and no crate has been published yet ([Crates for other DJ tools](apps/locallibrary/README.md#crates-for-other-dj-tools), [release-plz.toml](release-plz.toml)).

**Ask of a change**

- Blocks: Does it change a published `computer.localnetwork.*` lexicon in a breaking way? Guarded by [goat breaking](.github/workflows/repo-checks.yml), which skips lexicons not published yet.
- Blocks: Does a crate stop building on Rust 1.91? Guarded by [the msrv job](.github/workflows/locallibrary-ci.yml).
- Blocks: Does a changed `Cargo.toml` give a crate a name taken on crates.io, or files `cargo package` can't pack? Guarded by [the name check](.github/workflows/locallibrary-ci.yml) and [the package step](.github/workflows/locallibrary-ci.yml).
- Blocks: Does an example in a crate's README stop compiling or passing? Guarded by [the doctests](.github/workflows/locallibrary-ci.yml).
- Note: Does it break a loclib crate's public API? Guarded by [cargo-semver-checks](.github/workflows/locallibrary-ci.yml), which is [report-only](.github/workflows/locallibrary-ci.yml): it lists each break in the run's summary and never fails.
- Note: Does a sidecar change break existing clients without moving `protocol` in `initialize`? Nothing checks this yet. [the_contract_in_docs_is_current](apps/locallibrary/tests/it/rpc.rs) only makes the change show in `docs/rpc/schema.json`.

**Leaves alone**

- How locallibrary, the player or the website use the crates inside, while the public API and the records stay the same.
- locallibrary's own changelog lines. release-plz writes the crates' changelogs.

### Windows-first contributor

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Contributor](#contributor) | locallibrary | built, partly planned | locallibrary, locallibrary-drives, ci, tooling | (none) |

**Stake**

- locallibrary on Windows, which is experimental and untested on hardware ([Platforms](apps/locallibrary/docs/install.md#platforms)). Its tests and clippy run on Windows for every pull request that changes locallibrary ([locallibrary-ci.yml](.github/workflows/locallibrary-ci.yml)), and the weekly disk-image tests format and eject a VHD there ([locallibrary-scheduled.yml](.github/workflows/locallibrary-scheduled.yml)). No test runs `drive fsck` or `drive rename --label` on a real disk there.

**Touches**

- [loclib-format](crates/loclib-format), [loclib-disk](crates/loclib-disk), paths, and the `other-os` job in [locallibrary-ci.yml](.github/workflows/locallibrary-ci.yml).

**Pushes for**

- Windows code paths that run in tests.
- Docs that give the Windows form, as `--dev-plugin` does with `;` ([writing one](apps/locallibrary/docs/plugins.md#writing-one)).

**Pushes back on**

- A setup written for macOS: `brew install` lines, `caffeinate` and `pmset` ([Setup](.github/CONTRIBUTING.md#setup), [Long runs on macOS](.github/CONTRIBUTING.md#long-runs-on-macos)).

**Clashes with**

- [Gigging DJ who codes](#gigging-dj-who-codes), when a drive feature is only ever tried on macOS ([Platforms](apps/locallibrary/docs/install.md#platforms)).

**Hit hardest by**

- The pre-push clippy for `x86_64-pc-windows-gnu`, which needs MinGW ([Setup](.github/CONTRIBUTING.md#setup)).
- Coverage measured only on Linux, so code compiled only for Windows doesn't count ([Gates](.github/CONTRIBUTING.md#gates)).
- Disk-image tests, which run weekly on Windows against a VHD, and whose local command in Slow suites is written for Linux ([Slow suites](.github/CONTRIBUTING.md#slow-suites), [locallibrary-scheduled.yml](.github/workflows/locallibrary-scheduled.yml)).

**Ask of a change**

- Blocks: Does it break clippy for `x86_64-pc-windows-gnu`, or the tests on Windows? Guarded by [clippy (Windows, cross)](.github/workflows/locallibrary-ci.yml) and [other-os](.github/workflows/locallibrary-ci.yml), and locally by [the pre-push clippy](lefthook.yml), which skips without MinGW.
- Note: Does it build a path with `/`, or split a list on `:`, where Windows takes `\` and `;`? Nothing checks this yet.
- Note: Does it add code behind `cfg(windows)` that no test runs? Nothing checks this yet. Patch coverage is measured on Linux, where that code isn't built.
- Note: Does it change how `drive format`, `drive fsck`, `eject` or `drive rename --label` call the system's disk tools? Guarded only weekly, by [disk-images on Windows](.github/workflows/locallibrary-scheduled.yml) and [the macOS and Linux run](.github/workflows/locallibrary-scheduled.yml).
- Note: Does a doc or setup step give only the macOS form (`brew install`, `caffeinate`, `pmset`, `:` between paths)? Nothing checks this yet.

**Leaves alone**

- macOS release details: signing, notarization and the Homebrew tap.
- The website and localtoolbox, which run in a browser and a server.

### Tests, fuzzing and security contributor

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Contributor](#contributor) | Web, locallibrary, localtoolbox, Plugins | built | tests, security, locallibrary-core, locallibrary-tracklists, tooling, ci, dependencies | parityCanary |

**Stake**

- A DJ's drive never left broken ([Is it safe?](apps/locallibrary/README.md#is-it-safe)).
- Private data such as booking details and sign-in tokens never leaking ([ADR 0011](docs/adr/0011-booking-details-stay-out-of-the-performer-space.md), [plugin safety](apps/locallibrary/docs/plugins.md#safety), [locallibrary ADR 0006](apps/locallibrary/docs/adr/0006-sign-in-tokens-in-copies-are-their-own-capability.md)).

**Touches**

- [fuzz/](fuzz/), and the Hegel `prop_*` tests in the `props_*` modules ([property-based tests](apps/locallibrary/CONTRIBUTING.md#property-based-tests)).
- Mutation testing.
- The ast-grep rules in [tools/ast-grep/](tools/ast-grep/), and [tools/policy/](tools/policy/).
- [deny.toml](deny.toml), [osv-scanner.toml](osv-scanner.toml), [CodeQL](.github/codeql/) and [zizmor](.github/zizmor.yml).

**Pushes for**

- A fuzz target for each parser of what a drive, an import or the network hands locallibrary ([Fuzzing](apps/locallibrary/CONTRIBUTING.md#fuzzing)).
- Model tests for edits.

**Pushes back on**

- Retries and longer timeouts ([Flaky tests](.github/CONTRIBUTING.md#flaky-tests)).
- Reads that go around HappyView ([no-direct-pds-read](tools/ast-grep/rules/no-direct-pds-read.yml)).
- A plugin asking for more than it needs.

**Clashes with**

- [Gigging DJ who codes](#gigging-dj-who-codes), [Plugin writer](#plugin-writer) and [First-time contributor](#first-time-contributor), who all want less in the way of a change.

**Hit hardest by**

- The slow suites, which run weekly and one at a time ([Slow suites](.github/CONTRIBUTING.md#slow-suites)).
- Reporting a vulnerability privately instead of in an issue ([SECURITY](.github/SECURITY.md)).

**Ask of a change**

- Blocks: Does it add a retry, a longer timeout or a sleep to get a flaky test passing? Nothing checks this yet.
- Blocks: Does it read records around HappyView, or fetch a DID document's host with the plain fetch? Guarded by [no-direct-pds-read](tools/ast-grep/rules/no-direct-pds-read.yml), [its Rust rule](tools/ast-grep/rules/no-direct-pds-read.yml), [clippy.toml](clippy.toml) and [no-unguarded-fetch](tools/ast-grep/rules/no-unguarded-fetch.yml).
- Blocks: Is a `#[hegel::test]` named without `prop_`, or a Rust test module named so CodeQL scans it? Guarded by [hegel-test-name](tools/ast-grep/rules/hegel-test-name.yml) and [test-module-name](tools/ast-grep/rules/test-module-name.yml).
- Blocks: Does it add a dependency with a known advisory or a licence `deny.toml` doesn't allow, or code with a high security alert? Guarded by [cargo deny](.github/workflows/locallibrary-ci.yml), [dependency review](.github/workflows/ci.yml) and [the code scanning rule](.github/rulesets/protect-main.json).
- Note: Does a new parser of what a drive, an import or the network hands locallibrary come without a fuzz target, or a new edit without a model test? Nothing checks this yet. [targets.test.ts](tools/fuzz/targets.test.ts) only checks that the targets there name their paths.
- Note: Does it send booking details, sign-in tokens or a plugin's secret somewhere new, or let a plugin reach more than its capabilities say? Nothing checks this yet.

**Leaves alone**

- Unit-tested UI and copy changes, which need no model or fuzz target.
- How fast a suite runs, unless it's a timing budget in `.config/nextest.toml`.

### Contributor from another scene

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Contributor](#contributor) | Web | built, partly planned | web, web-directory, web-events, web-ui, web-accounts | socialHome, spacePages |

**Stake**

- Local Network working in their city, their language and their genres.

**Touches**

- The website's messages ([Translation](apps/web/README.md#translation)).
- [genres.ts](apps/web/src/lib/taxonomy/genres.ts) and [venue-time.ts](apps/web/src/lib/server/venue-time.ts).
- The sign-up hosts in [hosts.json](apps/web/src/lib/hosts.json).

**Pushes for**

- Their language.
- Their genres in the taxonomy, since free-form tags only match exactly.
- Nights that end later than 6:00.

**Pushes back on**

- English written into markup. The `no-raw-text` rule catches it once a component moves to the catalog ([no-raw-text](tools/ast-grep/rules/no-raw-text.yml)).

**Clashes with**

- [Downstream developer](#downstream-developer), since adding or moving a genre changes what a genre search returns ([Find DJs](apps/web/docs/features/promoters/find-djs.md)).

**Hit hardest by**

- The pseudo-locale test, `pnpm i18n:check` and `no-raw-text` ([Translation](apps/web/README.md#translation)).
- Fitting longer text into the 390 px screenshots ([Pull requests](.github/CONTRIBUTING.md#pull-requests)).

**Planned**

- A second language, once a translator commits to keeping it up. Only the footer and skip link come from the catalog so far ([ADR 0019](docs/adr/0019-english-stays-unprefixed-and-records-carry-their-language.md), [Translation](apps/web/README.md#translation)).
- A venue setting a later end to its nights ([glossary: Night](GLOSSARY.md#people-and-acts), [venue-time.ts](apps/web/src/lib/server/venue-time.ts)).

**Ask of a change**

- Blocks: Does it write English into the markup of a component that has moved to the message catalog? Guarded by [no-raw-text](tools/ast-grep/rules/no-raw-text.yml), whose `files` list only [the root layout](tools/ast-grep/rules/no-raw-text.yml) so far.
- Blocks: Does a new message leave en-XA out of date, or a locale without it? Guarded by [the pseudo-locale test](apps/web/scripts/pseudo-locale.test.ts) and [`pnpm i18n:check`](apps/web/package.json).
- Note: Does it add English to a component the catalog doesn't cover yet, or in a string inside `{...}`? Nothing checks this yet.
- Note: Does it assume a night ends by 6:00, one time zone, or US dates and addresses? Nothing checks this yet.
- Note: Does it add a genre another family already has, or leave out one their scene uses, so it only matches as a free-form tag? Guarded for the first by [has unique known genres](apps/web/src/lib/taxonomy/genres.test.ts). Nothing checks what's missing.
- Note: Does longer text, like en-XA's third more, clip or overflow at 390 px? Nothing checks this yet.

**Leaves alone**

- The English wording of a message, past using the glossary's words. The docs persona covers words.
- locallibrary and localtoolbox, which this persona doesn't touch.

### Docs and accessibility contributor

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Contributor](#contributor) | Web, locallibrary, localtoolbox, Plugins | built | documentation, accessibility, web, web-ui, localtoolbox-core, locallibrary-player | peopleSpaces, socialHome, spacePages |

**Stake**

- People being able to read the docs, and to use each tool with a keyboard or a screen reader ([axe.ts](apps/web/tests/e2e/axe.ts), [a11y.ts](apps/localtoolbox/test/helpers/a11y.ts)).

**Touches**

- The READMEs, [docs/](docs/), the glossaries and the ADRs.
- The Mermaid diagrams ([readmes.ts](tools/readmes/readmes.ts)) and the [link matrix](docs/link-matrix.md).

**Pushes for**

- The glossary's words in code and copy ([glossary map](GLOSSARY-MAP.md)).

**Pushes back on**

- New words the glossary doesn't have.
- Pages that fail axe or Lighthouse's accessibility check ([Lighthouse](apps/web/README.md#lighthouse)).

**Clashes with**

- [First-time contributor](#first-time-contributor), for whom docs and screenshots add to a small fix.
- [Gigging DJ who codes](#gigging-dj-who-codes), whose player changes also have to keep the player's docs true ([player](apps/locallibrary/docs/player.md)).

**Hit hardest by**

- The diagram checks, and the drift check that asks a pull request changing a diagram's source to say why the diagram still holds ([readmes.ts](tools/readmes/readmes.ts)).
- lychee with fragments, and typos ([Checks](.github/CONTRIBUTING.md#checks)).
- localtoolbox's README, which is its spec and checked by its tests ([README](README.md#layout)).
- The link matrix tests ([link matrix](docs/link-matrix.md)).

**Ask of a change**

- Blocks: Does it change a diagram's `Source:` file without the diagram or a `diagrams-checked:` line? Guarded by [the diagrams job](.github/workflows/repo-checks.yml).
- Blocks: Does a relative link or its anchor break, or a word fail typos? Guarded by [lychee](.github/workflows/repo-checks.yml) and [typos](.github/workflows/repo-checks.yml).
- Blocks: Does a page fail axe or score under 1 for Lighthouse accessibility, or a localtoolbox view fail its audit? Guarded by [expectAccessible](apps/web/tests/e2e/axe.ts), [lighthouserc.cjs](apps/web/lighthouserc.cjs) and [localtoolbox's a11y test](apps/localtoolbox/test/a11y.test.ts).
- Blocks: Does it leave a README, glossary, persona or ADR saying what the code no longer does? Guarded for PERSONAS.md's matrix by [personas.test.ts](tools/personas/personas.test.ts) and for localtoolbox's README by [docs.test.ts](apps/localtoolbox/test/docs.test.ts). Nothing checks the rest.
- Note: Does it use a word the glossary says to avoid, or a new word the glossary doesn't have? Nothing checks this yet.

**Leaves alone**

- Code that changes no docs, copy or UI.
- The matrix at the top of PERSONAS.md, which `node tools/personas/cli.ts write` writes.

### Maintainer

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Contributor](#contributor) | Web, locallibrary, localtoolbox, Plugins | built | ci, locallibrary-release, tooling, dependencies | dashboardCalendar, peopleSpaces, socialHome, spacePages |

The one code owner, who reviews every pull request ([CODEOWNERS](.github/CODEOWNERS)). This isn't a plugin's publisher, which the [locallibrary glossary](apps/locallibrary/GLOSSARY.md#plugins) says not to call a maintainer.

**Stake**

- Keeping three tools and their CI running while reviewing everything alone.

**Touches**

- Every part.
- The releases ([releasing](apps/locallibrary/CONTRIBUTING.md#releasing), [Releasing crates](apps/locallibrary/CONTRIBUTING.md#releasing-crates)).
- Triage in Linear ([Issues and planning](.github/CONTRIBUTING.md#issues-and-planning)).

**Pushes for**

- Review fixes pushed together, since every push dismisses the approvals ([Pull requests](.github/CONTRIBUTING.md#pull-requests)).
- More people on Atmosphere, which is why installing from the plugin registry will need an account ([locallibrary ADR 0008](apps/locallibrary/docs/adr/0008-plugins-install-from-a-reviewed-registry.md#installing-needs-an-atmosphere-account)).

**Pushes back on**

- Pull requests that skip the [contributor](#contributor)'s rules.

**Clashes with**

- [First-time contributor](#first-time-contributor), over how much process a small fix needs.
- [Plugin writer](#plugin-writer), over shipping and supporting another plugin.

**Hit hardest by**

- The weekly slow suites, whose failures open issues ([Slow suites](.github/CONTRIBUTING.md#slow-suites)).
- Flaky tests ([Flaky tests](.github/CONTRIBUTING.md#flaky-tests)).

**Ask of a change**

- Blocks: Does a job or step that can't fail lack a `report_only` entry naming the issue that makes it required? Guarded by [workflows.rego](tools/policy/workflows.rego).
- Blocks: Does a workflow on pull requests lack its `changes` or `passed` job, or the ruleset miss a `passed` check? Guarded by [workflows.rego's changes rule](tools/policy/workflows.rego), [its passed rule](tools/policy/workflows.rego) and [ruleset.rego](tools/policy/ruleset.rego).
- Blocks: Does a step CI runs have no command in CONTRIBUTING and no step in a verify script? Guarded by [contributing.rego](tools/policy/contributing.rego) and [apps.rego](tools/policy/apps.rego).
- Blocks: Does a release change make dist release more than locallibrary, or drop the third-party notices? Guarded by [Check only locallibrary is released](.github/workflows/locallibrary-ci.yml) and [release.rego](tools/policy/release.rego).
- Blocks: Is a release flag past its `removeBy`? Guarded by [has no flag past its removeBy](apps/web/src/lib/server/flags/catalog.test.ts).
- Note: Does it put a slow or heavy suite on every pull request instead of in a weekly `*-scheduled.yml`? Nothing checks this yet.

**Leaves alone**

- What the contributor personas above already ask, unless one of them got it wrong.
- Who a flag is on for, which staff set at `/admin/flags`.
