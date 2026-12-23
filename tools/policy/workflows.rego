# Pull request workflows follow the changes, work, passed pattern, and every project is in one of
# their path filters (.github/NEW_PROJECT.md, "CI").
package workflows

import data.lib

# Gated workflows that check the pull request itself rather than its files, so they have nothing
# to filter and no changes job: pr-issue.yml reads the description and branch.
unfiltered := {".github/workflows/pr-issue.yml"}

# Jobs that never hold up the passed check: `report` posts coverage on the pull request, so a
# comment that can't post never holds up a merge, and `semver` only reports breaking changes in the
# loclib-* crates, which aren't published yet. In a gated workflow they stay out of passed's needs;
# in a workflow one calls, they can't fail the call.
outside_passed := {"report", "semver"}

# YAML 1.1 reads the `on:` key as true, which is how conftest parses it.
triggers(wf) := wf["true"]

# Pull request workflows that aren't checks: pr-labels.yml only labels the pull request, linear.yml
# only updates Linear, and nothing waits on either.
ungated := {".github/workflows/pr-labels.yml", ".github/workflows/linear.yml"}

# Workflows that run on pull requests and have to report a "... passed" check.
gated[path] := wf if {
	some path in lib.paths(".github/workflows/*.yml")
	not path in ungated
	wf := lib.file(path)
	runs_on(triggers(wf), "pull_request")
}

# GitHub blocks pull_request_target in public repositories unless an Actions policy allows it
# (https://gh.io/securely-using-pull_request_target). A blocked run ends in startup_failure with no
# job or log, as every PR labels run did from 2026-12-02 (LOC-1280).
deny contains msg if {
	some path in lib.paths(".github/workflows/*.yml")
	runs_on(triggers(lib.file(path)), "pull_request_target")
	msg := sprintf("%s: GitHub blocks pull_request_target in public repositories; run on pull_request", [path])
}

# The workflows a gated one calls (ci.yml's tools), which run as jobs of its run.
called[path] := wf if {
	some gated_wf in gated
	some job in gated_wf.jobs
	path := trim_prefix(job.uses, "./")
	wf := lib.file(path)
}

# `on:` is an event, a list of them, or an object keyed by them (`pull_request:` is often empty).
runs_on(on, event) if on == event

runs_on(on, event) if event in on

runs_on(on, event) if event in object.keys(on)

# The jobs a job waits for, as a set.
needs(job) := lib.string_set(object.get(job, "needs", []))

deny contains msg if {
	some path, wf in gated
	not path in unfiltered
	not wf.jobs.changes
	msg := sprintf("%s: add a `changes` job that runs dorny/paths-filter, which the other jobs need (see localtoolbox-ci.yml)", [path])
}

# A required check that never starts blocks every pull request, so the paths a workflow checks go
# in its changes job, never in its trigger.
deny contains msg if {
	some path, wf in gated
	some key in ["paths", "paths-ignore"]
	object.get(object.get(triggers(wf), "pull_request", {}), key, null) != null
	msg := sprintf("%s: move `on.pull_request.%s` into the changes job's filter; the passed check has to report on every pull request", [path, key])
}

deny contains msg if {
	some path, wf in gated
	not wf.jobs.passed
	msg := sprintf("%s: add a `passed` job that fails when any other job fails (see localtoolbox-ci.yml)", [path])
}

# A skipped passed job counts as passing, so it runs under `always()` and its gate decides. Under
# `!cancelled()`, a job GitHub cancelled made `cancelled()` true in a run nobody cancelled (LOC-1668).
deny contains msg if {
	some path, wf in gated
	object.get(wf.jobs.passed, "if", "") != "always()"
	msg := sprintf("%s: the passed job's `if` should be `always()`; under any other it can end skipped, which the ruleset counts as passing", [path])
}

# The passed job runs ./.github/actions/gate, which fails it, with `value` for input `name`.
gate_input(job, name, value) if {
	some step in job.steps
	step.uses == "./.github/actions/gate"
	step["with"][name] == value
}

# A job that needs passed runs after it (ci.yml's production job), so passed can't need it back.
deny contains msg if {
	some path, wf in gated
	passed := wf.jobs.passed
	others := {id | some id, job in wf.jobs; id != "passed"; not "passed" in needs(job)}
	some id in ((others - needs(passed)) - outside_passed)
	msg := sprintf("%s: the passed job should need %q", [path, id])
}

