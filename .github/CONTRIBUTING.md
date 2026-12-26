# Contributing

This covers the whole repository. Each tool has more in its own docs:

- locallibrary: [apps/locallibrary/CONTRIBUTING.md](../apps/locallibrary/CONTRIBUTING.md)
- Local Network, the website: [apps/web/README.md](../apps/web/README.md)
- localtoolbox: [apps/localtoolbox/README.md](../apps/localtoolbox/README.md)

Adding an app or a locallibrary plugin? Follow [NEW_PROJECT.md](NEW_PROJECT.md).

Found a security problem? See [SECURITY.md](SECURITY.md) instead of opening an issue.

Found a bug? "Report a bug" in the website's footer, localtoolbox's settings, or `locallibrary bug` fills in your version and setup for you.

## Setup

Use the Node version in `.node-version` (24) and the pnpm in `package.json`'s `packageManager` (12.30.1). [fnm](https://github.com/Schniz/fnm) picks up `.node-version` (`fnm install && fnm use`). From the repository root:

```bash
pnpm bootstrap    # every app, from the install to running (tools/setup/apps/ has each app's steps)
pnpm install      # only the TypeScript apps' dependencies, plus the lefthook git hooks
```

The git hooks format and lint what you commit. Before a push they type-check and test each TypeScript app whose files the push changes (shared files like the lockfile and `.node-version` count for every app), and run clippy for Windows when Rust or Cargo files changed and the `x86_64-pc-windows-gnu` target and MinGW are installed. That clippy fails only on a compile error or on a warning on a line the branch changes from `origin/main`. A warning elsewhere, such as one main already has, prints as a note, and CI still fails on it. atstore's tests run in CI only. After a merge, they regenerate the files a test writes in full (the RPC contract, the player's screenshots, the schemas) where both sides changed them, and stage them for you to commit; a push waits until you have. A merge that stops on a conflict regenerates them when you commit it. A rebase, cherry-pick or `git stash pop` doesn't, and the push waits until you run `node tools/regen/cli.ts post-merge` and commit what it stages.

A push that changes the website or the extension waits minutes for the pre-push hook, and git opens its SSH connection to GitHub before the hook starts, so GitHub can drop the connection as idle. The push then fails with exit 141 or "Connection closed" though every check passed. If you push over SSH, keep the connection alive in `~/.ssh/config`:

```text
Host github.com
  ServerAliveInterval 30
  ServerAliveCountMax 10
```

A push that fails after the hook passed lost its connection: push again, and don't skip the hook.

Push when the machine is quiet. The website's pre-push hook takes about 150 s on its own, and with other heavy jobs running its tests can time out.

Keep worktrees outside the checkout (`git worktree add ../localnetwork-<name> -b <branch> origin/main`). One nested inside it reads the outer checkout's `.cargo/config.toml` too, since cargo merges every parent folder's, so a branch that changes a cargo alias may not build there. Under an ignored folder (`.claude/`, say), oxfmt and ast-grep skip its files. Push a branch by its name from the checkout that has it: `git push origin <sha>:refs/heads/<branch>` gives lefthook no files to check, so it skips every pre-push job.

`rust-toolchain.toml` pins the Rust toolchain. rustup installs it the first time you run cargo in the checkout. A Rust that doesn't come from rustup (Homebrew's, say) ignores the file, and its clippy may disagree with CI's.

