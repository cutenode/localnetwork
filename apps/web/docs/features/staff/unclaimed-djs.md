# Unclaimed DJs

A lineup can name a DJ who has no profile yet: an unclaimed DJ, a public `computer.localnetwork.performer.unclaimed` record in the root's repo (`UnclaimedDjs`, `src/lib/server/services/unclaimed-djs.ts`). In the event editor, "Add someone not on Local Network" suggests the ones other lineups added by name, says whose a pasted link is, and adding a link someone else already added gives back their DJ instead of a copy (`/api/unclaimed-djs`, behind `spacePages`).

Each add is recorded in the party's space as a `computer.localnetwork.attribution` (`recordAttribution`, `src/lib/server/services/attributions.ts`). Every other write for a party or venue gets one too: whatever a `SharedSpaces.change` writes (pages, people, invites and links, join requests, listing status, events, venue blocks) is attributed to whoever its audit entry names, `staff` when they acted as staff.

The site indexes the records in `unclaimed_dj` for the editor's searches, at startup and hourly.

An unclaimed DJ's page, `/dj/<key>/<name>`, says they can't be booked yet and links everyone to `/dashboard/claim/dj/<key>`, where the DJ claims it at once with a verified Keytrace proof of one of its links (`@keytrace/claims`, going only by what the signature covers: `src/lib/server/keytrace/proofs.ts`), read live from their PDS through HappyView (`listProofs`), so one they took back doesn't count and a PDS that's down says it couldn't be checked, or files a claim staff review at `/admin/requests`.

A claimed one names its DJ in `claimedBy`, its page redirects to their profile, and every lineup naming it credits their profile.