deny contains msg if {
	some path, wf in gated
	passed := wf.jobs.passed
	not endswith(object.get(passed, "name", ""), " passed")
	msg := sprintf("%s: name the passed job \"<workflow> passed\"; the ruleset requires it by name", [path])
}

deny contains msg if {
	some path, wf in gated
	not gate_input(wf.jobs.passed, "needs", "${{ toJSON(needs) }}")
	msg := sprintf("%s: the passed job should run ./.github/actions/gate with `needs: ${{ toJSON(needs) }}`, which fails when a job it needs failed or was cancelled", [path])
}

# A job skipped because one it needs didn't finish reports `skipped`, as one with nothing to check
# does, so the gate fails a skipped job whose changes output was true (#88's skipped tests).
deny contains msg if {
	some path, wf in gated
	wf.jobs.changes
	not gate_input(wf.jobs.passed, "work", "${{ toJSON(needs.changes.outputs) }}")
	msg := sprintf("%s: give the passed job's gate `work: ${{ toJSON(needs.changes.outputs) }}`, or a job skipped with work to do passes it", [path])
}

# The gate reads a job's work from the changes output named as the job, with `_` for `-`.
deny contains msg if {
	some path, wf in gated
	wf.jobs.changes
	some id, job in wf.jobs
	some [_, output] in regex.find_all_string_submatch_n(`^needs\.changes\.outputs\.(\w+) == 'true'$`, object.get(job, "if", ""), 1)
	output != replace(id, "-", "_")
	msg := sprintf("%s: job %q runs on the changes output %q; name it %q, which is the output the passed job's gate reads", [path, id, output, replace(output, "_", "-")])
}

# A draft's run skips the work, and skipped jobs pass the passed check, so a draft marked ready
# that got no run after it could merge untested, as #211 did. Its push's event still said draft
# (and a re-run gets the same event), so the changes job reads the draft state from the API, and
# the passed job fails on the draft output.
deny contains msg if {
	some path, wf in gated
	some name, value in object.get(wf.jobs.changes, "outputs", {})
	contains(value, "github.event.pull_request.draft")
	msg := sprintf("%s: the changes job's %q output reads draft from the event, which can be stale; read it from the API (see locallibrary-ci.yml)", [path, name])
}

deny contains msg if {
	some path, wf in gated
	some value in object.get(wf.jobs.changes, "outputs", {})
	contains(value, "draft")
	not gate_input(wf.jobs.passed, "draft", "${{ needs.changes.outputs.draft }}")
	msg := sprintf("%s: give the passed job's gate `draft: ${{ needs.changes.outputs.draft }}`, or a draft's skipped jobs pass it", [path])
}

deny contains msg if {
	some path, wf in gated
	wf.jobs.changes
	some id, job in wf.jobs
	not id in {"changes", "passed"}
	not "changes" in needs(job)
	msg := sprintf("%s: job %q should need `changes`, and skip itself when nothing it checks changed", [path, id])
}

deny contains msg if {
	some path, wf in gated
	not cancels_superseded(wf)
	msg := sprintf("%s: add a concurrency group that cancels superseded runs", [path])
}

# On every event, or every event but a push to main: there a run can finish, since what it saves is
# what pull requests restore, and GitHub keeps only one run waiting behind it.
cancels_superseded(wf) if wf.concurrency["cancel-in-progress"] == true

cancels_superseded(wf) if wf.concurrency["cancel-in-progress"] == "${{ github.event_name != 'push' }}"

# A call evaluates its workflow's concurrency group with the caller's `github.workflow`, so the
# group is the caller's own, and the call would cancel the run that started it.
deny contains msg if {
	some path, wf in called
	wf.concurrency
	msg := sprintf("%s: remove its concurrency group; a call gets the calling workflow's, so it would cancel the run that called it", [path])
}

deny contains msg if {
	some path, wf in called
	some event in ["push", "pull_request"]
	runs_on(triggers(wf), event)
	msg := sprintf("%s: remove `on.%s`; the workflow that calls it already runs it then", [path, event])
}

