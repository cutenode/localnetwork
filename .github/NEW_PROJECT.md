# Adding an app or plugin

How to add a tool, a locallibrary plugin or a shared library: what to create, where it goes, where to register it, and which checks pick it up. [The stack](#the-stack), after the steps, is the reference for what the repository runs on.

| You're adding             | It lives in                                    | Follow                                                                                                |
| ------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| A tool in TypeScript      | `apps/<tool>/`, named `local<thing>`           | [A new TypeScript app](#a-new-typescript-app), then [Steps every app shares](#steps-every-app-shares) |
| A tool in Rust            | `apps/<tool>/`, named `local<thing>`           | [A new Rust app](#a-new-rust-app), then [Steps every app shares](#steps-every-app-shares)             |
| A locallibrary plugin     | `plugins/<id>/`, a crate                       | [A locallibrary plugin](#a-locallibrary-plugin)                                                       |
| An account plugin         | `plugins/accounts/<id>/`, a manifest alone     | [An account plugin](#an-account-plugin)                                                               |
| A library the tools share | `crates/loclib-<thing>/` or `packages/<name>/` | [Shared libraries](#shared-libraries)                                                                 |

## Before you start

1. Open an issue, or comment on one, that says what you're adding ([Issues and planning](CONTRIBUTING.md#issues-and-planning)).
2. Set the repository up and read how its checks run in [CONTRIBUTING.md](CONTRIBUTING.md): [Setup](CONTRIBUTING.md#setup), [Checks](CONTRIBUTING.md#checks) and [What CI runs](CONTRIBUTING.md#what-ci-runs).
3. Follow the steps for your kind of project, and run `pnpm policy` as you go. Most steps are checked, so a missed one fails with a message that says what to add ([What checks a new project](#what-checks-a-new-project)).
4. In the pull request, fill in the "New app or plugin" section of the [template](pull_request_template.md), which asks you to confirm you did every step here.

## A new TypeScript app

1. Create `apps/<tool>/` with a `package.json`, which makes it part of the pnpm workspace. Add dependencies with `pnpm add --filter <name>`.
2. Give its `package.json`:
   - `"type": "module"` and `"private": true`;
   - the root's `engines.node`;
   - `oxlint` at the root's exact version;
   - the scripts the root's `pnpm -r` scripts and CI call: `dev`, `build`, `check`, `lint` (`oxlint --type-aware`), `format` and `format:check` (`oxfmt`), `test`, `test:coverage` and `verify`.

   `verify` runs what CI's verify job runs with Node alone: `pnpm format:check`, `pnpm lint`, `pnpm check` and its tests, joined with `&&`. (The website's CI job also checks its Lua and builds Storybook.)

3. Add its config:
   - an `.oxlintrc.json` that extends `../../.oxlintrc.json`;
   - a strict `tsconfig.json`;
   - a `.gitignore` for its build output, and that output in `.oxfmtrc.json`'s ignores if it isn't there already;
   - coverage thresholds just under its current numbers.

   If `pnpm knip` at the root reports files it can't trace, add the app under `workspaces` in `knip.jsonc` with its entry files, ending the ones that ship in `!`.

4. Add its git hooks to `lefthook.yml`:
   - under `pre-commit`, `format <tool>` and `lint <tool>` jobs in the `group`, before the conflict markers and whitespace job, with `root: apps/<tool>/`;
   - under `pre-push`, `typecheck <tool>` and `tests <tool>` jobs that `cd apps/<tool>/`, with its paths from `ci.yml` as their `glob`.
5. Add `.github/workflows/<tool>-ci.yml`, copied from `localtoolbox-ci.yml`, and `<tool>-scheduled.yml` for anything too slow for every pull request ([CI](#ci) has the rules for both).
6. Wire it into `ci.yml`:
   - its paths in the `changes` job's filter, with an output for them;
   - a job that calls `<tool>-ci.yml` when the output is true;
   - that job in `passed`'s `needs` (the gate reads the output of the same name, with `_` for `-`, to fail a skipped call that had work);
   - its folder and filter in `readers` in `tools/policy/reads.rego`, so the policy checks that the filter has what its code reads from other folders, and the docs and assets it reads from its own.
7. If its CI has a coverage report job that comments on the pull request, name it in `reports` in `tools/policy/workflows.rego`.
8. If it runs as a service:
   - give it a `Dockerfile` that builds from the repository root, and re-include its files in `.dockerignore`, which allows only what the website needs;
   - have CI build and smoke-test the image, as `web-ci.yml`'s `docker` job does;
   - add its service to `.railway/railway.ts`, building its Dockerfile from the `production` branch, and run `railway config apply` ([.railway/README.md](../.railway/README.md));
   - add its folder to the `docker` entry in `.github/dependabot.yml`, which no check sees.

Then do the [steps every app shares](#steps-every-app-shares).

## A new Rust app

1. Create `apps/<tool>/` and add it to `members` in the root `Cargo.toml`.
2. In its `Cargo.toml`:
   - inherit `edition`, `rust-version`, `license` and `repository` from the workspace;
   - give it a `version` of its own, since the workspace's moves with locallibrary's releases;
   - add `[lints] workspace = true`;
   - take shared dependencies from `[workspace.dependencies]` (`cargo add --package <name>`);
   - set `publish = false` unless it's meant for crates.io. clippy's `cargo_common_metadata` wants full metadata on anything publishable, and dist, which releases on `locallibrary` tags, leaves unpublished packages out.
3. Put unit tests in each module's own `tests.rs` (`#[cfg(test)] mod tests;`), so coverage leaves them out, and integration tests in one binary, `tests/it/`.
4. Add `apps/<tool>/**` to the `locallibrary` filter in `ci.yml`. `locallibrary-ci.yml` already checks the whole workspace, but only when that filter's paths change. It runs fmt, clippy with `-D warnings`, the tests on Linux (and on macOS and Windows in the merge queue), `cargo coverage` and its thresholds, the MSRV build on 1.97, the docs and `cargo deny`. The new app's code counts toward the shared coverage thresholds and has to build on the MSRV.
5. Put anything only the app needs in a `<tool>-ci.yml` that `ci.yml` calls, as for a TypeScript app.
6. Check its tests are quick enough for mutation testing. `locallibrary-scheduled.yml` runs cargo-mutants weekly over every workspace package but locallibrary's library and CLI, so the app is in it. If its tests are too slow to run once per mutant, leave it out there as those two are.

When it gets a release of its own, set `[package.metadata.dist] dist = true`, as `apps/locallibrary/Cargo.toml` does. A crate for crates.io keeps a `version` of its own, which release-plz moves, and its first version goes out with `node tools/crates-io/cli.ts setup` ([Releasing crates](../apps/locallibrary/CONTRIBUTING.md#releasing-crates)).

Then do the [steps every app shares](#steps-every-app-shares).

## Steps every app shares

1. Write a `README.md` that says what it is, how to install it and how to work on it, plus any guides in `docs/*.md`. They become its pages on the website.
2. Add its page: `apps/web/src/lib/tools/<tool>.ts`, copied from `localtoolbox.ts` and listed in `index.ts` beside it, and its name in `apps/web/docs/features/tools/tools.md` ([the website's tool pages](#lexicons-tokens-and-the-websites-tool-pages)).
3. Add its listing to atstore, which makes the captures its page shows and its AT Store pictures: one file in `packages/atstore/src/listings/`, listed in its `index.ts` ([atstore](../packages/atstore/README.md)).
4. If it writes records, put its lexicons under `lexicons/computer/localnetwork/<tool>/`.
5. If it signs people in with their Atmosphere account, as locallibrary does, add:
   - a permission-set lexicon, `<tool>Publishing.json`;
   - `hosts` and `clientMetadata` in its tool entry;
   - DNS for its own host ([Tools' pages and hosts](../apps/web/README.md#tools-pages-and-hosts)).
6. Label it:
   - a label for it in `.github/labels.yml`, and a file for that label in `.github/labeler/` with its paths, which starts with an `# Area:` comment that says what it covers;
   - the same for each of its areas, as `"<tool>: <area>"` labels;
   - its name in the `web: tools` label's description, which names every tool.
7. Add `.github/ISSUE_TEMPLATE/<tool>-bug.yml` (labels `["bug", "<tool>"]`, `type: Bug`), and the tool to the description and the "Which tool?" dropdown of `feature_request.yml`.
8. Add a line to `.github/CODEOWNERS` if someone other than the default owner reviews it.
9. Name it in the docs that list the tools:
   - its row in the root `README.md`'s table, and its folder in the layout;
   - its docs and its label in `.github/CONTRIBUTING.md`;
   - its supported version in `.github/SECURITY.md`, and where to find the version it's on.
10. Add its setup, `tools/setup/apps/<tool>.json`: the tools it needs, the steps from a fresh clone to running it, and what to run next (`tools/setup/setup.schema.json`). Add a `bootstrap:<tool>` script to the root `package.json` that runs `node tools/setup/cli.ts <tool>`. `pnpm bootstrap` picks the file up on its own.

## A locallibrary plugin

[Plugins](../apps/locallibrary/docs/plugins.md) has what plugins do, and [loclib-plugin](../crates/loclib-plugin/README.md) has the protocol, the manifest's fields and the SDK. `crates/loclib-plugin/examples/echo/` is a complete plugin.

1. Create `plugins/<id>/` with a `Cargo.toml` named `locallibrary-plugin-<id>`, `publish = false`, the workspace's package fields, `[lints] workspace = true`, and `loclib-plugin.workspace = true`.
2. Write its manifest, `plugins/<id>/locallibrary-plugin.json`: `id`, `name`, `version`, `"protocol": "^0.3"`, `capabilities` (only what it needs, each with its `reason`) and what it `contributes`. Start it with `"$schema": "../../crates/loclib-plugin/manifest.schema.json"` so an editor checks it against the schema.
3. In `src/lib.rs`, export `pub const MANIFEST: &str = include_str!("../locallibrary-plugin.json");` and `pub fn serve(input, output)`, which calls `loclib_plugin::serve` with `MANIFEST` and its `Hooks`.
4. Test it in `src/tests.rs` against loclib-plugin's `FakeHost` ([Testing a plugin](../crates/loclib-plugin/README.md#testing-a-plugin)), as `plugins/interop/src/tests.rs` does: `cargo add --dev -p locallibrary-plugin-<id> loclib-plugin --features test-util`. Include a test that the manifest passes `validate()`. `FakeHost::start` checks that `describe` returns it.
5. Check it with `pnpm verify:rust --package locallibrary-plugin-<id>`. That runs its format, clippy and tests alone, with `cargo shear` and `pnpm policy`, without building the CLI or the player, and lists what the full `pnpm verify:rust` adds.
6. Make it a dependency of locallibrary: from the repository's root, `cargo add -p locallibrary --path plugins/<id>`. `apps/locallibrary/build.rs` links in every folder in `plugins/` but `accounts/`, in alphabetical order (as `plugin list` shows them), and fails the build while one isn't a dependency.
7. List it in `apps/locallibrary/docs/plugins.md` and in the layout in `apps/locallibrary/docs/how-it-works.md`, and add a changelog line in `apps/locallibrary/changes/`.
8. If it fits an existing area label, name it in its `Cargo.toml`: `labels = ["locallibrary: publishing"]` under `[package.metadata.localnetwork]`. The `locallibrary` and `locallibrary: plugins` labels already cover `plugins/**`.

Some changes reach past the plugin's own folder:

- A new capability is a change to loclib-plugin, and also needs a case in `means()` in `apps/locallibrary/src/plugins.rs`, which says it in plain words.
- A plugin that changes what an analyzer computes bumps that analyzer's `version`, since stored values are keyed by it.

### An account plugin

An [account plugin](../apps/locallibrary/docs/plugins.md#account-plugins) is a manifest and nothing else: locallibrary signs in from it and never runs it.

1. Create `plugins/accounts/<id>/locallibrary-plugin.json` with `id` (ending in `-account`), `name`, `version`, `protocol`, `"$schema": "../../../crates/loclib-plugin/manifest.schema.json"` and one entry in `contributes.account_types` (the fields are in [loclib-plugin](../crates/loclib-plugin/README.md)). It has no crate and no `Cargo.toml`: `apps/locallibrary/build.rs` includes every folder there, and the workspace leaves them out.
2. Give each scope the requests it covers, taken from the code of the plugins that will use it, and test from those plugins that their requests are covered, as `plugins/youtube/src/tests.rs` does.
3. A token exchange is Local Network's (`apps/web/src/lib/server/token-exchange/services.json`), so its service has to be there.
4. List it in `apps/locallibrary/docs/plugins.md` and `apps/locallibrary/docs/how-it-works.md`, and add a changelog line in `apps/locallibrary/changes/`.

## Shared libraries

A Rust library other DJ tools can use is a `loclib-<thing>` crate in `crates/`. It never depends on `locallibrary`. It has:

- an entry in `[workspace.dependencies]` with `version = "0.1.0"` and its path;
- `[lints] workspace = true`, and its area labels under `[package.metadata.localnetwork]` (`labels = ["locallibrary: core"]`);
- a `README.md` that is its crate docs (`readme = "README.md"`, and `#![doc = include_str!("../README.md")]` in its `lib.rs`, so its examples are doctests);
- docs on every public item: `#![warn(missing_docs)]` in its `lib.rs`, with no crate-wide `allow` or `expect` of it;
- docs.rs's settings: `[package.metadata.docs.rs]` with `all-features = true` and `rustdoc-args = ["--cfg", "docsrs"]`, and `#![cfg_attr(docsrs, feature(doc_cfg))]`. `pnpm policy` checks these on every crate that isn't `publish = false`;
- a `LICENSE`;
- a line in the layout in `apps/locallibrary/docs/how-it-works.md`, and one in [Crates for other DJ tools](../apps/locallibrary/README.md#crates-for-other-dj-tools).

Shared TypeScript code goes in `packages/`. `packages/tokens` is plain JSON and CSS that apps import by relative path, so it isn't a workspace package. A package with code of its own has a `package.json`, which makes it part of the workspace like an app, and `pnpm policy` holds it to the same git hooks and to a `ci.yml` filter (`packages/atstore` has its own; `packages/ui`, whose tests are the website's, is in the website's).

## What checks a new project

| Check                                                                         | Fails when                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm policy`, in the Repo checks workflow                                    | a config file breaks one of the rules below                                                                                                                                                                  |
| The website's tests (`apps/web/src/lib/tools/docs.test.ts`)                   | a folder in `apps/` other than `web` has no tool page, or isn't named in the root README, CONTRIBUTING, SECURITY, the Tools feature file (`apps/web/docs/features/tools/tools.md`) or the `web: tools` label |
| locallibrary's build (`apps/locallibrary/build.rs`)                           | a folder in `plugins/` isn't one of its dependencies, or a folder in `plugins/accounts/` has no manifest                                                                                                     |
| locallibrary's tests (`apps/locallibrary/tests/it/plugins.rs`)                | a plugin doesn't ship, or isn't in its docs                                                                                                                                                                  |
| clippy's `cargo_common_metadata`                                              | a crate that isn't `publish = false` lacks full metadata                                                                                                                                                     |
| The release plan, in `pnpm verify:rust` and `locallibrary-ci.yml`'s lint job  | dist would release anything but locallibrary                                                                                                                                                                 |
| `pnpm lexicons:goat lint --lint-level warn` and `pnpm lexicons:goat breaking` | [goat](https://github.com/bluesky-social/goat) warns about a lexicon, or one breaks its published version ([lexicons](../lexicons/README.md))                                                                |
| The tools' tests (`pnpm test:tools`)                                          | a label's file in `.github/labeler/` has no `# Area:` comment                                                                                                                                                |

No check sees `CODEOWNERS`, the changelog, what the READMEs say, or settings outside the repository (Railway's, DNS, secrets).

`pnpm policy` (`tools/policy/cli.ts`) runs the Rego policies in `tools/policy/` over the config files with [conftest](https://www.conftest.dev). It needs Docker, `cargo`, and Node with the root's dev dependencies, and the policies' own tests have to cover every line. What it holds a project to:

- TypeScript apps: each one's scripts, `package.json` fields and git hooks.
- Path filters:
  - a filter of the project's own (not a catch-all like `repo_checks`) runs when each app, package, crate or plugin changes;
  - each project's filter has every file its code reads from outside its folder, and every file but code it reads from inside it (a doc a test checks), which `tools/reads/reads.ts` finds: `include_str!`, paths from `CARGO_MANIFEST_DIR`, relative paths in TypeScript, and tsconfig includes;
  - each `codeql_*` filter has the files its language's extractor reads beside the code: `rust-toolchain.toml` and `.cargo/config.toml` for Rust, every `package.json` and `tsconfig*.json` for JavaScript;
  - a filter on added or deleted files takes renamed ones too.
- Workflows on pull requests:
  - each has the `changes`, work and `passed` jobs, and no `paths` in its trigger (`pr-issue.yml` reads no files, so it has no `changes` job);
  - the workflows it calls have no concurrency group and no push or pull request trigger, and their report jobs can't fail the call;
  - no other job or step has `continue-on-error` unless `report_only` in `tools/policy/workflows.rego` names the issue that makes it required.
- Every workflow and action:
  - a workflow runs its steps in bash (`defaults.run.shell`) and a composite action's step names its shell, so a failure piped into another command fails the step;
  - a job checks the repository out before a step that runs a local action or `node` on one of its files;
  - a workflow that checks out sets git's low-speed limit in its `env`, so a stalled fetch fails and actions/checkout fetches again.
- The ruleset: `.github/rulesets/protect-main.json` requires every `passed` check, each pinned to GitHub Actions.
- Labels: the labels, labeler and issue forms know every app, every label a crate or plugin names exists, every file gets a label, and every code file an area.
- Rust: packages share the workspace's settings, and the dev profile keeps its entries for the crates in `Cargo.lock`.
- Lexicons: they're filed by NSID, every string has a format, a `maxLength` or a `maxGraphemes`, and every definition has only the keys its type has.
- Dependabot updates every lockfile.
- Railway: an app with a Dockerfile has a service in `.railway/railway.ts`, which has to type-check against the railway SDK.

## The stack

### Languages and toolchains

| What         | Version and where it's set                                                                                                               |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js      | 24, from `.node-version`; [fnm](https://github.com/Schniz/fnm) picks it up. `engines.node` is `^24.12.0` and pnpm is engine-strict       |
| pnpm         | `packageManager` in the root `package.json` (12.30.1); one lockfile for every TypeScript app                                             |
| TypeScript   | strict, in each app's `tsconfig.json`                                                                                                    |
| UI           | Svelte 5 with Vite and Tailwind; SvelteKit with `adapter-node` for the website, a Manifest V3 build for the extension                    |
| Rust         | Pinned in `rust-toolchain.toml` with clippy and rustfmt; the oldest supported (MSRV) is `rust-version` in the root `Cargo.toml`, 1.97    |
| Rust edition | 2024, inherited from `[workspace.package]`                                                                                               |

The repository root is two workspaces at once:

- the pnpm workspace (`pnpm-workspace.yaml`): each folder in `apps/` and `packages/` with a `package.json`;
- the Cargo workspace (`members` in `Cargo.toml`): every crate in `crates/` and `plugins/` but `plugins/accounts/`, plus the Rust apps and vendored crates it lists.

`fuzz/` is a Cargo workspace of its own.

### Developing

The commands are in the root [README](../README.md#working-on-it), and the tools each check needs are in CONTRIBUTING's [Setup](CONTRIBUTING.md#setup). For a new project:

- `pnpm dev` runs every app's `dev` script at once. The website's starts a local network in Docker ([Run it locally](../apps/web/README.md#run-it-locally)), and the extension's is a watch build into `apps/localtoolbox/dist/`.
- `pnpm verify` runs every app's `verify` script, along with the root's own checks.
- With fnm's shell hook, `--version-file-strategy=recursive` finds the root's `.node-version` from every folder. Without it, fnm reads only the current folder, where an app's `engines.node` stands in.

A new CI step has to be runnable from a laptop, or be listed as one that isn't. `pnpm policy` checks both:

- A step added to `locallibrary-ci.yml`'s lint job or to `repo-checks.yml` goes in a verify script's steps in `tools/verify/steps.json` too, or in `ci_only_steps` in `tools/policy/apps.rego` with why.
- A step added to any workflow a pull request runs needs its command in CONTRIBUTING's [Checks](CONTRIBUTING.md#checks), or a verify script named there that runs it, or a place in `unlisted` in `tools/policy/contributing.rego` with why.

### Git hooks

`lefthook.yml` holds the hooks, and CONTRIBUTING says what they do for you ([Setup](CONTRIBUTING.md#setup), [Git hooks](CONTRIBUTING.md#git-hooks)). How they're built:

- Before a commit, a group of jobs formats and lints the staged files. Then one job checks every staged file for conflict markers and whitespace errors (`git diff HEAD --check`). It runs after the formatters, so what they fix doesn't fail the commit.
- Before a push, each TypeScript app and package has jobs that type-check and test it when the push changes its files. atstore's tests run in CI only.
- Each TypeScript app and package, and the lexicons, have jobs of their own. Rust has a rustfmt job before a commit and clippy for Windows before a push, and the ast-grep job scans staged Rust, TypeScript and Svelte files.
- Each hook installs dependencies once before its jobs, and runs them under the Node in `.node-version` when fnm is installed (`tools/lefthook-rc.sh`).
- The hooks run the committing worktree's own lefthook through `pnpm exec`, since every worktree shares one `.git/hooks`.

### Lint, format and logging

- TypeScript lint: [oxlint](https://oxc.rs) with type-aware rules, configured in the root `.oxlintrc.json`, which each app's own `.oxlintrc.json` extends. It loads the vendored anti-slop plugin (`tools/oxlint/`, see its `UPSTREAM.md`; `pnpm test:tools` runs its rules' tests) and `@stylistic/eslint-plugin`'s `padding-line-between-statements` for blank lines. `oxlint` and `@oxlint/plugins` are pinned to the same version, so upgrade them together.
- TypeScript format: [oxfmt](https://oxc.rs) with the root `.oxfmtrc.json` (tabs, single quotes, 120 columns).
- Rust: `cargo fmt` with `rustfmt.toml`, and `cargo clippy -- -D warnings`. `clippy.toml` bans `BTreeMap` (use `indexmap::IndexMap`), and the workspace uses `rustc-hash` for hash maps. Each member has `[lints] workspace = true`, so the lints in the root `Cargo.toml` apply to it.
- Unused code: `knip` finds unused files, exports and dependencies in every JavaScript and TypeScript project (the pnpm workspace, the root's `tools/` and `apps/locallibrary/bombadil/`), from the root `knip.jsonc`. `pnpm knip` runs it twice: over everything, then in production mode (`knip --production`) over only the code that ships. There, an export only tests use counts as unused unless it's tagged `@internal`.
- Logging: the website logs with [evlog](https://www.evlog.dev) (`apps/web/src/lib/server/logger.ts`), pretty in dev and JSON lines in production, with secrets redacted. locallibrary has no logging crate: what it tells people goes through `output::diag`, and plugins' stderr is relayed as `id: line`.

### Testing

| Project      | Tests                                                                                                                                                                    | Coverage and other bars                                                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| website      | Vitest projects in `apps/web/vite.config.ts` (server, client in browser mode, integration, build, Storybook); Playwright e2e; Jazzer.js fuzz targets in `apps/web/fuzz/` | Vitest thresholds in `vite.config.ts`; Lighthouse budgets in `lighthouserc.cjs`, and every page in `lighthouse/pages.json` weekly against its history; Storybook stories fail on a11y violations |
| localtoolbox | Vitest with jsdom; its README is its spec, checked by `test/docs.test.ts`                                                                                                | per-file thresholds in `vitest.config.ts`; Stryker mutation score of at least 95 (`stryker.config.mjs`)                                                                                          |
| Rust         | cargo-nextest (`.config/nextest.toml`); unit tests in each module's `tests.rs`; Hegel property tests; fuzz targets in `fuzz/`                                            | `cargo coverage` (`.cargo/config.toml`) fails under its thresholds; `cargo hegel-coverage` holds the Hegel tests (`prop_*`) alone to them                                                        |

[Gates](CONTRIBUTING.md#gates) has the coverage a pull request has to keep, and [Slow suites](CONTRIBUTING.md#slow-suites) has the weekly ones.

### Generated files

Some files are written in full by a test, and an environment variable makes the test write them again: `LOCALLIBRARY_BLESS=1` for the Rust ones (locallibrary's RPC schema, loclib-equipment's JSON, `crates/loclib-model/src/tokens.rs` from `packages/tokens/colors.json`), `TOKENS_BLESS=1` for `packages/tokens/data-colors.css` from the same file, and `SCHEMA_BLESS=1` for the JSON schemas the website's tests write (`flags/flag.schema.json` and the token exchange's).

A new generated file gets both of these:

- `<file> merge=regen regen=<name>` in a `.gitattributes` in its own folder;
- `tools/regen/<name>.sh`, the command that writes it.

`tools/regen/regen.test.ts` fails when a file with `merge=regen` has no command, or a command no file names. A file that's partly written by hand, like `apps/locallibrary/docs/player.md`, merges as usual.

With both in place (`tools/regen/regen.ts`):

- When a merge changes the file on both sides, Git keeps this branch's copy and doesn't conflict.
- The post-merge hook then runs the command and stages what it wrote. If the merge stopped on a conflict elsewhere, the post-commit hook does it once the merge is committed.
- The pre-push hook refuses until the commits it pushes have the regenerated file.
- A rebase, cherry-pick or `git stash pop` keeps the copy without running either hook, so pre-push refuses until `node tools/regen/cli.ts post-merge` has regenerated it.

### CI

Pull requests, merge queue groups and pushes to `main` run one workflow, `ci.yml`, in three parts:

1. A `changes` job runs [dorny/paths-filter](https://github.com/dorny/paths-filter) over each tool's files, with one output per tool. A tool's files include the shared ones it depends on: the lockfile, `.node-version`, the lint and format configs, and its workflow.
2. A job per tool calls its workflow, `<tool>-ci.yml`, when the tool's output is true.
3. A `passed` job named "CI passed" passes only when every call succeeded or was skipped while its output was false, and the pull request isn't a draft. Any other result fails it (`.github/actions/gate`).

What each part compares and counts:

- On a push, `changes` diffs against the last commit the workflow passed on (`.github/actions/last-passed`). A run that failed, or that a newer push cancelled, leaves its files to the next run.
- On a merge queue group, it diffs against the commit the group goes on top of.
- A draft pull request runs nothing until it's marked ready for review.
- `passed`'s `if` is `always()`, so it never ends skipped, which the ruleset counts as passing. Under `!cancelled()`, a job GitHub cancelled when it got no runner made `cancelled()` true in a run nobody cancelled, and the skipped check let merge queue groups through (LOC-1668). When a newer run on the same commit cancels a pull request's run, the gate ends cancelled, not failed, and the ruleset doesn't count that as passing either.
- A call's result covers every job in it, so a job skipped because one it needs didn't finish fails its tool's call.

A tool's workflow, `<tool>-ci.yml`:

- Copy `localtoolbox-ci.yml`, the smallest.
- It triggers only on `workflow_call`.
- It has no concurrency group. A call gets the caller's, and would cancel it.
- Jobs that only report have `continue-on-error: true`, so they never fail their call or block a merge: the coverage `report` jobs that comment on the pull request, locallibrary-ci's `semver`, and a new check while it's report-only ([Adding a check](CONTRIBUTING.md#adding-a-check)). `pnpm policy` lets off only the report and `semver` jobs that `reports` in `tools/policy/workflows.rego` names by workflow and job.

Workflow conventions, which `workflow-lint.yml` checks with [actionlint](https://github.com/rhysd/actionlint) and [zizmor](https://zizmor.sh):

- actions pinned to a commit SHA with the version in a comment;
- `permissions: contents: read` unless a job needs more, and `persist-credentials: false` on checkout;
- Node from `.node-version` with `actions/setup-node`, pnpm from `packageManager` with `pnpm/action-setup`, and `./.github/actions/pnpm-install` (`pnpm install --frozen-lockfile`, with no store cache: LOC-1849), never setup-node's `cache: pnpm`;
- a concurrency group per ref that cancels superseded runs, except in a workflow `ci.yml` calls. `ci.yml`'s own cancels the run a new push to a pull request supersedes. On `main` a run finishes, since what it saves is what pull requests restore.
- a runner label in a job's name, typed or a matrix value GitHub adds, is the runner the job runs on: the label `runs-on` names, or a value of the matrix key `runs-on` reads (`tools/policy/runners.rego`). A `runs-on` expression that can pick another runner fails the check.

#### What runs where

[What CI runs](CONTRIBUTING.md#what-ci-runs) says which jobs run on a pull request, in a merge queue group and on a push to `main`. Beyond what it covers:

- Every run shares the plan's 20 runners, 5 of them macOS. That's why locallibrary's `other-os` job, on Windows and macOS, runs once for each merge queue group and not on every pull request.
- A group never skips Windows when it changes a workflow or an action, whatever its pull request's last run passed (`tools/queue`).
- A group's Lighthouse job leaves out the timing assertions.
- `locallibrary-cache.yml` runs `other-os` on Windows nightly on `main`, which is where its cache is saved, when what it's keyed on changed or it was evicted. macOS keeps no cache.
- A push to `main` also deploys HappyView when what it sends changed.

#### Slow suites

Mutation testing, fuzzing, every browser and release builds run weekly in `<tool>-scheduled.yml` ([Slow suites](CONTRIBUTING.md#slow-suites)).

- It runs on a Monday cron plus `workflow_dispatch`, so it can run on any branch.
- It has no `passed` job.
- A `changes` job skips each suite on a scheduled run when nothing it tests changed since its last run that passed (`.github/actions/last-passed` with `events`). A manual run runs everything.

#### Checks that cover a new app already

| Check                                  | What it does                                                                                                                                                                         | For a new app                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `npm-advisories.yml`                   | `pnpm audit --prod` and `node tools/audit/cli.ts` over the lockfile, on pull requests that change it and weekly                                                                      | nothing to add                                                                           |
| `cargo deny`, in `locallibrary-ci.yml` | the Rust dependencies' advisories, licenses and sources, with `deny.toml`                                                                                                            | runs when `Cargo.lock`, a `Cargo.toml` or `deny.toml` changes, so a new manifest runs it |
| OpenSSF Scorecard, `scorecard.yml`     | osv-scanner over every lockfile weekly, skipping what `osv-scanner.toml` lists                                                                                                       | a lockfile in another directory needs its own `osv-scanner.toml`, as `fuzz/` has         |
| Dependabot, `.github/dependabot.yml`   | updates npm (`/` and Bombadil's), Cargo (`/` and `/fuzz`), Actions and the website's Docker images daily: one pull request per ecosystem for patch and minor updates, one for majors | nothing to add, unless it has a lockfile or a Dockerfile of its own                      |

#### Merging into main

The "Protect Main" ruleset, `.github/rulesets/protect-main.json`, requires three things besides a code owner's approval ([Pull requests](CONTRIBUTING.md#pull-requests)):

- "CI passed". A tool's calls skipped with nothing to do pass it, so a tool's checks never block a pull request that doesn't touch it.
- "PR issue passed", from `pr-issue.yml`. It runs on its own, so editing a description or a label doesn't run CI again. On a merge queue group it passes at once, since each pull request in it already passed.
- Code scanning: `codeql.yml`'s CodeQL analysis of the workflows, the TypeScript and the Rust, leaving out the Rust tests (`.github/codeql/codeql-config.yml`). `ci.yml` calls it with every language on every pull request, group and push, whatever changed, because the rule holds a commit until it has a result in each category `main` has.

Pull requests merge through a merge queue. It builds up to 4 pull requests at once, as many as the plan's macOS runners fit ([ADR 0026](../docs/adr/0026-ci-topology.md#decided-cases)), and merges up to 5 together.

A change to the ruleset file does nothing until an admin applies it, once its pull request merges:

```bash
gh api -X PUT "repos/cutenode/localnetwork/rulesets/$(gh api repos/cutenode/localnetwork/rulesets --jq '.[] | select(.name == "Protect Main") | .id')" --input .github/rulesets/protect-main.json
```

A pull request that renames or drops a required check is the exception. GitHub won't merge it while the old name is required, so the admin applies the file from its branch first, and open pull requests then merge `main` to report the new name.

#### Labels and issues

Labels ([Pull requests](CONTRIBUTING.md#pull-requests) says which ones a pull request gets):

- `pr-labels.yml` labels pull requests from the config `tools/labeler/labeler.ts` builds. It reads `.github/labeler/` (one file per label) and the area labels each crate and plugin names in its `Cargo.toml` (`[package.metadata.localnetwork]`, `labels = [...]`).
- Each tool has a label, and its areas are `"<tool>: <area>"` labels in a lighter shade of its color.
- A tool's catch-all area lists its folders under `unclaimed-files-in` and gets the files in them no other area of the tool claims, so a new area takes its files without editing it.
- `labels.yml` (the workflow) syncs `.github/labels.yml` to GitHub.

Issues are planned in Linear, and `pr-issue.yml` fails a pull request that links no issue ([Issues and planning](CONTRIBUTING.md#issues-and-planning)). The team's Git automation, views, issue template and pinned document are in `tools/linear/config.ts`, and `node tools/linear/cli.ts check` shows where Linear differs. These settings live only in Linear:

- Settings > Integrations > GitHub: the Linear app installed on `cutenode` with access to `cutenode/localnetwork`, and two-way Issues Sync from `cutenode/localnetwork` to Localnetwork. The issues from before the sync came in through the GitHub importer (Settings > Import/Export), which keeps them synced the same way.
- Settings > Workspace > Integrations > GitHub > Branch format: `bnb/{issueIdentifier}-{issueTitle}`, so "Copy git branch name" gives a `bnb/loc-123-…` branch.
- The Localnetwork team has Triage on.

### Production and releases

| Tool          | How it ships                                                                                                                                          | More                                                                                      |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| The website   | a Docker image on Railway, deployed from the `production` branch, which CI fast-forwards to `main` once its checks pass                               | [Deploying](../apps/web/README.md#deploying), [.railway/README.md](../.railway/README.md) |
| locallibrary  | [cargo-dist](https://axodotdev.github.io/cargo-dist/) (`dist-workspace.toml`, `locallibrary-release.yml`), when a `locallibrary-vX.Y.Z` tag is pushed | [Releasing](../apps/locallibrary/CONTRIBUTING.md#releasing)                               |
| loclib crates | release-plz (`release-plz.toml`, `loclib-release.yml`), each crate on its own version                                                                 | [Releasing crates](../apps/locallibrary/CONTRIBUTING.md#releasing-crates)                 |
| localtoolbox  | no release workflow: `pnpm zip` builds `localtoolbox.zip`, which is uploaded to the Chrome Web Store by hand                                          | [its README](../apps/localtoolbox/README.md)                                              |

The website:

- The image is built from the repository root with `apps/web/Dockerfile`. It serves on port 3000, keeps its SQLite database on a `/data` volume, and has to run as exactly one instance.
- The Railway project `localnetwork.computer` has one service, `localnetwork`. `.railway/railway.ts` holds the project: the service's build and deploy settings (the Dockerfile, the health check, one replica, and the paths whose changes redeploy it), the `/data` volume, the bucket the database's daily backups go to, and its variables, with the secrets left on Railway.
- `railway config plan` shows how Railway differs from that file, and `railway config apply` applies it ([.railway/README.md](../.railway/README.md)).
- HappyView, the AppView it reads records through, runs in its own Railway project (`localnetwork.computer HappyView`, with staging and production environments).
- CI builds the image and smoke-tests it with `pnpm test:docker` (`apps/web/tests/docker.test.ts`) but never pushes it.

locallibrary:

- A release has archives for macOS, Linux and Windows, shell and PowerShell installers, and a Homebrew formula for `cutenode/homebrew-tap`.
- It needs the signing secrets (`APPLE_*`, `AZURE_*`) and `HOMEBREW_TAP_TOKEN` in the `release` environment. A prerelease goes out without them, unsigned.
- The release notes come from `apps/locallibrary/CHANGELOG.md` ([Keep a Changelog](https://keepachangelog.com/en/1.1.0/)).
- Plugins ship inside the `locallibrary` binary.

localtoolbox: until its Chrome Web Store listing is approved, people load `dist/` unpacked. Its version lives in both `package.json` and `src/manifest.json`, which a test keeps equal.

### Lexicons, tokens and the website's tool pages

Lexicons live in `lexicons/` by NSID ([lexicons](../lexicons/README.md)):

- A new tool's own records go under `computer.localnetwork.<tool>.*`.
- Records several tools read go in a group named for what they are (`computer.localnetwork.dj.*`). A new shared group goes in the list in `tools/policy/lexicons.rego`.
- The website's records predate this and sit at the top level (`booking`, `epk`, `performer`).
- A tool's OAuth permission set is a top-level document too, like `locallibraryPublishing.json`.
- locallibrary's tests list every document in `locallibrary/` and `dj/` (`crates/locallibrary/src/atmosphere/lexicon/tests.rs`), so a new one there needs adding to them.
- `pnpm lexicons:format` formats the lexicons, and `pnpm lexicons:publish` (in `apps/web`) publishes all of them.

`pnpm lexicons:goat` runs goat's pinned version with `go run` over every file in `lexicons/computer/`, so it needs Go (the version is in [Setup](CONTRIBUTING.md#setup)).

- It turns off goat's `large-string` lint, which warns on a string over 20 KiB. The long texts people write (bios, a press kit's full bio, an event's description) keep the 10 bytes per grapheme every other string here has, so text in a script with long graphemes, or with emoji, fits whenever it fits the grapheme limit.
- goat's own check for unknown keys only reads a document's top level, so a miscased `maxlength` inside a definition fails `tools/policy/lexicons.rego`, not goat.

Tokens, in `packages/tokens/`:

- `colors.json` holds the colors that mean the same thing wherever DJ data is drawn. Use it instead of new colors for the same things.
- `theme.css` is the Local Network design system the website and localtoolbox share (tokens, type scale, shared classes). A new web UI imports it after `@import 'tailwindcss'`, along with the two `@fontsource-variable` fonts it names.

The components the website is built from, its fonts and its mode switch are `packages/ui` (`@localnetwork/ui`), on top of those tokens. A new site adds it with `pnpm add @localnetwork/ui@workspace:*`, imports `@localnetwork/ui/theme.css` after `@import 'tailwindcss'`, and its components by file, like `@localnetwork/ui/Button.svelte`.

Tool pages ([Tools' pages and hosts](../apps/web/README.md#tools-pages-and-hosts)):

- Each tool has a page at `localnetwork.computer/tools/<tool>`: one file in `apps/web/src/lib/tools/`, listed in its `index.ts`.
- The page shows the tool's `docs/*.md` and `CHANGELOG.md`, with its `README.md` as the overview. The website's Docker build copies them from `apps/<tool>/`.
- A README written for developers stays out of that file's glob, and `docs/overview.md` is the overview instead (localtoolbox's is).
- Any `## Diagrams` section stays on GitHub, which draws the Mermaid, and is left off the page.
