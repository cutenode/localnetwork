# Performance budgets

`budgets/` lists each number we hold locallibrary and the website's client bundle to, one file per area, so branches don't collide
on a shared list. Every number is one a run gives exactly: bytes, allocations, instructions under
cachegrind, the names of the packages the CLI links. Wall-clock time on a shared runner isn't, so
it's never gated on; `cargo bench` and CodSpeed still track time and instructions weekly
(`.github/workflows/locallibrary-bench.yml`).

The files hold no limits. A pull request is held to how much it grows each number over the commit
it merges into, so main's own growth never turns it red and it never edits these files.

| area | what it holds | measured by | when |
| --- | --- | --- | --- |
| `alloc` | allocations and bytes of reading, filtering, comparing and planning | `crates/locallibrary/tests/counters.rs`, in the `budgets` job of `locallibrary-ci.yml` | every pull request that runs the Linux jobs, and merge queue groups |
| `export` | what writing a library to a blank drive asks of the filesystem: files and folders made, renames, flushes, writes and their size | `crates/locallibrary/tests/export_counters.rs`, in the same job, under `strace` | the same |
| `tui` | allocations and bytes of a frame of the player, for the Library view, the Deck layout, the Drives view and the Prepare view | `apps/locallibrary/src/tui/frames/tests.rs`, in the same job | the same |
| `deps` | the names of the packages linked into the default CLI on Linux, whatever their version | `cargo tree`, in `.github/actions/release-budgets` | weekly, by hand, merge queue groups, and pull requests that change a manifest, the lockfile, the Rust that ships or how it's measured |
| `size-x86_64-unknown-linux-gnu` | release binary and archive | `.github/actions/release-budgets` | the same |
| `cli` | instructions of everyday commands on the 3,886-track fixture, less a run of `/bin/true` on the same runner: the loader and libc starting, which counts differently on different runners' CPUs. Each runs with only the environment it needs (`tools/budgets/cachegrind.sh`), since the environment's size moves the count by thousands, with fixed random bytes, one rayon worker, one malloc arena and threads run in turn, since hash seeds and the order threads allocate in moved it by up to 209,128 between runs (LOC-1530), and with plugins' checks off, which `check` and `doctor` would otherwise hand the whole library to | the same | the same |
| `tui-instructions` | instructions of a frame of the player's draw, for the same views, counted inside the frame test's `frame` alone, so not setting the player up or the audio before each frame. Its blocks come from an allocator of the test's own and its byte compares from a `memcmp` of its own on Linux, so the heap the setup left doesn't move the count, and each view is counted twice and fails when the two differ, uploading the two runs' callgrind profiles as the `frame-profiles` artifact | the same, running the `tui` test, as a second job beside the dist build's (`job: release-frames`) | the same |
| `tui-debug-instructions` | instructions of a frame of the player for the same views in the debug profile, which catch a regression and aren't what a user's frame costs. Counted as `tui-instructions` is | `tools/budgets/frame-instructions.sh`, on the `unit` test binary of the archive the `budgets` job runs | every pull request that runs the Linux jobs, and merge queue groups |
| `web` | the website's JavaScript every page loads, the largest page's own on top of it, and all its CSS, uncompressed | `apps/web/scripts/bundle-sizes.ts`, after `pnpm test:build` in the `verify` job of `web-ci.yml` | pull requests and merge queue groups that change the website, and pushes to main |
| `size-<other target>` | release binary and archive, recorded in the run's summary with no base to compare with | `locallibrary-scheduled.yml`'s `release-build` | weekly and by hand |

## Growth, not limits

Each metric has an `allowance` in its own unit: how much a pull request may grow it without saying
so, sized to the measurement's run-to-run noise. A pull request's run compares what it measures
with its base, the commit its merge commit sits on (`HEAD^1`), and fails a metric that grew by more
than its allowance. Getting smaller always passes. For a list of names, the growth is the names that
are new.

The base's numbers come from the CI run that measured that commit, or the nearest commit before it
on main that changed none of what the job measures (`tools/budgets/baseline.ts`, which reads
`ci.yml`'s paths filter for the job and lists the job's artifacts once). Merge queue groups measure
what the `budgets` job does and run `release-budgets`, and a group's head becomes main, so a commit
has its numbers when it lands. The artifacts keep the repository's default retention. When no run
measured the base, the job measures it too and says so in a notice. It does the same when the
commit it judges counts with other scripts than the base did (`tools/budgets/*.sh` or the release
action), so a change to how counts are made moves the base and the head alike and needs no raise.

`release-budgets` also measures the base itself when its head is over only on instruction counts
against another run's numbers, and judges against those instead (`tools/budgets/cli.ts remeasure`,
LOC-1232). glibc picks its string functions by the CPU, and CI's runners have Intel and AMD ones,
so a command counts a few thousand instructions apart from one runner to the next: enough to break
an exact raise sized on another runner's numbers. The second build takes 14 to 24 minutes, paid
only on a run that would fail otherwise. A size or a new package fails without it, since no runner
moves those. The run's summary says which base each table was judged against.

