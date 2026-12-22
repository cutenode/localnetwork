# Tools' pages, hosts and the token exchange

## Tools' pages and hosts

Each tool has an entry in `src/lib/tools/` and a page at `/tools/<id>`. An entry holds the tool's name, tagline, install steps, and one to eight things it does, each with a capture. Adding a tool is one file there, listed in `src/lib/tools/index.ts`, plus the steps in [Adding an app or plugin](../../../.github/NEW_PROJECT.md).

### Captures

The captures in `src/lib/tools/captures/`, and the demo track the hot cues sit on, come from `pnpm atstore` at the repo root ([packages/atstore](../../../packages/atstore)). The build turns them into AVIF and WebP at the widths they're shown at. The page offers only those, with one JPEG or PNG as the fallback.

The hot cues draw the track the way each tool's own world does: rekordbox's colored overview for locallibrary, SoundCloud's flat bars for localtoolbox (`lookOf` in `HotCues.svelte`). While the site's shortcuts are on, pressing a cue's number picks it from anywhere on the page.

`/tools` gives each tool a section led by its `pitch`. locallibrary shows as its hot cues. localtoolbox shows as its toolbar menu (`ToolboxMenu.svelte`, which copies the extension's menu from `apps/localtoolbox/src/lib/tools.ts`), with its marks on SoundCloud's pages shown apart.

### Guides

A tool's guides are its own `README.md`, `docs/*.md` and `CHANGELOG.md` in `apps/<tool>/`, bundled at build time and rendered on the server with GitHub's heading ids. Two exceptions:

- localtoolbox leaves out its README, which is for developers, and leads with `docs/overview.md`.
- locallibrary's changelog starts at its first version and leaves out the notes for maintainers.

Links to the tool's other guides stay on this site, and links to other files in the repo go to GitHub. Raw HTML in the Markdown shows as text.

### Hosts

A tool with a host of its own lists it in its entry. The app answers that host before anything else runs, so it works even while the app isn't configured:

- `/` redirects (308) to the tool's page on `PUBLIC_URL`, or on `https://localnetwork.computer` when that isn't set.
- `/oauth-client-metadata.json` serves the tool's OAuth client document, if it has one.
- Every other path is a 404.

### locallibrary's OAuth client

[locallibrary](../../locallibrary) signs people in with their Atmosphere accounts as `https://locallibrary.localnetwork.computer/oauth-client-metadata.json`. `LOCALLIBRARY_HOST` changes the host. This document is separate from the app's own `/oauth-client-metadata.json`, because a native app needs a client that redirects to `127.0.0.1`. Until the host answers, locallibrary signs in as a local development app, and servers ask about it every time.

The document lists every scope locallibrary may ask for:

| Scope                                                                                                 | For                                                                                              |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `atproto`                                                                                             | Signing in                                                                                       |
| `include:computer.localnetwork.locallibraryPublishing`                                                | Its publishing permission set, below                                                             |
| `blob:audio/*`                                                                                        | Uploading a set's recording. A permission set can't grant blobs                                  |
| `repo:app.userinput.discussion?action=create`                                                         | `locallibrary bug`                                                                               |
| `repo:computer.localnetwork.locallibrary.keybinds`                                                    | The player, which asks for this alone so it can publish and take down its keys and nothing else  |
| `repo:fm.teal.feed.play?action=create&action=update`                                                  | The teal.fm plays a DJ turns on. A permission set can grant only its own namespace               |
| `rpc?aud=*&lxm=computer.localnetwork.directory.requestIndex&lxm=computer.localnetwork.flags.getFlags` | Calling this app's `requestIndex` and `getFlags` with a service token. Every sign-in asks for it |

The publishing permission set grants create, update and delete on these, all under `computer.localnetwork.`:

- `locallibrary.settings`, `locallibrary.keybinds` and `locallibrary.lock`
- `dj.profile`, `dj.set`, `dj.recording`, `dj.picks` and `dj.playlist`
- the DJ's own `space.personal` personal space
- `dj.setDraft` in a performer's backstage

locallibrary writes the document. After changing its scopes, regenerate it from `apps/web` before releasing the locallibrary version that asks for them:

```bash
locallibrary account client-metadata -o src/lib/tools/locallibrary/oauth-client-metadata.json
```

## Token exchange

Mixcloud, SoundCloud and Google want a client secret when a sign-in's code is traded for tokens and when tokens are refreshed. A secret can't ship inside an app people download, so the website holds it.

A locallibrary plugin's account names `https://localnetwork.computer/api/token-exchange/<service>` as its `token_exchange` where it would have a `token_url`. locallibrary posts that address what it would have sent the service, as JSON. The app adds its client id and secret for the service from the environment, sends the request on the way the service takes it, and answers with what the service answered.

What it won't do:

- It refuses a `redirect_uri` other than locallibrary's listener, `http://127.0.0.1:<port>/callback` or `http://[::1]:<port>/callback`. A code sent to another site with Local Network's client can't be traded for that account's tokens.
- It sends nothing anywhere but the listed token endpoints.
- It logs the service, the grant and the status, and never a code, token or secret.
- It reads at most 64 KiB of a request or an answer.

Calls count against the per-address write limit. Until a service's variables are set, it answers `503` with `temporarily_unavailable`, which locallibrary shows as the reason the sign-in failed.

The services are in [`src/lib/server/token-exchange/services.json`](../src/lib/server/token-exchange/services.json), with a schema beside it. Each entry has the service's token endpoint, how it takes a request (`form`, the usual POST, or `query`, Mixcloud's GET), and the environment variables that hold its client id and secret. Adding a service is an entry there and its two variables. After changing what an entry has, regenerate the schema:

```bash
SCHEMA_BLESS=1 pnpm -C apps/web vitest run --project server src/lib/server/token-exchange/services.test.ts
```
