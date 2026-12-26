# Personas

These are the people Local Network serves or plans to serve, written down so a change can be checked against the person it's for. The contributor personas each have a different stake in Local Network, so a review gets more than one point of view. Every persona uses the role names in the [glossary](GLOSSARY.md) and links the docs, decisions and code behind its claims. Anything marked planned exists only in the glossary, a decision or an issue, and not yet in code.

When a change adds a role, capability or tool, or builds something marked planned here, update the persona in the same pull request, as [CONTRIBUTING](.github/CONTRIBUTING.md#pull-requests) asks for the glossaries and decisions.

## How the layers work

Personas build on each other. The base is the [signed-out visitor](#signed-out-visitor), who can read every public page ([glossary: Public page](GLOSSARY.md#site-areas)). Signing in with an Atmosphere account makes a [signed-in person](#signed-in-person), and every account has exactly one profile ([glossary: Atmosphere account, Profile](GLOSSARY.md#people-and-acts)).

Three kinds of layer sit on a signed-in person:

- Sections a profile turns on. Being a DJ or a promoter adds to the same profile ([glossary: Profile, Section](GLOSSARY.md#people-and-acts)).
- Something one account is given: an RSVP, a press kit grant or a staff role.
- A role in a space. Performers, parties and venues each have a kind of space with its own roles, and a role is a named set of capabilities ([glossary: Role, Capability](GLOSSARY.md#people-and-acts), [capabilities.ts](apps/web/src/lib/capabilities.ts)). Each of those spaces is under the root account today ([spaces](apps/web/docs/features/djs/spaces.md)). Making each act, party and claimed venue an Atmosphere group that keeps its own roles is planned ([ADR 0022](docs/adr/0022-acts-parties-and-venues-are-atmosphere-groups.md)).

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

The tables are the source of truth, and the matrix and the areas below are written from them. Edit a table, then run `node tools/personas/cli.ts write`. The tools' tests run `node tools/personas/cli.ts check`, which fails when either block is out of date, a table breaks these rules, a table lists a tool it already inherits, a Builds on link isn't a persona, personas build on each other in a circle, an Areas or Flags name has no file or comes twice, an area's file has no `# Area:` comment, or an Ask of a change has no bullet or a bullet that starts any other way ([personas.ts](tools/personas/personas.ts)).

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

The areas below are every label a persona can name in Areas, so each persona's Areas can be checked against what the label covers and the files that add it. Covers comes from the `# Area:` comment at the top of the label's file in [.github/labeler/](.github/labeler/). Paths lists that file's globs by folder, and the crates and plugins that name the label in their Cargo.toml. `unclaimed` marks a catch-all's folder, where the label gets the files no other area of its tool claims, and a glob that starts with `!` is left out. Personas says who a pull request with the label is for, so a review knows whose eyes to read it with.

<!-- areas: written by `node tools/personas/cli.ts write` from .github/labeler/ and the tables below -->

| Area | Label | Covers | Paths | Personas |
| --- | --- | --- | --- | --- |
| accessibility | accessibility | Contrast, keyboard use and screen readers. For now the label goes on a pull request only when it changes a file named a11y*.ts or a11y*.mjs, which today means localtoolbox's accessibility audit and its test. For contributors keeping the tools usable by keyboard and screen reader ([a11y.ts](apps/localtoolbox/test/helpers/a11y.ts), [a11y.test.ts](apps/localtoolbox/test/a11y.test.ts)). | `**/a11y*.ts`, `**/a11y*.mjs` | [Keyboard and screen reader user](#keyboard-and-screen-reader-user), [Docs and accessibility contributor](#docs-and-accessibility-contributor) |
| atstore | atstore | The package that makes each tool's AT Store listing pictures: a square icon, a 16:9 hero and four screenshots of the real tool, checked against the store's listing lexicon. It also writes the screenshots the website's tool pages show. For contributors listing a tool on the AT Store or updating its screenshots ([README](packages/atstore/README.md), [src](packages/atstore/src)). | [`packages/atstore/`](packages/atstore/) |  |
| ci | ci | The GitHub Actions workflows and shared actions, and the config around them: actionlint, zizmor, CodeQL, the build setup and the repository ruleset behind the required checks and the merge queue. For contributors changing what runs on a pull request, in the merge queue or on a schedule ([CONTRIBUTING](.github/CONTRIBUTING.md#what-ci-runs), [workflows](.github/workflows)). | [`.github/workflows/`](.github/workflows/)<br>[`.github/actions/`](.github/actions/)<br>[`.github/`](.github/): `actionlint.yaml`, `zizmor.yml`, `build-setup.yml`<br>[`.github/codeql/`](.github/codeql/)<br>[`.github/rulesets/`](.github/rulesets/) | [Windows-first contributor](#windows-first-contributor), [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor), [Maintainer](#maintainer) |
| dependencies | dependencies | Lockfile changes: pnpm-lock.yaml, Cargo.lock or any package-lock.json, which is what adding, removing or bumping a dependency touches. Dependabot puts it on its own pull requests too. For contributors reviewing what a pull request pulls in ([dependabot.yml](.github/dependabot.yml), [labels.yml](.github/labels.yml)). | `pnpm-lock.yaml`, `Cargo.lock`, `**/package-lock.json` | [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor), [Maintainer](#maintainer) |
| documentation | documentation | Markdown and MDX files anywhere in the repo, the apps' docs folders and the LICENSE. The label goes on only when every file a pull request changes is one of these, so code with its docs doesn't get it. For contributors writing the READMEs, glossaries, guides and decisions ([CONTRIBUTING](.github/CONTRIBUTING.md#pull-requests), [labels.yml](.github/labels.yml)). | `**/*.{md,mdx}`, `LICENSE`<br>[`apps/`](apps/): `*/docs/**` | [First-time contributor](#first-time-contributor), [Docs and accessibility contributor](#docs-and-accessibility-contributor) |
| lexicons | lexicons | Local Network's own AT Protocol lexicons, the computer.localnetwork.* schemas for the records its tools write and read (profiles, bookings, spaces, press kits and more), and network.json, which pins the other lexicons they use. For developers reading or building on those records, and contributors changing them ([README](lexicons/README.md), [computer/localnetwork](lexicons/computer/localnetwork)). | [`lexicons/`](lexicons/) | [Downstream developer](#downstream-developer) |
| locallibrary | locallibrary | Anything in locallibrary, the app that looks after a rekordbox library and the USB drives that carry it: its command line and player, the core crate and the loclib crates, the built-in plugins, fuzzing and performance budgets. For DJs who export from rekordbox to drives for CDJs and XDJs, and for contributors to its Rust code ([README](apps/locallibrary/README.md), [CONTRIBUTING](apps/locallibrary/CONTRIBUTING.md)). | [`apps/locallibrary/`](apps/locallibrary/)<br>[`crates/`](crates/)<br>[`plugins/`](plugins/)<br>[`vendor/`](vendor/)<br>[`fuzz/`](fuzz/)<br>[`benchmarks/`](benchmarks/)<br>[`tools/budgets/`](tools/budgets/)<br>`Cargo.toml`, `Cargo.lock` | [DJ](#dj), [Gigging DJ who codes](#gigging-dj-who-codes), [Windows-first contributor](#windows-first-contributor) |
| locallibrary-analysis | locallibrary: analysis | A second opinion on the tempo, key and loudness rekordbox stored for each track, worked out from the audio by the sound plugin, and `analysis bench`, which scores the analyzers against annotated datasets. Also the analysis behind the player's spectrum and scope. For DJs who want to catch a wrong BPM or key before a set, and contributors working on analyzers ([loclib-analysis](crates/loclib-analysis/README.md), [sound plugin](plugins/sound/src/lib.rs)). | [`crates/locallibrary/src/`](crates/locallibrary/src/): `sound.rs`<br>[`crates/locallibrary/src/sound/`](crates/locallibrary/src/sound/)<br>[`apps/locallibrary/src/`](apps/locallibrary/src/): `analysis_cmd.rs`<br>[`crates/loclib-waveform/src/`](crates/loclib-waveform/src/): `analyzer.rs`<br>[`crates/loclib-waveform/src/analyzer/`](crates/loclib-waveform/src/analyzer/)<br>[`crates/loclib-analysis/`](crates/loclib-analysis/)<br>[`plugins/sound/`](plugins/sound/) | [Gigging DJ who codes](#gigging-dj-who-codes) |
| locallibrary-cli | locallibrary: cli | The `locallibrary` command line: its commands and help, their output, exit status and `--json`, and the tests that run them, leaving out the player and the sidecar. A feature's command also counts in that feature's area. For DJs who run locallibrary in a terminal and scripts that read its JSON ([commands](apps/locallibrary/docs/commands.md), [main.rs](apps/locallibrary/src/main.rs)). | [`apps/locallibrary/`](apps/locallibrary/): `{src,tests}/**`, `build.rs`<br>[`apps/locallibrary/src/`](apps/locallibrary/src/): `!{tui,rpc}{.rs,/**}`<br>[`apps/locallibrary/docs/`](apps/locallibrary/docs/): `commands.md` | [Gigging DJ who codes](#gigging-dj-who-codes) |
| locallibrary-core | locallibrary: core | What the rest of locallibrary builds on: the library model, reading and editing rekordbox's databases, analysis files and My Settings, playlist, tag and cue edits, what each player model reads, and changes planned, confirmed and undone. Also the vendored `export.pdb` reader and fuzzing. For every locallibrary user, and developers using the loclib crates in their own tools ([lib.rs](crates/locallibrary/src/lib.rs), [how it works](apps/locallibrary/docs/how-it-works.md)). | [`crates/locallibrary/`](crates/locallibrary/): `**` unclaimed<br>[`vendor/`](vendor/)<br>[`fuzz/`](fuzz/)<br>[`crates/loclib-anlz/`](crates/loclib-anlz/)<br>[`crates/loclib-audio/`](crates/loclib-audio/)<br>[`crates/loclib-capacity/`](crates/loclib-capacity/)<br>[`crates/loclib-equipment/`](crates/loclib-equipment/)<br>[`crates/loclib-memcmp/`](crates/loclib-memcmp/)<br>[`crates/loclib-model/`](crates/loclib-model/)<br>[`crates/loclib-mysettings/`](crates/loclib-mysettings/)<br>[`crates/loclib-progress/`](crates/loclib-progress/)<br>[`crates/loclib-rekordbox-db/`](crates/loclib-rekordbox-db/)<br>[`crates/loclib-sqlcipher/`](crates/loclib-sqlcipher/)<br>[`crates/loclib-testkit/`](crates/loclib-testkit/)<br>[`plugins/rekordbox-backup/`](plugins/rekordbox-backup/) | [Gigging DJ who codes](#gigging-dj-who-codes), [Plugin writer](#plugin-writer), [Downstream developer](#downstream-developer), [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor) |
| locallibrary-drives | locallibrary: drives | Keeping a library's USB drives and SD cards in step: syncing, packing drives for a set, checking, exporting, formatting, ejecting and repairing them, and the vault on the computer that keeps snapshots of every drive, undo copies and off-site copies, and saves drives as they're plugged in. For DJs who carry their rekordbox library on more than one drive ([drives](apps/locallibrary/docs/drives.md), [vault](apps/locallibrary/docs/vault.md)). | [`crates/locallibrary/src/`](crates/locallibrary/src/): `sync.rs`, `pack.rs`, `check.rs`, `collection_export.rs`, `export.rs`, `eject.rs`, `format.rs`, `fscheck.rs`, `device.rs`, `tidy.rs`, `relocate.rs`, `scrub.rs`, `staged.rs`, `track_files.rs`, `twins.rs`, `vault.rs`, `undo_copy.rs`, `retention.rs`, `offsite.rs`, `watch.rs`<br>[`crates/locallibrary/src/sync/`](crates/locallibrary/src/sync/)<br>[`crates/locallibrary/src/pack/`](crates/locallibrary/src/pack/)<br>[`crates/locallibrary/src/check/`](crates/locallibrary/src/check/)<br>[`crates/locallibrary/src/collection_export/`](crates/locallibrary/src/collection_export/)<br>[`crates/locallibrary/src/export/`](crates/locallibrary/src/export/)<br>[`crates/locallibrary/src/eject/`](crates/locallibrary/src/eject/)<br>[`crates/locallibrary/src/format/`](crates/locallibrary/src/format/)<br>[`crates/locallibrary/src/fscheck/`](crates/locallibrary/src/fscheck/)<br>[`crates/locallibrary/src/device/`](crates/locallibrary/src/device/)<br>[`crates/locallibrary/src/tidy/`](crates/locallibrary/src/tidy/)<br>`crates/locallibrary/src/relocate/`<br>[`crates/locallibrary/src/scrub/`](crates/locallibrary/src/scrub/)<br>[`crates/locallibrary/src/staged/`](crates/locallibrary/src/staged/)<br>[`crates/locallibrary/src/track_files/`](crates/locallibrary/src/track_files/)<br>[`crates/locallibrary/src/twins/`](crates/locallibrary/src/twins/)<br>[`crates/locallibrary/src/vault/`](crates/locallibrary/src/vault/)<br>[`crates/locallibrary/src/undo_copy/`](crates/locallibrary/src/undo_copy/)<br>[`crates/locallibrary/src/retention/`](crates/locallibrary/src/retention/)<br>`crates/locallibrary/src/offsite/`<br>[`crates/locallibrary/src/watch/`](crates/locallibrary/src/watch/)<br>[`apps/locallibrary/src/`](apps/locallibrary/src/): `check_cmd.rs`, `drive_cmd.rs`, `export_cmd.rs`, `vault_cmd.rs`, `relocate_cmd.rs`, `restore_cmd.rs`, `watch_cmd.rs`, `each_drive.rs`<br>`apps/locallibrary/src/check_cmd/`<br>[`apps/locallibrary/src/drive_cmd/`](apps/locallibrary/src/drive_cmd/)<br>`apps/locallibrary/src/export_cmd/`<br>`apps/locallibrary/src/vault_cmd/`<br>`apps/locallibrary/src/relocate_cmd/`<br>`apps/locallibrary/src/restore_cmd/`<br>[`apps/locallibrary/src/watch_cmd/`](apps/locallibrary/src/watch_cmd/)<br>[`crates/loclib-disk/`](crates/loclib-disk/)<br>[`crates/loclib-drive-speed/`](crates/loclib-drive-speed/)<br>[`crates/loclib-format/`](crates/loclib-format/) | [Gigging DJ who codes](#gigging-dj-who-codes), [Downstream developer](#downstream-developer), [Windows-first contributor](#windows-first-contributor) |
| locallibrary-interop | locallibrary: interop | Taking a rekordbox library to other DJ software: writing it for Traktor, Serato and Engine DJ or as rekordbox XML, and reading a Traktor collection back to build drives from. For DJs who play on more than one platform or are moving between them ([other DJ software](apps/locallibrary/docs/other-software.md), [loclib-interop](crates/loclib-interop/README.md)). | [`apps/locallibrary/docs/`](apps/locallibrary/docs/): `other-software.md`<br>[`crates/loclib-interop/`](crates/loclib-interop/)<br>[`plugins/interop/`](plugins/interop/) | [Plugin writer](#plugin-writer), [Downstream developer](#downstream-developer) |
| locallibrary-limbs | locallibrary: limbs | Copying an export's snapshots from one computer's vault to another over the network (`vault serve` and `vault fetch`), and the record of every drive you own, mounted or not. Head and limb mode, where one installation controls others, is planned. For DJs with their library on more than one computer ([vault](apps/locallibrary/docs/vault.md#from-another-computer), [peers](crates/locallibrary/src/peers/mod.rs)). | [`crates/locallibrary/src/`](crates/locallibrary/src/): `peers.rs`, `fleet.rs`<br>[`crates/locallibrary/src/peers/`](crates/locallibrary/src/peers/)<br>[`crates/locallibrary/src/fleet/`](crates/locallibrary/src/fleet/) |  |
| locallibrary-mixes | locallibrary: mixes | Finding the tracks a recorded set plays. Give `mix` a recording, or the Audacity project it was edited in, and it lists which of the drive's tracks come in when, at what speed and with or without key lock, with a report showing the mix's waveform. For DJs who record their sets and want the tracklist ([mixes](apps/locallibrary/docs/sets.md#mixes), [loclib-mixid](crates/loclib-mixid/README.md)). | [`crates/locallibrary/src/mix/`](crates/locallibrary/src/mix/)<br>[`apps/locallibrary/src/`](apps/locallibrary/src/): `mix_cmd.rs`<br>[`apps/locallibrary/src/mix_cmd/`](apps/locallibrary/src/mix_cmd/)<br>[`apps/locallibrary/src/tui/`](apps/locallibrary/src/tui/): `mix.rs`<br>[`apps/locallibrary/src/tui/mix/`](apps/locallibrary/src/tui/mix/)<br>[`crates/loclib-aup/`](crates/loclib-aup/)<br>[`crates/loclib-mixid/`](crates/loclib-mixid/) | [Gigging DJ who codes](#gigging-dj-who-codes), [Downstream developer](#downstream-developer) |
| locallibrary-player | locallibrary: player | The terminal player that opens when you run `locallibrary` on its own: browsing the library the way a CDJ shows it, listening, cues, loops and a queue, with rekordbox's waveforms drawn in the terminal. Also its random-key tests and the captures of its widgets the website shows. For DJs who browse and prepare tracks in a terminal ([player](apps/locallibrary/docs/player.md), [loclib-waveform](crates/loclib-waveform/README.md)). | [`apps/locallibrary/src/tui/`](apps/locallibrary/src/tui/)<br>[`apps/locallibrary/docs/`](apps/locallibrary/docs/): `player.md`<br>[`apps/locallibrary/docs/player/`](apps/locallibrary/docs/player/)<br>[`apps/locallibrary/bombadil/`](apps/locallibrary/bombadil/)<br>[`apps/web/src/lib/tui/`](apps/web/src/lib/tui/)<br>[`crates/loclib-waveform/`](crates/loclib-waveform/) | [Keyboard and screen reader user](#keyboard-and-screen-reader-user), [Gigging DJ who codes](#gigging-dj-who-codes), [Docs and accessibility contributor](#docs-and-accessibility-contributor) |
| locallibrary-plugins | locallibrary: plugins | Plugins add commands, edits, track analyzers, export formats, accounts and places to copy the vault to. This covers the plugin protocol and its Rust SDK, the host that runs plugins, and the plugins built in. Installing plugins from a reviewed registry is planned. For DJs using what plugins add, and plugin writers ([plugins](apps/locallibrary/docs/plugins.md), [loclib-plugin](crates/loclib-plugin/README.md)). | [`plugins/`](plugins/)<br>[`apps/locallibrary/`](apps/locallibrary/): `**/plugin.rs`, `**/plugin.md`, `**/plugin/**`, `**/plugins.rs`, `**/plugins.md`, `**/plugins/**`, `**/plugin_cmd.rs`, `**/plugin_cmd.md`, `**/plugin_cmd/**`<br>[`crates/locallibrary/`](crates/locallibrary/): `**/plugin.rs`, `**/plugin.md`, `**/plugin/**`, `**/plugins.rs`, `**/plugins.md`, `**/plugins/**`, `**/plugin_cmd.rs`, `**/plugin_cmd.md`, `**/plugin_cmd/**`<br>[`crates/locallibrary/src/bin/test-plugin/`](crates/locallibrary/src/bin/test-plugin/)<br>[`crates/loclib-plugin/`](crates/loclib-plugin/) | [Plugin writer](#plugin-writer) |
| locallibrary-publishing | locallibrary: publishing | Signing in with an Atmosphere account and publishing to it as AT Protocol records: sets declared from play histories or recordings, My Settings and a DJ profile. Plugins upload a set's recording to Mixcloud, SoundCloud, YouTube, plyr.fm or the Internet Archive. For DJs who share their sets and settings ([account](apps/locallibrary/docs/account.md), [sets](apps/locallibrary/docs/sets.md#sets)). | [`crates/locallibrary/src/`](crates/locallibrary/src/): `atmosphere.rs`, `publish.rs`, `sets.rs`, `profile.rs`, `personal_space.rs`<br>[`crates/locallibrary/src/atmosphere/`](crates/locallibrary/src/atmosphere/)<br>[`crates/locallibrary/src/publish/`](crates/locallibrary/src/publish/)<br>[`crates/locallibrary/src/sets/`](crates/locallibrary/src/sets/)<br>[`crates/locallibrary/src/profile/`](crates/locallibrary/src/profile/)<br>[`crates/locallibrary/src/personal_space/`](crates/locallibrary/src/personal_space/)<br>[`apps/locallibrary/src/`](apps/locallibrary/src/): `account_cmd.rs`, `publish_cmd.rs`, `sets_cmd.rs`, `profile_cmd.rs`, `personal_space_cmd.rs`<br>[`apps/locallibrary/src/account_cmd/`](apps/locallibrary/src/account_cmd/)<br>[`apps/locallibrary/src/publish_cmd/`](apps/locallibrary/src/publish_cmd/)<br>[`apps/locallibrary/src/sets_cmd/`](apps/locallibrary/src/sets_cmd/)<br>[`apps/locallibrary/src/profile_cmd/`](apps/locallibrary/src/profile_cmd/)<br>`apps/locallibrary/src/personal_space_cmd/`<br>[`apps/locallibrary/src/tui/`](apps/locallibrary/src/tui/): `account.rs`, `account_off.rs`, `profile.rs`<br>[`apps/locallibrary/src/tui/account/`](apps/locallibrary/src/tui/account/)<br>`apps/locallibrary/src/tui/account_off/`<br>[`apps/locallibrary/src/tui/profile/`](apps/locallibrary/src/tui/profile/)<br>[`apps/locallibrary/docs/`](apps/locallibrary/docs/): `account.md`, `sets.md`<br>[`lexicons/computer/localnetwork/dj/`](lexicons/computer/localnetwork/dj/)<br>[`lexicons/computer/localnetwork/locallibrary/`](lexicons/computer/localnetwork/locallibrary/)<br>[`lexicons/computer/localnetwork/`](lexicons/computer/localnetwork/): `locallibraryPublishing.json`<br>[`lexicons/computer/localnetwork/space/`](lexicons/computer/localnetwork/space/): `personal.json`<br>[`plugins/archive/`](plugins/archive/)<br>[`plugins/atmosphere/`](plugins/atmosphere/)<br>[`plugins/mixcloud/`](plugins/mixcloud/)<br>[`plugins/musicbrainz/`](plugins/musicbrainz/)<br>[`plugins/plyr/`](plugins/plyr/)<br>[`plugins/soundcloud/`](plugins/soundcloud/)<br>[`plugins/youtube/`](plugins/youtube/) | [Plugin writer](#plugin-writer), [Downstream developer](#downstream-developer) |
| locallibrary-release | locallibrary: release | Shipping locallibrary: the workflow that builds archives, shell and PowerShell installers and a Homebrew formula when a version tag is pushed, macOS signing and notarization, the changelog and third-party notices. There's no release yet, and the Homebrew tap and signing certificate don't exist yet. For DJs installing it and maintainers cutting releases ([Releasing](apps/locallibrary/CONTRIBUTING.md#releasing), [install](apps/locallibrary/docs/install.md)). | `dist-workspace.toml`, `about.toml`, `about.hbs`<br>[`.github/workflows/`](.github/workflows/): `locallibrary-release.yml`<br>[`.github/actions/unsigned-windows/`](.github/actions/unsigned-windows/)<br>[`tools/`](tools/): `release-signing.sh`, `release-secrets.sh`, `release-secrets.test.ts`<br>[`apps/locallibrary/`](apps/locallibrary/): `CHANGELOG.md`<br>[`crates/locallibrary/src/`](crates/locallibrary/src/): `upgrade.rs`<br>[`crates/locallibrary/src/upgrade/`](crates/locallibrary/src/upgrade/)<br>[`apps/locallibrary/src/`](apps/locallibrary/src/): `upgrade_cmd.rs` | [Maintainer](#maintainer) |
| locallibrary-sidecar | locallibrary: sidecar | `locallibrary rpc`, which a desktop app starts and talks to in JSON-RPC over stdin and stdout, and the `api` module behind it, where every operation is a request and a response and a change comes as a plan to show and then apply. For developers building a GUI on locallibrary, and the DJs who'd use one ([sidecar](apps/locallibrary/docs/sidecar.md), [api.rs](crates/locallibrary/src/api.rs)). | [`apps/locallibrary/src/`](apps/locallibrary/src/): `rpc.rs`<br>[`apps/locallibrary/src/rpc/`](apps/locallibrary/src/rpc/)<br>[`apps/locallibrary/docs/`](apps/locallibrary/docs/): `sidecar.md`<br>[`apps/locallibrary/docs/rpc/`](apps/locallibrary/docs/rpc/)<br>[`crates/locallibrary/src/`](crates/locallibrary/src/): `api.rs`<br>[`crates/locallibrary/src/api/`](crates/locallibrary/src/api/) | [Downstream developer](#downstream-developer) |
| locallibrary-tracklists | locallibrary: tracklists | Making a playlist on a drive from a tracklist made elsewhere (an M3U, a CSV or streaming export, rekordbox text or XML, or pasted "Artist - Title" lines) by finding its tracks in the library, and reading rekordbox XML collections to build drives from. For DJs bringing playlists in from other apps or web pages ([editing](apps/locallibrary/docs/editing.md#editing-playlists-and-tracks), [loclib-tracklist](crates/loclib-tracklist/README.md)). | [`fuzz/fuzz_targets/`](fuzz/fuzz_targets/): `tracklist.rs`<br>[`crates/loclib-tracklist/`](crates/loclib-tracklist/)<br>[`plugins/tracklist/`](plugins/tracklist/) | [Downstream developer](#downstream-developer), [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor) |
| localtoolbox | localtoolbox | The localtoolbox Chrome extension for DJs who dig on SoundCloud, not yet in the Chrome Web Store. Its tools list tracks and where each one downloads, get files from download gates, turn a playlist into text and keep a list of artists. For DJs using it on SoundCloud and the contributors who build it ([overview](apps/localtoolbox/docs/overview.md), [README](apps/localtoolbox/README.md)). | [`apps/localtoolbox/`](apps/localtoolbox/) | [DJ](#dj) |
| localtoolbox-artists | localtoolbox: artists | The artists tool in localtoolbox: a list of the uploaders behind your tracks, added from the page in front, the Manager's list or the session queue, with the socials and bio links their SoundCloud profile shows. For DJs who want to follow, ask or credit the artists they play ([artists.md](apps/localtoolbox/docs/artists.md), [artists](apps/localtoolbox/src/tools/artists)). | [`apps/localtoolbox/src/tools/artists/`](apps/localtoolbox/src/tools/artists/)<br>[`apps/localtoolbox/test/`](apps/localtoolbox/test/): `**/artists.*` |  |
| localtoolbox-content-script | localtoolbox: content script | What localtoolbox runs on SoundCloud's own pages. It reads the tracks a page has loaded for the tools, paints Downloaded and nodl pills and a queue button on cover art, and can replace SoundCloud's download buttons with the extension's. For DJs browsing SoundCloud with the extension on ([marks.md](apps/localtoolbox/docs/marks.md), [content.ts](apps/localtoolbox/content.ts)). | [`apps/localtoolbox/`](apps/localtoolbox/): `content.ts`, `content.css`<br>[`apps/localtoolbox/test/content/`](apps/localtoolbox/test/content/) | [Keyboard and screen reader user](#keyboard-and-screen-reader-user) |
| localtoolbox-core | localtoolbox: core | What localtoolbox's tools share: the popup and its tool menu, the session queue, the Settings sheet, saving everything to one JSON file and back, and the code and tests no single tool owns, plus the docs, build scripts and icons. For DJs using any of its tools and contributors changing what they share ([README](apps/localtoolbox/README.md), [saving.md](apps/localtoolbox/docs/saving.md)). | [`apps/localtoolbox/src/`](apps/localtoolbox/src/): `**` unclaimed<br>[`apps/localtoolbox/test/`](apps/localtoolbox/test/): `**` unclaimed<br>[`apps/localtoolbox/`](apps/localtoolbox/): `state-transfer.ts`, `gate-page.ts`, `theme-prepaint.ts`<br>[`apps/localtoolbox/docs/`](apps/localtoolbox/docs/)<br>[`apps/localtoolbox/scripts/`](apps/localtoolbox/scripts/)<br>[`apps/localtoolbox/icons/`](apps/localtoolbox/icons/)<br>[`apps/localtoolbox/test/lib/`](apps/localtoolbox/test/lib/) | [Keyboard and screen reader user](#keyboard-and-screen-reader-user), [Docs and accessibility contributor](#docs-and-accessibility-contributor) |
| localtoolbox-downloads | localtoolbox: downloads | The third-party downloader in localtoolbox. It gets the files behind download gates on Hypeddit, Droploud, Pump Your Sound and Laylo, and opens ToneDen, FanLink and Feature.fm links. Hypeddit gates are walked in the extension, and the rest open in a tab with the steps outlined. It also keeps the downloaded marks. For DJs collecting free downloads ([downloads.md](apps/localtoolbox/docs/downloads.md), [third-party-downloads](apps/localtoolbox/src/tools/third-party-downloads)). | [`apps/localtoolbox/src/tools/third-party-downloads/`](apps/localtoolbox/src/tools/third-party-downloads/)<br>[`apps/localtoolbox/src/lib/`](apps/localtoolbox/src/lib/): `downloaded.*`, `downloader.*`<br>[`apps/localtoolbox/`](apps/localtoolbox/): `downloaded-store.ts`<br>[`apps/localtoolbox/test/`](apps/localtoolbox/test/): `**/third-party-downloads.*`, `**/downloaded.*`, `**/downloaded-store.*` |  |
| localtoolbox-manager | localtoolbox: manager | The Manager tool in localtoolbox: a list of tracks added from a SoundCloud playlist, Likes page, track page or the session queue, grouped by where each one downloads (SoundCloud's own file, Hypeddit, Bandcamp and so on), with search shortcuts for tracks with no link. For DJs working out what they still have to get ([downloads.md](apps/localtoolbox/docs/downloads.md), [manager](apps/localtoolbox/src/tools/manager)). | [`apps/localtoolbox/src/tools/manager/`](apps/localtoolbox/src/tools/manager/)<br>[`apps/localtoolbox/test/`](apps/localtoolbox/test/): `**/manager.*` |  |
| localtoolbox-playlist-to-text | localtoolbox: playlist to text | The SoundCloud playlist to text tool in localtoolbox. It turns a playlist, Likes page, track page or the session queue into plain text, CSV, TSV or JSON to copy or download, and only reads the page. For DJs writing tracklists or sharing what they found ([playlist-to-text.md](apps/localtoolbox/docs/playlist-to-text.md), [soundcloud-playlist-to-text](apps/localtoolbox/src/tools/soundcloud-playlist-to-text)). | [`apps/localtoolbox/src/tools/soundcloud-playlist-to-text/`](apps/localtoolbox/src/tools/soundcloud-playlist-to-text/)<br>[`apps/localtoolbox/test/`](apps/localtoolbox/test/): `**/playlist-to-text.*` |  |
| performance | performance | Speed, memory and size: the budgets locallibrary and the website's bundle are held to, the Rust crates' benchmarks and their weekly workflow, the release budget and size report actions, and the website's Lighthouse setup. For contributors keeping the tools fast and small ([benchmarks](benchmarks/README.md), [budgets.ts](tools/budgets/budgets.ts)). | [`benchmarks/`](benchmarks/)<br>[`crates/`](crates/): `*/benches/**`<br>[`tools/budgets/`](tools/budgets/)<br>[`.github/actions/release-budgets/`](.github/actions/release-budgets/)<br>[`.github/actions/size-report/`](.github/actions/size-report/)<br>[`.github/workflows/`](.github/workflows/): `locallibrary-bench.yml`<br>[`apps/web/lighthouse/`](apps/web/lighthouse/)<br>[`apps/web/`](apps/web/): `lighthouserc.cjs` | [Gigging DJ who codes](#gigging-dj-who-codes) |
| security | security | The security policy and the supply chain checks: CodeQL, zizmor's workflow audit, OpenSSF Scorecard, dependency review, npm advisories, cargo-deny's deny.toml and the OSV scanner config. For contributors hardening the repo, and anyone reporting a vulnerability ([SECURITY.md](.github/SECURITY.md), [codeql.yml](.github/workflows/codeql.yml)). | [`.github/`](.github/): `SECURITY.md`, `zizmor.yml`<br>[`.github/codeql/`](.github/codeql/)<br>[`.github/workflows/`](.github/workflows/): `codeql.yml`, `scorecard.yml`, `dependency-review.yml`, `npm-advisories.yml`<br>`deny.toml`, `osv-scanner.toml`<br>[`fuzz/`](fuzz/): `osv-scanner.toml` | [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor) |
| shared-look | shared look | The site's shared look: the design tokens and the shared UI components every page is built from. A change here redraws screenshots across the site, so every open web pull request with saved screenshots has to redraw its own too. For contributors restyling the site and anyone with an open web pull request ([theme.css](packages/tokens/theme.css), [CONTRIBUTING](.github/CONTRIBUTING.md#picking-up-work-alongside-open-stacks)). | `{packages/tokens,packages/ui,apps/web/src/lib/ui}/**`, `!**/*.{stories,test}.*`, `!**/__screenshots__/**` |  |
| tests | tests | Tests, fixtures and test harnesses: test folders and snapshots, test and e2e files, the Vitest, Playwright and nextest configs, mutation testing, fuzzing, Lighthouse and Bombadil. The label goes on only when every file a pull request changes is one of these. For contributors adding or fixing tests ([CONTRIBUTING](.github/CONTRIBUTING.md#checks), [labels.yml](.github/labels.yml)). | `**/{test,tests,__snapshots__}/**`, `**/tests.rs`, `**/*.{test,e2e}.ts`, `**/{vitest,vitest.stryker,playwright}.config.ts`, `**/stryker*.{mjs,ts}`<br>[`apps/web/src/lib/server/testing/`](apps/web/src/lib/server/testing/)<br>[`apps/web/`](apps/web/): `{lighthouse/**,scripts/lighthouse*.ts,scripts/lib/lighthouse.ts}`<br>[`apps/locallibrary/bombadil/`](apps/locallibrary/bombadil/)<br>[`fuzz/`](fuzz/)<br>[`.config/`](.config/): `nextest.toml`<br>[`.cargo/`](.cargo/): `mutants.toml` | [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor) |
| tooling | tooling | How the repo is set up and checked: root config (the workspace, lint, format, spelling and toolchain files), the scripts in tools/, patches, git hooks, the label rules and issue forms, and each app's package.json and build config. For contributors changing how the repo builds, checks or labels itself ([CONTRIBUTING](.github/CONTRIBUTING.md#checks), [tools](tools)). | [`.github/`](.github/): `*`<br>[`.github/ISSUE_TEMPLATE/`](.github/ISSUE_TEMPLATE/)<br>[`.github/labeler/`](.github/labeler/)<br>[`.cargo/`](.cargo/)<br>[`.config/`](.config/)<br>[`.railway/`](.railway/)<br>[`.regal/`](.regal/)<br>[`tools/`](tools/)<br>[`patches/`](patches/)<br>`package.json`, `pnpm-workspace.yaml`, `.npmrc`, `lefthook.yml`, `sgconfig.yml`, `knip.jsonc`, `.node-version`, `rust-toolchain.toml`, `rustfmt.toml`, `clippy.toml`, `hegel.toml`, `deny.toml`, `about.toml`, `dist-workspace.toml`, `osv-scanner.toml`, `release-plz.toml`, `conftest.toml`, `about.hbs`, `.oxlintrc.json`, `.oxfmtrc.json`, `tsconfig.json`, `commitlint.config.js`, `_typos.toml`, `taplo.toml`, `.lycheeignore`, `.editorconfig`, `.gitattributes`, `.gitignore`, `.dockerignore`<br>[`apps/`](apps/): `*/package.json`, `*/tsconfig*.json`, `*/*.config.ts`, `*/*.config.cjs`, `*/components.json`, `*/lighthouserc.cjs`, `*/.oxlintrc.json` | [First-time contributor](#first-time-contributor), [Windows-first contributor](#windows-first-contributor), [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor), [Maintainer](#maintainer) |
| web | web | The whole website at localnetwork.computer: anything under apps/web, plus the design tokens it shares with localtoolbox, the design system it's built on (packages/ui), the flag catalog and the link matrix. The narrower web labels say which part a change touches. For contributors working on the website ([README](apps/web/README.md), [link matrix](docs/link-matrix.md)). | [`apps/web/`](apps/web/)<br>[`packages/tokens/`](packages/tokens/)<br>[`packages/ui/`](packages/ui/)<br>[`flags/`](flags/)<br>[`docs/`](docs/): `link-matrix.md`<br>[`docs/link-matrix/`](docs/link-matrix/) | [Contributor from another scene](#contributor-from-another-scene), [Docs and accessibility contributor](#docs-and-accessibility-contributor) |
| web-accounts | web: accounts | Signing in with an Atmosphere account, making one at a host, and signing out. Also the dashboard's Overview with its onboarding checklist, the Account pages for your activity and the data the root holds for you, and the token exchange locallibrary plugins sign in to Mixcloud, SoundCloud and Google through. For signed-out visitors signing in and every signed-in person ([how signing in works](apps/web/docs/features/signing-in/how-signing-in-works.md), [account](apps/web/docs/features/dashboard/account.md), [sign-in.ts](apps/web/src/lib/sign-in.ts)). | [`apps/web/src/routes/login/`](apps/web/src/routes/login/)<br>[`apps/web/src/routes/logout/`](apps/web/src/routes/logout/)<br>[`apps/web/src/routes/oauth/`](apps/web/src/routes/oauth/)<br>[`apps/web/src/routes/dashboard/groups/`](apps/web/src/routes/dashboard/groups/)<br>[`apps/web/src/routes/oauth-client-metadata.json/`](apps/web/src/routes/oauth-client-metadata.json/)<br>[`apps/web/src/routes/dashboard/`](apps/web/src/routes/dashboard/): `+layout.*`, `+page.*`, `layout.*`, `page.*`<br>[`apps/web/src/routes/dashboard/__screenshots__/layout.stories.svelte/`](apps/web/src/routes/dashboard/__screenshots__/layout.stories.svelte/)<br>[`apps/web/src/routes/dashboard/__screenshots__/page.stories.svelte/`](apps/web/src/routes/dashboard/__screenshots__/page.stories.svelte/)<br>[`apps/web/src/routes/dashboard/account/`](apps/web/src/routes/dashboard/account/)<br>`apps/web/src/routes/dashboard/activity/`<br>[`apps/web/src/routes/api/token-exchange/`](apps/web/src/routes/api/token-exchange/)<br>[`apps/web/src/routes/api/actors/`](apps/web/src/routes/api/actors/)<br>[`apps/web/src/routes/`](apps/web/src/routes/): `account-fields.*`<br>[`apps/web/src/lib/`](apps/web/src/lib/): `account.*`, `sign-in.*`, `signed-out-drafts.*`, `actors.*`<br>[`apps/web/src/lib/onboarding/`](apps/web/src/lib/onboarding/)<br>[`apps/web/src/lib/server/`](apps/web/src/lib/server/): `sign-in.*`, `onboarding.*`<br>[`apps/web/src/lib/server/auth/`](apps/web/src/lib/server/auth/)<br>[`apps/web/src/lib/server/token-exchange/`](apps/web/src/lib/server/token-exchange/)<br>[`apps/web/src/lib/server/atproto/`](apps/web/src/lib/server/atproto/): `oauth.*`<br>[`apps/web/src/lib/server/services/`](apps/web/src/lib/server/services/): `accounts.*`<br>[`lexicons/computer/localnetwork/`](lexicons/computer/localnetwork/): `permissions.json` | [Signed-out visitor](#signed-out-visitor), [Signed-in person](#signed-in-person), [Plugin writer](#plugin-writer), [Contributor from another scene](#contributor-from-another-scene) |
| web-bookings | web: bookings | Booking inquiries and the private threads they open, where a promoter and a DJ or act work out a show and move it from open through negotiating to confirmed, declined or cancelled. Also the dashboard's bookings list, its promoter page, and the calendar of nights ahead (behind a flag). For promoters, DJs, act members and managers ([booking inquiries](apps/web/docs/features/promoters/booking-inquiries.md), [ADR 0008](docs/adr/0008-booking-status-follows-the-rules-not-record-dates.md), [bookings.page-only.ts](apps/web/src/lib/bookings.page-only.ts)). | [`apps/web/src/routes/dashboard/bookings/`](apps/web/src/routes/dashboard/bookings/)<br>[`apps/web/src/lib/`](apps/web/src/lib/): `bookings.*`<br>[`apps/web/src/lib/server/services/`](apps/web/src/lib/server/services/): `bookings.*`, `booking-performers.*`, `booking-details.*`<br>[`apps/web/src/lib/server/`](apps/web/src/lib/server/): `booking-details-panel.*`, `staff-reads.*`<br>[`apps/web/src/lib/server/forms/`](apps/web/src/lib/server/forms/): `booking-details.*`<br>[`apps/web/src/lib/components/`](apps/web/src/lib/components/): `BookingDetails.svelte`, `BookingDetailsPanel.svelte`, `StaffReads.svelte`<br>[`apps/web/src/routes/dashboard/promoter/`](apps/web/src/routes/dashboard/promoter/)<br>[`lexicons/computer/localnetwork/booking/`](lexicons/computer/localnetwork/booking/)<br>[`apps/web/src/routes/dashboard/calendar/`](apps/web/src/routes/dashboard/calendar/) | [DJ](#dj), [Promoter](#promoter), [Act member](#act-member), [Manager](#manager) |
| web-directory | web: directory | Finding performers: the home page, Find DJs search by genre, distance, fee and slot, the show matcher's ranked shortlist, and the charts of the tracks and artists DJs support. Also follows, and the genres, places and HappyView queries behind them. For signed-out visitors and promoters looking for DJs, and DJs and acts who want to be found ([Find DJs](apps/web/docs/features/promoters/find-djs.md), [show matcher](apps/web/docs/features/promoters/show-matcher.md), [charts](apps/web/docs/features/artists-and-charts/charts.md)). | [`apps/web/src/routes/`](apps/web/src/routes/): `+page.*`, `page.*`<br>[`apps/web/src/routes/__screenshots__/page.stories.svelte/`](apps/web/src/routes/__screenshots__/page.stories.svelte/)<br>[`apps/web/src/routes/djs/`](apps/web/src/routes/djs/)<br>[`apps/web/src/routes/match/`](apps/web/src/routes/match/)<br>[`apps/web/src/routes/charts/`](apps/web/src/routes/charts/)<br>[`apps/web/src/routes/api/places/`](apps/web/src/routes/api/places/)<br>[`apps/web/src/lib/`](apps/web/src/lib/): `matching.*`, `places.*`, `geo.*`, `directory-filters.*`, `supports.*`, `track-identity.*`<br>[`apps/web/src/lib/server/`](apps/web/src/lib/server/): `actor-search.*`, `geocode.*`<br>[`apps/web/src/lib/server/services/`](apps/web/src/lib/server/services/): `listings.*`, `dj-listings.*`, `follows.*`, `supports.*`, `city-points.*`<br>[`apps/web/src/lib/taxonomy/`](apps/web/src/lib/taxonomy/)<br>[`apps/web/src/lib/server/happyview/`](apps/web/src/lib/server/happyview/): `directory.*`<br>[`apps/web/src/lib/components/`](apps/web/src/lib/components/): `GenreInput.svelte`, `NearInput.svelte`, `PlacePicker.svelte`, `ScoreBar.svelte`<br>[`apps/web/happyview/`](apps/web/happyview/)<br>[`lexicons/computer/localnetwork/directory/`](lexicons/computer/localnetwork/directory/) | [Signed-out visitor](#signed-out-visitor), [Signed-in person](#signed-in-person), [Promoter](#promoter), [Artist](#artist), [Downstream developer](#downstream-developer), [Contributor from another scene](#contributor-from-another-scene) |
| web-epk | web: epk | Press kits: a performer's pitch to promoters, with a public part anyone can read and a private part only granted viewers see. Covers editing them through drafts in backstage, asking to see one, and the rules and grants that decide who gets in. For DJs, act members and managers who keep them, and promoters and granted viewers who read them ([press kits](apps/web/docs/features/djs/press-kits.md), [ADR 0002](docs/adr/0002-shared-press-kits-in-root-owned-spaces.md)). | [`apps/web/src/lib/`](apps/web/src/lib/): `epk.*`, `epk-schema.*`<br>[`apps/web/src/lib/components/epk/`](apps/web/src/lib/components/epk/)<br>[`apps/web/src/lib/server/`](apps/web/src/lib/server/): `epk-page.*`, `press-kit-pages.*`, `kit-owners.*`, `performer-extras.*`<br>[`apps/web/src/lib/server/forms/`](apps/web/src/lib/server/forms/): `epk.*`<br>[`apps/web/src/routes/dashboard/press-kits/`](apps/web/src/routes/dashboard/press-kits/)<br>[`apps/web/src/routes/dashboard/access/`](apps/web/src/routes/dashboard/access/)<br>[`apps/web/src/lib/server/services/`](apps/web/src/lib/server/services/): `epk.*`, `epk-*.*`<br>[`lexicons/computer/localnetwork/`](lexicons/computer/localnetwork/): `epk.json`<br>[`lexicons/computer/localnetwork/epk/`](lexicons/computer/localnetwork/epk/) | [Signed-out visitor](#signed-out-visitor), [DJ](#dj), [Granted viewer](#granted-viewer), [Manager](#manager) |
| web-events | web: events | Venues, parties, events and their guests, and the Shows near you listing. Covers RSVPs, private events that open from a link, announcing a show, and venue claims, settings, blocks and approvals, much of it behind the spacePages and peopleSpaces flags. For signed-out visitors and guests finding a night, party hosts and cohosts, and venue owners and booking managers ([shows near you](apps/web/docs/features/fans/shows.md), [ADR 0014](docs/adr/0014-venue-blocks-are-silent.md), [ADR 0015](docs/adr/0015-private-events-open-from-a-link-token.md)). | [`apps/web/src/routes/venue/`](apps/web/src/routes/venue/)<br>[`apps/web/src/routes/party/`](apps/web/src/routes/party/)<br>`apps/web/src/routes/events/`<br>[`apps/web/src/routes/dashboard/venues/`](apps/web/src/routes/dashboard/venues/)<br>`apps/web/src/routes/dashboard/parties/`<br>`apps/web/src/routes/dashboard/events/`<br>[`apps/web/src/lib/server/services/`](apps/web/src/lib/server/services/): `venue.*`, `venues.*`, `venue-place-suggestions.*`, `venue-index.*`, `venue-rules.*`, `venue-claims.*`, `party.*`, `parties.*`, `party-index.*`, `event.*`, `events.*`, `event-index.*`, `rsvps.*`, `calendar-event.*`, `unclaimed-djs.*`, `attributions.*`, `shows.*`<br>[`apps/web/src/lib/components/`](apps/web/src/lib/components/): `VenuePlaceSuggestions.*`, `venue-place-suggestions.*`, `Venue*`, `Party*`, `Event*`, `Rsvp*`<br>[`apps/web/src/lib/server/`](apps/web/src/lib/server/): `venue-blocks.*`, `events-list.*`, `party-page.*`, `event-page.*`, `osm-places.*`, `shows-place.*`, `venue-time.*`<br>[`apps/web/src/lib/server/forms/`](apps/web/src/lib/server/forms/): `party.*`, `event.*`, `show.*`, `announce.*`<br>[`lexicons/computer/localnetwork/`](lexicons/computer/localnetwork/): `venue.json`, `party.json`, `event.json`, `attribution.json`, `show.json`<br>[`lexicons/computer/localnetwork/venue/`](lexicons/computer/localnetwork/venue/)<br>[`lexicons/computer/localnetwork/space/`](lexicons/computer/localnetwork/space/): `venue.json`, `party.json`<br>[`lexicons/computer/localnetwork/directory/`](lexicons/computer/localnetwork/directory/): `getRsvpStatus.json`<br>[`apps/web/happyview/dashboard/`](apps/web/happyview/dashboard/): `community.lexicon.calendar.rsvp.ts`<br>[`apps/web/happyview/src/lib/record-scripts/`](apps/web/happyview/src/lib/record-scripts/): `calendar-rsvp.*`<br>[`apps/web/happyview/src/lexicons/computer/localnetwork/directory/`](apps/web/happyview/src/lexicons/computer/localnetwork/directory/): `getRsvpStatus.ts`<br>[`apps/web/src/routes/shows/`](apps/web/src/routes/shows/)<br>[`apps/web/src/routes/api/venues/`](apps/web/src/routes/api/venues/)<br>[`apps/web/src/routes/dj/`](apps/web/src/routes/dj/)<br>[`apps/web/src/routes/api/unclaimed-djs/`](apps/web/src/routes/api/unclaimed-djs/)<br>[`apps/web/src/routes/dashboard/claim/dj/`](apps/web/src/routes/dashboard/claim/dj/)<br>[`apps/web/src/lib/`](apps/web/src/lib/): `unclaimed-djs.*`, `shows.*`, `home-events.*`, `venues.*`, `osm.*`, `events.*`<br>[`apps/web/src/lib/server/keytrace/`](apps/web/src/lib/server/keytrace/)<br>[`apps/web/src/lib/components/form/`](apps/web/src/lib/components/form/): `LineupFields*`, `UnclaimedDjPicker*`, `lineup-fields*`<br>[`lexicons/computer/localnetwork/performer/`](lexicons/computer/localnetwork/performer/): `unclaimed.json`<br>[`apps/web/happyview/src/lexicons/computer/localnetwork/performer/`](apps/web/happyview/src/lexicons/computer/localnetwork/performer/): `unclaimed.*` | [Signed-out visitor](#signed-out-visitor), [DJ](#dj), [Guest](#guest), [Party host and cohost](#party-host-and-cohost), [Door](#door), [Venue owner and booking manager](#venue-owner-and-booking-manager), [Contributor from another scene](#contributor-from-another-scene) |
| web-mixes | web: mixes | Mixes and their tracklists: a mix report exported from locallibrary, shown on the mix's page with its waveform, tempo, key moves and every transition, and a page that previews an export without uploading it. Also recordings and the audio the site streams for them. For DJs and act members who publish mixes, and signed-out visitors who listen ([mix tracklists](apps/web/docs/features/djs/mix-tracklists.md), [set player](apps/web/docs/features/djs/set-player.md), [how tracklists are stored](apps/web/docs/data.md#mix-tracklists)). | [`apps/web/src/routes/mixes/`](apps/web/src/routes/mixes/)<br>[`apps/web/src/lib/mix/`](apps/web/src/lib/mix/)<br>[`apps/web/src/lib/components/mix/`](apps/web/src/lib/components/mix/)<br>[`apps/web/src/lib/components/`](apps/web/src/lib/components/): `MixList.svelte`<br>[`apps/web/src/lib/server/services/`](apps/web/src/lib/server/services/): `tracklists.*`, `recordings.*`, `mix-recordings.*`<br>[`apps/web/src/lib/server/`](apps/web/src/lib/server/): `audio.*`, `plyr.*`, `mix-page.*`, `mix-editor.*`<br>[`apps/web/src/lib/server/media/`](apps/web/src/lib/server/media/)<br>[`apps/web/scripts/`](apps/web/scripts/): `mix-fixture.ts` | [Signed-out visitor](#signed-out-visitor), [DJ](#dj) |
| web-notifications | web: notifications | The inbox, with a row for each booking thread that has a new inquiry, message or status change, and the same items by email or Bluesky DM (behind the inboxEmail and inboxDm flags), chosen in Account and confirmed by a link. Also unsubscribing. The other kinds of item the glossary lists are planned. For promoters, DJs, act members and managers in a booking ([inbox](apps/web/docs/features/dashboard/inbox.md), [glossary: Inbox](GLOSSARY.md#people-and-acts)). | [`apps/web/src/lib/server/notifications/`](apps/web/src/lib/server/notifications/)<br>[`apps/web/src/routes/notifications/`](apps/web/src/routes/notifications/)<br>[`apps/web/src/routes/dashboard/inbox/`](apps/web/src/routes/dashboard/inbox/)<br>[`apps/web/src/routes/dashboard/account/notifications/`](apps/web/src/routes/dashboard/account/notifications/) | [Signed-in person](#signed-in-person), [Promoter](#promoter) |
| web-performers | web: performers | The pages for people and performers: profiles, DJ pages, set pages with their player, and artist pages. Also a DJ getting listed or claimed, the dashboard forms behind them, and the DJ stats and sets locallibrary publishes. For signed-out visitors reading them, DJs and the managers who keep them, and the artists DJs' tracklists credit ([profile pages](apps/web/docs/features/dashboard/profile-pages.md), [getting listed](apps/web/docs/features/djs/projects.md), [ADR 0022](docs/adr/0022-acts-parties-and-venues-are-atmosphere-groups.md)). | [`apps/web/src/routes/projects/`](apps/web/src/routes/projects/): `*/**`<br>[`apps/web/src/routes/`](apps/web/src/routes/): `@*/**`<br>[`apps/web/src/routes/artists/`](apps/web/src/routes/artists/)<br>[`apps/web/src/routes/sets/`](apps/web/src/routes/sets/)<br>[`apps/web/src/routes/dashboard/profile/`](apps/web/src/routes/dashboard/profile/)<br>[`apps/web/src/routes/dashboard/shows/`](apps/web/src/routes/dashboard/shows/)<br>[`apps/web/src/lib/`](apps/web/src/lib/): `dj.*`, `dj-schema.*`, `performers.*`, `form-values.*`, `find-djs.*`<br>[`apps/web/src/lib/profile-tabs/`](apps/web/src/lib/profile-tabs/)<br>[`apps/web/src/lib/server/services/`](apps/web/src/lib/server/services/): `dj.*`, `sets.*`, `shows.*`, `profiles.*`, `performers.*`, `performer-*.*`<br>[`apps/web/src/lib/server/`](apps/web/src/lib/server/): `active-accounts.*`, `profile-page.*`, `profile-editor.*`, `performer-uri.*`, `locallibrary.*`, `shown-performer.*`, `avatar-page.*`<br>[`apps/web/src/routes/api/find-djs/`](apps/web/src/routes/api/find-djs/)<br>[`apps/web/src/lib/server/testing/`](apps/web/src/lib/server/testing/): `performers.*`<br>[`apps/web/src/lib/server/forms/`](apps/web/src/lib/server/forms/): `claim.*`, `sections.*`, `profile.*`<br>[`apps/web/src/lib/components/`](apps/web/src/lib/components/): `ClaimFields.svelte`, `DjSets.svelte`, `DjStats.svelte`, `LinkedSet.svelte`, `profile.svelte.test.ts`<br>[`apps/web/scripts/`](apps/web/scripts/): `move-projects.ts`, `move-projects.test.ts`<br>[`apps/web/scripts/lib/`](apps/web/scripts/lib/): `move-projects.ts`, `move-projects.test.ts`, `read-only-fetch.ts`, `read-only-fetch.test.ts`, `pds-blob.ts`, `pds-blob.test.ts`, `site-copy.ts`, `site-copy.test.ts`, `session-pairs.ts`, `session-pairs.test.ts`<br>[`apps/web/tests/integration/`](apps/web/tests/integration/): `move-projects.test.ts`<br>[`lexicons/computer/localnetwork/`](lexicons/computer/localnetwork/): `performer.json`<br>[`lexicons/computer/localnetwork/performer/`](lexicons/computer/localnetwork/performer/)<br>[`lexicons/computer/localnetwork/dj/`](lexicons/computer/localnetwork/dj/) | [Signed-out visitor](#signed-out-visitor), [DJ](#dj), [Act member](#act-member), [Manager](#manager), [Artist](#artist) |
| web-planner | web: planner | The promoter's private planner: saved DJs and planner shows with working lineups, kept in a space on the promoter's own PDS. An inquiry sent from a planner show fills in from it and stays linked to it, and nothing public points back. For promoters ([planner](apps/web/docs/features/promoters/planner.md), [glossary: Planner](GLOSSARY.md#people-and-acts)). | [`apps/web/src/routes/dashboard/planner/`](apps/web/src/routes/dashboard/planner/)<br>[`apps/web/src/lib/server/services/`](apps/web/src/lib/server/services/): `planner.*`<br>[`apps/web/src/lib/server/`](apps/web/src/lib/server/): `planner-page.*`<br>[`lexicons/computer/localnetwork/planner/`](lexicons/computer/localnetwork/planner/) | [Promoter](#promoter) |
| web-server | web: server | The server under the website: atproto clients, spaces and the syncer that copies them, HappyView and its scripts, the SQLite database and its backups, config, logging, rate limits, page metadata and the XRPC endpoints. For contributors working on the backend ([Sync](apps/web/docs/data.md#sync), [the directory](apps/web/docs/directory.md), [ADR 0009](docs/adr/0009-synced-records-queue-for-projection.md)). | [`apps/web/src/`](apps/web/src/): `hooks.client.*`, `hooks.server.*`, `app.d.*`<br>[`apps/web/src/lib/`](apps/web/src/lib/): `nsid.*`, `types.*`, `space-paths.*`<br>[`apps/web/src/lib/server/atproto/`](apps/web/src/lib/server/atproto/)<br>[`apps/web/src/lib/server/groups/`](apps/web/src/lib/server/groups/)<br>[`apps/web/src/lib/server/db/`](apps/web/src/lib/server/db/)<br>[`apps/web/src/lib/server/happyview/`](apps/web/src/lib/server/happyview/)<br>[`apps/web/src/lib/server/sync/`](apps/web/src/lib/server/sync/)<br>[`apps/web/src/lib/server/testing/`](apps/web/src/lib/server/testing/)<br>[`apps/web/src/lib/server/backup/`](apps/web/src/lib/server/backup/)<br>[`apps/web/src/lib/server/`](apps/web/src/lib/server/): `app.*`, `bootstrap.*`, `compress.*`, `config.*`, `core.*`, `edit-mode.*`, `http.*`, `langs.*`, `logger.*`, `rate-limit.*`, `env-files.*`, `crawler-head.*`, `images.*`, `keyed-lock.*`, `utf8.*`, `moved-pages.*`, `meta.*`, `meta-records.*`, `structured-data.*`, `space-viewer.*`<br>[`apps/web/src/lib/server/services/`](apps/web/src/lib/server/services/): `shared-spaces.*`, `shared-spaces-attributions.*`, `written-records.*`, `space-joins.*`, `space-members.*`, `manager-spaces.*`, `own-repo.*`, `held-records.*`, `services.*`<br>[`apps/web/src/routes/xrpc/`](apps/web/src/routes/xrpc/)<br>[`apps/web/src/routes/.well-known/`](apps/web/src/routes/.well-known/)<br>[`apps/web/src/routes/media/`](apps/web/src/routes/media/)<br>[`apps/web/src/routes/healthz/`](apps/web/src/routes/healthz/)<br>[`apps/web/happyview/`](apps/web/happyview/)<br>[`apps/web/scripts/`](apps/web/scripts/)<br>[`apps/web/`](apps/web/): `Dockerfile`, `.env.example`<br>[`lexicons/computer/localnetwork/space/`](lexicons/computer/localnetwork/space/) | [Signed-out visitor](#signed-out-visitor), [Staff](#staff), [Act member](#act-member), [Manager](#manager), [Party host and cohost](#party-host-and-cohost) |
| web-staff | web: staff | The staff console, where staff decide review requests, verify managers' Bluesky accounts, set who flags are on for, manage staff roles and private spaces, and read the audit log. Also your own review requests in Account and the Report a bug page. For staff, signed-in people who send staff a review request, and anyone reporting a bug ([moderation](apps/web/docs/features/staff/moderation.md), [audit log](apps/web/docs/features/staff/audit-log.md), [flags](apps/web/docs/features/flags/flags.md)). | [`apps/web/src/routes/admin/`](apps/web/src/routes/admin/)<br>[`apps/web/src/routes/dashboard/account/requests/`](apps/web/src/routes/dashboard/account/requests/)<br>[`apps/web/src/routes/report/`](apps/web/src/routes/report/)<br>[`apps/web/src/lib/`](apps/web/src/lib/): `audit-sentences.*`, `requests.*`, `request-standing.*`, `capabilities.*`, `bug-report.*`, `verification.*`<br>[`apps/web/src/lib/server/services/`](apps/web/src/lib/server/services/): `staff.*`, `flags.*`, `requests.*`, `diff.*`, `bug-reports.*`, `verifications.*`<br>[`apps/web/src/lib/server/forms/`](apps/web/src/lib/server/forms/): `flags.*`<br>[`apps/web/src/lib/flags/`](apps/web/src/lib/flags/)<br>[`apps/web/src/lib/server/flags/`](apps/web/src/lib/server/flags/)<br>[`flags/`](flags/)<br>[`apps/web/src/lib/server/audit/`](apps/web/src/lib/server/audit/)<br>[`apps/web/src/lib/components/`](apps/web/src/lib/components/): `DiffTable.svelte`<br>[`lexicons/computer/localnetwork/audit/`](lexicons/computer/localnetwork/audit/)<br>[`lexicons/computer/localnetwork/moderation/`](lexicons/computer/localnetwork/moderation/)<br>[`lexicons/computer/localnetwork/staff/`](lexicons/computer/localnetwork/staff/) | [Signed-in person](#signed-in-person), [Staff](#staff), [Venue owner and booking manager](#venue-owner-and-booking-manager) |
| web-tools | web: tools | The /tools pages for Local Network's other tools, locallibrary and localtoolbox: what each does, shown as hot cues on a real track, how to install it, and its guides, bundled from the repo at build time. For DJs who use the tools or are deciding whether to, and signed-out visitors browsing ([tools](apps/web/docs/features/tools/tools.md), [index.ts](apps/web/src/lib/tools/index.ts)). | [`apps/web/src/routes/tools/`](apps/web/src/routes/tools/)<br>[`apps/web/src/lib/tools/`](apps/web/src/lib/tools/)<br>[`apps/web/src/lib/server/tools/`](apps/web/src/lib/server/tools/) | [Signed-out visitor](#signed-out-visitor) |
| web-ui | web: ui | What every page shares: the design system and its tokens, the site layout and header, error pages, the home page's sections, owners' themes and the Look editor, link-preview cards, the about, for and privacy pages, and Storybook. Also any component no other web area claims. For everyone who uses the site, keyboard and screen reader users included, and contributors working on design ([Design system](apps/web/docs/design-system.md), [ADR 0012](docs/adr/0012-pages-follow-what-people-look-at-and-link-to-each-other.md)). | [`apps/web/src/lib/components/`](apps/web/src/lib/components/): `**` unclaimed<br>[`apps/web/src/lib/ui/`](apps/web/src/lib/ui/)<br>[`apps/web/src/lib/assets/`](apps/web/src/lib/assets/)<br>[`apps/web/src/lib/og/`](apps/web/src/lib/og/)<br>[`apps/web/src/lib/cover/`](apps/web/src/lib/cover/)<br>[`apps/web/src/lib/theme/`](apps/web/src/lib/theme/)<br>[`apps/web/src/lib/server/services/`](apps/web/src/lib/server/services/): `themes.*`<br>[`apps/web/src/routes/dashboard/look/`](apps/web/src/routes/dashboard/look/)<br>[`apps/web/src/lib/`](apps/web/src/lib/): `format.*`, `nav.*`, `combobox.*`, `form-*.*`, `hotkeys.*`, `page-transitions.*`, `retarget.*`, `headline.*`, `hosts.*`, `locale.*`, `test-locale.*`, `meta.*`, `bluesky-share.*`, `structured-data.*`, `home.*`, `resolved.*`, `web-url.*`<br>[`apps/web/src/lib/server/og/`](apps/web/src/lib/server/og/)<br>[`apps/web/src/lib/server/forms/`](apps/web/src/lib/server/forms/): `card-colors.*`<br>[`apps/web/src/lib/server/`](apps/web/src/lib/server/): `home.*`, `landing.*`, `social-home.*`<br>[`apps/web/src/routes/`](apps/web/src/routes/): `+layout.*`, `+error.*`, `layout.*`, `error.*`, `heads.*`, `link-matrix.*`, `listings.*`, `stored-images.*`, `social-home.*`<br>[`apps/web/src/routes/__screenshots__/error.stories.svelte/`](apps/web/src/routes/__screenshots__/error.stories.svelte/)<br>[`apps/web/src/routes/about/`](apps/web/src/routes/about/)<br>[`apps/web/src/routes/for/`](apps/web/src/routes/for/)<br>[`apps/web/src/routes/privacy/`](apps/web/src/routes/privacy/)<br>[`apps/web/src/routes/og/`](apps/web/src/routes/og/)<br>[`apps/web/src/`](apps/web/src/): `app.html`, `error.html`<br>[`apps/web/.storybook/`](apps/web/.storybook/)<br>`apps/web/static/`<br>[`packages/tokens/`](packages/tokens/)<br>[`packages/ui/`](packages/ui/) | [Signed-out visitor](#signed-out-visitor), [Signed-in person](#signed-in-person), [Keyboard and screen reader user](#keyboard-and-screen-reader-user), [Contributor from another scene](#contributor-from-another-scene), [Docs and accessibility contributor](#docs-and-accessibility-contributor) |

<!-- end of areas -->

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
| (base) | Web | built | web-directory, web-performers, web-mixes, web-events, web-epk, web-ui, web-accounts, web-server, web-tools | spacePages, socialHome, pauseRecordingStream, pauseOgCards |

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
| [Signed-in person](#signed-in-person) | locallibrary, localtoolbox, Plugins | built | web-performers, web-epk, web-bookings, web-mixes, web-events, locallibrary, localtoolbox | pauseRecordingStream, pauseRequestIndex, pauseSoundcloudTokenExchange, pauseMixcloudTokenExchange, pauseGoogleTokenExchange |

Adds the performer sections to their profile ([glossary: DJ, Section](GLOSSARY.md#people-and-acts)). Plays from rekordbox USB drives on CDJs or XDJs ([locallibrary](apps/locallibrary/README.md)) and digs for music on SoundCloud ([localtoolbox](apps/localtoolbox/docs/overview.md)). A DJ under their own name keeps a space for backstage work, under the root account and shared with their [managers](#manager). It stays there once acts become groups, since a DJ already has their own account ([ADR 0022](docs/adr/0022-acts-parties-and-venues-are-atmosphere-groups.md#what-becomes-a-group)).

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
- Press kits sent around by email ([press kits](apps/web/docs/features/djs/press-kits.md)).
- SoundCloud's own download buttons, and gate sites such as Hypeddit and Droploud ([downloads](apps/localtoolbox/docs/downloads.md)).

**Worries**

- Someone else claiming to be them or to manage them. Staff confirm every claim, and the profile lives in the DJ's own repo, so nobody else can edit it ([glossary: Review request](GLOSSARY.md#people-and-acts), [profile editor](apps/web/docs/features/dashboard/profile-editor.md)).
- Their rates and rider leaking. Booking details sit in a space of their own for each performer, with only the root account in it, so the people who answer its bookings and staff see them only through the site, and each time staff read them leaves a receipt ([ADR 0011](docs/adr/0011-booking-details-stay-out-of-the-performer-space.md), [booking-details.ts](apps/web/src/lib/server/services/booking-details.ts)). A press kit's private part can hold a rider too, which only its managers and the people they let in can read ([press kits](apps/web/docs/features/djs/press-kits.md)).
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
- Blocks: Do their booking details reach anyone but their managers, staff and people let into a press kit? Guarded by [the press kit page test](apps/web/src/routes/@[handle]/press-kits/[rkey]/page.server.test.ts), [its test for someone who only asked](apps/web/src/routes/@[handle]/press-kits/[rkey]/page.server.test.ts) and [profile.svelte.test.ts](apps/web/src/lib/components/profile.svelte.test.ts).
- Blocks: Does a b2b partner named in `playedWith` get linked or credited before they confirm? Guarded in part by [DjSets.svelte](apps/web/src/lib/components/DjSets.svelte), which prints the names as text, and [mix-list.svelte.test.ts](apps/web/src/lib/components/mix-list.svelte.test.ts). Nothing checks the partner's profile or the charts.
- Blocks: Does a drive write skip its plan, apply a plan after the drive changed, or write outside `PIONEER/`, `Contents/` and `.locallibrary/`? Guarded by [edit.rs](crates/locallibrary/tests/it/edit.rs), [props_cov_sync.rs](crates/locallibrary/tests/it/props_cov_sync.rs) and [props_paths.rs](crates/locallibrary/tests/it/props_paths.rs).
- Blocks: Does an edit made in place lose its backup, or `sync` write over an archive drive or the newer drive? Guarded by [restore.rs](crates/locallibrary/tests/it/restore.rs), [props_syncconv2_fleet.rs](crates/locallibrary/tests/it/props_syncconv2_fleet.rs) and [props_sync.rs](crates/locallibrary/tests/it/props_sync.rs).
- Note: Does localtoolbox start asking SoundCloud for anything itself, or fetch anything at runtime? Guarded by [details.test.ts](apps/localtoolbox/test/content/details.test.ts) and [build.test.ts](apps/localtoolbox/test/build.test.ts).

**Clashes with**

- [Staff](#staff), who can read booking details through the site. Each read leaves a receipt that the people who answer the performer's bookings see ([booking-details.ts](apps/web/src/lib/server/services/booking-details.ts), [ADR 0011](docs/adr/0011-booking-details-stay-out-of-the-performer-space.md)).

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
| "backup" | backup (a whole copy of rekordbox's collection), else snapshot or undo copy |
| "set prep" | prepare |
| "basket" | session queue |

From the [glossary](GLOSSARY.md#people-and-acts), the [locallibrary glossary](apps/locallibrary/GLOSSARY.md#drives-and-the-vault) and the [localtoolbox glossary](apps/localtoolbox/GLOSSARY.md#tracks).

### Promoter

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [Signed-in person](#signed-in-person) | (inherited only) | built | web-directory, web-planner, web-bookings, web-notifications | dashboardCalendar, inboxEmail, inboxDm |

Adds the promoter sections to their profile: the cities they book in, their parties and the venues they work with. Press kits can be shared with promoters as a group ([glossary: Promoter](GLOSSARY.md#people-and-acts), [press kits](apps/web/docs/features/djs/press-kits.md)). Only a promoter sends booking inquiries and keeps a planner, and anyone else gets a link to their profile instead ([booking inquiries](apps/web/docs/features/promoters/booking-inquiries.md), [planner](apps/web/docs/features/promoters/planner.md)).

**Comes to**

- Find DJs by sound, distance, fee, slot and format ([Find DJs](apps/web/docs/features/promoters/find-djs.md)).
- Describe a night and get a ranked shortlist ([show matcher](apps/web/docs/features/promoters/show-matcher.md)).
- Work out shows privately ([planner](apps/web/docs/features/promoters/planner.md)).
- Send booking inquiries, from scratch or from a planner show ([booking inquiries](apps/web/docs/features/promoters/booking-inquiries.md)).
- Follow bookings by whose turn it is ([bookings](apps/web/docs/features/promoters/bookings.md)).
- See the year's nights, behind `dashboardCalendar` ([calendar](apps/web/docs/features/promoters/calendar.md)).
- Read press kits they're let into, as a [granted viewer](#granted-viewer) ([press kits](apps/web/docs/features/djs/press-kits.md)).

**How they use it**

- They start from [/for/promoters](apps/web/docs/features/promoters/for-promoters.md).
- Inbox items can come by email or Bluesky DM if they opt in, behind `inboxEmail` and `inboxDm` ([inbox](apps/web/docs/features/dashboard/inbox.md)).

**Uses today instead**

- Email and press kit PDFs ([press kits](apps/web/docs/features/djs/press-kits.md)).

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
- Save the press kit as a PDF ([press kits](apps/web/docs/features/djs/press-kits.md)).

**How they use it**

- They ask for access. Each group is approved at once, sent for review, or not taken: people the performer booked with, people a manager follows on Bluesky, promoters, and anyone signed in ([press kits](apps/web/docs/features/djs/press-kits.md)).

**Uses today instead**

- Press kits by email ([press kits](apps/web/docs/features/djs/press-kits.md)).

**Worries**

- Nobody let in can see who else is ([press kits](apps/web/docs/features/djs/press-kits.md)).
- Someone declined can't ask again ([glossary: Press kit request](GLOSSARY.md#people-and-acts)).

**Ask of a change**

- Blocks: Can someone let into a press kit see who else was let in, or who asked? Guarded by [press-kits.test.ts's grants test](apps/web/tests/integration/press-kits.test.ts) and [its requests test](apps/web/tests/integration/press-kits.test.ts).
- Blocks: Does someone read the private part before a manager approves them, or the rules approve them at once? Guarded by [epk.test.ts](apps/web/src/lib/server/services/epk.test.ts), [its test for approving at once](apps/web/src/lib/server/services/epk.test.ts) and [the press kit page test](apps/web/src/routes/@[handle]/press-kits/[rkey]/page.server.test.ts).
- Note: Can someone declined ask again? Guarded by [epk.test.ts](apps/web/src/lib/server/services/epk.test.ts).
- Note: Does the press kit stop printing to PDF? Guarded by [app.e2e.ts](apps/web/tests/e2e/app.e2e.ts).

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
| [Signed-in person](#signed-in-person) | Plugins | built, partly planned | web-staff, web-server | pauseReconcilers, pauseBackfills, pauseGroupNotifications, pauseGroupReads |

Adds a staff role, a record keyed by their account's DID that only the root writes ([staff role lexicon](lexicons/computer/localnetwork/staff/role.json)). A moderator decides review requests, hides what shouldn't show and changes who's in a space. An admin can do all that, edit directly and decide who's staff ([glossary: Staff, Permission](GLOSSARY.md#behind-the-site)). Staff are members of the private spaces ([glossary: Private spaces](GLOSSARY.md#site-areas)).

**Comes to**

- Review creates, claims and changes ([moderation](apps/web/docs/features/staff/moderation.md)).
- List people in the directory ([listing requests](apps/web/docs/features/dashboard/listing-requests.md), [listings](apps/web/docs/features/djs/listings.md)).
- Verify managers' accounts ([verifications](apps/web/docs/features/staff/verifications.md)).
- Give venues added without one their OpenStreetMap place ([venue places](apps/web/docs/features/staff/venue-places.md)).
- Set who flags are on for. A moderator needs the `flags` or `flagGroups` permission for that, stored in their role as `permissions` ([glossary: Permission](GLOSSARY.md#behind-the-site), [flags](apps/web/docs/features/flags/flags.md)).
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

Each of these personas holds a role in a performer's, party's or venue's space and signs in with their own account. The glossary gives someone who needs a different set of capabilities a role of their own. The code still treats a role as where someone's capabilities start, and lets them be changed after it's given ([glossary: Role](GLOSSARY.md#people-and-acts), [capabilities.ts](apps/web/src/lib/capabilities.ts), [ADR 0022](docs/adr/0022-acts-parties-and-venues-are-atmosphere-groups.md#capabilities-and-roles)).

Whoever starts an act or a party gets its first role, member or host (`CREATOR_ROLE` in [capabilities.ts](apps/web/src/lib/capabilities.ts)). Adding a venue puts nobody in its space, and an owner comes in by a claim staff confirm ([spaces](apps/web/docs/features/djs/spaces.md)). Everyone else comes in by invite, invite link or join request, and someone who can manage the space's people approves them ([joining a space](apps/web/docs/features/djs/joining-a-space.md)).

### Performer space

#### Act member

| Builds on | Uses | Status | Areas | Flags |
| --- | --- | --- | --- | --- |
| [DJ](#dj) | (inherited only) | built, partly planned | web-performers, web-server, web-bookings | spacePages, peopleSpaces |

Adds the `member` role in an act's space (a duo, group or collective). Only a DJ can hold it, and anyone else is told to turn on the DJ sections first ([glossary: Member](GLOSSARY.md#people-and-acts), [joining a space](apps/web/docs/features/djs/joining-a-space.md)). The role starts with every performer capability, and members get the credit ([glossary: Act, Member](GLOSSARY.md#people-and-acts)).

**Comes to**

- Run the act's page, people, press kits, bookings and shows with the other members. The `member` role holds those capabilities, and no screen uses them for an act's space yet ([capabilities.ts](apps/web/src/lib/capabilities.ts)).

**How they use it**

- An act's page at `/@<handle>`, or `/act/<did>/<name>` without a handle, is planned ([ADR 0022](docs/adr/0022-acts-parties-and-venues-are-atmosphere-groups.md#names-and-addresses)). Acts' pages are still at `/projects/<slug>` ([flags README](flags/README.md)).

**Uses today instead**

- Not stated in the repo.

**Worries**

- Being named as the person behind an act. Members can hide ([glossary: Join request](GLOSSARY.md#people-and-acts)), and inbox items name the act, never who wrote ([booking.ts](apps/web/src/lib/server/notifications/booking.ts)). Booking messages still name their writer: either their own account writes them, or the root account writes them with `onBehalfOf` naming them ([own-repo.ts](apps/web/src/lib/server/services/own-repo.ts), [bookings.ts](apps/web/src/lib/server/services/bookings.ts)). A hidden member's messages going out as the act is planned ([ADR 0004](docs/adr/0004-hidden-members-speak-as-the-act.md)).
- A hidden member is still seen by everyone working on the act, managers included, by promoters granted its press kits, and by staff ([glossary: Act](GLOSSARY.md#people-and-acts)).
- Another act taking the same name. Names repeat, but an act's address is first come, first served: starting one at an address another act has is refused ([shared-spaces.ts](apps/web/src/lib/server/services/shared-spaces.ts)). Finding an act by its group's DID, with only its handle unique, is planned ([ADR 0022](docs/adr/0022-acts-parties-and-venues-are-atmosphere-groups.md#names-and-addresses)).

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
| [Signed-in person](#signed-in-person) | (inherited only) | built | web-performers, web-epk, web-bookings, web-server | dashboardCalendar |

Adds the `manager` role in a performer's space, either an act's or a DJ's own. A manager works for a performer without playing as it, like a manager or booking agent, and never gets the credit ([glossary: Manager](GLOSSARY.md#people-and-acts), [capabilities.ts](apps/web/src/lib/capabilities.ts)). Claims offer "I'm their manager" and "I'm their booking agent" ([claim options](apps/web/src/lib/taxonomy/options.ts)).

**Comes to**

- Use the `manager` role's capabilities: edit the performer's page and press kits, ask for a listing, answer bookings and announce shows ([capabilities.ts](apps/web/src/lib/capabilities.ts)).
- Decide press kit requests ([press kits](apps/web/docs/features/djs/press-kits.md)).

**Uses today instead**

- Email for press kits ([press kits](apps/web/docs/features/djs/press-kits.md)).

**Worries**

- Losing track of threads when managers change. The site adds and removes managers from them ([manager changes](apps/web/docs/features/djs/manager-changes.md)).
- Another manager's edits clashing with theirs. A draft publishes only what it changed ([press kits](apps/web/docs/features/djs/press-kits.md)).
- Two unconfirmed bookings for one night. The calendar flags them, behind `dashboardCalendar` ([calendar](apps/web/docs/features/promoters/calendar.md), [home.ts](apps/web/src/lib/server/home.ts)).

**Ask of a change**

- Blocks: When managers change, does a removed manager stay in a booking thread, the backstage or a press kit space, or a new one miss the live threads? Guarded by [manager-spaces.test.ts's removal test](apps/web/src/lib/server/services/manager-spaces.test.ts), [its backstage and press kit spaces test](apps/web/src/lib/server/services/manager-spaces.test.ts) and [its new manager test](apps/web/src/lib/server/services/manager-spaces.test.ts).
- Blocks: Does publishing a draft overwrite a field another manager published since, without asking? Guarded by [epk-drafts.test.ts](apps/web/src/lib/server/services/epk-drafts.test.ts) and [its test for a field published since](apps/web/src/lib/server/services/epk-drafts.test.ts).
- Blocks: Does a manager get credited, listed on the performer's page, or given `people.manage`? Guarded by [capabilities.ts](apps/web/src/lib/capabilities.ts), [capabilities.test.ts's people.manage test](apps/web/src/lib/capabilities.test.ts) and [its test for who's listed](apps/web/src/lib/capabilities.test.ts).
- Note: Can someone who isn't a manager announce a show, or announce one for a performer that isn't listed? Guarded by [shows.test.ts](apps/web/src/lib/server/services/shows.test.ts).

**Clashes with**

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
| (none) | Web | indirect | web-performers, web-directory | pauseOgCards |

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
- In localtoolbox, focus moves to the heading of the view a click opened ([a11y.test.ts](apps/localtoolbox/test/a11y.test.ts)), and the queue button on a track's cover art shows when it has keyboard focus ([On the SoundCloud page](apps/localtoolbox/docs/reference/page.md#queueing-from-the-page)).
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

- [Maintainer](#maintainer): pull requests measure four pages with Lighthouse, and the rest are measured weekly, so a regression elsewhere can land first ([Lighthouse](apps/web/docs/testing.md#lighthouse)).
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
- Any rule a built-in plugin is exempt from, so a plugin of their own can do what a built-in one does, down to replacing it ([locallibrary ADR 0011](apps/locallibrary/docs/adr/0011-third-party-plugins-follow-the-same-rules.md), [replacing a built-in plugin](apps/locallibrary/docs/plugins.md#replacing-a-built-in-plugin)).

**Clashes with**

- [Tests, fuzzing and security contributor](#tests-fuzzing-and-security-contributor), over what a plugin may touch.
- [Maintainer](#maintainer), who reviews and ships every built-in plugin in the binary ([locallibrary CONTRIBUTING](apps/locallibrary/CONTRIBUTING.md)).

**Hit hardest by**

- `plugin try`, which exits 4 on a manifest that breaks the rules, for a plugin of their own tried with `--dev-plugin` ([writing one](apps/locallibrary/docs/plugins.md#writing-one)). A built-in plugin's manifest is held by locallibrary's tests instead ([tests.rs](apps/locallibrary/src/plugins/tests.rs)).
- Tests through `FakeHost` ([loclib-plugin](crates/loclib-plugin/README.md)).
- The area label each plugin names in its `Cargo.toml` for `pnpm policy` ([Gates](.github/CONTRIBUTING.md#gates)).
- Registering it in the places [NEW_PROJECT](.github/NEW_PROJECT.md) lists.

**Planned**

- Publishing releases from their own Atmosphere account to a reviewed plugin registry ([ADR 0008](apps/locallibrary/docs/adr/0008-plugins-install-from-a-reviewed-registry.md)).

**Ask of a change**

- Blocks: Does a manifest locallibrary ships fail `manifest.schema.json` or `Manifest::validate`? Guarded by [the_manifests_locallibrary_ships_are_valid](apps/locallibrary/src/plugins/tests.rs).
- Blocks: Is a new plugin crate named other than `locallibrary-plugin-<id>`, publishable, or not a dependency of locallibrary? Guarded by [cargo.rego's name rule](tools/policy/cargo.rego), [its publish rule](tools/policy/cargo.rego) and [build.rs](apps/locallibrary/build.rs).
- Blocks: Is a built-in plugin missing from `docs/plugins.md`? Guarded by [every_shipped_plugin_is_documented](apps/locallibrary/tests/it/plugins.rs).
- Blocks: Does a plugin's `Cargo.toml` name a label `.github/labels.yml` doesn't have, or leave its code with no area label? Guarded by [labels.rego](tools/policy/labels.rego) and [its area rule](tools/policy/labels.rego).
- Blocks: Does a built-in plugin's manifest, under an id of its own, stop running as a plugin locallibrary doesn't ship, apart from one naming the token exchange? Guarded by [a_built_in_plugin_can_be_replaced_by_one_of_your_own](apps/locallibrary/src/plugins/tests.rs).
- Note: Does a change to loclib-plugin break plugins on `"protocol": "^0.3"`, where a new optional feature would keep them working? Nothing checks this yet. [cargo-semver-checks](.github/workflows/locallibrary-ci.yml) lists a break in the crate's API in the run's summary and never fails.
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
- The oldest supported Rust, 1.97 ([locallibrary CONTRIBUTING](apps/locallibrary/CONTRIBUTING.md)).

**Planned**

- The crates on crates.io. release-plz is set up, and no crate has been published yet ([Crates for other DJ tools](apps/locallibrary/README.md#crates-for-other-dj-tools), [release-plz.toml](release-plz.toml)).

**Ask of a change**

- Blocks: Does it change a published `computer.localnetwork.*` lexicon in a breaking way? Guarded by [goat breaking](.github/workflows/repo-checks.yml), which skips lexicons not published yet.
- Blocks: Does a crate stop building on Rust 1.97? Guarded by [the msrv job](.github/workflows/locallibrary-ci.yml).
- Blocks: Does a changed `Cargo.toml` give a crate a name taken on crates.io, or files `cargo package` can't pack? Guarded by [the name check](.github/workflows/locallibrary-ci.yml) and [the package step](.github/workflows/locallibrary-ci.yml).
- Blocks: Does an example in a crate's README stop compiling or passing? Guarded by [the doctests](.github/workflows/locallibrary-ci.yml).
- Note: Does it break a loclib crate's public API? Guarded by [cargo-semver-checks](.github/workflows/locallibrary-ci.yml), which is [report-only](.github/workflows/locallibrary-ci.yml): it lists each break in the run's summary and never fails.
- Note: Does a sidecar change break existing clients without moving `protocol` in `initialize`? Nothing checks this yet. [the_contract_in_docs_is_current](apps/locallibrary/src/rpc/contract/tests.rs) only makes the change show in [`docs/rpc/`](apps/locallibrary/docs/rpc/).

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

- The website's messages ([Translation](apps/web/docs/translation.md)).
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

- The pseudo-locale test, `pnpm i18n:check` and `no-raw-text` ([Translation](apps/web/docs/translation.md)).
- Fitting longer text into the 390 px screenshots ([Pull requests](.github/CONTRIBUTING.md#pull-requests)).

**Planned**

- A second language, once a translator commits to keeping it up. Only the footer and skip link come from the catalog so far ([ADR 0019](docs/adr/0019-english-stays-unprefixed-and-records-carry-their-language.md), [Translation](apps/web/docs/translation.md)).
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
- Pages that fail axe or Lighthouse's accessibility check ([Lighthouse](apps/web/docs/testing.md#lighthouse)).

**Clashes with**

- [First-time contributor](#first-time-contributor), for whom docs and screenshots add to a small fix.
- [Gigging DJ who codes](#gigging-dj-who-codes), whose player changes also have to keep the player's docs true ([player](apps/locallibrary/docs/player.md)).

**Hit hardest by**

- The diagram checks, and the drift check that asks a pull request changing a diagram's source to say why the diagram still holds ([readmes.ts](tools/readmes/readmes.ts)).
- lychee with fragments, and typos ([Checks](.github/CONTRIBUTING.md#checks)).
- localtoolbox's README and reference pages, which are its spec and checked by its tests ([README](README.md#layout)).
- The link matrix tests ([link matrix](docs/link-matrix.md)).

**Ask of a change**

- Blocks: Does it change a diagram's `Source:` file without the diagram or a Diagrams checked row in its body? Guarded by [the diagrams job](.github/workflows/repo-checks.yml).
- Blocks: Does a relative link or its anchor break, or a word fail typos? Guarded by [lychee](.github/workflows/repo-checks.yml) and [typos](.github/workflows/repo-checks.yml).
- Blocks: Does a page fail axe or score under 1 for Lighthouse accessibility, or a localtoolbox view fail its audit? Guarded by [expectAccessible](apps/web/tests/e2e/axe.ts), [lighthouserc.cjs](apps/web/lighthouserc.cjs) and [localtoolbox's a11y test](apps/localtoolbox/test/a11y.test.ts).
- Blocks: Does it leave a README, glossary, persona or ADR saying what the code no longer does? Guarded for PERSONAS.md's matrix by [personas.test.ts](tools/personas/personas.test.ts) and for localtoolbox's README and reference pages by [docs.test.ts](apps/localtoolbox/test/docs.test.ts). Nothing checks the rest.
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
- Blocks: Does a job give the OIDC token Azure trusts to matrix legs that don't sign in, or hold it while it builds? Guarded by [oidc.rego](tools/policy/oidc.rego).
- Blocks: Does a job's name name a runner its `runs-on` doesn't pick? Guarded by [runners.rego](tools/policy/runners.rego).
- Blocks: Does a workflow check out without git's low-speed limit, so a stalled fetch hangs until the job's time limit? Guarded by [fetch.rego](tools/policy/fetch.rego).
- Blocks: Is a release flag past its `removeBy`? Guarded by [has no flag past its removeBy](apps/web/src/lib/server/flags/catalog.test.ts).
- Note: Does it put a slow or heavy suite on every pull request instead of in a weekly `*-scheduled.yml`? Nothing checks this yet.

**Leaves alone**

- What the contributor personas above already ask, unless one of them got it wrong.
- Who a flag is on for, which staff set at `/admin/flags`.