A pull request's merge commit has to sit on a base with its branch's current `tools/budgets/`
(`tools/budgets/cli.ts current`), or the job fails before measuring: GitHub's merge commit can be
on an old base, which would check with old tooling. [What CI runs](../.github/CONTRIBUTING.md#what-ci-runs)
says how to get a new one (the message gives the command).

A merge queue group runs `release-budgets` on its pull request and the ones ahead of it in the
queue together, against main's tip as the group's run started, and allows each of them its
allowance, so two that each passed alone can't land over together, and one that grows back what the
one ahead shrank still passes. The website's sizes are held the same way.

Growing a metric past its allowance on purpose takes a `Budget-Raise` trailer on one of the pull
request's commits, saying by how much in the metric's unit and why. Git reads trailers only from a
message's last paragraph, so a blank line between `Budget-Raise` and a `Co-Authored-By` after it
hides the raise. A commit of its own does it:

```bash
git commit --allow-empty -m 'chore(budgets): make room for the Opus decoder' \
  --trailer 'Budget-Raise: size-x86_64-unknown-linux-gnu/locallibrary +409600: the Opus decoder'
```

The failure says the raise it needs. For a release binary or archive (the `size-*` areas), the
amount rounds up to a whole 16 KiB (16384 bytes): a binary moves by a few hundred bytes with most
changes to main, and an exact raise would fail again after the next merge of main. Every other
metric gets the exact amount. Raises add up, on top of the allowance. In a commit, review covers a
raise, and the merge queue reads the trailers of every pull request in a group. A package name
counts as 1, so a new crate takes `Budget-Raise: deps/locallibrary +1: <why>`.

Widening an allowance or dropping a metric takes a trailer naming it too (`+0` will do), which the
`budgets` job checks with `tools/budgets/cli.ts raises`.

A Budget raise row in the table at the end of the pull request's body (`| Budget raise | <metric>
+<amount>: <why> |`, [CONTRIBUTING](../.github/CONTRIBUTING.md#issues-and-planning)) counts the same
as a trailer. The merge queue reads each body from the API. A pull request's budget jobs read it from
the run's event on the first attempt and from the API on a re-run (`tools/pull-request.sh`). So after
a budget-only failure, add a row with what the failure names and use "Re-run failed jobs", which
reruns only the budget jobs, with no push. A trailer keeps the raise in the history, and a row keeps
it only in the pull request.

A pull request's run doesn't measure what an earlier run of it already measured, so an empty
`Budget-Raise` commit or a rerun after a body edit takes minutes, not a release build. The `budgets`
and `release-budgets` jobs save their measurement in the Actions cache under a key
(`tools/budgets/key.ts`) of every file the measurement reads, by path, mode and content: what the
`locallibrary_budgets`, `locallibrary_release`, `locallibrary_md`, `locallibrary_readmes` and `ci`
filters select. The key also covers the runner (`tools/budgets/runner.sh`): its image, kernel,
Rust toolchain and valgrind and strace versions, and for `budgets` the image the test archive was
built on. A run with the same key restores those numbers and skips the build and the measurement.
Judging always runs fresh: the base's numbers, the trailers, the body and the allowances. A miss
measures as before. Merge queue groups and pushes to main always measure, since main's numbers come
from them, and only pull requests save to the cache, so a pull request reads only its own.

A base the job measures itself is saved the same way, under a key of its own inputs and of the
measuring commit's `tools/budgets/`, `.github/actions/` and workflow. In `release-budgets`, a
base measured because the head was over against another run's numbers is keyed by the head's key
too, so it's only judged against the head measured beside it, on the same runner. Before
`tools/budgets/cachegrind.sh` fixed what moves a count between runs, measuring the base again on a
rerun against a head the cache kept moved the growth by 19,077 instructions with nothing changed
(LOC-1530), and an exact `Budget-Raise` failed again. A count can still move by about 2,000, far
under any allowance but enough to break an exact raise.

The key leaves out the runner's CPU, since a fresh run lands on any runner and its base was measured
on another anyway. So a rerun on the same inputs gets the same numbers back, not a new draw. To
measure again, delete the entry the run's notice names with `gh cache delete <key>`. The website's
sizes aren't reused: they come from the build `pnpm test:build` checks either way.

To run the check yourself, download a run's measurements and its base's:

```bash
gh run download <run> -n budgets -D target/budgets
gh run download <base-run> -n budgets -D target/budgets-base
node tools/budgets/cli.ts check pull-request target/budgets-base target/budgets
```

## Creep and noise

Each pull request is held to its own growth, so many small ones can still add up. The weekly
`budget-creep` job in `repo-scheduled.yml` lays out what the merge queue's and main's runs measured
over the week (`tools/budgets/points.sh`) and sums each metric's growth with `tools/budgets/cli.ts
creep`: how much `Budget-Raise` lines declared, in trailers and in the merged pull requests' bodies,
how much came in under allowances, and the pull requests that grew it most. It fails, which opens a
`scheduled-failure` issue, when a metric's undeclared growth passes five allowances.

An allowance is only as good as the noise under it. The weekly `noise` job in
`locallibrary-bench.yml` measures one commit five times over (`tools/budgets/measure-archive.sh`
and `tools/budgets/measure-release.sh`) and fails a metric whose runs spread over half its
allowance, with `tools/budgets/cli.ts noise`. Widen that allowance, with a `Budget-Raise: <metric>
+0: <why>` trailer.

A whole command's instruction count also moves when code it never runs changes, because the
binary's layout and inlining shift with it. Each of `cli`'s metrics keeps that shift as `noise`: the
most a merge group that changed none of the command's code moved it, read from the merge queue's
`release-budgets` artifacts. `tools/budgets/allowances.test.ts` fails an allowance under twice its
`noise`. When a group moves a command further without touching it, raise both (LOC-1435).

## Adding a metric

Add it to its area's file with an `allowance` and a sentence on what it measures, and write it to
`<area>.json` where its job measures into. Until a base has it, any number passes. A new area is a
new file whose `job` says which job measures it; nothing else lists areas. `budget.schema.json`
says what a file may hold.