# A call has to grant every permission its workflow's jobs ask for, the ones it skips too, or GitHub
# won't start the run. actionlint doesn't look across files for this.
deny contains msg if {
	some path in lib.paths(".github/workflows/*.yml")
	wf := lib.file(path)
	some id, job in wf.jobs
	callee_path := trim_prefix(job.uses, "./")
	granted := object.get(job, "permissions", object.get(wf, "permissions", {}))
	some callee_id, callee_job in lib.file(callee_path).jobs
	some scope, level in object.get(callee_job, "permissions", {})
	not grants(granted, scope, level)
	msg := sprintf("%s: job %q should grant `%s: %s`, which %s's %q job asks for", [path, id, scope, level, callee_path, callee_id])
}

grants(granted, scope, _) if granted[scope] == "write"

grants(granted, scope, "read") if granted[scope] == "read"

# A call's result covers every job in it, so a report or semver job that fails would fail the call
# and hold up the passed check.
deny contains msg if {
	some path, wf in called
	some id, job in wf.jobs
	id in outside_passed
	object.get(job, "continue-on-error", false) != true
	msg := sprintf("%s: give job %q `continue-on-error: true`, or it fails the call when it fails", [path, id])
}

# Checks that run report-only until every open pull request passes them (.github/CONTRIBUTING.md,
# "Adding a check"), as "<workflow path>#<job id>" to the issue that makes each one required. The
# job, or a step in it, has `continue-on-error: true` until then.
report_only := {}

# The outside_passed jobs that can't fail, as "<workflow path>#<job id>", so a job elsewhere that
# only shares the name isn't let off. A new tool's coverage report goes here.
reports := {
	".github/workflows/locallibrary-ci.yml#semver",
	".github/workflows/localtoolbox-ci.yml#report",
	".github/workflows/web-ci.yml#report",
}

# Any other job or step that can't fail is a check nobody is waiting on to become required.
# Downloading an artifact a skipped job never uploaded is allowed to fail.
deny contains msg if {
	some path in lib.paths(".github/workflows/*.yml")
	some id, job in lib.file(path).jobs
	key := sprintf("%s#%s", [path, id])
	not key in reports
	not key in object.keys(report_only)
	can_fail(job)
	msg := sprintf("%s: job %q can't fail; for a report-only check, add it to report_only in tools/policy/workflows.rego with the issue that makes it required", [path, id])
}

deny contains msg if {
	some key in object.keys(report_only)
	not regex.match(`^LOC-[0-9]+$`, object.get(report_only, key, ""))
	msg := sprintf("tools/policy/workflows.rego: report_only[%q] should name the issue that makes it required, as LOC-123", [key])
}

# An entry that matches no job would let off the next job to take its place.
deny contains msg if {
	some key in object.keys(report_only)
	not workflow_job(key)
	msg := sprintf("tools/policy/workflows.rego: report_only[%q] matches no job; remove it", [key])
}

deny contains msg if {
	some key in reports
	not workflow_job(key)
	msg := sprintf("tools/policy/workflows.rego: %q in reports matches no job; remove it", [key])
}

workflow_job(key) if {
	some path in lib.paths(".github/workflows/*.yml")
	some id, _ in lib.file(path).jobs
	key == sprintf("%s#%s", [path, id])
}

can_fail(job) if object.get(job, "continue-on-error", false) != false

can_fail(job) if {
	some step in object.get(job, "steps", [])
	object.get(step, "continue-on-error", false) != false
	not startswith(object.get(step, "uses", ""), "actions/download-artifact@")
}

# A push diffed against the commit before it drops what a cancelled or failed run never checked
# whenever the next push touches other files, so it's diffed against the last commit the workflow
# passed on, from an earlier .github/actions/last-passed step. A step only a pull request runs (its
# `if:` asks for one) never sees a push, so it diffs against the base it names (ci.yml's stack_filter).
deny contains msg if {
	some path, wf in gated
	runs_on(triggers(wf), "push")
	some id, job in wf.jobs
	some i, step in job.steps
	startswith(step.uses, "dorny/paths-filter@")
	not base_from_last_passed(job, i)
	not regex.match(`^github\.event_name == 'pull_request'( &&|$)`, object.get(step, "if", ""))
	msg := sprintf("%s: job %q's paths-filter needs `base` from an earlier ./.github/actions/last-passed step", [path, id])
}

