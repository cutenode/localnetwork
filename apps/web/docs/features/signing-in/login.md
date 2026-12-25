# The sign-in page

`/login` says why someone is there from where they'll go next ("to follow Neon Tide", "to book Neon Tide"), takes one handle, and suggests up to five accounts as they type.

The suggestions come from [tern](https://tangled.org/jola.dev/tern) (`app.bsky.actor.searchActorsTypeahead` at `typeahead.cove.town`) through `/api/actors`, so visitors' keystrokes never leave this server, repeats are answered from a ten-minute in-memory cache, and the CSP keeps `connect-src 'self'`. HappyView can't answer them: it keeps every Bluesky profile, but reads them quickly only by account, not by name. tern also returns accounts Bluesky banned, with their labels, so a takedown, suspension or hide from Bluesky's moderation service keeps an account out, and an account that asked not to be shown to signed-out visitors is left out here.

Every other field that names one account by handle (adding staff, a manager, a press kit reader, a lineup performer, a venue block) suggests the same way. A suggestion only fills the field. What gets saved is still resolved from the handle itself, because tern is only an index.