The rest depends on what you touch. CI pins each version below, and an older one may report different findings. The cargo tools install quickest with [cargo-binstall](https://github.com/cargo-bins/cargo-binstall) (`brew install cargo-binstall`); `cargo install --locked` builds them instead.

| Tool | For | Install |
| --- | --- | --- |
| Docker or [OrbStack](https://orbstack.dev) | the website's local network and its integration, e2e, Lighthouse and image tests; `pnpm policy` | running in the background |
| Playwright's Chromium | the website's and atstore's browser tests | `pnpm -C apps/web exec playwright install chromium` |
| hpy 1.0.0-beta.5 | the HappyView project in `apps/web/happyview/` | `brew install happyproto/tap/hpy` |
| typos 1.51.1 | spelling, with the repository's words in `_typos.toml` | `brew install typos-cli` |
| taplo 0.10.0 | every TOML file's format (`taplo.toml`) | `brew install taplo` |
| ShellCheck 0.11.0 | every shell script | `brew install shellcheck` |
| lychee 0.24.2 | the links in the Markdown | `brew install lychee` |
| Go 1.27.3 | goat, which `pnpm lexicons:goat` runs with `go run` | `brew install go` |
| actionlint 1.7.12 and zizmor 1.31.1 | the workflows | `brew install actionlint zizmor` |
| cargo-nextest 0.9.148, cargo-shear 1.14.0 and dist 0.33.0 | `pnpm verify:rust` | `cargo binstall cargo-nextest@0.9.148 cargo-shear@1.14.0 cargo-dist@0.33.0` |
| cargo-llvm-cov 0.9.4, cargo-deny 0.20.2 and cargo-about 0.9.3 | coverage, the dependency checks and the third-party notices | `cargo binstall cargo-llvm-cov@0.9.4 cargo-deny@0.20.2 cargo-about@0.9.3` |
| The Windows target and MinGW | clippy for the Windows code | `rustup target add x86_64-pc-windows-gnu`, then `brew install mingw-w64` (or `gcc-mingw-w64-x86-64 g++-mingw-w64-x86-64` on Debian and Ubuntu) |
| ALSA and SQLCipher | locallibrary's player and its SQLCipher tests (ALSA is Linux only) | `brew install sqlcipher`, or `libasound2-dev sqlcipher` on Debian and Ubuntu |
| valgrind | `tools/budgets/cachegrind.test.ts`, which skips without it (Linux only) | `valgrind` on Debian and Ubuntu |
| Rust 1.97 | the oldest Rust locallibrary supports (`rust-version` in `Cargo.toml`) | `rustup toolchain install 1.97 --profile minimal` |
| cargo-mutants 27.1.0 | Rust mutation testing | `cargo binstall cargo-mutants@27.1.0` |
| nightly Rust and cargo-fuzz 0.13.2 | fuzzing ([Fuzzing](../apps/locallibrary/CONTRIBUTING.md#fuzzing)) | `rustup toolchain install nightly --component rust-src && cargo binstall cargo-fuzz@0.13.2` |
| sccache 0.23.0 | sharing compiled crates with CI ([Sharing build output](#sharing-build-output)) | `cargo binstall sccache@0.23.0` |
| rly and age | reading the sccache token ([Sharing build output](#sharing-build-output)) | rly from git ([its README](https://github.com/cutenode/rly#join-someone-elses-hub)), `brew install age` |

### Sharing build output

CI compiles the Rust through [sccache](https://github.com/mozilla/sccache), which keeps each crate it compiles in an R2 bucket for a week (`.config/sccache.env`). Your builds can use it too. A new worktree or target directory takes the crates another checkout on this machine compiled (sccache's local cache), and the ones CI compiled for the same platform and toolchain. Runs on `main` (the build on each push, and the nightly cache warmer) and merge queue groups write to the bucket, and a group's macOS and Windows jobs leave those platforms' crates there. It's opt-in. Every other run only reads, as a contributor's token does. Ask a maintainer for one: they grant it with [rly](https://github.com/cutenode/rly), encrypted to your GitHub SSH keys, and send you a hub token. Install rly from git and `age` ([rly's README](https://github.com/cutenode/rly#join-someone-elses-hub)), join with `RLY_TOKEN=rly_… rly setup --connect <hub URL>`, and then `rly secret get SCCACHE_R2_RO` prints the token as two lines, `AWS_ACCESS_KEY_ID=` and `AWS_SECRET_ACCESS_KEY=`. It needs your SSH private key as a file: a key only an agent holds can't open it.

Start the server once per login, from the checkout. It keeps the token in memory, on a port of this repository's own, so other projects' builds never reach the bucket:

```bash
(set -a; . .config/sccache.env; . <(rly secret get SCCACHE_R2_RO); SCCACHE_S3_RW_MODE=READ_ONLY SCCACHE_BASEDIRS="$HOME" SCCACHE_MULTILEVEL_CHAIN=disk,s3 sccache --start-server)
```

`sccache --show-stats --stats-format json | jq -r .effective_cache_mode` prints `READ_ONLY` once it reaches the bucket.

Then, in each shell you build in (or its direnv `.envrc`):

```bash
export $(grep -E '^SCCACHE_(SERVER_PORT|BASEDIRS_VERBATIM_ENV_DEPS|CACHE_PROC_MACROS)=' .config/sccache.env) RUSTC_WRAPPER=sccache CARGO_INCREMENTAL=0 CARGO_TERM_COLOR=always
```

A crate's key takes in every `CARGO_*` variable, so `CARGO_INCREMENTAL=0` and `CARGO_TERM_COLOR=always` are CI's values (and sccache skips a crate cargo builds incrementally). Your home directory and the git root come out of the key, so any checkout's path matches. `sccache --show-stats` counts the hits, and `disk,s3` keeps a copy of each in sccache's local cache too. A build that finds no server running starts one without the bucket, which caches on the local disk alone: `sccache --stop-server` and start it as above to get the bucket back.

## Running the apps

```bash
pnpm dev                          # the website on a local network with demo accounts (http://127.0.0.1:5173), and the extension's watch build
pnpm -C apps/web dev:network      # the website's local network alone (HappyView and its database, in Docker)
pnpm -C apps/web dev:app          # the website alone, against a network you started
cargo run --bin locallibrary -- --help
```

To try the extension, load `apps/localtoolbox/dist/` (which `pnpm dev` keeps built) as an unpacked extension: open `chrome://extensions`, turn on Developer mode and pick "Load unpacked" ([localtoolbox's README](../apps/localtoolbox/README.md) has more).

More on each part: [the website](../apps/web/README.md), [locallibrary](../apps/locallibrary/README.md), [atstore](../packages/atstore/README.md), [the flags](../flags/README.md), [the lexicons](../lexicons/README.md), [the benchmarks and budgets](../benchmarks/README.md), and each loclib crate's README in `crates/`.

## Checks

Before you push:

1. `pnpm verify:changed` runs what CI runs on your branch's changes, patch coverage included ([Gates](#gates)).
2. The pre-push hook runs the quicker part on every push: type checks, unit tests and the TypeScript projects' patch coverage ([Git hooks](#git-hooks)). Don't skip it.
3. The budgets run in CI only, since they measure Linux release builds against the base's. If one grows on purpose, add the `Budget-Raise:` trailer its failure prints ([Gates](#gates)).

Run the checks for what you touched before you open a pull request. All of them run from the repository root, and CI runs each one only when a pull request changes its files ([What CI runs](#what-ci-runs)).

```bash
pnpm verify          # the TypeScript apps, the root's own TypeScript (pnpm *:tools), knip and the lexicons' format
pnpm verify:rust     # the Rust workspace, as locallibrary-ci.yml's lint and test jobs check it
pnpm verify:repo     # the repository's own conventions (see NEW_PROJECT.md); needs Docker running
pnpm verify:changed  # only the ones the branch's changes call for, committed or not, as ci.yml's filters pick CI's jobs
pnpm verify:changed --body body.md  # with the pull request's body, for the diagrams' drift check
pnpm verify:rust --package <crate>  # one crate's fmt, clippy and tests, with cargo shear and pnpm policy
```

Each runs its steps in `tools/verify/steps.json` one after another, goes on past a failure, and ends with a line for each step: passed, failed or skipped, how long it took, and the command that reruns it alone.

`verify:changed` also runs what CI checks of the pull request itself: the commit messages, the diagrams' drift check (below), `pnpm audit --prod`, `node tools/audit/cli.ts` and `pnpm dedupe --check` when the lockfile or the advisories' ignore list changes. Without `--body`, the drift check lists every diagram whose sources changed.

A step that passed on the same inputs in the last 24 hours isn't run again, so a rerun after a failure runs only what failed and what your edits since then reach. Its summary line says `earlier` and when it passed. A step's inputs are its command, the files its script's ci.yml filters select from the working tree (unstaged and new files included), the versions of the tools it needs from [Setup](#setup), and `CI`, `LOCALLIBRARY_MASTERDB` and `NEXTEST_PROFILE`. The passes are kept in `verify/passed` in the clone's git common dir (`git rev-parse --git-common-dir`), so every worktree shares them. Some steps always run: nextest runs that include Hegel's properties, and fuzzing, since each run explores new inputs; checks against something outside the tree (the base, the pull request, the published lexicons, the registry's advisories); `npm ci`, which installs into this worktree; and a verify script run as a step, whose own steps keep their passes. `--all` (`pnpm verify:rust --all`) runs every step anyway.

With `VERIFY_NEXTEST_RERUN=1`, nextest records its runs in its experimental record store, and after a `cargo nextest run` step fails, the next run of it on the same inputs runs only the tests that failed or didn't finish. Tests that passed aren't run again, Hegel's included, until a rerun passes and the next run is a whole one.

`pnpm verify` runs each app's format, lint, type check, unit tests and build, the `*:tools` format, lint and type checks, knip, and the lexicons' format. `pnpm verify:rust` runs cargo fmt, [cargo-shear](https://github.com/Boshen/cargo-shear), clippy (with no default features too, and on `fuzz/`), the headless sidecar's commands test, the doctests, `cargo doc-strict`, [dist](https://axodotdev.github.io/cargo-dist/)'s plan with the check that only locallibrary is released, [cargo-nextest](https://nexte.st), and clippy for Windows when its target and MinGW are installed. Its clippy runs, `--package`'s too, go through `tools/clippy`, which fails only on compile errors and on warnings on lines the branch changes from `origin/main`, and lists the rest as notes. CI fails on every warning. `pnpm verify:repo` runs `pnpm policy`, ast-grep's rule tests and scan, `pnpm test:tools`, Bombadil's install and type check, ShellCheck, typos, taplo, goat's lint and breaking checks of the lexicons, and lychee's offline link check. Both check for the tools in [Setup](#setup) first and stop before the first step, with the install line, when one is missing or Docker isn't running. They warn when a tool isn't the version CI pins (in `repo-checks.yml`, `locallibrary-ci.yml` or `dist-workspace.toml`), and say what goes unchecked without the Windows target and MinGW (clippy for Windows, which they then skip) or the `sqlcipher` CLI. `pnpm policy` fails when a step of `locallibrary-ci.yml`'s lint job or `repo-checks.yml` is in no verify script's steps and not on the list of CI-only steps in `tools/policy/apps.rego`.

If you change a lexicon in `lexicons/computer/`, run its two checks before you push. They need Go (see [Setup](#setup)), and they're the ones the lexicons job in Repo checks runs:

```bash
pnpm lexicons:goat lint --lint-level warn  # goat's lint
pnpm lexicons:goat breaking                 # compares them with the published lexicons
```

A breaking change breaks the records people have already written, and without these it only shows up once the pull request is open.

CI also runs these, which the verify scripts leave out. The website's jobs, after `pnpm -C apps/web exec playwright install chromium`:

```bash
pnpm -C apps/web happyview:check                # with hpy, as the next two
pnpm -C apps/web happyview:types
pnpm -C apps/web happyview:test
pnpm -C apps/web build-storybook
pnpm -C apps/web test:coverage                  # with Docker: the integration tests too, under the coverage thresholds
pnpm -C apps/web test:e2e --project chromium --project android  # with Docker
pnpm -C apps/web test:lighthouse                # with Docker: the pull request's pages
docker run --rm -i hadolint/hadolint:v2.15.1 hadolint - < apps/web/Dockerfile
pnpm -C apps/web test:docker                    # with Docker, against the image you built
```

`test:docker` runs against an image tagged `localnetwork`; [the website's README](../apps/web/README.md) has the build command.

The Rust workspace's (see [apps/locallibrary/CONTRIBUTING.md](../apps/locallibrary/CONTRIBUTING.md) for the builds without default features, the fuzz targets and the property tests):

```bash
cargo coverage                # every test under coverage, held to the thresholds
cargo hegel-coverage          # the Hegel properties alone, held to the same thresholds
cargo +1.97 check --workspace --locked
cargo deny --locked check advisories bans licenses sources
cargo notices                 # the third-party notices, which fail on a license about.toml doesn't accept
node tools/crates-io/cli.ts check  # on pull requests that change a Cargo.toml: every loclib crate's name is free on crates.io, or ours
```

CI also sets `CI`, which makes Hegel try the same inputs on every run, `NEXTEST_PROFILE=ci`, and `LOCALLIBRARY_REQUIRE_SQLCIPHER=1`, which fails the SQLCipher tests that otherwise skip without it. Set all three to match it, at least once before you call a branch ready: Playwright retries and reports differently with `CI` set, so a branch that passes only without it can still fail in CI.

And the rest:

```bash
pnpm --filter localnetwork fixtures:mix     # rewrites the website's mix report fixture with locallibrary; commit what changes
pnpm audit --prod
node tools/audit/cli.ts                     # advisories in the devDependencies the website bundles, which --prod skips
pnpm dedupe --check
pnpm exec commitlint --from origin/main --to HEAD --verbose
actionlint
zizmor --offline .github
```

`tools/policy/contributing.rego`, part of `pnpm policy`, fails when a pull request's CI runs a step that neither a command here nor a verify script named here covers, unless it lists the step with why (setup, reports, the budgets).

The `*:tools` scripts cover what no app's own scripts reach. `format:tools` formats `tools/`, `.railway/`, the flags, budgets and tokens, and Bombadil's specs; `lint:tools` lints `tools/`, `.railway/` and Bombadil's specs; `check:tools` type-checks `tools/`, `.railway/railway.ts` and the generated RPC types in `apps/locallibrary/docs/rpc/`. Bombadil type-checks its specs with its own `typecheck`. The root's `pnpm format:check`, `pnpm lint` and `pnpm check` run them along with every app's. `pnpm test:tools` holds each file its tests load, but the oxlint plugin's, to full coverage. No test loads the command-line entry points (`cli.ts`, `release-cli.ts`), so they aren't measured.

[typos](https://github.com/crate-ci/typos) checks spelling, with the repository's own words in `_typos.toml`. [lychee](https://lychee.cli.rs) checks relative links and their anchors on each pull request, and the rest weekly. A link that can't work yet, or a site that turns lychee away, goes in `.lycheeignore` with why.

ast-grep's rules (`sgconfig.yml`, in `tools/ast-grep/rules/` with their cases in `tools/ast-grep/tests/`) include `no-direct-pds-read`, which fails a record read that skips HappyView, in TypeScript, Svelte or Rust. Its exceptions are in the rule. clippy (`clippy.toml`) bans jacquard's typed requests for the same reads.

Each Mermaid diagram in an app's README and `docs/diagrams/` names the files it describes on the `Source:` line under it. When a pull request changes one of those files (or anything under a directory it names, apart from saved story screenshots in `__screenshots__/`) and not the Markdown file the diagram is in, the `diagrams` job in Repo checks fails and lists the diagram. Update the diagram, or if it still holds, add a Diagrams checked row to the table at the end of the pull request's body (see [Pull requests](#pull-requests)) for each one it lists, with the file and heading anchor it printed:

```text
| Diagrams checked | apps/web/docs/diagrams/accounts.md#scope-fallback: only the log message changed |
```

A row covers only the diagram it names, or the diagrams under that heading when it has more than one. A row with the file and no heading, as in `apps/web/docs/diagrams/accounts.md: <why>`, covers every diagram in that file. The name can be plain, in backticks, or a link's text. Rerun the job after editing the body. To check a branch first, edits not yet committed included, with the body in a file:

```bash
node tools/readmes/cli.ts drift origin/main body.md
```

`cargo remove` also deletes the root `Cargo.toml`'s `[profile.dev.package.*]` entries, with their comments, for every crate no member depends on directly: its clean-up after a removal ([rust-lang/cargo#11194](https://github.com/rust-lang/cargo/pull/11194), since Cargo 1.67) only keeps the entries for direct dependencies. `pnpm policy` fails while one is missing and its crate is still in `Cargo.lock`, so put it back with `git checkout -p Cargo.toml`. A new entry goes in `dev_optimised` in `tools/policy/cargo.rego` too.

### Git hooks

The hooks ([Setup](#setup)) skip a job whose tool you haven't installed (ShellCheck, typos, taplo, the Windows target). The pre-push hook checks the patch coverage of the TypeScript projects a push changes, and stops at the first job that fails. The Rust workspace's needs a coverage build, so it runs only with `PATCH_COVERAGE_RUST=1` set (`PATCH_COVERAGE_RUST=1 git push`); `pnpm verify:changed` always runs it. A push that changes only docs no test reads, such as the website's README and `apps/web/docs/` (but not its tool list, `docs/features/tools/tools.md`), skips the website's unit tests and patch coverage, as CI does. Don't skip the hooks with `--no-verify`: CI runs the same checks, so that only moves the failure later. If one job is broken on your machine, skip only that job by its name in `lefthook.yml`, and open an issue about it:

```bash
LEFTHOOK_EXCLUDE='tests localtoolbox' git push    # several jobs: 'tests localtoolbox,typecheck localtoolbox'
pnpm exec lefthook run pre-push --job 'tests localtoolbox' --force   # rerun one job without pushing
```

## What CI runs

CI (`ci.yml`) runs a tool's checks only when its files (or the shared ones) change. A pull request's change to `locallibrary-ci.yml`, `web-ci.yml` or `.cargo/config.toml` runs only the jobs whose definitions changed, and what reads them, beside what its other files start (`tools/queue/wiring.ts`): comments, and steps and values only a push to `main` reads, don't count, and a change to a workflow's triggers, inputs, env or a job's `needs`, or to what cargo reads, runs them all. It ends with a "CI passed" check, which passes only when every check succeeded or was skipped with nothing to do. `pr-issue.yml` reports "PR issue passed" ([Pull requests](#pull-requests)). Those two are the checks `main` requires before a merge (`.github/rulesets/protect-main.json`), along with code scanning and a code owner's approval. On a draft pull request nothing runs, and "CI passed" fails, until you mark it ready for review. If no run starts then, use "Re-run all jobs" (re-running only the failed jobs keeps the draft's result).

Pull requests run on Linux, with a clippy check of the Windows code cross-compiled there. The costliest checks run in the merge queue, since every run shares 20 runners: locallibrary's macOS and Windows checks. Once a pull request is approved and passing, add it to the queue, which runs them on it together with the pull requests ahead of it and merges it when they pass. To run them on a pull request first, add the `queue-checks` label (Windows) or the `all-os` label (Windows and macOS) and re-run CI. locallibrary's release budgets (the CLI's size and instructions, and a frame's) run on a pull request that changes the Rust that ships, and again in the queue. The queue skips the Windows checks when your last run passed them on the same files. A merge queue group also measures locallibrary's budgets, runs locallibrary's Hegel coverage, whose floor has to hold on what lands, unless your run passed it on the same inputs, and runs the website's verify and Lighthouse jobs, the extension's and atstore's checks, the workflow lint, the policies, Bombadil's type check, the spelling and links, and CodeQL. The rest stays on pull requests: the Linux Rust jobs (tests, coverage, fuzzing, docs, cargo-deny), the website's integration, e2e and Docker tests, the lexicons, the commit messages, the diagrams, and dependency review. A push to `main` runs only what pull requests use from it: the coverage and sizes they're compared with, the caches, and CodeQL. Then it deletes the caches it replaced.

Why CI is laid out this way, and what a pull request that changes the layout has to say, is in [ADR 0026](../docs/adr/0026-ci-topology.md).

Every job that compiles Rust does it through sccache (`.github/actions/sccache`, [Sharing build output](#sharing-build-output)), and its summary shows the hit rate. Its token comes from the `sccache-write` environment on `main` and in merge queue groups, whose deployment branch rule allows only `main` and `gh-readonly-queue/main/*`, and from `sccache-read`, whose token only reads, everywhere else. A group's code is approved, and sccache keys each object by its inputs, so a group that doesn't land leaves only objects nothing asks for. A fork's pull request and Dependabot's get neither, and compile without it.

A pull request's checks run on its merge commit (`refs/pull/<n>/merge`), and GitHub doesn't remake it when main moves, so re-running a job tests the base it was made on. Patch coverage, the diagrams and the budgets all compare with that commit's first parent (`HEAD^1`). To test against a newer main, wait until `gh api repos/cutenode/localnetwork/pulls/<n> --jq .merge_commit_sha` prints a merge commit whose first parent has the main commit you need, then close and reopen the pull request. Update the branch only if that doesn't happen.

A pull request's run skips a job that an earlier run of the same pull request passed on the same inputs. That covers the jobs that read nothing but their files, their tools and the runner: the workflow lint, the mix report, knip, Bombadil's type check, and locallibrary's test shards and coverage (one pass, whose key also covers the same files on the base your merge commit sits on, which the patch coverage compares with), Hegel coverage, clippy for Windows, msrv and lint (only when lint has nothing beyond the workspace's own checks to run, so not with the commands test, `dist plan` or the crates.io names). When one passes, it saves a few-byte marker in the Actions cache under a key of every file its ci.yml filters select (by path, mode and content), `ci.yml`, the local actions, the files that pin Node, Rust and the npm packages, and the runner image (`tools/queue/passes.ts`). The changes job looks the keys up before any job starts and skips each job it finds a marker for, with a notice naming the key. To run one again anyway, delete its marker with `gh cache delete <key>` and re-run all jobs. A miss runs the job as before. Hegel's coverage is the one job a merge queue group skips this way: the group can't restore your pull request's marker, so it looks its own key up in the cache list, and counts only a marker from its own pull request, not a fork's. Nothing else skips this way: not the other jobs that compare with the base, read the pull request or the network, or fuzz, not CodeQL, nothing else in a merge queue group, and nothing on a push to `main` or in a run that changes `ci.yml`. The budget jobs reuse a pull request's measurements in the same way and always judge them fresh ([benchmarks/README.md](../benchmarks/README.md)).

On a pull request, a change to the website's `src/lib` runs its e2e, Lighthouse and Docker jobs only when one of its pages loads the file: when the routes, hooks, scripts, e2e or Docker tests or configs import it, directly or through other files (`tools/imports`). A component nothing uses yet, or a helper only stories and unit tests import, runs the website's verify and integration tests alone. An edit to a tool's guide or README runs the docs tests alone, which check the guides' titles and order and run axe on each one. Adding, removing or renaming a guide runs the website's jobs too.

The slow suites run weekly in the `*-scheduled.yml` workflows, each skipping the week when nothing it tests changed since its last run that passed, and you can start them on any branch from the Actions tab. A weekly run that fails, or passes with something worth a look (a drop in fuzz coverage), opens an issue labelled `scheduled-failure`, and the next weekly run that passes with nothing to say closes it.

Railway deploys the `production` branch, which CI fast-forwards to `main` once its checks pass (`.railway/README.md`). A deploy it skips or that fails opens a "Production deploy skipped or failed" issue (`deploy-status.yml`), or comments on the one already open, and the next deploy that goes out closes it. A deploy reported cancelled or failed after a newer commit's deploy already went out opens nothing, since production already runs its changes. An hourly check reports a deploy still pending after half an hour the same way, once, unless a newer commit's deploy has reported since. Until then the site keeps serving the last deploy that succeeded.

On a pull request, CI puts its reports on the Artifacts tab (`pr-artifacts.yml`, a GitHub feature preview each viewer turns on), one page each, tied to the commit they measured. That includes a fork's pull request. The Rust workspace's coverage is there, with the Hegel property tests' alone beside it, and so is the fuzz targets' coverage the change reaches. So is how the change moves what the website and the extension ship against `main`: the website's client JavaScript and CSS, and the extension's zip. The website's Lighthouse scores are there too, when the change touches what its pages are built from. The website's and the extension's coverage is there as well: the total, and the lines the change adds that tests miss. Their coverage against `main`, with each changed file's, is in the run's summary.

Pull requests that change a lockfile, a manifest or a workflow also get a dependency review (`dependency-review.yml`, which `ci.yml` calls, so it holds up the merge like any other check). It fails when a runtime dependency the pull request adds or updates has a known advisory, or when a dependency has a license outside `deny.toml`'s list and the workflow's few additions (OFL-1.1 for fonts, MITNFA and BlueOak-1.0.0), unless the workflow allows that package by name. Then what it found goes on the pull request's Artifacts tab as "Dependency review". GitHub's dependency graph reads `pnpm-lock.yaml` but reports dev packages as runtime, so the workflow submits the lockfile's packages for the pull request first, with dev packages marked as dev, and `ci.yml` submits them for each push to `main`, the base the review compares with. It ignores the advisories `pnpm audit` does (`auditConfig.ignoreGhsas` in `pnpm-workspace.yaml`). A pull request from a fork can't submit, so its review counts dev packages as runtime too. If it fails on an advisory in a dev-only package, leave that to a maintainer to clear.

CodeQL (`codeql.yml`, which `ci.yml` calls) scans the workflows, the TypeScript and the Rust on every pull request, merge queue group and push to `main` (a language whose code didn't change uploads `main`'s analysis of the commit it was diffed against again, in place of a new one, except on a stacked pull request), and `main` won't take a pull request that adds a high or critical security alert, or an error. A pull request can join the merge queue only once code scanning has a result for its current merge commit or its head. GitHub remakes the merge commit when `main` moves, so a pull request that left the queue is refused when added again ("Code scanning is still expecting N results from CodeQL"). Run `gh workflow run codeql.yml --ref <its branch> -f pr=<n>`, which analyzes its head (a language it didn't change reuses `main`'s analysis of its merge base), and add it again once that run passes. The run is on the pull request's own branch, since the analysis runs that branch's build scripts, so a fork's pull request needs a push instead. The Rust tests are left out (`.github/codeql/codeql-config.yml`), so a new `#[cfg(test)]` module needs one of the names listed there, which `ast-grep scan` checks.

### Adding a check

A new check, or a stricter setting on one, would turn every open pull request it fails red at once. So it lands report-only: its job (or step) runs on every pull request with `continue-on-error: true`, which shows its result without failing "CI passed". A follow-up pull request makes it required by removing `continue-on-error`, once the check passes on every open pull request (or a sweep has fixed the ones it fails), and says which open pull requests it checked. Checks that are already required stay as they are.

`pnpm policy` fails a job or step that can't fail unless `report_only` in `tools/policy/workflows.rego` names it with the issue that makes it required, so the follow-up isn't forgotten. Artifact downloads are exempt, and so are the coverage reports and `semver`, which `reports` beside it names by workflow and job.

## Gates

Besides each check passing, a pull request has to stay within these:

- Coverage: each project has thresholds for its total coverage: the Rust workspace's in the `cargo coverage` alias (`.cargo/config.toml`), the apps' in their Vitest configs, and the root's in `vitest.config.ts`. When coverage goes up, raise them to just under the new numbers in the same pull request. Each project also holds the lines a pull request adds or changes to the share `tools/coverage/patch.json` sets (all of them), from its lcov report (`.github/actions/patch-coverage`), with the changed files' coverage in the run's summary. To check before you push, `node tools/coverage/cli.ts changed <tools|web|localtoolbox|atstore|rust>` runs the project's tests that the branch and your uncommitted edits reach, under coverage, and holds the changed lines to the same share. For Rust, those are the tests of the crates the branch changes and of every crate that depends on them. A change the `locallibrary` filter in `ci.yml` picks outside every crate, such as `Cargo.lock` or `.cargo/config.toml`, runs the whole workspace, and a branch that changes nothing that filter picks runs no Rust tests. `pnpm verify:changed` runs it for each project you changed, and so does the pre-push hook ([Git hooks](#git-hooks)). The website's needs Docker running when the change reaches its integration tests. With a report already made, `node tools/coverage/cli.ts patch <lcov.info> --root <project folder>` checks it alone. Code compiled only for another platform isn't in a Linux report, so it doesn't count. A file no test can reach goes in that file's `exclude`, with the reason in the pull request that adds it. The Rust workspace's per-crate floors (`tools/coverage/floors.json`) only warn, since main's merges move them.
- Budgets: locallibrary's performance budgets and the website's sizes (the JavaScript every page loads, the largest page's own, and the CSS) are in [benchmarks/README.md](../benchmarks/README.md). Each holds a pull request to how much it grows the number over the commit it merges into, and a merge queue group to how much its pull requests grow it together, so main's growth never turns a pull request red and no pull request edits a committed number. To grow one on purpose, add a commit with a `Budget-Raise: <area>/<metric> +<amount>: <why>` trailer; the failure gives the exact line.
- Flags: a release flag in `flags/` has a `removeBy` date, and the website's tests fail once it passes ([flags/README.md](../flags/README.md)). Remove the flag, or move the date in a pull request that says why.
- Changelog: a locallibrary change people will notice adds its changelog line in `apps/locallibrary/changes/`, in a file named after the branch without `bnb/` ([changes/README.md](../apps/locallibrary/changes/README.md)). No check sees it, so the template asks.
- Labels: `pnpm policy` fails a file that no label's rule labels, a code file with no area label, and a crate that names a label `labels.yml` doesn't have. A new crate or plugin names its area in its `Cargo.toml`; any other new folder needs a rule in its label's file in [labeler/](labeler/).

## Slow suites

These are too slow or too heavy for every pull request, so they run weekly. Run heavy suites one at a time, since two of them side by side starve each other until their timing checks fail. To run one on your branch in CI, start its workflow there, which runs every suite in it:

```bash
gh workflow run locallibrary-scheduled.yml --ref <branch>
```

| Suite | Locally | Rough cost (CI's times are on 4-core runners) | On a branch in CI |
| --- | --- | --- | --- |
| Rust coverage | `cargo coverage` | about 25 GB of disk per checkout, every core; about 20 minutes in CI across its build, three shards and merge | every pull request that changes the workspace |
| Hegel properties, run long | see [apps/locallibrary/CONTRIBUTING.md](../apps/locallibrary/CONTRIBUTING.md#property-based-tests) | 40 minutes a shard, four shards | `locallibrary-scheduled.yml` |
| Fuzzing | `cargo +nightly fuzz-<target> -max_total_time=300` | up to 2 GB of memory a target; 35 minutes for every target in CI | `locallibrary-scheduled.yml` |
| Rust mutation testing | `cargo mutants -p <crate>` | a copy of the workspace to build in, up to 2 GB of memory; 10 to 80 minutes a shard, eight shards | `locallibrary-scheduled.yml` |
| localtoolbox mutation testing | `pnpm -C apps/localtoolbox test:mutation` | every core; about an hour on 14 cores. In CI it took 3.5 hours when it last passed, and has hit the job's 4-hour limit since ([#407](https://github.com/cutenode/localnetwork/issues/407)) | `localtoolbox-scheduled.yml` |
| Lighthouse on every page | `pnpm -C apps/web test:lighthouse:full` | Docker; 25 to 30 minutes a form factor in CI | `web-scheduled.yml` |
| Disk-image tests | `LOCALLIBRARY_DISK_IMAGE_TESTS=1 cargo nextest run -p locallibrary-core --lib --locked -E 'test(/^format::disk_image::/)'`, on Linux with `CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_RUNNER='sudo --preserve-env'` to mount them as root. CI runs them on Windows against a VHD, and on macOS and Linux at the end of Bombadil | makes and mounts small disk images; about 10 minutes in CI | `locallibrary-scheduled.yml` |
| e2e in every browser | `pnpm -C apps/web exec playwright install chromium firefox webkit`, then `pnpm -C apps/web test:e2e` | Docker; 15 to 40 minutes in CI | `web-scheduled.yml` |

### Long runs on macOS

Some locallibrary tests have wall-clock budgets (`.config/nextest.toml`), and the Hegel properties run for minutes. A Mac sleeps with the lid closed even on power, so run coverage, Hegel, fuzzing and the full e2e suite with it awake and the lid open:

```bash
caffeinate -ims cargo coverage
```

If a timing test or a timeout fails, check whether the Mac slept during the run before treating it as a regression:

```bash
pmset -g log | grep -E 'Entering Sleep|Wake from'
```

## Flaky tests

A test that passes and fails on the same code gets its cause fixed. Don't raise its timeout or add retries.

- Fix the cause: fake timers instead of real waits, waiting on what the test needs instead of a delay, and fixed fixtures and seeds.
- Confirm the fix with repeated runs: `pnpm -C apps/<app> exec vitest run --repeats=20 <file>`, `pnpm -C apps/web exec playwright test --repeat-each=20 <file>`, or `cargo nextest run --workspace --locked --retries 0 --stress-count 50 -E 'test(<name>)'`. nextest's stress run can exit 0 after failed runs when the last one passed, so count its `FAIL` lines instead of trusting the exit code.
- Rerun a failure alone before blaming the machine's load.
- If it can't be fixed in the same pull request, open an issue with the failing run.

The tooling already does some of this: localtoolbox's tests run shuffled and repeated in CI (`test:shuffle`, `test:repeat`), Playwright retries a test once in CI, and Hegel tries the same inputs on every CI run.

## Pull requests

- For anything beyond a typo or a small fix, open an issue or comment on one before you start, so nobody spends time on a change that's unwanted or already being made. A small fix links an issue too.
- Link the issue it's for, as in [Issues and planning](#issues-and-planning). The PR issue check fails otherwise; pull requests from bots skip it.
- Keep each pull request to one concern, and fill in the template.
- For UI changes, publish before and after screenshots at 390 and 1280 px wide, in light and dark, as a PR Artifact on the pull request's Artifacts tab, with a recording for anything that moves. They don't go in the description. Install [gh-pr-artifact](https://github.com/github/gh-pr-artifact#readme) (`gh extension install github/gh-pr-artifact`), write a Markdown page that links the files (`![after, 390 px, dark](./after-390-dark.png)`), and attach each one, since a video only plays as an attachment:

  ```sh
  gh pr-artifact publish <n> -R cutenode/localnetwork --name screenshots --type generic --body-file page.md --attach ./after-390-dark.png --attach ./after.mp4 --commit "$(git rev-parse HEAD)"
  ```

  When a push changes how it looks, publish again under the same name, which replaces the page.
- Break each new test once, to check it fails when the code it covers is wrong: change that code, rebuild, and check the log shows that test's own assertion failing (a compile error or another test's failure doesn't count). Then put the code back byte for byte (`git diff` shows nothing of the break), and touch it if your tool kept the old file's time, so the next build compiles it again. For Rust, `cargo mutants --in-diff <file>` with the branch's diff (`git diff origin/main... > <file>`) breaks every changed line for you.
- Keep the docs true in the same pull request: the READMEs, the Mermaid diagrams, the glossaries ([GLOSSARY.md](../GLOSSARY.md) and the apps' own), the personas in [PERSONAS.md](../PERSONAS.md) and the decisions in [docs/adr/](../docs/adr/). A persona's Builds on, Uses, Status, Areas (its pull request labels) and Flags live in the table under its heading: edit that, and `node tools/personas/cli.ts write` (or the pre-commit hook) rewrites the matrix and the personas by area at the top, which the tools' tests check. `node tools/personas/cli.ts pick <label...>` and `show <persona>` set up a review as a persona ([how](../PERSONAS.md#reviewing-a-change-as-a-persona)).
- Write each commit's subject as a [Conventional Commit](https://www.conventionalcommits.org), `type(scope): summary`. CI checks every commit a pull request adds with commitlint (`commitlint.config.js`), and the `commit-msg` hook checks yours as you commit.
- A pull request merges once "CI passed" and "PR issue passed" pass and a code owner ([CODEOWNERS](CODEOWNERS)) has approved its last push. Every push dismisses the approvals, so push the fixes from a review together. Pull requests merge with a merge commit; squash and rebase merges are off.
- Bring changes in by merging, never by rebasing or force-pushing, which throw away the reviews and CI results the pull request has.

Maintainers: before a pull request goes in the queue, check that CI's own run on its head commit finished green (`gh run list --commit <sha> --workflow ci.yml`), not only that its checks show passing. Then add it with `gh pr merge <n> --match-head-commit <sha>`, which refuses if anything was pushed since.

Labels are added automatically from the files a pull request changes (one file per label in [labeler/](labeler/), and the labels each crate and plugin names in its `Cargo.toml`): one for each tool (`web`, `locallibrary`, `localtoolbox`, `lexicons`, `atstore`), one for each area inside a tool (`web: epk`, `locallibrary: player`), and `ci`, `tooling`, `security`, `performance`, `accessibility` and `dependencies`. `tests` and `documentation` go on a pull request that changes only tests or only docs. `pr-labels.yml` builds that config from the pull request's own files, so its new label file or crate `labels` count straight away. [CODEOWNERS](CODEOWNERS) names two teams as owners of the whole repository, `@cutenode/localnetwork-maintainers` and `@cutenode/bots`, and an approval from a member of either one counts as the code owner's.

### Stacked pull requests

A change too big for one review can be a stack: pull requests that each build on the one below. CI runs on each of them, CodeQL included, so a passing, approved stack can join the merge queue together. CodeQL analyses every language on a stacked pull request, since there is no analysis of the branch below to reuse.

- Base each pull request on the branch below it.
- Bring changes up the stack by merging each branch into the one above, not by rebasing or force-pushing.
- When the bottom pull request merges, let GitHub retarget the next one to `main`, and don't delete the merged branch yourself, which closes the pull requests on top of it.

### Merging main

Merge main only when GitHub says the pull request has a conflict. CI and the merge queue test it against the latest main anyway, and while other pull requests keep landing, a branch that merges main before every push never settles, since each merge restarts its checks. Otherwise push the head the checks passed on. `git merge-tree --write-tree HEAD origin/main` exits 0 when it would merge cleanly.

Main renamed a few things a branch from before them may still use: every `#[hegel::test]` function is named `prop_*` (the `hegel-test-name` rule in `tools/ast-grep/` refuses a commit otherwise, the merge's included), the web modules only some pages load have `.page-only` in their file names, and the web README's Features bullets moved into `apps/web/docs/features/`. Merge main into such a branch without committing, and run the tool before you commit:

```bash
git merge --no-commit origin/main
pnpm merge:main
```

It takes this branch's side of each conflict where main's side only renamed, then renames this branch's code the same way: its hegel tests with the calls, `use` lines and docs that name them, and its paths to the page-only modules. When the README conflicts because this branch edited a Features bullet, it moves that edit into the bullet's file in `apps/web/docs/features/` and takes main's Features section; a bullet it can't place (`tools/merge-main/sections.ts`) leaves the README to you. It stages what it changed, lists the files still unmerged, and never commits. Running it again changes nothing.

The labeler's config moved too, from `.github/labeler.yml` to a file per label in [labeler/](labeler/) and each crate's and plugin's `labels` in its `Cargo.toml` (`tools/labeler/`). The tool leaves that one to you: if this branch changed `.github/labeler.yml`, the merge stops on it, so move each rule it added into its label's file (or its crate's `Cargo.toml`), then `git rm .github/labeler.yml`.

## Issues and planning

Open issues here on GitHub, with the issue forms. Each one is synced both ways with the Localnetwork team (`LOC`) in [Linear](https://linear.app/localnetwork/team/LOC), where they're triaged and planned: title, description, status, assignee, labels, priority, sub-issues and comments, so an issue can be worked on from either side. Comments left in Linear outside the synced thread stay in Linear.

The team's Linear setup (its Git automation, views, issue template and pinned document) lives in [`tools/linear/`](../tools/linear/config.ts), so changes to it go through a pull request there. `node tools/linear/cli.ts check` shows where Linear differs.

- Status: a new issue starts in Triage, then Backlog or Todo once someone has looked at it, In Progress, In Review and Done (or Canceled). Closing it on GitHub makes it Done, and reopening it brings it back.
- Pull requests: what a check or workflow reads from the description goes in one table at its end, between the `<!-- pr-meta -->` markers the [template](pull_request_template.md) has, inside a collapsed `<details>`: an Issue row for each issue, a Diagrams checked row for each diagram that still holds ([Checks](#checks)), and a Budget raise row (`` `web/initial_js +3560`: <why> ``) for a raise added after CI measured the head ([benchmarks/README.md](../benchmarks/README.md)). `tools/pr-meta/` reads it, and a row with any other field is left alone. Each time the PR issue check or CI finishes, `pr-meta.yml` writes its own rows there, so leave them to it: the Linear issues with their state, priority, project, cycle and parent, the stack, the area labels, CI's run on the head, the diagrams whose sources changed (updated, checked or to check), the screenshots redrawn and the locallibrary changelog lines. `Fixes #123` or `Fixes LOC-123` in an Issue row closes the issue when the pull request merges, and `Part of LOC-123` links it without closing it. The PR issue check needs one of them, with its word: a bare `LOC-123` or `#123` doesn't count, and `#123` has to be an issue, not a pull request. It takes [Linear's magic words](https://linear.app/docs/github#magic-words) for `LOC-123` (`Closes`, `Resolves`, `Refs` and the rest), and the [keywords GitHub reads](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue) for `#123`. A branch named from Linear's "Copy git branch name" (`bnb/loc-123-…`) links it as soon as it's pushed, and passes the check too. GitHub reads its keywords only on a pull request into `main`, so a stacked pull request needs `Fixes LOC-123`, `Part of LOC-123` or that branch until it targets `main`. A linked branch or draft pull request moves its issue to In Progress, an open pull request moves it to In Review, and merging moves it to Done.
- Labels: the ones in [labels.yml](labels.yml), a tool's (`locallibrary`) and an area's (`locallibrary: player`), and one for what kind of issue it is: `bug`, `enhancement`, `scheduled-failure`, or work across the tools (`tests`, `documentation`, `ci`, `tooling`, `security`, `performance`, `accessibility`, `design`). `needs decision` and `blocked` say why an issue is waiting. To move an issue to another tool or area, change its label.
- Priority and estimate are set while triaging. A release is a Linear project, like `locallibrary v0.1.0`, with a target date. Big work gets sub-issues, and work that has to wait gets a "blocked by" relation.

### Picking up work alongside open stacks

Maintainers often have long stacks of pull requests open. You don't have to wait for them.

- Before you start, look at the team's ["In flight" view](https://linear.app/localnetwork/view/in-flight-5c5fca95c238), which shows what's In Progress or In Review and whose, and its ["Working with bnb on Local Network"](https://linear.app/localnetwork/document/working-with-bnb-on-local-network-36616ae68a7a) document, which lists the stacks open now and what lands next.
- Bug fixes, features, tests, docs and restyles can start straight away. Ask on the issue first before changing a lexicon, migrating stored data, touching sign-in, permissions or security, or making a decision that needs an [ADR](../docs/adr/).
- Say what you're building with an issue or an early draft pull request, assigned to yourself and moved to In Progress, so nobody starts the same thing.
- A change to the design tokens or shared UI (`packages/tokens/`, `packages/ui/`, `apps/web/src/lib/ui/`) gets the `shared look` label and redraws the screenshots of other open web pull requests. List those pull requests in its description.
- When your work meets a maintainer's stack, the maintainer adapts the stack to it, so carry on with yours.