base_from_last_passed(job, filter) if {
	some i, step in job.steps
	i < filter
	step.uses == "./.github/actions/last-passed"
	job.steps[filter]["with"].base == sprintf("${{ steps.%s.outputs.sha }}", [step.id])
}

# Every paths filter in a gated workflow, as {path, name, globs}.
paths_filters contains {"path": path, "name": name, "globs": lib.string_set(globs)} if {
	some path, wf in gated
	some job in wf.jobs
	some step in job.steps
	startswith(step.uses, "dorny/paths-filter@")
	some name, globs in yaml.unmarshal(step["with"].filters)
}

# Filters that take files from every project (repo-checks', the lint and review jobs', a change to
# ci.yml itself), so a project matching one says nothing about whether its own checks run.
catch_all(name) if regex.match(`^(ci|repo_checks.*|dependency_review|workflow_lint|codeql_.*|npm_advisories|rust_cache)$`, name)

# Every glob a project's own filter in a gated workflow matches on.
filter_globs contains pattern if {
	some f in paths_filters
	not catch_all(f.name)
	some pattern in f.globs
	not startswith(pattern, "!")
}

# dorny/paths-filter reports a moved file as `renamed`, so a filter on the files a pull request adds
# or deletes, as the policies that list every file need, misses a file that moved without it.
deny contains msg if {
	some f in paths_filters
	some entry in f.globs
	some statuses, _ in entry
	parts := split(statuses, "|")
	count({"added", "deleted"} & {p | some p in parts}) > 0
	not "renamed" in parts
	msg := sprintf("%s: filter %q matches %s files, so add renamed: a moved file is renamed, not added or deleted", [f.path, f.name, statuses])
}

deny contains msg if {
	some manifest in lib.manifests
	not covered(manifest)
	msg := sprintf("%s: no pull request workflow runs when it changes; add its folder to one's path filter", [manifest])
}

covered(path) if {
	some pattern in filter_globs
	lib.matches(pattern, path)
}

# The paths of the filter named `name` in a gated workflow's changes job.
filter(name) := lib.string_set(globs) if {
	some wf in gated
	some step in wf.jobs.changes.steps
	startswith(step.uses, "dorny/paths-filter@")
	globs := yaml.unmarshal(step["with"].filters)[name]
}

filtered(name, path) if {
	globs := filter(name)
	not excluded(globs, path)
	some pattern in globs
	not startswith(pattern, "!")
	lib.matches(pattern, path)
}

excluded(globs, path) if {
	some pattern in globs
	startswith(pattern, "!")
	lib.matches(substring(pattern, 1, -1), path)
}

# The filters whose jobs run the code in each folder: its tests, and what embeds or type-checks it.
# A file's folder is the longest of these it's in.
readers := {
	"apps/locallibrary/": {"locallibrary"},
	# Bombadil's specs run weekly (locallibrary-scheduled.yml); pull requests only type-check them,
	# which reads nothing from outside its folder.
	"apps/locallibrary/bombadil/": set(),
	"crates/": {"locallibrary"},
	"plugins/": {"locallibrary"},
	"vendor/": {"locallibrary"},
	"fuzz/": {"locallibrary"},
	"apps/web/": {"web", "web_docs"},
	"apps/localtoolbox/": {"localtoolbox"},
	"packages/atstore/": {"atstore"},
	# The design system, which the website's tests and stories check.
	"packages/ui/": {"web"},
	"tools/": {"repo_checks", "repo_checks_md"},
}

reader(file) := folder if {
	folders := {f | some f, _ in readers; startswith(file, f)}
	longest := max({count(f) | some f in folders})
	some folder in folders
	count(folder) == longest
}

# A file a project's code reads from outside its folder (include_str!, a test reading an issue form
# or another app's JSON, the docs a page bundles) changes what its checks see, so its filter has it,
# even where the file belongs to another tool.
deny contains msg if {
	some read in lib.reads
	not reader(read.from)
	msg := sprintf("%s: it reads %s, so add its folder to workflows.rego's readers with the filters that run its checks", [read.from, read.path])
}

deny contains msg if {
	some read in lib.reads
	filters := readers[reader(read.from)]
	count(filters) > 0
	not read_filtered(filters, read.path)
	msg := sprintf("%s: %s reads it, so add it to the %s paths filter", [read.path, read.from, concat(" or ", sort(filters))])
}

