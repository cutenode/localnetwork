# Lexicons

The AT Protocol lexicons every Local Network tool shares: the `computer.localnetwork.*` records, queries, spaces and permission sets. Each is one JSON file under `computer/`, in the folder its NSID names, so `computer.localnetwork.dj.set` is `computer/localnetwork/dj/set.json`. Other authorities' lexicons aren't kept here. `network.json` pins the ones ours refer to or our tools write, and they're [installed from the network](#other-authorities-lexicons).

## What's here

Everything is under `computer/localnetwork/`. A name with a `/` is a folder, and the rest are single documents.

| Group                                                      | What it holds                                                                                                                                   |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `profile`, `follow`, `show`                                | What an account writes to its own public repo: its profile, who it follows, and the shows a DJ announces                                        |
| `section/`, `defs`                                         | Definitions the others share: the sections a profile or page shows, fees, set lengths, travel                                                   |
| `performer`, `party`, `venue`, `event`, and their folders  | An act's, party's or venue's page and events, and what goes with them: booking details, a venue's approvals and blocks, DJs with no profile yet |
| `people/`, `role`                                          | Who is in a performer's, party's or venue's space and what they can do there: people, invites, links, requests                                  |
| `booking/`                                                 | A booking thread between a promoter and a performer's people: the inquiry, messages and status changes                                          |
| `epk`, `epk/`                                              | Press kits: the public record, its private part, drafts, and the requests, decisions and grants for seeing it                                   |
| `planner/`                                                 | A promoter's private shortlist and the shows they're planning                                                                                   |
| `listing`, `listing/`, `city`                              | Which acts, parties, venues and DJ profiles staff list in the directory, and each city's point                                                  |
| `directory/`                                               | The queries Local Network's HappyView AppView answers, and the views they return                                                                |
| `dj/`                                                      | The DJ records the tools share: sets, recordings, picks, playlists and a library profile                                                        |
| `locallibrary/`, `locallibraryPublishing`                  | locallibrary's own records (settings, keybinds, locks, drafts, histories, prep) and the permission set its sign-in asks for                     |
| `moderation/`, `staff/`, `flags/`, `audit/`, `attribution` | Claims and listing requests with staff's decisions, staff roles and feature flags, and the audit log                                            |
| `space/`                                                   | The spaces the records above live in, each listing the collections it takes                                                                     |
| `permissions`                                              | The permission set the website's sign-in asks for                                                                                               |

Each document's `description` says who writes the record and where it's kept. [How data is stored](../apps/web/README.md#how-data-is-stored) in the website's README has the whole picture.

## Conventions

- A document's `id` is the NSID its path spells.
- A tool's own records go under `computer.localnetwork.<tool>.*`, as locallibrary's do, and its OAuth permission set sits beside them as `<tool>Publishing.json`. Records several tools read go in a group named for what they are, like `dj/`. A new shared group is added to the list in `tools/policy/lexicons.rego`.
- Every string has a limit: a `format`, or a `maxLength` (and a `maxGraphemes`, for text people write).
- A string with a set of choices lists them in `knownValues`. None of ours uses `enum`, so a value can be added later without breaking the lexicon.
- In a performer's, party's or venue's space, and in the staff space, only the Local Network root account writes, for the person acting. In a booking thread or a personal space, each account writes its own records. A record's description says which, so a new one says it too.

## Changing a lexicon

Ask on an issue before changing one ([CONTRIBUTING](../.github/CONTRIBUTING.md#issues-and-planning)). Then edit the JSON and run its checks from the repo root:

```bash
pnpm lexicons:format                        # oxfmt over lexicons/computer (the pre-commit hook formats staged ones)
pnpm policy                                 # the conventions above (tools/policy/lexicons.rego); needs Docker
pnpm lexicons:goat lint --lint-level warn   # goat's lint, where a warning fails; needs Go
pnpm lexicons:goat breaking                 # compares them with the published ones, skipping any not published yet
```

`pnpm verify:repo` runs the last three with the rest of the repo's checks, and `pnpm verify` checks the format. In CI, the lexicons job of `repo-checks.yml` runs goat when a lexicon changes, and weekly, since the published ones change outside the repo.

What reads them:

- The website generates types from them into `apps/web/src/lib/lexicons` (`pnpm lexicons:types`, which `pnpm install` and `pnpm check` run) and copies them into its HappyView project.
- locallibrary compiles in the ones it writes, in `dj/` and `locallibrary/`. Its tests list every document in those two folders (`crates/locallibrary/src/atmosphere/lexicon/tests.rs`), so a new one there is added to them, and a change there runs Rust CI.

## Publishing

`pnpm lexicons:publish`, in `apps/web`, publishes every document in `computer/` as a `com.atproto.lexicon.schema` record in the root account's repo, and checks or sets the `_lexicon` TXT records in the `localnetwork.computer` zone that let others resolve them. [Deploying](../apps/web/README.md#deploying) has the variables it needs. `pnpm dev` publishes them to its local network itself. HappyView gets them with the website's HappyView project, which `happyview-deploy.yml` sends on a push to main.

## Other authorities' lexicons

The lexicons ours refer to or our tools write come from the network, pinned in `network.json`, and `tools/policy/lexicons.rego` fails a copy of one in the repo. `lex install` (from `@atproto/lex`) finds each authority's DID from its `_lexicon` DNS record, reads its `com.atproto.lexicon.schema` record from the authority's PDS, and checks it against the CID the manifest pins.

```bash
pnpm --filter localnetwork lexicons:install   # install them into lexicons/network/, as pinned
pnpm --filter localnetwork lexicons:update    # move the pins to what's published now

# add another, from apps/web
pnpm exec lex install --manifest ../../lexicons/network.json --lexicons ../../lexicons/network <nsid>
```

`lexicons:install` runs with `pnpm install` and `pnpm check`. It writes to `network/`, which git ignores, and fails when one no longer matches its pin, so installing needs the network. HappyView tracks the ones its scripts and our lexicons use from the network too, listed under `[network_lexicons]` in `apps/web/happyview/happyview.toml`.

locallibrary fetches the pinned ones its records refer to the same way when it runs. Today that's `community.lexicon.location.address`, `com.atproto.repo.strongRef` and, for bug reports, `app.userinput.discussion`. It keeps each in its cache folder for a week before fetching it again, and uses the copy it has when offline (`crates/locallibrary/src/atmosphere/lexicon/network.rs`). It works out each one's CID and compares it with the pin here: one that differs is still used, and a publish plan's notes say so. Its tests, and the CLI under `cargo run`, read the ones installed in `network/` instead (`.cargo/config.toml`), so they need `lexicons:install` first.
