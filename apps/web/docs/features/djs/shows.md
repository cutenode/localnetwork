# Announcing shows

A DJ announces their own upcoming shows: name, date and times on the venue's clock, venue, city, and a ticket link. Each is a [`community.lexicon.calendar.event`](https://github.com/lexicon-community/lexicon) in the DJ's own repo, so calendar apps like Smoke Signal can read it, plus a `computer.localnetwork.show` with the same record key that names the performer and points at the event. Listings read the event, which the directory finds under the show's key. Times carry the venue's UTC offset, found from its coordinates, so the city has to be picked from the search.

A confirmed booking thread offers "Announce this show", filled in from its show details. Once it's announced, the root notes the show in the thread's space as a status record that keeps it confirmed (`announcedShow`), and the thread links to it. The public show names no booking ([ADR 0013](../../../../../docs/adr/0013-a-booking-names-its-shows-in-its-own-space.md)).

Whoever announced a show can edit (rewriting the event and pointing the show at its new version, marked rescheduled when the start moves, and keeping what other calendar apps added to it, links included: only the link named "Tickets" is this app's), cancel, or delete it, each only over the versions their form opened on.
