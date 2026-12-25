# Local Network

Tools for DJs and the people who book them, built on the AT Protocol. Each tool stands on its own; they share an Atmosphere account, a lexicon tree (`computer.localnetwork.*`), and file formats.

| Tool                              | What it is                                                                                                             | Built with                |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| [Local Network](apps/web)         | The website at localnetwork.computer: promoters find local DJs, DJs keep a profile, bookings run in member-only spaces | SvelteKit, atproto spaces |
| [locallibrary](apps/locallibrary) | A command line tool and terminal player that keeps rekordbox USB drives in sync, backed up and edited                  | Rust                      |
| [localtoolbox](apps/localtoolbox) | A Chrome extension for digging on SoundCloud: track lists, download links, artists' socials, and a queue to batch them | Svelte, Manifest V3       |

The website and locallibrary read every atproto record through Local Network's [HappyView](https://happyview.dev) AppView, never straight from an account's PDS or from Bluesky's AppView, and write to the PDS. The exceptions are the website's space sync, blobs (until HappyView serves them), identity and sign-in, and dev tooling and tests. ast-grep's [`no-direct-pds-read`](tools/ast-grep/rules/no-direct-pds-read.yml) rule lists them and fails any other read, and `clippy.toml` bans jacquard's typed requests for the same reads.

## Layout

```
apps/web/             Local Network, the website (its README covers setup and deployment)
apps/locallibrary/    locallibrary's command line tool, player and sidecar, with its docs
apps/localtoolbox/    localtoolbox, the Chrome extension (its README is also its spec, checked by its tests)
flags/                The feature flags the website and locallibrary share, one file each (its README)
lexicons/             Every tool's lexicons (computer.localnetwork.*), and the pins for the others' they use (its README)
crates/               Rust libraries: locallibrary's core and the loclib-* crates other DJ tools can use
plugins/              locallibrary's own plugins, each a crate on its plugin SDK, and in accounts/ its account plugins, a manifest each
packages/tokens/      The shared design system: colors for DJ data, and the theme the website and extension use
packages/ui/          The components, fonts and mode switch every site is built from, on those tokens (its README)
packages/atstore/     Makes each tool's AT Store listing pictures and the website's tool captures (pnpm atstore)
vendor/               Vendored Rust crates
tools/oxlint/         The vendored anti-slop Oxlint plugin, for every TypeScript app, and its tests (pnpm test:tools)
```

The repo root is both the pnpm workspace and the Cargo workspace, so commands run from here.

`packages/tokens/colors.json` holds the colors that mean the same thing wherever DJ data is drawn: waveform bands, phrase kinds, cue defaults, track colors, good, warning and critical, and the playhead. `packages/tokens/theme.css` is the Local Network design system (surfaces, type, the shared classes) that the website and localtoolbox both import, and `data-colors.css` beside it is generated from `colors.json`. The website also imports `colors.json`, and `crates/loclib-model/src/tokens.rs` is generated from it for the player and the HTML report (`LOCALLIBRARY_BLESS=1 cargo test -p loclib-model --test tokens` regenerates it).

## Working on it

The TypeScript apps need the Node.js version in `.node-version` (24) and [pnpm](https://pnpm.io/installation). [fnm](https://github.com/Schniz/fnm) picks up `.node-version` for you: run `fnm install`, then `fnm use`, or set up its shell hook (`eval "$(fnm env --use-on-cd --version-file-strategy=recursive)"`) to switch on `cd`, which finds the root's `.node-version` from any folder in the repo. The website's local network needs Docker (or OrbStack) running.

From a fresh clone, `pnpm bootstrap` gets every app running: the website ready for `pnpm dev`, the `locallibrary` command installed, and localtoolbox built. It checks for what each needs first (hpy, Docker, rustup) and stops at the first step that fails. `pnpm bootstrap:web`, `bootstrap:locallibrary` or `bootstrap:localtoolbox` does one app.

```bash
pnpm install                 # every TypeScript app's dependencies and the git hooks
pnpm dev                     # the website on a local network with demo accounts (http://127.0.0.1:5173), and the extension's watch build
pnpm verify                  # each app's format, lint, type check, unit tests and build, the root's format, lint and type checks (pnpm *:tools, but not test:tools), knip, and the lexicons' format
pnpm verify:rust             # what Rust CI checks: fmt, cargo-shear, clippy (for Windows too, when set up), the sidecar's commands, the doctests, docs, dist's plan and nextest
pnpm verify:repo             # the repo's own checks: the policies, ast-grep, the tools' tests, Bombadil's types, ShellCheck, typos, taplo, goat and lychee
pnpm verify:changed          # only the verify scripts the branch's changes call for, picked by ci.yml's filters
pnpm atstore                 # each tool's AT Store icon, hero and screenshots, and the website's tool captures (packages/atstore)
pnpm exec ast-grep scan      # the repo's ast-grep rules (sgconfig.yml), over the Rust and TypeScript code

cargo build                  # locallibrary
cargo nextest run --workspace --locked
```

A `NODE_MODULE_VERSION` error means better-sqlite3 was built for another Node.js: run `fnm use` at the repo root, then `pnpm rebuild better-sqlite3`.

The TypeScript apps share one lint config (`.oxlintrc.json`, which each app's own extends, and whose warnings fail lint like its errors) and one format config (`.oxfmtrc.json`). CI runs each tool's checks only when its files (or the shared ones) change, and puts each tool's coverage and, for the website and the extension, its size against `main` in the run's summary, with the sizes and coverage also on the pull request's Artifacts tab. The slow suites (mutation testing, fuzzing, the website in every browser, Lighthouse on every page of the website against its history, the CLI's timings, a release build) run weekly, in the `*-scheduled.yml` workflows; a weekly run that fails, or finds a drop in fuzz coverage, opens an issue, which the next one that does neither closes.

## Contributing

Read [.github/CONTRIBUTING.md](.github/CONTRIBUTING.md) before opening a pull request. [PERSONAS.md](PERSONAS.md) describes the people each tool is for, in the glossary's words.

## Adding a tool or plugin

[Adding an app or plugin](.github/NEW_PROJECT.md) covers the whole stack (development, tests, CI, production and releases) and every place a new app or locallibrary plugin is registered.

## License

MIT, see [LICENSE](LICENSE).
