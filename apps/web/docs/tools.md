# Tools' pages, hosts and the token exchange

## Tools' pages and hosts

Each tool has an entry in `src/lib/tools/` (name, tagline, one to eight things it does with a capture for each, install steps) and a page at `/tools/<id>`.

The captures in `src/lib/tools/captures/`, and the demo track their hot cues sit on, come from `pnpm atstore` at the repo root ([packages/atstore](../../../packages/atstore)); the build turns them into AVIF and WebP at the widths they're shown at, and the page offers only those, with one JPEG or PNG as the fallback. The hot cues draw the track the way the tool's own world does: rekordbox's colored overview for locallibrary, SoundCloud's flat bars for localtoolbox (`lookOf` in `HotCues.svelte`), and a cue's number picks it from anywhere on the page while the site's shortcuts are on.

`/tools` gives each tool a section of its own, led by its `pitch`: locallibrary as its hot cues, localtoolbox as its own toolbar menu (`ToolboxMenu.svelte`, which copies the extension's menu from `apps/localtoolbox/src/lib/tools.ts`) with its marks on SoundCloud's pages apart.

A tool's guides are its own `README.md`, `docs/*.md` and `CHANGELOG.md` in `apps/<tool>/` (localtoolbox leaves out its README, which is for developers, and leads with `docs/overview.md`; locallibrary's changelog starts at its first version, leaving out the notes for maintainers), bundled at build time and rendered on the server with GitHub's heading ids. Links to the tool's other guides stay on this site, links to other files in the repo go to GitHub, and raw HTML in the Markdown shows as text.

Adding a tool is one file there, listed in `src/lib/tools/index.ts`, plus the steps in [Adding an app or plugin](../../../.github/NEW_PROJECT.md).

A tool with a host of its own lists it in its entry, and this app answers that host before anything else runs, so it works even while the app isn't configured. `/` redirects (308) to the tool's page on `PUBLIC_URL` (`https://localnetwork.computer` when it isn't set), `/oauth-client-metadata.json` serves the tool's OAuth client document if it has one, and every other path is a 404.

[locallibrary](../../locallibrary) signs people in with their Atmosphere accounts as `https://locallibrary.localnetwork.computer/oauth-client-metadata.json` (`LOCALLIBRARY_HOST` changes the host). That document is separate from this app's own `/oauth-client-metadata.json`, which describes the Local Network web client; a native app needs a client that redirects to `127.0.0.1`.

It lists every scope locallibrary may ask for:

- `atproto`, to sign in.
- `include:computer.localnetwork.locallibraryPublishing`, its publishing permission set. It grants create, update and delete on `computer.localnetwork.locallibrary.settings`, `computer.localnetwork.locallibrary.keybinds`, `computer.localnetwork.dj.profile`, `computer.localnetwork.locallibrary.lock`, `computer.localnetwork.dj.set`, `computer.localnetwork.dj.recording`, `computer.localnetwork.dj.picks` and `computer.localnetwork.dj.playlist`, the DJ's own `computer.localnetwork.space.personal` personal space, and `computer.localnetwork.dj.setDraft` in a performer's backstage.
- `blob:audio/*`, to upload a set's recording. A permission set can't grant blobs, so sign-in asks for it directly.
- `repo:app.userinput.discussion?action=create`, for `locallibrary bug`.
- `repo:computer.localnetwork.locallibrary.keybinds`, which the player asks for alone so it can publish and take down its keys and nothing else.
- `repo:fm.teal.feed.play?action=create&action=update`, for the teal.fm plays a DJ turns on. A permission set can only grant its own namespace.
- `rpc?aud=*&lxm=computer.localnetwork.directory.requestIndex&lxm=computer.localnetwork.flags.getFlags`, which every sign-in asks for, so locallibrary can call this app's `requestIndex` and `getFlags` with a service token.

locallibrary writes the document; after changing its scopes, regenerate it, from `apps/web`, before releasing the locallibrary version that asks for them:

```bash
locallibrary account client-metadata -o src/lib/tools/locallibrary/oauth-client-metadata.json
```

Until the host answers, locallibrary signs in as a local development app instead (servers ask about it every time).

## Token exchange

Some services a locallibrary plugin signs in to (Mixcloud, SoundCloud, Google) want a client secret when a sign-in's code is traded for tokens, or when they're refreshed, and a secret can't ship inside an app people download. A plugin's account names `https://localnetwork.computer/api/token-exchange/<service>` as its `token_exchange` instead of a `token_url`, and locallibrary posts that address what it would have sent the service, as JSON. This app adds its client id and secret for the service from the environment, sends the request on the way the service takes it, and answers what the service answered. It refuses a `redirect_uri` other than locallibrary's listener, `http://127.0.0.1:<port>/callback` or `http://[::1]:<port>/callback`, so a code sent to another site with Local Network's client can't be traded for that account's tokens.

The services are in [`src/lib/server/token-exchange/services.json`](../src/lib/server/token-exchange/services.json) (schema beside it): each one's token endpoint, how it takes a request (`form`, the usual POST, or `query`, Mixcloud's GET), and the environment variables holding its client id and secret. Adding a service is an entry there and its two variables.

The exchange sends nothing anywhere but those token endpoints, logs which service and grant and the status, never a code, token or secret, reads at most 64 KiB of a request or an answer, and counts against the per-address write limit. Until a service's variables are set, it answers `503` with `temporarily_unavailable`, which locallibrary shows as the reason the sign-in failed.

Regenerate the schema after changing what an entry has with `SCHEMA_BLESS=1 pnpm -C apps/web vitest run --project server src/lib/server/token-exchange/services.test.ts`.
