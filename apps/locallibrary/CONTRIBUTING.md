# Contributing

locallibrary is the CLI in this folder plus the library crates in the repository's `crates/` and
`vendor/` and the plugins it ships in `plugins/`, one Cargo workspace whose root is the
repository root. Paths below that start with `crates/`, `vendor/`, `plugins/` or `.github/` are
from there; the rest are from this folder.

```bash
cargo nextest run --workspace --locked   # unit + integration tests against real rekordbox export fixtures
cargo test --doc --workspace --locked    # the doctests, which nextest doesn't run
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo fmt --all --check
cargo doc-strict                         # the docs, with rustdoc's warnings as errors
```

The tests read the Lexicons other authorities publish from `lexicons/network/`, which `pnpm install`
fills (`pnpm --filter localnetwork lexicons:install` again after `lexicons/network.json` changes).
Run the tests with nextest, as CI does: `.config/nextest.toml` gives each test its timeout and
the wall-clock budget tests the whole machine, which plain `cargo test` ignores. `pnpm verify:rust`
runs all five and the rest of CI's lint job. CI expects them to pass, and the builds without the
default features to build and pass
their tests too (see [Install](docs/install.md#install) for the features; CI tests them weekly):

```bash
cargo nextest run -p locallibrary-core --no-default-features --locked
cargo nextest run -p locallibrary --no-default-features --locked
cargo nextest run -p locallibrary --no-default-features --features account --locked
cargo clippy -p locallibrary --no-default-features --features tui,account --all-targets --locked -- -D warnings
```

Code that needs a feature is behind `#[cfg(feature = "...")]`; tests that need one say so the
same way (`#![cfg(feature = "account")]` for a whole file). The RPC contract in `docs/rpc/`
describes the default build, so the test that checks it only runs there.

The crates in `crates/` besides `locallibrary` are for other tools too (see
[Crates for other DJ tools](README.md#crates-for-other-dj-tools)), so they never depend on
locallibrary: it depends on them, re-exports them where their code used to live, and converts
their errors into its own in `crates/locallibrary/src/error.rs`, keeping the messages and RPC
error codes. Their tests sit beside their code (`cargo test -p loclib-tracklist`), and tests that
need locallibrary's fixtures stay in locallibrary. Each one's README is its crate docs, so the
README's examples are doctests: run `cargo test --doc -p <crate>` after changing one (CI runs the
doctests and docs when a loclib crate's README changes).

The plugins locallibrary ships are a crate each in `plugins/<id>/` (`locallibrary-plugin-<id>`),
written on loclib-plugin's SDK (see [Plugins](docs/plugins.md)). Like the crates above, they never
depend on `locallibrary`: they read the library through the host's callbacks, and the CLI links
every one into its binary (`apps/locallibrary/src/plugins.rs`, from the table `build.rs` writes).
Their tests sit beside their code, driving the plugin over in-memory pipes with loclib-plugin's
`FakeHost` (see its README's "Testing a plugin"); the CLI's tests run them through the real one.
Account plugins are the exception: each is a `locallibrary-plugin.json` alone in
`plugins/accounts/<id>/`, outside the workspace, which `build.rs` includes and nothing runs, so
adding one is adding its folder.

`rust-toolchain.toml` pins the Rust that CI and release builds use (with clippy, rustfmt
and llvm-tools), and rustup installs it the first time cargo runs in the checkout. A Rust that
doesn't come from rustup (Homebrew's, say) ignores the file, and its clippy may disagree with
CI's. The oldest Rust locallibrary supports (its MSRV) is `rust-version` in Cargo.toml, 1.97;
check it with `cargo +1.97 check --workspace --locked`. Change either on purpose: bump the pin in
a commit of its own, fixing what the newer clippy finds, and raise `rust-version` together with
the msrv job in `locallibrary-ci.yml`.

CI (`.github/workflows/locallibrary-ci.yml`, which `ci.yml` calls) runs the quick checks on
pull requests and pushes to `main` that change the workspace (not when only Markdown changed), on
Linux. Windows and macOS (`other-os`) run in the merge queue, once for each group of pull requests
about to merge. To run them on a pull request first, add the `queue-checks` label (Windows) or
`all-os` (Windows and macOS), then re-run CI. `release-budgets` runs on a pull request that
changes the Rust that ships or how it's measured, and again in the merge queue. The queue
skips Windows when the pull request passed it on the same files:

| Job | What it runs |
| --- | --- |
| `lint` | `cargo fmt --check`, clippy, and the doctests (`cargo test --doc`; nextest doesn't run them) |
| `build` | `cargo llvm-cov nextest-archive`: every test, built once with coverage, packed for the shards |
| `test` | 3 shards, each running a third of the tests from that archive under [cargo-nextest](https://nexte.st) |
| `coverage` | merges the shards' profiles and fails below the thresholds `cargo coverage` uses (see Coverage); the totals go to the run summary and the pull request's Artifacts tab |
| `hegel` | the Hegel property tests alone from the same archive, against the same thresholds (`cargo hegel-coverage`); its totals sit beside the whole suite's |
| `other-os` | on macOS and Windows, without coverage: `cargo nextest run`, clippy and the doctests. Windows runs the tests in 2 shards and clippy and the doctests in a third job. macOS runs all three in one job, since GitHub often has too few macOS runners for two. When GitHub never gives a group's macOS job a runner, `other-os (macos-latest, all, retry)` runs it once more, and the group passes if that does ([ADR 0026](../../docs/adr/0026-ci-topology.md#a-macos-job-github-never-gives-a-runner-runs-once-more)). A merge queue group's macOS job leaves out the CLI's properties (`props_cli_*`), which `locallibrary-cache.yml` runs on macOS nightly |
| `fuzz-targets` | on pull requests that change what the fuzz targets reach: which of them (see Fuzzing) |
| `fuzz` | each of those targets for a minute |
| `fuzz-coverage` | the same targets' coverage: the kept corpus replayed, against `main`'s last weekly numbers |

Locally, `cargo nextest run` runs the same tests and `cargo coverage` the same check. CI runs
nextest with the `ci` profile in `.config/nextest.toml` (`NEXTEST_PROFILE=ci`): a test that runs
past ten minutes fails, and each test shard and the `hegel` and `other-os` jobs upload a JUnit file
with every test's time (the `junit-*` artifacts; shard 1's tests on XFS are `junit-xfs`). The test
jobs set up what some tests need on each OS:

- the `sqlcipher` CLI, which the tests must find (`LOCALLIBRARY_REQUIRE_SQLCIPHER=1`, see the
  fixtures below): apt on Linux, Homebrew on macOS, the runner's MSYS2 on Windows;
- temporary files on a Dev Drive on Windows, where Defender slows every file the tests write on C:;
- `LOCALLIBRARY_TEST_NOT_ELEVATED` on Windows: the runners run as an administrator, and
  locallibrary starts no plugin from an elevated process, so debug builds take this to mean it
  isn't, and the tests' plugins start;
- ALSA's headers on Linux, which the TUI's audio output builds against.

The rest don't depend on the OS, so they run once, on Linux:

- clippy on the CLI without its default features, without the ALSA headers;
- the MSRV check, and the docs build with warnings denied;
- [cargo-deny](https://embarkstudios.github.io/cargo-deny/) with `deny.toml`: RustSec advisories
  (each ignored one says why), banned crates (OpenSSL: TLS goes through rustls) and crate
  sources, and that every shipped dependency's licence is one `deny.toml` allows;
- on pull requests that change a `loclib-*` crate,
  [cargo-semver-checks](https://github.com/obi1kenobi/cargo-semver-checks) against the branch the
  pull request merges into. Breaking changes to a crate's public API don't fail it: the run's
  summary lists them, for deciding the crate's next version.
  `cargo semver-checks -p loclib-progress --baseline-rev origin/main` runs it locally.

`.github/workflows/locallibrary-scheduled.yml` runs the slow suites every Monday, and on any
branch from the Actions tab (locallibrary scheduled, Run workflow):

- the builds without the default features (on Linux, without the ALSA headers): the tests of the
  library and the CLI with none and of the CLI with only `account`, and clippy over every
  combination of features with [cargo-hack](https://github.com/taiki-e/cargo-hack);
- `format` and `eject` on a disk image each test creates and attaches (hdiutil on macOS, a loop
  device on Linux, a VHD on Windows; `crates/locallibrary/src/format/tests/disk_image.rs`). They skip
  themselves without `LOCALLIBRARY_DISK_IMAGE_TESTS=1`. On a Mac,
  `LOCALLIBRARY_DISK_IMAGE_TESTS=1 cargo nextest run -p locallibrary-core --lib -E 'test(/^format::disk_image::/)'`
  runs them;
- the Bombadil explorations below;
- mutation testing of the past week's changes to the `loclib-*` crates, the plugins and
  `loclib-pdb` with [cargo-mutants](https://mutants.rs) (settings in `.cargo/mutants.toml`), in
  shards. The run's summary and the weekly issue list each missed mutant by file and line, with
  their diffs in each shard's `mutants.out` artifact; once `FAIL_ON_SURVIVORS` is on in
  `locallibrary-scheduled.yml`, a missed one fails the run too. Kill it with a test, or, when
  no test can tell it from the code (an equivalent mutant), add it to `exclude_re` in
  `.cargo/mutants.toml` with the reason above it (a deleted field that makes no difference, which that
  doesn't leave out, can go from the code). Timeouts alone don't fail it. The next runs try the ones
  the open issue lists again, wherever their lines have moved to (`tools/mutants/survivors.ts`), so it
  closes only when none survive.
  `cargo mutants -p loclib-progress` runs it locally;
- dist's release build of every target, unsigned and without a tag (see Releasing);
- `cargo publish --workspace --dry-run`, which builds each loclib crate from its packaged files
  alone (see Releasing crates);
- every fuzz target, five minutes each (see Fuzzing);
- the Hegel property tests on fresh inputs, 40 minutes a shard (see Property-based tests);
- cargo-deny's advisory check, for advisories published since the last push.

A weekly run with a failed job, or one that warns of a drop in fuzz coverage, opens an issue (or
comments on the open one) saying which, and the next weekly run with neither closes it.

`.github/workflows/locallibrary-bench.yml` runs the benchmarks (see Benchmarks) under
[CodSpeed](https://codspeed.io) weekly and on demand, not on pull requests: started by hand on a
branch (Actions, locallibrary benchmarks, Run workflow), it reports each benchmark's change
against `main`'s last run. A weekly run skips them when nothing they build from changed, and a
failed one opens an issue as the scheduled suites do.

Actions are pinned to commits, and Dependabot proposes updates to them and to `Cargo.lock` once a
month.

The library's integration tests are one test binary, `crates/locallibrary/tests/it/` (a module
for each area: `edit`, `sync`, `props_pdb`..., with an area's submodules in a folder of its name,
like `edit/refusals.rs`, and the helpers they share in `tests/common/`), so the library is linked
once and every test runs at once. Tests that need the mounted volumes, or the vault drive
lookups consult, name them for their own thread (`locallibrary::testing::volumes_on_this_thread`
and `vault_root_on_this_thread`), not with `$LOCALLIBRARY_VOLUMES` or `api::set_vault_root`,
which hold for the process. The CLI's are one binary too, `tests/it/`,
running the `locallibrary` cargo built for them with a vault of their own and
`LOCALLIBRARY_VOLUMES` set, so they never see the machine's drives. What they share is in
`support.rs`: the demo drives, and `Env`, a vault and folder of drives for one test that runs
commands in them.

`LOCALLIBRARY_VOLUMES` (a path list, like `PATH`) is a test switch, set together with
`LOCALLIBRARY_VAULT`: drives are looked for only in the folders it names (set empty, nowhere),
never among the machine's mount points or where the vault last saw them outside those folders,
and `drive disks`, `drive format`, `drive fsck` and `drive rename --label` refuse to run. Nothing
goes on the machine's scheduler either, which would run locallibrary without the switch:
`watch --install`, `setup --watch` and turning a plugin's schedule on refuse, and `setup` doesn't
offer the login agent. Every command warns when it's set. Tests sharing a process name their
folders for their own thread (`locallibrary::testing::volumes_on_this_thread`).
`LOCALLIBRARY_AUDIO=silent` is another: the player plays through no device, reading what plays as
fast as one would and dropping it, so the playhead and visualizers move with nothing heard (the AT
Store screenshots, `pnpm atstore` at the repository root, play tracks this way).

```bash
cargo test -p locallibrary-core --test it         # the library's integration tests
cargo test -p locallibrary-core --test it sync::  # one area's
cargo test -p locallibrary --test it rpc::        # the sidecar's, in the CLI's
```

The fixtures in `crates/locallibrary/tests/fixtures/` are real rekordbox files from
rekordcrate (MPL-2.0), including a 3,886-track export database (see the README there); the
tests also use the vendored rekordbox-pdb's exports (MIT, `vendor/rekordbox-pdb/tests/data/`).
The tests cross-check what locallibrary writes against rekordcrate's independent parser. The
OneLibrary fixtures (`onelibrary/`, rekordbox's schema with synthetic tracks) are made by the
`sqlcipher` CLI, so reading is checked against an independent SQLCipher. An ignored test remakes
them: `cargo test -p locallibrary-core --test it remake_sqlcipher_fixtures -- --ignored`. With
`sqlcipher` installed, the tests that merge, clean, convert or edit a OneLibrary database also
have it check the result (loclib-testkit's `sqlcipher`); without it they skip that check, unless
`LOCALLIBRARY_REQUIRE_SQLCIPHER=1` is set, as in CI, which makes them fail.

Publishing is tested against a pretend data server on 127.0.0.1
(`crates/locallibrary/tests/support/mock_pds.rs`, shared with the CLI's tests): it keeps records,
checks each write's DPoP proof and hands out a DPoP nonce, and refuses on cue. It stands in for
Local Network's directory (HappyView's `getRecords`) and website (`requestIndex`, `getFlags`) too, so the
library's tests point both at it (`locallibrary::testing::directory_on_this_thread`) and the CLI's
(`Env::with_directory`); otherwise the CLI's tests find them at an address nothing answers at. The tests write the
session as files, or to an in-memory keychain, so none of them signs in to a real account,
touches the computer's keychain or goes on the network.

## Trying it on your own library

No test reads your rekordbox collection: a test build reads only the `master.db` that
`LOCALLIBRARY_MASTERDB` names, and refuses rekordbox's own. A `cargo test --release` of another
crate can't tell it's a test, so set `LOCALLIBRARY_MASTERDB=no-rekordbox/master.db`, a path with
nothing there, for those runs.

To try a change on your own library, work on a copy in a folder only you can read, and never point
the binary at the real one while you test:

```bash
mkdir -m 0700 ~/rb-copy ~/rb-copy/tmp
cp ~/Library/Pioneer/rekordbox/master.db* ~/rb-copy/   # with rekordbox closed; %APPDATA%\Pioneer\rekordbox\ on Windows
LOCALLIBRARY_MASTERDB=~/rb-copy/master.db TMPDIR=~/rb-copy/tmp cargo run --bin locallibrary -- collection tracks
```

The copy is your whole library, and `master.db` can hold rekordbox's cloud sign-in too. What
locallibrary decrypts to a file goes in a private folder in `TMPDIR`, and each run sweeps the
abandoned ones it finds there, so a `TMPDIR` of its own keeps all of it in the copy's folder.

To look inside the copy, open it with the `sqlcipher` CLI and rekordbox's passphrase, `DEFAULT_KEY`
in `crates/loclib-rekordbox-db/src/masterdb.rs`:

```bash
key=$(sed -n 's/^pub const DEFAULT_KEY: &str = "\(.*\)";/\1/p' crates/loclib-rekordbox-db/src/masterdb.rs)
sqlcipher ~/rb-copy/master.db "PRAGMA key = '$key'; PRAGMA cipher_compatibility = 4; SELECT count(*) FROM djmdContent;"
```

A plain copy (`sqlcipher_export`, or one locallibrary writes) is the library unencrypted. Keep it
in that folder, and delete the folder when you're done (`rm -rf ~/rb-copy`).

## Coverage

```bash
cargo coverage              # the tests under coverage, with a summary per file
cargo coverage --open       # and an HTML report
cargo hegel-coverage        # the property tests alone, against the same thresholds
```

`cargo coverage` is an alias in `.cargo/config.toml` for
[cargo-llvm-cov](https://github.com/taiki-e/cargo-llvm-cov) over nextest. It fails when line,
function or region coverage drops below the thresholds there, just under what CI measures on
Linux; raise them when coverage goes up. It
measures only the code that ships: unit tests live in a module's own `tests.rs` (`foo.rs` declares
`#[cfg(test)] mod tests;`, and the tests are in `foo/tests.rs`), which the alias leaves out with the
TUI's other test-only files (`props.rs`, `screens.rs`, `stories.rs`, `testing.rs`), `test_util.rs`,
loclib-testkit and the test plugin. Keep new
unit tests in those files, not inline. It needs `cargo-llvm-cov` and `cargo-nextest`, and the
`llvm-tools` that `rust-toolchain.toml` installs, found through rustup's `cargo`. Homebrew's Rust has no `llvm-profdata`, so with it installed put rustup's
proxies ahead of it on `PATH` (`$(brew --prefix rustup)/bin` for Homebrew's rustup).

`cargo coverage` builds a second, instrumented copy of the workspace, about 25 GB per checkout, so
check you have that free; `cargo llvm-cov clean --workspace` gives it back. Don't share one
`CARGO_TARGET_DIR` between checkouts or worktrees of this repository: cargo tells their packages apart
by path inside the workspace, which is the same in each, so one checkout can reuse another's builds
and test stale code. [sccache](https://github.com/mozilla/sccache) is the safe way to share
compiles. On a Mac, run it awake ([Long runs on macOS](../../.github/CONTRIBUTING.md#long-runs-on-macos)).

`cargo hegel-coverage` runs `cargo coverage` over only the `#[hegel::test]` tests, and so fails
below the same thresholds: the properties alone have to reach what the whole suite does. CI's
`hegel` job runs it on Linux, from the test archive. Code it reports as missed is code no property
reaches: a place where a new or wider generator would test more. It picks the tests by name, through
nextest's `hegel` profile (`.config/nextest.toml`), so every `#[hegel::test]` function is named
`prop_*` (the `hegel-test-name` ast-grep rule checks it), and the fixed examples beside them in the
`props_*` modules aren't. The scheduled workflow's `hegel` job runs the same tests through that
profile.

CI builds and runs its test archive with cargo-llvm-cov's `--continuous-mode`, which writes each
process's counters as it runs, so a child process a test kills keeps its coverage. The aliases leave it out because on macOS it also needs the
counters section page-aligned. To match CI there, add `--continuous-mode` and the `RUSTFLAGS` from
[cargo-llvm-cov's README](https://github.com/taiki-e/cargo-llvm-cov/blob/v0.9.4/README.md#collect-coverage-from-killed-processes).

Run one coverage run at a time in a checkout. Both commands build into the same
`target/llvm-cov-target`, and cargo-llvm-cov deletes the old build output there when it starts, so
a second run takes the binaries out from under the first one's tests. Those tests fail to start
(`failed to exec ... No such file or directory`) or can't find the `locallibrary` binary, and Hegel
saves no case for them. Any other cargo command in the same target folder can do it too: each one
replaces `target/debug/locallibrary`, even with nothing to rebuild. A second checkout has a
`target/` of its own, so runs there don't collide.

## Benchmarks

```bash
cargo bench -p locallibrary-core --bench library -- --save-baseline before   # on the code before a change
cargo bench -p locallibrary-core --bench library -- --baseline before        # after it: the change in each
cargo bench -p loclib-mixid --bench mixid -- matcher/find   # one group
```

Crates with work that grows with a library or a recording have
[criterion](https://bheisler.github.io/criterion.rs/book/) benchmarks in their `benches/`:
`locallibrary` (reading, querying, comparing, profiling, scanning, writing and converting exports
of 5k to 20k made-up tracks, and reading a snapshot of 20k files from the vault), `loclib-mixid` (fingerprinting, resampling, indexing and finding
tracks in a mix), `loclib-model`, `loclib-tracklist` and `loclib-interop` (over
`loclib_model::test_util::library`), `loclib-waveform` (a frame of each widget),
`loclib-sqlcipher` (decrypting a database, with and without a WAL), `loclib-anlz` (reading every
section of a track's analysis files, and writing its waveforms, cues and grid) and
`loclib-analysis`. `loclib-model` and `loclib-sqlcipher` need `--features test-util`. The first
`library` run builds its drives under `target/`, which takes about a minute. Compare on a quiet
machine and rerun anything close: a few percent is noise.

CI holds what can be counted exactly (binary size, allocations, instructions) to the budgets in
[`benchmarks/`](../../benchmarks/README.md), which only move down without saying why. Before you
raise one with a `Budget-Raise` line:

- Take the numbers from a build of the tree you push. A commit after the measurement moves them
  again, so the raise commit goes last, or a Budget raise row goes in the pull request's table once CI
  has measured the head. Rounding a size raise up to 16 KiB covers main's drift, not your own later code.
- Compare base and head on the same machine. Allocation bytes count path lengths, and macOS's
  temporary paths are longer than Linux's.
- Find what grew in a binary with [cargo-bloat](https://github.com/RazrFalcon/cargo-bloat):
  `cargo bloat --release -p locallibrary --crates` on base and head, and `-n 30` for functions.

## Property-based tests

The `props_*` modules in every crate's tests, and many of the unit tests beside the code, use
[Hegel](https://github.com/hegeldev/hegel-rust): each test states something that must hold for
every input, Hegel generates hundreds of inputs and, when one fails, shrinks it to the smallest
example. They run with `cargo test` like any other test. The bigger ones are model tests: random
sequences of edits to `export.pdb`, `exportExt.pdb`, OneLibrary cue rows, analysis files, whole
drives (plan, apply, undo) and the vault, checked after every step against an in-memory model and,
where it can, rekordcrate's independent parser. `props_sync` does the same for sync, push, pack
and merge, with the DJ's own files around the library and runs cancelled, or cut off as by a pulled
plug, at any progress checkpoint. The CLI's own, in `apps/locallibrary/tests/it/props_cli.rs` and
`props_rpc.rs`, run the built binary: every command with random arguments and flags against the
output contract, commands without `--yes` against the files they mustn't touch, edits against a
model, and the sidecar against the contract in `docs/rpc/`. `props_cli_human.rs` and
`props_cli_changes.rs` check that each command's text says what its `--json` says, on drawn drives
and stores; `props_cli_asked.rs` answers `setup`'s questions in a terminal and stops `watch` and
`vault serve` with Ctrl-C.

```bash
cargo test -p locallibrary-core --test it props_pdb::          # one module
HEGEL_SEED=7 cargo test ...                                    # repeat a run
cargo nextest run --stress-duration 10m -E 'test(props_pdb::)' # fresh inputs for ten minutes
```

To search harder, run the tests over and over as above, or raise `test_cases` in the test's
`#[hegel::test(...)]` for the run. Most tests set one, and it wins over `HEGEL_TEST_CASES`, which
only reaches the tests that don't.

A failure prints the shrunk example and a `#[hegel::reproduce_failure("…")]` line to replay it;
locally, failing examples are also kept in `.hegel/` in the crate's folder (ignored by git), under
a hash of the test's path (`it::props_pdb::...`), and tried first next time. Renaming a test
leaves them under the old hash, where nothing reads them, so turn the ones that matter into fixed
tests first: a `reproduce_failure` line that no longer fails panics, so it can't stay once fixed.
On CI (`hegel.toml`'s `ci` profile), every failing case also prints its draws and panic as it
runs, so a failure Hegel can't replay ("unconfirmed failure") still says what failed.

Pick from a list with Hegel's own `gs::sampled_from`, `subsequences`, `permutations` and `optional`
rather than by drawn index: they shrink better, and an index drawn up to a hard-coded number never
reaches what's added past it. `pnpm exec ast-grep scan` refuses one (CI runs it in
`repo-checks.yml`).

CI derandomises the runs, seeding each test from its name, so every pull request tries the same
inputs and a renamed test tries new ones. The scheduled workflow's `hegel` job runs the Hegel
tests over and over for 40 minutes a shard on fresh ones, and caches the failing examples it finds
for the next week's run.

## Fuzzing

The parsers for what a drive, an import or the network hands locallibrary have
[cargo-fuzz](https://github.com/rust-fuzz/cargo-fuzz) targets in `fuzz/` (from the repository
root): `pdb` (`export.pdb` and `exportExt.pdb`), `pdb_edit` (`PdbEditor`'s playlist, entry,
track string and history edits on the vendored fixtures, each read back and checked against a
model of what it changes), `anlz` (analysis files, and the rewrites of their paths, cues and
times), `mysettings` (the players' settings files), `tracklist`, `mp4` (MP4 and M4A atoms as
`vet_container` walks them, then symphonia opening and decoding what it lets through, and the
probe's format, health and length checks), `wav` (WAV headers of recordings, and the WAV and
AIFF chunks the Serato cue tag writer checks before writing into them), `aup` (Audacity projects:
the binary XML, the project it builds and its mixdown), `traktor` (Traktor's `collection.nml`,
the beat grids it lays down and what an import makes of it), `onelibrary` (`exportLibrary.db` and
its WAL: decryption, WAL replay and the library read from it), `masterdb` (rekordbox's
`master.db` once it's plain SQLite), `smartlist` (its intelligent playlists' rules),
`rekordbox_sync` (`playlists3*.sync`), `challenge` (the `WWW-Authenticate` headers and bodies of a
server refusing a plugin's token), `callback` (the request the sign-in reads on its loopback port),
`peers` (the requests, catalogs and snapshot manifests another computer sends) and `keybinds`
(someone else's published keys, as an import reads them, and each key read back from how it's
written). libFuzzer mutates the test fixtures (and `fuzz/seeds/` for formats whose tests keep their
examples inline; `pdb_edit` grows its edit sequences from nothing) looking for a panic, a hang or a
runaway allocation. The `pdb` and `anlz` aliases also hand libFuzzer a dictionary from `fuzz/dicts/`
(the tags, page types and other values the readers branch on), so it gets past a header without
guessing four bytes at once. `fuzz/` is a workspace of its own and needs nightly:

```bash
rustup toolchain install nightly --component rust-src && cargo install cargo-fuzz --locked
cargo +nightly fuzz-anlz                                    # until it finds something; Ctrl-C stops it
cargo +nightly fuzz-pdb -max_total_time=300                 # libFuzzer options after the target
cargo +nightly fuzz run anlz fuzz/artifacts/anlz/crash-...  # replay a crash
```

What reaches new code is kept in `fuzz/corpus/<target>/` and a crash's input in
`fuzz/artifacts/<target>/` (both ignored by git). A crash is a bug in the parser: fix it there
(in `vendor/rekordbox-pdb`, with an entry in its `PATCHES.md`) and add the minimized input
(`cargo +nightly fuzz tmin <target> <file>`) as a test beside the parser's others.

Each target starts with the paths of what it fuzzes, a `// paths: <glob>` line each (globs from the
repository root, as `ci.yml`'s filters have them): the target itself, its seeds and dictionary, and
the code it reaches, down to the modules where it goes through `crates/locallibrary`. Its `// coverage:
<glob>` lines name the files its coverage is measured over: the code it can reach, without the
callers and shared models its paths name only so a change to them runs it. Tests, props and Markdown
under them never count. Its `// floor: lines <percent> regions <percent>` line is the least of that
its corpus may cover, set about a point under what it reaches, since the weekly corpus moves. Raise
it when new seeds reach more. `pnpm test:tools` fails a target without paths, coverage lines or a
floor, a glob that matches no file, and a measured file its paths leave out.

CI runs targets through their `fuzz-<target>` aliases, several at once (`.github/actions/fuzz`), so
a new target needs its alias and its paths and nothing in the workflows. The scheduled workflow
runs each for five minutes, minimizes what it grew and keeps that as the `fuzz-corpus` artifact for
90 days, which outlasts the weeks it skips; when GitHub won't hand over the last one, it keeps none,
so that stays the newest. The weekly run and a pull request's both upload the input of any crash
(`fuzz-artifacts`), and only a crash fails the job. To start from the kept corpus locally,
`gh run download <run> -n fuzz-corpus -D fuzz/corpus`.

A pull request runs only the targets whose paths it changes (`node tools/fuzz/cli.ts select
origin/main` lists them; a change to `fuzz/Cargo.toml`, its lockfile, `.cargo/config.toml`, the
fuzz actions, `locallibrary-ci.yml` or `tools/fuzz/` picks every target): each for a minute from that corpus, and a replay
of the corpus without fuzzing (`cargo +nightly fuzz coverage <target> <folders>`, the folders its
alias names) for its coverage of the code its header names. The weekly run replays every target the
same way and keeps the numbers, and the pull request's comment compares with them; so does the
next weekly run, whose summary and issue warn of a drop. A drop only warns, but a target below its
floor fails the run, once there are weekly numbers to compare with. The HTML reports
are in the `fuzz-coverage-html` artifact (weekly) and `fuzz-coverage-report` (pull requests).

A replay runs a target's corpus as several processes at once, so what a target covers can't depend
on what the other processes are doing or what's in the temporary folder. `masterdb` and
`onelibrary` make decrypted copies' folders, so each process runs its one sweep of abandoned
folders at start, over a temporary folder of its own (`fuzz/src/lib.rs`, where code more than one
target needs goes).

The SQLite seeds are made from files in the repository, with the `sqlite3` CLI (OneLibrary's
plain one with SQLCipher's 80 reserved bytes a page, as `exportLibrary.db` has):

```bash
sqlite3 fuzz/seeds/masterdb/master.db '.read fuzz/seeds/masterdb.sql'
sqlite3 fuzz/seeds/onelibrary/plain.db '.filectrl reserve_bytes 80' \
  '.read crates/loclib-rekordbox-db/src/onelibrary/schema.sql' '.read crates/locallibrary/tests/fixtures/onelibrary/wal.sql'
cat crates/locallibrary/tests/fixtures/onelibrary/wal.db{,-wal} > fuzz/seeds/onelibrary/with-wal.db
```

`fuzz/seeds/onelibrary/non-utf8-column.db` is a crash the target found (LOC-1172), kept as it was
found: a column named with bytes that aren't UTF-8, which panicked rusqlite.

## Exploring the TUI and the mix report

[Bombadil](https://github.com/antithesishq/bombadil) drives the TUI in a terminal and the mix
report in headless Chrome with random keys, clicks and resizes, checking properties over time
(`bombadil/tui.ts`, `bombadil/report.ts`): the header and footer are always drawn, the deck stays on
screen, `g` and a letter switches views, help opens and closes, a typed line keeps its cursor in view, edits finish, the report's
counts agree and its player stays consistent. macOS and Linux only, with the Node in `.node-version`:

```bash
cd bombadil && npm ci       # from this folder
node tui.mjs                # 2 minutes; TIME_LIMIT=30m node tui.mjs for longer
node report.mjs             # needs Chrome: npx -y playwright@1.63.0 install --only-shell chromium
```

`tui.mjs` runs the TUI on a throwaway copy of a fixture drive with `LOCALLIBRARY_VOLUMES` pointing
at the folder that holds only that copy, an empty vault, `open` stubbed out and a home and
working folder of its own, so files it writes stay in the run's folder; it lets the run write
edits to that copy and checks afterwards that the drive still reads. `report.mjs` writes
synthetic audio for a fixture drive's tracks, records a "set" from four of them
(`make-mix.mjs`), has `locallibrary mix` identify it and explores the report it writes. Both
print where the trace went; add Bombadil options after the script name (`node tui.mjs --columns 80`).

## The widgets in Storybook

The web app's Storybook has the player's widgets under **Terminal**: the waveforms, cue lane,
phrase strip, spectrum, scope and pictures from loclib-waveform, and the deck's beat and phrase.
`src/tui/ui/tests/stories.rs` draws each one alone, from the demo drive's second track, through crossterm,
and keeps the bytes in `apps/web/src/lib/tui/captures/` (`.ansi` for a still, an asciicast `.cast`
for one that moves, in the dark and light palettes). Storybook writes them into xterm.js and
asciinema-player. The test fails when a capture isn't what the widget draws now, or when a
loclib-waveform widget has no story, so a change to how one draws shows up as a capture diff.
Update them with:

```bash
LOCALLIBRARY_BLESS=1 cargo nextest run -p locallibrary -E 'test(/tui::ui::tests::stories::/)'
```

A new story is an entry in `stories()` there and a `<Story>` in `apps/web/src/lib/tui/`, which
`pnpm lint` checks for.

Their screenshots are drawn in the pinned Chromium that
`apps/web/.storybook/screens-browser.setup.ts` runs with Playwright's `run-server` in Docker on an
x64 machine or in CI. Its flags are `SCREENS_BROWSER_ARGS` in `screens-browser.ts` beside it,
which the test run sends with each launch and the server takes, since it runs with `--unsafe`.
After changing one, check from a story's test that it took: the
user agent says which browser drew the story, and what the flag changes says whether Chromium got
it (`window.devicePixelRatio` for `--force-device-scale-factor`, the WebGL renderer for
SwiftShader). On any other machine, such as an Apple silicon Mac, the stories run in its own
Chromium and their screenshots aren't compared (see apps/web's README).

## Changing what the vault keeps

People run more than one version against the same vault: an older copy on another computer, a
release they went back to, a peer fetching from a newer one. A file one version writes has to stay
readable by the versions before it, or say plainly that it needs a newer one. Format changes follow
[Cargo's lockfile versions](https://doc.rust-lang.org/cargo/CHANGELOG.html), in three steps:

1. **Read support ships first.** A release learns to read the new form (a field, a `FileClass`, an
   enum value) and keeps writing the old one. Bump `MANIFEST_READER` in
   `crates/locallibrary/src/vault.rs` in that release.
2. **Writers say what they need.** A manifest that uses the new form sets its `min_reader` to the
   reader that understands it. Older versions refuse it with a message to update, instead of
   failing on a key they don't know (`Snapshot` and `FileEntry` refuse unknown keys) or reading
   it wrong. A manifest that doesn't use it keeps the old `min_reader`.
3. **The default flips many releases later**, once the versions that can't read it are old enough
   to stop caring about. Until then the new form is opt in.

A few things to keep in mind:

- A snapshot's id hashes its `FileEntry` list (`Snapshot::compute_id`). A new `FileEntry` field
  must be left out of the JSON when it has its default (`skip_serializing_if`). Otherwise every
  snapshot saved before it gets a new id and `vault verify` calls them all damaged.
  `a_snapshot_keeps_its_id` in `crates/locallibrary/src/vault/tests.rs` pins one.
- A new `FileClass` is a new form like any other: older versions have no fallback for it.
- `vault.json` (`VAULT_FORMAT`) and a drive's `.locallibrary/state.json` (`STATE_FORMAT`) work
  the same way for the whole vault and the whole drive. Bump them only for a change no
  `min_reader` can express, since an older version then can't open the vault or drive at all.
- `snapshots.idx` is a cache of each snapshot's details, rebuilt as snapshots are read. Bump its
  `FORMAT` in `crates/locallibrary/src/vault/index.rs` when what a line holds, or how a detail
  is worked out, changes. It needs no steps: an older file is dropped and rebuilt.

## Releasing

[dist](https://axodotdev.github.io/cargo-dist/) builds releases (`dist-workspace.toml` at the
repository root, `.github/workflows/locallibrary-release.yml`) when a version tag is pushed:

1. Move the lines in each file in `changes/` but its README under the same heading in
   Unreleased in `CHANGELOG.md`, and delete those files. Then rename "Unreleased" to the version
   and date (`## [0.2.0] - 2026-11-02`) and start a new "Unreleased" above it. The GitHub Release
   takes its notes from that section.
2. Bump `version` in `[workspace.package]` in the root `Cargo.toml` (the CLI's and the plugins'
   version; the loclib crates have their own, see below), and in the path dependencies on the
   core and the plugins that state it, in `apps/locallibrary/Cargo.toml` and `fuzz/Cargo.toml`,
   since `^0.1.0` matches neither a new minor version nor a prerelease of the same one. Run
   `cargo check`, and `cargo metadata --manifest-path fuzz/Cargo.toml` for fuzz's, so the
   lockfiles follow. Then run `pnpm -C apps/web locallibrary:version`, which writes the
   version `/tools/locallibrary` shows (a prerelease leaves it alone), and commit.
3. Tag the commit `<package>-v<version>`, the one tag rule for every release in the repository
   ([ADR 0005](docs/adr/0005-the-app-gets-the-plain-name.md)), and push the tag:
   `git tag locallibrary-v0.2.0 && git push origin locallibrary-v0.2.0`. dist refuses a tag that
   isn't the package's version. Only tags that start with `locallibrary` release it
   (`tag-namespace` in `dist-workspace.toml`), so the repository's other apps can tag their own.
   A version with a suffix (`0.2.0-beta.1`, tagged `locallibrary-v0.2.0-beta.1`) is a prerelease,
   which leaves the Homebrew formula alone. A release fails unless every secret below is set,
   the tap's included; a prerelease warns and ships unsigned where a signing secret is missing.
4. For 0.1.0, the first version with installers, once its GitHub Release is out and the formula
   is in the tap: lead with the installers. In `README.md`'s Install, put the first command below
   and Homebrew's in place of the build steps, keeping `locallibrary --version`. In
   `docs/install.md`, put all of it first under Install, with building from source after it under
   `### Build from source`. Then turn on the `locallibraryInstallers` flag, which shows the same
   commands on `/tools/locallibrary`.

   ````markdown
   Each version of locallibrary is a [GitHub Release](https://github.com/cutenode/localnetwork/releases)
   with `locallibrary` for macOS (Apple silicon), Linux (x86_64) and Windows (x86_64), and
   installers for it. The Linux and Windows builds are experimental and untested on hardware (see
   [Platforms](#platforms)).

   ```bash
   # macOS and Linux
   curl --proto '=https' --tlsv1.2 -LsSf https://github.com/cutenode/localnetwork/releases/latest/download/locallibrary-installer.sh | sh

   # Homebrew
   brew install cutenode/tap/locallibrary
   ```

   ```powershell
   # Windows
   powershell -ExecutionPolicy Bypass -c "irm https://github.com/cutenode/localnetwork/releases/latest/download/locallibrary-installer.ps1 | iex"
   ```

   The shell and PowerShell installers put `locallibrary` in `~/.local/bin` (`%USERPROFILE%\.local\bin`
   on Windows), or in `$XDG_BIN_HOME` when that's set, and add it to your `PATH`. The macOS and
   Windows binaries are signed. The Linux build needs glibc 2.35 or newer (Ubuntu 22.04, Debian 12)
   and ALSA's library (`libasound2`, which desktops already have) for the player's audio.
   ````

The workflow builds an archive for each of macOS (Apple silicon), Linux (x86_64 glibc) and
Windows (x86_64), plus `locallibrary-installer.sh`, `locallibrary-installer.ps1` and a
Homebrew formula, creates the GitHub Release with all of them and pushes the formula to the tap.
On pull requests that change a `Cargo.toml`, `dist-workspace.toml`, `rust-toolchain.toml`,
`.github/build-setup.yml`, `.github/actions/install-dist`, `.github/actions/unsigned-windows`
or the workflow itself, `locallibrary-ci.yml`'s lint job runs `dist plan`, which checks the
configuration, then plans again with Windows signing taken out, as every build does. Its signing
job signs an archive dist fakes with a stand-in signer, as a release signs Windows, when a pull
request or a merge queue group changes `dist-workspace.toml`, `.github/actions/install-dist`,
`tools/dist-repack` or either workflow.
`locallibrary-release.yml` is dist 0.33.0's generated workflow with hand-written additions listed
at its top, so `dist-workspace.toml` sets `allow-dirty = ["ci"]`. After changing the dist
configuration or upgrading dist, regenerate the file (`dist generate --mode=ci`, with
`allow-dirty` removed for the run) and carry the additions over. Upgrading dist also takes the new
version and its archives' checksums in `.github/actions/install-dist/action.yml`.

Each archive has `THIRD-PARTY-NOTICES.md` next to `LICENSE`: the licences of the crates the binary
is built from, among them the vendored rekordbox-pdb's (loclib-pdb), which `template.pdb` is under too. The
build jobs write it with `cargo notices` ([cargo-about](https://github.com/EmbarkStudios/cargo-about),
set up in the root's `about.toml` and `about.hbs`) before dist builds, and the Homebrew formula
installs it in `share/locallibrary`. `about.toml` accepts the licences `deny.toml` allows, which
`pnpm policy` checks, and `locallibrary-ci.yml`'s deny job writes the notices on pull requests
that change the lockfile or their configuration. To see what it writes, run `cargo install
--locked cargo-about` and then `cargo notices`, which writes `THIRD-PARTY-NOTICES.md` at the root.

The installers put `locallibrary` in `$XDG_BIN_HOME`, or `~/.local/bin` when that isn't set
(`install-path` in `dist-workspace.toml`).

The signing and tap secrets live in the `release` environment, which deploys only from
`locallibrary-v*` tags, not in the repository's secrets. `tools/release-signing.sh` lists which
are set, and sets them (`azure`, `apple`, `tap`). Both certificates are in the maintainer's own
name.

- macOS signing and notarization, with an Apple Developer Program membership. dist runs
  `codesign` with the hardened runtime before archiving, then the workflow sends each binary to
  Apple's notary service. A macOS binary that isn't signed is refused when it was downloaded with
  a browser, until its quarantine flag is removed (the installers and Homebrew don't set it).
  - `APPLE_CERTIFICATE`: a Developer ID Application certificate and its private key, exported
    from Keychain Access as a `.p12` and base64-encoded;
  - `APPLE_CERTIFICATE_PASSWORD`: the password the `.p12` was exported with;
  - `APPLE_SIGNING_IDENTITY`: the certificate's name, `Developer ID Application: Name (TEAMID)`;
  - `APPLE_API_KEY`: an App Store Connect API key with the Developer role, the contents of its
    `AuthKey_<key id>.p8` file;
  - `APPLE_API_KEY_ID`: the key's ID;
  - `APPLE_API_ISSUER`: the issuer ID shown above the keys list.
- Windows signing, through Azure Artifact Signing: the account, endpoint and certificate profile
  named under `[dist.azure-windows-sign]` in `dist-workspace.toml`, with a Public Trust profile.
  `build-local-artifacts` builds Windows unsigned. The `sign-windows-artifacts` job then signs the
  bare `locallibrary.exe`, `repack-windows-artifacts` puts it back in its archive and writes the
  archive's checksums again (`tools/dist-repack`), and the `sign-artifacts` job signs the
  PowerShell installer. Only the two signing jobs sign in to Azure through GitHub's OIDC token,
  and they run none of the repository's code and build nothing, so no dependency's build script
  runs beside the token (`tools/policy/oidc.rego`).
  These name an identity and aren't passwords:
  - `AZURE_CLIENT_ID`: the app registration whose federated credential trusts the `release`
    environment, with the Artifact Signing Certificate Profile Signer role on the account;
  - `AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID`: where the account is.
- The Homebrew tap, the `cutenode/homebrew-tap` repository, and `HOMEBREW_TAP_TOKEN`: a
  fine-grained token that can write to its contents. A prerelease doesn't need it, as it never
  touches the tap.

Setting only some of a group of three (the certificate's, or the API key's) fails even a
prerelease, rather than shipping it half done. The plan job's check is `tools/release-secrets.sh`,
tested by `tools/release-secrets.test.ts`.

Once signed, each macOS binary has to pass `codesign --verify --strict` and Apple's notary
service, and `locallibrary.exe` and the PowerShell installer a valid Authenticode signature, or the
workflow fails. SmartScreen also weighs a certificate's download history, which CI can't check. On
a release candidate, download the archive and the installer on a Windows computer, and the archive
on a Mac with a browser, and open each.

## Releasing crates

The loclib crates go to crates.io, each with its own version, through
[release-plz](https://release-plz.dev) (`release-plz.toml`) and
`.github/workflows/loclib-release.yml`. The workflow publishes with crates.io's trusted
publishing, so no crates.io token is stored anywhere.

1. `release-plz update` (`cargo install release-plz`) bumps the version of each crate that
   changed since its last release, from the conventional commits that touched it, and writes
   them into the crate's `CHANGELOG.md`. While a crate is 0.x a breaking change moves the minor
   version and anything else the patch; from 1.0 a `feat` moves the minor and a breaking change
   the major. Open a pull request with what it changed.
2. When it merges, the workflow publishes each crate whose version crates.io doesn't have yet,
   dependencies first, and tags it `<crate>-v<version>`.

crates.io takes a crate's first version only from a token, and only then lets it trust a
workflow. So for a new crate, or for all of them the first time, run
`node tools/crates-io/cli.ts status` to see what's missing and `node tools/crates-io/cli.ts setup`
to fix it. Until then the workflow publishes nothing, and its notice names the crates crates.io
doesn't have. Setup checks the names and runs `cargo publish --dry-run` over the new crates first,
and changes nothing if either fails. Then it sets up the `crates-io` environment (deploys from
`main` only), publishes the crates crates.io doesn't have, has every crate trust the workflow, and
turns on "require trusted publishing" so a token can't publish them again. Make the token it asks
for at <https://crates.io/settings/tokens/new>: limited to `loclib-*`, with the scopes
`publish-new` and `trusted-publishing`, expiring soon; delete it afterwards. Setup stops before
changing anything unless the token is from an account in `OWNERS` and has `trusted-publishing`.
The environment needs `gh` signed in as a repository admin.

`node tools/crates-io/cli.ts check` is the name check on its own. Pull requests that change a
crate's `Cargo.toml` or add a crate run it, and `node tools/crates-io/cli.ts package`, which runs
`cargo package` over the crates without building them. The name check fails when any spelling of
a crate's name is on crates.io and the crate isn't ours there, under its exact name with an owner
in `OWNERS` (`tools/crates-io/names.ts`): crates.io counts `loclib-aup` and `loclib_aup` as the
same name. A crate crates.io doesn't have yet gets a warning to run setup.
