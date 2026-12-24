# CI's layout is written down, and a change to it names both costs

Every pull request, merge queue group, push to `main` and nightly run shares one pool of 20 GitHub runners, and GitHub often has only about 5 macOS arm64 runners free for it. Since October, CI's layout (which job runs on which event and OS, in how many parts, with which cache) has changed direction several times. Each change measured one cost against that week's layout, such as runner minutes, dequeues, macOS capacity or GitHub's 10 GB cache limit. Nothing recorded the other side, so a later change measured the other cost and turned it back. This ADR records the layout as of `main` at [`ec8f7f702`](https://github.com/cutenode/localnetwork/tree/ec8f7f702479ced0b4a570271c7fa6027cf91ba9) and why, and sets one rule for changing it.

## The rule

A pull request that changes CI's layout links this ADR, and its body says:

- what it replaces, with the commit or pull request that set it;
- what it saves and what it costs, each with numbers from a run;
- why the earlier choice was made, and why that reason no longer holds.

It updates the section below that it changes in the same pull request, or supersedes this ADR with a new one. The layout means: which jobs run on pull requests, merge groups, pushes to `main` and the nightly; each OS's job shape (shards, which steps share a job); the merge queue's settings in [`protect-main.json`](https://github.com/cutenode/localnetwork/blob/ec8f7f702/.github/rulesets/protect-main.json#L36-L45); the coverage floors in [`.cargo/config.toml`](https://github.com/cutenode/localnetwork/blob/ec8f7f702/.cargo/config.toml#L18); which caches exist and which runs write them; and where the Hegel coverage runs.

## The layout

| Event | What runs | Why |
| --- | --- | --- |
| Pull request | Linux only: locallibrary's lint, Windows clippy cross-compiled, the instrumented build, 3 test shards, coverage, Hegel coverage, fuzzing, msrv and cargo-deny, plus release-budgets when the Rust that ships changes. The website's integration, e2e and Docker tests, the lexicons, commit messages, diagrams and dependency review. A job an earlier run of the pull request passed on the same inputs is skipped. `queue-checks` adds Windows and `all-os` adds Windows and macOS. | macOS and Windows are the costliest jobs in the pool ([LOC-1327](https://linear.app/localnetwork/issue/LOC-1327)). |
| Merge group | macOS as one `all` job; Windows as 2 test shards and a `lint` job, unless the pull request passed it on the same files; Hegel coverage unless the pull request passed it on the same inputs; budgets, release-budgets, the release build, CodeQL, the website's verify and Lighthouse jobs, localtoolbox's and atstore's checks, the workflow lint, the policies, spelling and links. No Linux shards and no coverage job. | The group runs the commit that becomes `main`. |
| Push to `main` | What pull requests compare with: the website's and localtoolbox's coverage and sizes, the Rust and Docker caches when what they're keyed on changed, and CodeQL. Then it prunes the caches those replaced and fast-forwards `production`. | Its commit already passed as a group. |
| Nightly ([`locallibrary-cache.yml`](https://github.com/cutenode/localnetwork/blob/ec8f7f702/.github/workflows/locallibrary-cache.yml#L1-L12)) | Windows `other-os`, which saves its cache; release-budgets' builds; the CLI's `props_cli_*` properties on macOS; the apt caches; a check of the cache's total size. | Keeps `main`'s caches warm, and runs what the group's macOS job leaves out. |

The merge queue builds 2 groups at once and merges up to 5 entries, all green, with a 120-minute check timeout ([`protect-main.json`](https://github.com/cutenode/localnetwork/blob/ec8f7f702/.github/rulesets/protect-main.json#L36-L45)).

## What sets landing speed

A pull request lands when its group passes, and the group's longest job is macOS `all`: clippy, the doctests and every test but `props_cli_*`, on a 3-core runner, compiling cold ([`locallibrary-ci.yml`](https://github.com/cutenode/localnetwork/blob/ec8f7f702/.github/workflows/locallibrary-ci.yml#L1061-L1101)).

- In [job 159683298809](https://github.com/cutenode/localnetwork/actions/runs/51656086523/job/159683298809) it ran 52.7 min after 20.9 min waiting for a runner, and its group took 95 min. About 22 of the 52.7 min was compiling (clippy 4m 57s, the doctest build 5m 25s, nextest's build 12m 20s), and the tests ran 28.6 min.
- In [run 51656083494](https://github.com/cutenode/localnetwork/actions/runs/51656083494) it ran 54.8 min after 20.8 min waiting, and the group took 105 min.
- Windows' last shard finished 18 to 36 min before macOS in all 5 groups on 2026-12-24 that ran both ([51571198536](https://github.com/cutenode/localnetwork/actions/runs/51571198536), [51615192606](https://github.com/cutenode/localnetwork/actions/runs/51615192606), [51637041733](https://github.com/cutenode/localnetwork/actions/runs/51637041733), [51656083494](https://github.com/cutenode/localnetwork/actions/runs/51656083494), [51656086523](https://github.com/cutenode/localnetwork/actions/runs/51656086523)), and Hegel takes 20 to 21 min in a group. Neither sets a group's time.

So each second a test takes on macOS adds about a third of a second to its group (nextest runs three at a time on the 3-core runner), and a change that only speeds up Linux or Windows in a group doesn't speed landing. Queue wait is the other half: over the 43 runs that finished on 2026-12-24, jobs waited 4,826 job-minutes for a runner against 4,417 minutes running, from each job's created, started and completed times in the Actions API. [Run 51656853871](https://github.com/cutenode/localnetwork/actions/runs/51656853871) took 80 min, mostly queue: its Android end-to-end job waited 57.9 min to run 9.2. A job moved onto pull requests spends runners from that pool, and a job moved off them spends dequeues when it fails in a group instead. These numbers come from only one or two macOS jobs after [#1381](https://github.com/cutenode/localnetwork/pull/1381), so they get replaced when there are more.

## macOS runs as one job in a group

[#1381](https://github.com/cutenode/localnetwork/pull/1381) ([LOC-1818](https://linear.app/localnetwork/issue/LOC-1818)) put macOS back in one job. Two shards finished sooner: the first took 34 to 51 min and the second's tests 13 to 17 more past the cold build both did, against 50 to 64 min for one job. But a group failed whenever either shard never got a runner, 7 groups in one afternoon. The trade was wall time for runner capacity, and sharding again needs 2 arm64 runners per group. Intel macOS runners were tried for the same shortage and reversed the same day ([#1359](https://github.com/cutenode/localnetwork/pull/1359) closed, [LOC-1746](https://linear.app/localnetwork/issue/LOC-1746) canceled): CI stays on `macos-latest`.

### Clippy stays in that job

Moving clippy to the nightly would take 3m 47s to 4m 57s off every group. The cost is that a clippy error in `cfg(target_os = "macos")` code would land on `main` and turn up the next morning instead of stopping its group, and every group after it would fail until someone fixed it. Decided 2026-12-24: clippy stays. Look again once [LOC-1853](https://linear.app/localnetwork/issue/LOC-1853) shows how much of clippy's time a warm cache leaves.

The doctests stay too. Their step is mostly compiling dependencies that nextest then reuses: a shard with the doctest step built 141 more crates in nextest ([job 159610542406](https://github.com/cutenode/localnetwork/actions/runs/51637041733/job/159610542406)), while one without it built 710 in 16m 20s ([job 159610542384](https://github.com/cutenode/localnetwork/actions/runs/51637041733/job/159610542384)). The doctests themselves run 33 to 38 s, which is all dropping them would save.

## Hegel coverage holds its floor in groups

The Hegel job runs the property tests alone under coverage, against the same floors as the whole suite (`cargo hegel-coverage`, [`.cargo/config.toml`](https://github.com/cutenode/localnetwork/blob/ec8f7f702/.cargo/config.toml#L22)). Pull requests run it beside the shards. Since 2026-12-10 groups run it too, on the commit that becomes `main` ([4344496e4](https://github.com/cutenode/localnetwork/commit/4344496e4), [#1026](https://github.com/cutenode/localnetwork/pull/1026), [LOC-1451](https://linear.app/localnetwork/issue/LOC-1451)), after #991, #973 and #959 each met the floor alone and landed under it together. A group skips it only when its own pull request passed it on the same inputs. A group has no shards and no coverage job, so a reshaped Hegel job ([LOC-1231](https://linear.app/localnetwork/issue/LOC-1231)) still has to give a group one number for all the properties to hold.

The floors are 94.8 / 94.2 / 91.9 (lines, functions, regions) since Rust 1.100 changed how they count ([52449589e](https://github.com/cutenode/localnetwork/commit/52449589e), [865185326](https://github.com/cutenode/localnetwork/commit/865185326)). A web feature commit once put older floors back by accident ([3f4f5c88d](https://github.com/cutenode/localnetwork/commit/3f4f5c88d), in [#527](https://github.com/cutenode/localnetwork/pull/527)), unnoticed for 6 weeks. [LOC-1863](https://linear.app/localnetwork/issue/LOC-1863) adds a check against that.

## Caches

GitHub keeps 10 GB of Actions cache for the repository and evicts the least recently used. Most cache changes since October were made against that limit, and only `main` saves to it:

- pull requests stopped saving rust-cache ([#35](https://github.com/cutenode/localnetwork/pull/35)), and apt caches came to be warmed on `main` only ([#549](https://github.com/cutenode/localnetwork/pull/549), [#771](https://github.com/cutenode/localnetwork/pull/771));
- Docker's layer cache was cut back twice ([#984](https://github.com/cutenode/localnetwork/pull/984), [#1046](https://github.com/cutenode/localnetwork/pull/1046));
- rust-cache was dropped from the weekly jobs, msrv, fuzz-coverage and the mix report's fixture ([#999](https://github.com/cutenode/localnetwork/pull/999)), from Windows clippy ([3eeff61df](https://github.com/cutenode/localnetwork/commit/3eeff61df)), from macOS `other-os`, whose cache all 111 macOS group jobs from 12-07 to 12-11 found already evicted ([#1040](https://github.com/cutenode/localnetwork/pull/1040)), and from lint, which went from 387 s warm to 646 to 879 s cold ([#1300](https://github.com/cutenode/localnetwork/pull/1300), [LOC-1692](https://linear.app/localnetwork/issue/LOC-1692)).

Rust compile output moves to sccache on a Cloudflare R2 bucket, which has no such limit ([#1374](https://github.com/cutenode/localnetwork/pull/1374), [LOC-1776](https://linear.app/localnetwork/issue/LOC-1776)). From when it lands:

- Every job that compiles Rust reads the bucket.
- Only runs on `refs/heads/main`, pushes and scheduled runs alike, write to it, through the `sccache-write` environment, whose deployment branch rule allows only `main`. Every other run, merge groups included, gets `sccache-read`, whose token can only read. Pull requests from forks and Dependabot get neither.
- Pull requests from branches in this repository can edit a workflow to ask for `sccache-write`, and only that branch rule refuses them. That rule stays required for any new writer. A merge group only reads, since its code may never land.
- Objects live 7 days.
- A job only hits when a run on `main` compiled the same crates with the same toolchain, target and flags, so each kind of job needs a writer on `main`. The nightly's Windows job writes. macOS gets a nightly writer too ([LOC-1853](https://linear.app/localnetwork/issue/LOC-1853), decided 2026-12-24), which replaces the first plan, where only `main`'s Linux jobs wrote. Linux jobs that no push to `main` compiles get a nightly warmer ([LOC-1851](https://linear.app/localnetwork/issue/LOC-1851)).

Considered for macOS: a writer on every push to `main`, which keeps the cache warmest but adds an arm64 job to every landing; a writer for every OS, where Windows' share saves runner time only, since Windows doesn't set a group's time; and leaving macOS cold. The nightly costs one macOS runner a night, and crates changed since then still compile cold, so the gain is mostly the dependencies' share of the 22 minutes.

## Decided cases

These went back and forth. Each is settled as below until a pull request follows the rule above.

- Windows stays off pull requests. It went off on 10-31 ([#350](https://github.com/cutenode/localnetwork/pull/350)), on for Rust pull requests on 11-22 after Windows-only failures dequeued ([b567cb4c2](https://github.com/cutenode/localnetwork/commit/b567cb4c2), [LOC-638](https://linear.app/localnetwork/issue/LOC-638)), decided on to stay on 11-25, then off behind `queue-checks` on 12-07 when the queue waited 100 to 160 min ([0808b09fa](https://github.com/cutenode/localnetwork/commit/0808b09fa), [#914](https://github.com/cutenode/localnetwork/pull/914)). On costs about 120 job-minutes per Rust pull request; off costs a dequeue when a Windows-only failure turns up in the group. [LOC-1686](https://linear.app/localnetwork/issue/LOC-1686) would label Windows-sensitive paths automatically.
- release-budgets runs on the pull requests that change what it measures. It went on 11-11 ([20bed0a26](https://github.com/cutenode/localnetwork/commit/20bed0a26)), merge queue only on 12-07 ([0808b09fa](https://github.com/cutenode/localnetwork/commit/0808b09fa)), back on 12-10 after #952, #962, #973 and #844 dequeued ([9d3664d7a](https://github.com/cutenode/localnetwork/commit/9d3664d7a), [#979](https://github.com/cutenode/localnetwork/pull/979), [LOC-1407](https://linear.app/localnetwork/issue/LOC-1407)).
- `max_entries_to_build` stays 2 until it is measured. It was 2 on 10-31 ([05dc8b813](https://github.com/cutenode/localnetwork/commit/05dc8b813)), 4 on 11-15 when the queue's p90 was 2 hours ([7283cc9b4](https://github.com/cutenode/localnetwork/commit/7283cc9b4), [#692](https://github.com/cutenode/localnetwork/pull/692)), 2 on 11-25 so two groups' two macOS shards fit about 5 runners ([314d0dce3](https://github.com/cutenode/localnetwork/commit/314d0dce3)). Since [#1381](https://github.com/cutenode/localnetwork/pull/1381) a group takes one macOS runner, so that reason is gone. A change measures queue time and the runner pool first.
- Port 1 stays the address nobody answers at. Tests that need a refused connection use `127.0.0.1:1`, since a port freed by dropping a listener can go to another test's mock server, and port 1 needs root to listen on ([fccbe325f](https://github.com/cutenode/localnetwork/commit/fccbe325f), [#862](https://github.com/cutenode/localnetwork/pull/862)). Windows retries a refused connect for about 2 s, which costs one property 40 s per Windows job. Two fixes were weighed: a server that accepts and hangs up, bound for the whole test, would keep fccbe325f's reason; a check that the port can be bound again would bring the race back. Windows doesn't set a group's time, so the saving would be runner time only.
- No property drops a case without a measurement. [LOC-1081](https://linear.app/localnetwork/issue/LOC-1081) and [LOC-1082](https://linear.app/localnetwork/issue/LOC-1082) set the rule: no raised timeout, and no case dropped without a measurement of what it adds. Lowering the heaviest properties' counts to save time brings that measurement first.
