# Venue places

Venues added before the picker offered OpenStreetMap places have no OSM element. Staff fill them in at `/admin/venues/places` (`src/lib/server/services/venue-place-suggestions.ts`).

Find places searches Photon for each venue with coordinates, no element and no open suggestion, by its name near it. It runs one venue at a time within the app's Photon share, after the request that started it, and only one search runs at once. Places that are venues already are left out. Each place found is a suggestion in the server-only `venue_place_suggestion` table, keyed by venue and element, so running it again adds nothing twice and a dismissed place stays dismissed.

Nothing on a venue changes until staff confirm a suggestion. Confirm looks the place up in Nominatim and rewrites the venue record with its element and OSM's name, address and coordinates, credited to OpenStreetMap. That's audited as a page update. Then the venue's other suggestions go, and so do the place's suggestions for other venues. Dismiss keeps the place from being suggested for that venue again. Neither creates a space or adds anyone to one.