read_filtered(filters, path) if {
	some name in filters
	filtered(name, path)
}

# A folder whose files the code picks at run time is read when a glob of the filter is in it.
read_filtered(filters, path) if {
	endswith(path, "/")
	some name in filters
	some pattern in filter(name)
	startswith(pattern, path)
}

# The filters that say a language's CodeQL results can be reused (ci.yml's codeql_*).
codeql_filters contains name if {
	some wf in gated
	some step in wf.jobs.changes.steps
	startswith(step.uses, "dorny/paths-filter@")
	some name, _ in yaml.unmarshal(step["with"].filters)
	startswith(name, "codeql_")
}

# CodeQL's results change with its config and with the action codeql.yml pins, so a change to
# either analyses every language again rather than reusing main's.
deny contains msg if {
	some name in codeql_filters
	some path in [".github/codeql/codeql-config.yml", ".github/workflows/codeql.yml"]
	not filtered(name, path)
	msg := sprintf("%s: add it to the %s paths filter; CodeQL's results change with it", [path, name])
}

# A merge queue group's base_sha is the entry ahead of it, so a budget measured over that holds a pull
# request to what the entry ahead shrank, as #762's was. The caller passes main's tip instead.
deny contains msg if {
	some path, wf in called
	some id, job in wf.jobs
	some step in object.get(job, "steps", [])
	some value in object.get(step, "env", {})
	contains(value, "merge_group.base_sha")
	msg := sprintf("%s: job %q reads the entry ahead of a merge queue group (base_sha); take main's tip from the workflow that calls it, as `inputs.group-base`", [path, id])
}

# The step that lets a merge queue group skip Windows (tools/queue): the command line with no
# subcommand, not the pull request's pass keys or the group's pass lookup. A group that changes what
# CI runs never skips, so the step reads the filter that says it does, which has every workflow and
# action.
windows_skips contains {"path": path, "step": step} if {
	some path, wf in gated
	some step in wf.jobs.changes.steps
	regex.match(`tools/queue/cli\.ts\s*(>|$)`, object.get(step, "run", ""))
}

deny contains msg if {
	some skip in windows_skips
	object.get(skip.step, ["env", "WORKFLOWS_CHANGED"], "") != "${{ steps.filter.outputs.workflow_lint }}"
	msg := sprintf("%s: give the tools/queue/cli.ts step `WORKFLOWS_CHANGED: ${{ steps.filter.outputs.workflow_lint }}`, so a group that changes a workflow runs Windows", [skip.path])
}

deny contains msg if {
	count(windows_skips) > 0
	some path in [".github/workflows/ci.yml", ".github/actions/last-passed/action.yml"]
	not filtered("workflow_lint", path)
	msg := sprintf("%s: add it to the workflow_lint paths filter; a merge queue group that changes it has to run Windows", [path])
}

# Each tool taiki-e/install-action installs names its exact version, so a run installs what the
# last one did, and a new version comes in as a change to the workflow.
deny contains msg if {
	some path in lib.paths(".github/workflows/*.yml")
	some id, job in lib.file(path).jobs
	some step in object.get(job, "steps", [])
	startswith(object.get(step, "uses", ""), "taiki-e/install-action@")
	some entry in split(step["with"].tool, ",")
	tool := trim_space(entry)
	not regex.match(`@[0-9]+\.[0-9]+\.[0-9]+$`, tool)
	msg := sprintf("%s: job %q installs %s with no exact version; name one, as %s@1.2.3", [path, id, tool, tool])
}

# The steps that install apt packages, in a workflow's jobs or a composite action's.
apt_steps contains s if {
	some s in lib.steps
	s.step.uses == "./.github/actions/apt-packages"
}

# locallibrary-cache.yml warms each set of apt packages by reading the steps' `packages`, so each is
# the list itself: it would ask apt for an expression as a package of that name. Its own apt job
# takes the set from its matrix, and leaves expressions out of what it reads.
deny contains msg if {
	some s in apt_steps
	s.path != ".github/workflows/locallibrary-cache.yml"
	contains(s.step["with"].packages, "${{")
	msg := sprintf("%s: name the apt packages %q stands for; locallibrary-cache.yml can't warm an expression", [s.path, s.step["with"].packages])
}
