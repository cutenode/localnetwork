# HappyView handles public records only

The directory runs on a hosted HappyView, which indexes the public records our record scripts keep and answers the directory queries. HappyView also ships its own spaces, from an older draft of the protocol, marked Experimental and off on our instance.

Our spaces (press kits, shared spaces, bookings) stay on PDSes, read and written by the app with the members' sessions. HappyView never holds a space's records, its own spaces stay off and `happyview-spaces` stays uninstalled, and the weekly HappyView check reports it if the hosted instance ever turns them on. The 13 space lexicons aren't part of the HappyView project, since HappyView reads `type: "space"` as its own draft.

## Considered options

- Moving our spaces to HappyView's: one service for reads and writes, but its draft isn't the one PDSes and our sign-in scopes speak, and private records would sit with a host we don't run.
- Indexing space records in HappyView for search: faster member-only lists, but a copy of private records outside their members' PDSes.
