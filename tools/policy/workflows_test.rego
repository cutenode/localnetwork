package workflows_test

import data.fixtures
import data.workflows

ci := fixtures.file(".github/workflows/site-ci.yml")

# The fixture's own report job, in place of the repository's. Tests that expect no denials also clear
# report_only, whose entries name the repository's jobs.
reports := {".github/workflows/site-e2e.yml#report"}

with_ci(contents) := fixtures.with_file(".github/workflows/site-ci.yml", contents)

test_fixture_passes if {
	count(workflows.deny) == 0 with input as fixtures.repo with workflows.reports as reports with workflows.report_only as {}
}

test_gated_workflows if {
	gated := object.keys(workflows.gated) with input as fixtures.repo
	gated == {".github/workflows/site-ci.yml", ".github/workflows/rust.yml", ".github/workflows/deps.yml", ".github/workflows/lint.yml"}
}

test_no_changes_job if {
	broken := json.remove(ci, ["jobs/changes", "jobs/verify/needs", "jobs/passed/needs"])
	".github/workflows/site-ci.yml: add a `changes` job that runs dorny/paths-filter, which the other jobs need (see localtoolbox-ci.yml)" in workflows.deny with input as with_ci(broken)
}

test_unfiltered_workflow_needs_no_changes_job if {
	unfiltered := json.patch(ci, [
		{"op": "remove", "path": "/jobs/changes"},
		{"op": "remove", "path": "/jobs/e2e"},
		{"op": "remove", "path": "/jobs/verify/needs"},
		{"op": "replace", "path": "/jobs/passed/needs", "value": ["verify"]},
	])
	count(workflows.deny) == 0 with input as fixtures.with_file(".github/workflows/pr-issue.yml", unfiltered) with workflows.reports as reports with workflows.report_only as {}
}

labels_workflow(on) := {"true": on, "jobs": {"label": {"runs-on": "ubuntu-latest"}}}

test_pr_labels_is_not_gated if {
	repo := fixtures.with_file(".github/workflows/pr-labels.yml", labels_workflow({"pull_request": null}))
	count(workflows.deny) == 0 with input as repo with workflows.reports as reports with workflows.report_only as {}
}

test_pull_request_target if {
	repo := fixtures.with_file(".github/workflows/pr-labels.yml", labels_workflow({"pull_request_target": {"types": ["opened"]}}))
	".github/workflows/pr-labels.yml: GitHub blocks pull_request_target in public repositories; run on pull_request" in workflows.deny with input as repo
}

test_trigger_paths if {
	broken := json.patch(ci, [{"op": "replace", "path": "/true/pull_request", "value": {"paths-ignore": ["docs/**"]}}])
	".github/workflows/site-ci.yml: move `on.pull_request.paths-ignore` into the changes job's filter; the passed check has to report on every pull request" in workflows.deny with input as with_ci(broken)
}

test_no_passed_job if {
	broken := json.remove(ci, ["jobs/passed"])
	".github/workflows/site-ci.yml: add a `passed` job that fails when any other job fails (see localtoolbox-ci.yml)" in workflows.deny with input as with_ci(broken)
}

if_msg := ".github/workflows/site-ci.yml: the passed job's `if` should be `always()`; under any other it can end skipped, which the ruleset counts as passing"

test_passed_without_if if {
	broken := json.remove(ci, ["jobs/passed/if"])
	if_msg in workflows.deny with input as with_ci(broken)
}

# LOC-1668: a job GitHub cancelled when it got no runner made `cancelled()` true in a run nobody
# cancelled, so the check was skipped and the group merged.
test_passed_skipped_when_github_cancels_a_job if {
	not_cancelled := "!cancelled() && (contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled'))"
	broken := json.patch(ci, [{"op": "replace", "path": "/jobs/passed/if", "value": not_cancelled}])
	if_msg in workflows.deny with input as with_ci(broken)
}

test_passed_skipped_when_nothing_failed if {
	broken := json.patch(ci, [{"op": "replace", "path": "/jobs/passed/if", "value": "always() && contains(needs.*.result, 'failure')"}])
	if_msg in workflows.deny with input as with_ci(broken)
}

test_passed_misses_a_job if {
	broken := json.patch(ci, [{"op": "replace", "path": "/jobs/passed/needs", "value": "changes"}])
	".github/workflows/site-ci.yml: the passed job should need \"verify\"" in workflows.deny with input as with_ci(broken)
}

test_job_after_passed if {
	after := json.patch(ci, [{"op": "add", "path": "/jobs/deploy", "value": {"needs": ["changes", "passed"]}}])
	not ".github/workflows/site-ci.yml: the passed job should need \"deploy\"" in workflows.deny with input as with_ci(after)
}

test_report_and_semver_stay_outside_passed if {
	extra := json.patch(ci, [
		{"op": "add", "path": "/jobs/report", "value": {"needs": ["changes"], "runs-on": "ubuntu-latest"}},
		{"op": "add", "path": "/jobs/semver", "value": {"needs": "changes", "runs-on": "ubuntu-latest"}},
	])
	count(workflows.deny) == 0 with input as with_ci(extra) with workflows.reports as reports with workflows.report_only as {}
}

test_passed_misnamed if {
	broken := json.patch(ci, [{"op": "replace", "path": "/jobs/passed/name", "value": "passed"}])
	".github/workflows/site-ci.yml: name the passed job \"<workflow> passed\"; the ruleset requires it by name" in workflows.deny with input as with_ci(broken)
}

gate_msg := ".github/workflows/site-ci.yml: the passed job should run ./.github/actions/gate with `needs: ${{ toJSON(needs) }}`, which fails unless every job it needs succeeded or was skipped with nothing to do"

test_passed_never_fails if {
	broken := json.patch(ci, [{"op": "replace", "path": "/jobs/passed/steps", "value": [{"run": "echo passed"}]}])
	gate_msg in workflows.deny with input as with_ci(broken)
}

test_gate_without_needs if {
	broken := json.remove(ci, ["jobs/passed/steps/1/with/needs"])
	gate_msg in workflows.deny with input as with_ci(broken)
}

test_gate_ignores_skipped_jobs if {
	broken := json.remove(ci, ["jobs/passed/steps/1/with/work"])
	".github/workflows/site-ci.yml: give the passed job's gate `work: ${{ toJSON(needs.changes.outputs) }}`, or a job skipped with work to do passes it" in workflows.deny with input as with_ci(broken)
}

test_job_named_after_its_output if {
	named := json.patch(ci, [{"op": "add", "path": "/jobs/verify/if", "value": "needs.changes.outputs.verify == 'true'"}])
	count(workflows.deny) == 0 with input as with_ci(named) with workflows.reports as reports with workflows.report_only as {}
}

test_job_on_another_output if {
	broken := json.patch(ci, [{"op": "add", "path": "/jobs/verify/if", "value": "needs.changes.outputs.run == 'true'"}])
	".github/workflows/site-ci.yml: job \"verify\" runs on the changes output \"run\"; name it \"run\", which is the output the passed job's gate reads" in workflows.deny with input as with_ci(broken)
}

draft_outputs := {
	"run": "${{ steps.pr.outputs.draft != 'true' && steps.filter.outputs.run == 'true' }}",
	"draft": "${{ steps.pr.outputs.draft == 'true' && steps.filter.outputs.run == 'true' }}",
}

draft_input := {"op": "add", "path": "/jobs/passed/steps/1/with/draft", "value": "${{ needs.changes.outputs.draft }}"}

draft_msg := ".github/workflows/site-ci.yml: give the passed job's gate `draft: ${{ needs.changes.outputs.draft }}`, or a draft's skipped jobs pass it"

test_draft_from_event if {
	broken := json.patch(ci, [
		{"op": "add", "path": "/jobs/changes/outputs", "value": {"run": "${{ !github.event.pull_request.draft && steps.filter.outputs.run == 'true' }}"}},
		draft_input,
	])
	".github/workflows/site-ci.yml: the changes job's \"run\" output reads draft from the event, which can be stale; read it with tools/pull-request.sh (see ci.yml's pr step)" in workflows.deny with input as with_ci(broken)
}

test_draft_passes if {
	broken := json.patch(ci, [{"op": "add", "path": "/jobs/changes/outputs", "value": draft_outputs}])
	draft_msg in workflows.deny with input as with_ci(broken)
}

test_draft_fails_passed if {
	drafts := json.patch(ci, [{"op": "add", "path": "/jobs/changes/outputs", "value": draft_outputs}, draft_input])
	count(workflows.deny) == 0 with input as with_ci(drafts) with workflows.reports as reports with workflows.report_only as {}
}

test_job_ignores_changes if {
	broken := json.remove(ci, ["jobs/verify/needs"])
	".github/workflows/site-ci.yml: job \"verify\" should need `changes`, and skip itself when nothing it checks changed" in workflows.deny with input as with_ci(broken)
}

test_no_concurrency if {
	broken := json.remove(ci, ["concurrency"])
	".github/workflows/site-ci.yml: add a concurrency group that cancels superseded runs" in workflows.deny with input as with_ci(broken)
}

test_main_pushes_finish if {
	finishing := json.patch(ci, [{"op": "replace", "path": "/concurrency/cancel-in-progress", "value": "${{ github.event_name != 'push' }}"}])
	count(workflows.deny) == 0 with input as with_ci(finishing) with workflows.reports as reports with workflows.report_only as {}
}

test_main_runs_not_cancelled if {
	broken := json.patch(ci, [{"op": "replace", "path": "/concurrency/cancel-in-progress", "value": "${{ github.event_name == 'pull_request' }}"}])
	".github/workflows/site-ci.yml: add a concurrency group that cancels superseded runs" in workflows.deny with input as with_ci(broken)
}

base_msg := ".github/workflows/site-ci.yml: job \"changes\"'s paths-filter needs `base` from an earlier ./.github/actions/last-passed step"

test_push_diffed_against_commit_before if {
	broken := json.remove(ci, ["jobs/changes/steps/2/with/base"])
	base_msg in workflows.deny with input as with_ci(broken)
}

test_last_passed_after_filter if {
	steps := ci.jobs.changes.steps
	broken := json.patch(ci, [{"op": "replace", "path": "/jobs/changes/steps", "value": [steps[0], steps[2], steps[1]]}])
	base_msg in workflows.deny with input as with_ci(broken)
}

test_pull_request_only_step_names_its_own_base if {
	filter := ci.jobs.changes.steps[2]
	own_base := object.union(filter, {"if": "github.event_name == 'pull_request' && steps.main_base.outputs.sha != ''", "with": object.union(filter["with"], {"base": "${{ steps.main_base.outputs.sha }}"})})
	ok := json.patch(ci, [{"op": "add", "path": "/jobs/changes/steps/-", "value": own_base}])
	not base_msg in workflows.deny with input as with_ci(ok)
	pushed := json.patch(ok, [{"op": "replace", "path": "/jobs/changes/steps/3/if", "value": "github.event_name != 'merge_group'"}])
	base_msg in workflows.deny with input as with_ci(pushed)
}

test_pull_request_only_needs_no_base if {
	pr_only := json.patch(ci, [
		{"op": "replace", "path": "/true", "value": "pull_request"},
		{"op": "remove", "path": "/jobs/changes/steps/2/with/base"},
	])
	count(workflows.deny) == 0 with input as with_ci(pr_only) with workflows.reports as reports with workflows.report_only as {}
}

e2e := fixtures.file(".github/workflows/site-e2e.yml")

with_e2e(contents) := fixtures.with_file(".github/workflows/site-e2e.yml", contents)

test_called_workflows if {
	called := object.keys(workflows.called) with input as fixtures.repo
	called == {".github/workflows/site-e2e.yml"}
}

test_called_workflow_with_concurrency if {
	broken := json.patch(e2e, [{"op": "add", "path": "/concurrency", "value": {"group": "${{ github.workflow }}", "cancel-in-progress": true}}])
	".github/workflows/site-e2e.yml: remove its concurrency group; a call gets the calling workflow's, so it would cancel the run that called it" in workflows.deny with input as with_e2e(broken)
}

test_called_workflow_on_push if {
	broken := json.patch(e2e, [{"op": "add", "path": "/true/push", "value": {"branches": ["main"]}}])
	".github/workflows/site-e2e.yml: remove `on.push`; the workflow that calls it already runs it then" in workflows.deny with input as with_e2e(broken)
}

test_called_report_can_fail_the_call if {
	broken := json.remove(e2e, ["jobs/report/continue-on-error"])
	".github/workflows/site-e2e.yml: give job \"report\" `continue-on-error: true`, or it fails the call when it fails" in workflows.deny with input as with_e2e(broken)
}

report_only_msg := ".github/workflows/site-e2e.yml: job \"test\" can't fail; for a report-only check, add it to report_only in tools/policy/workflows.rego with the issue that makes it required"

with_test_step(step) := json.patch(e2e, [{"op": "add", "path": "/jobs/test/steps", "value": [step]}])

test_job_that_cant_fail if {
	broken := json.patch(e2e, [{"op": "add", "path": "/jobs/test/continue-on-error", "value": true}])
	report_only_msg in workflows.deny with input as with_e2e(broken)
}

test_job_that_can_fail_by_expression if {
	broken := json.patch(e2e, [{"op": "add", "path": "/jobs/test/continue-on-error", "value": "${{ matrix.experimental }}"}])
	report_only_msg in workflows.deny with input as with_e2e(broken)
}

test_step_that_cant_fail if {
	broken := with_test_step({"run": "pnpm knip", "continue-on-error": true})
	report_only_msg in workflows.deny with input as with_e2e(broken)
}

test_artifact_download_can_fail if {
	allowed := with_test_step({"uses": "actions/download-artifact@0000000000000000000000000000000000000000", "continue-on-error": true})
	count(workflows.deny) == 0 with input as with_e2e(allowed) with workflows.reports as reports with workflows.report_only as {}
}

test_report_only_job_with_its_issue if {
	report_only := json.patch(e2e, [{"op": "add", "path": "/jobs/test/continue-on-error", "value": true}])
	count(workflows.deny) == 0 with input as with_e2e(report_only) with workflows.reports as reports
		with workflows.report_only as {".github/workflows/site-e2e.yml#test": "LOC-624"}
}

test_report_job_in_another_workflow if {
	broken := json.patch(ci, [{"op": "add", "path": "/jobs/report", "value": {"needs": "changes", "continue-on-error": true}}])
	".github/workflows/site-ci.yml: job \"report\" can't fail; for a report-only check, add it to report_only in tools/policy/workflows.rego with the issue that makes it required" in workflows.deny with input as with_ci(broken)
		with workflows.reports as reports with workflows.report_only as {}
}

test_exemption_that_matches_no_job if {
	denied := workflows.deny with input as fixtures.repo
		with workflows.reports as reports | {".github/workflows/gone.yml#report"}
		with workflows.report_only as {".github/workflows/site-e2e.yml#gone": "LOC-624"}
	denied == {
		"tools/policy/workflows.rego: \".github/workflows/gone.yml#report\" in reports matches no job; remove it",
		"tools/policy/workflows.rego: report_only[\".github/workflows/site-e2e.yml#gone\"] matches no job; remove it",
	}
}

test_report_only_without_an_issue if {
	msg := "tools/policy/workflows.rego: report_only[\".github/workflows/site-e2e.yml#test\"] should name the issue that makes it required, as LOC-123"
	msg in workflows.deny with input as fixtures.repo
		with workflows.report_only as {".github/workflows/site-e2e.yml#test": "soon"}
}

test_call_without_a_permission_its_jobs_ask_for if {
	broken := json.remove(ci, ["jobs/e2e/permissions"])
	".github/workflows/site-ci.yml: job \"e2e\" should grant `pull-requests: write`, which .github/workflows/site-e2e.yml's \"report\" job asks for" in workflows.deny with input as with_ci(broken)
}

test_call_granting_read_where_write_is_asked if {
	broken := json.patch(ci, [{"op": "replace", "path": "/jobs/e2e/permissions/pull-requests", "value": "read"}])
	".github/workflows/site-ci.yml: job \"e2e\" should grant `pull-requests: write`, which .github/workflows/site-e2e.yml's \"report\" job asks for" in workflows.deny with input as with_ci(broken)
}

test_project_outside_every_filter if {
	broken := json.patch(ci, [{"op": "replace", "path": "/jobs/changes/steps/2/with/filters", "value": "run:\n  - 'apps/tool/**'\n"}])
	denied := workflows.deny with input as with_ci(broken)
	"apps/site/package.json: no pull request workflow runs when it changes; add its folder to one's path filter" in denied
	"packages/kit/package.json: no pull request workflow runs when it changes; add its folder to one's path filter" in denied
}

# repo_checks takes every file, so a project only it matches still gets none of its own checks.
test_project_only_a_catch_all_filter_has if {
	broken := json.patch(ci, [{"op": "replace", "path": "/jobs/changes/steps/2/with/filters", "value": "run:\n  - 'apps/tool/**'\nrepo_checks:\n  - '**'\n"}])
	"apps/site/package.json: no pull request workflow runs when it changes; add its folder to one's path filter" in workflows.deny with input as with_ci(broken)
}

with_files_filter(statuses) := with_ci(json.patch(ci, [{"op": "replace", "path": "/jobs/changes/steps/2/with/filters", "value": sprintf("run:\n  - 'apps/**'\n  - 'packages/**'\nfiles:\n  - %s: '**'\n", [statuses])}]))

test_added_or_deleted_without_renamed if {
	".github/workflows/site-ci.yml: filter \"files\" matches added|deleted files, so add renamed: a moved file is renamed, not added or deleted" in workflows.deny with input as with_files_filter("added|deleted")
}

test_added_deleted_and_renamed if {
	count(workflows.deny) == 0 with input as with_files_filter("added|deleted|renamed") with workflows.reports as reports with workflows.report_only as {}
}

test_modified_needs_no_renamed if {
	count(workflows.deny) == 0 with input as with_files_filter("modified") with workflows.reports as reports with workflows.report_only as {}
}

codeql_ci(name, globs) := json.patch(ci, [{"op": "replace", "path": "/jobs/changes/steps/2/with/filters", "value": sprintf("run:\n  - 'apps/**'\n  - 'packages/**'\n%s:\n%s", [name, concat("", [sprintf("  - '%s'\n", [g]) | some g in globs])])}])

with_codeql_filter(globs) := with_ci(codeql_ci("codeql_rust", globs))

# The fixture with the codeql_* filter `name` of `globs`, which tracks `files`.
with_codeql_tracked(name, globs, files) := array.concat(
	[f | some f in with_ci(codeql_ci(name, globs)); f.path != "/scratch/tracked-files.json"],
	[{"path": "/scratch/tracked-files.json", "contents": {"files": files}}],
)

test_codeql_filter_without_what_its_extractor_reads if {
	denied := workflows.deny with input as with_codeql_tracked("codeql_javascript", ["**/*.ts", ".github/codeql/**", ".github/workflows/codeql.yml"], ["package.json", "apps/site/tsconfig.node.json", "apps/site/src/app.ts", "apps/site/package-lock.json"])
	{msg | some msg in denied; contains(msg, "extractor")} == {
		"package.json: add it to the codeql_javascript paths filter; CodeQL's extractor reads it",
		"apps/site/tsconfig.node.json: add it to the codeql_javascript paths filter; CodeQL's extractor reads it",
	}
}

test_codeql_rust_filter_without_the_toolchain if {
	denied := workflows.deny with input as with_codeql_tracked("codeql_rust", ["**/*.rs", ".github/codeql/**", ".github/workflows/codeql.yml"], ["rust-toolchain.toml", ".cargo/mutants.toml"])
	{msg | some msg in denied; contains(msg, "extractor")} == {"rust-toolchain.toml: add it to the codeql_rust paths filter; CodeQL's extractor reads it"}
}

test_codeql_filter_with_what_its_extractor_reads if {
	denied := workflows.deny with input as with_codeql_tracked("codeql_rust", ["**/*.rs", "rust-toolchain.toml", ".cargo/config.toml", ".github/codeql/**", ".github/workflows/codeql.yml"], ["rust-toolchain.toml", ".cargo/config.toml"])
	every msg in denied {
		not contains(msg, "codeql_rust")
	}
}

test_codeql_filter_without_its_workflow if {
	".github/workflows/codeql.yml: add it to the codeql_rust paths filter; CodeQL's results change with it" in workflows.deny with input as with_codeql_filter(["**/*.rs", ".github/codeql/**"])
}

test_codeql_filter_without_its_config if {
	".github/codeql/codeql-config.yml: add it to the codeql_rust paths filter; CodeQL's results change with it" in workflows.deny with input as with_codeql_filter(["**/*.rs", ".github/workflows/codeql.yml"])
}

test_codeql_filter_with_both if {
	denied := workflows.deny with input as with_codeql_filter(["**/*.rs", ".github/codeql/**", ".github/workflows/codeql.yml"])
	every msg in denied {
		not contains(msg, "codeql_rust")
	}
}

budgets(base) := fixtures.with_file(".github/workflows/site-e2e.yml", json.patch(fixtures.file(".github/workflows/site-e2e.yml"), [{"op": "add", "path": "/jobs/test/steps", "value": [{"run": "check", "env": {"GROUP_BASE": base}}]}]))

test_budgets_over_the_entry_ahead if {
	".github/workflows/site-e2e.yml: job \"test\" reads the entry ahead of a merge queue group (base_sha); take main's tip from the workflow that calls it, as `inputs.group-base`" in workflows.deny with input as budgets("${{ github.event.merge_group.base_sha }}")
}

test_budgets_over_main if {
	count(workflows.deny) == 0 with input as budgets("${{ inputs.group-base }}") with workflows.reports as reports with workflows.report_only as {}
}

# A changes job that lets a group skip Windows, with the step's env and the globs of workflow_lint.
with_windows_skip(env, globs) := with_ci(json.patch(ci, [
	{"op": "replace", "path": "/jobs/changes/steps/2/with/filters", "value": sprintf("run:\n  - 'apps/**'\n  - 'packages/**'\nworkflow_lint:\n%s", [concat("", [sprintf("  - '%s'\n", [g]) | some g in globs])])},
	{"op": "add", "path": "/jobs/changes/steps/-", "value": {"run": "node tools/queue/cli.ts >> \"$GITHUB_OUTPUT\"", "env": env}},
]))

from_filter := {"WORKFLOWS_CHANGED": "${{ steps.filter.outputs.workflow_lint }}"}

test_windows_skip_without_the_filter if {
	".github/workflows/site-ci.yml: give the tools/queue/cli.ts step `WORKFLOWS_CHANGED: ${{ steps.filter.outputs.workflow_lint }}`, so a group that changes a workflow runs Windows" in workflows.deny
		with input as with_windows_skip({"WORKFLOWS_CHANGED": "false"}, [".github/workflows/**", ".github/actions/**"])
}

test_windows_skip_without_the_actions if {
	".github/actions/last-passed/action.yml: add it to the workflow_lint paths filter; a merge queue group that changes it has to run Windows" in workflows.deny with input as with_windows_skip(from_filter, [".github/workflows/**"])
}

test_windows_skip_without_the_workflows if {
	".github/workflows/ci.yml: add it to the workflow_lint paths filter; a merge queue group that changes it has to run Windows" in workflows.deny with input as with_windows_skip(from_filter, [".github/actions/**"])
}

test_windows_skip if {
	count(workflows.deny) == 0 with input as with_windows_skip(from_filter, [".github/workflows/**", ".github/actions/**"])
		with workflows.reports as reports with workflows.report_only as {}
}

# The pull request's pass keys and the group's pass lookup come from the same command line, and skip
# no Windows job.
test_pass_keys_need_no_filter if {
	keys := {"run": "node tools/queue/cli.ts passes HEAD runner.txt >> \"$GITHUB_OUTPUT\""}
	lookup := {"run": "node tools/queue/cli.ts group-passed locallibrary_hegel HEAD runner.txt >> \"$GITHUB_OUTPUT\""}
	count(workflows.deny) == 0 with input as with_ci(json.patch(ci, [
		{"op": "replace", "path": "/jobs/changes/steps/2/with/filters", "value": "run:\n  - 'apps/**'\n  - 'packages/**'\nworkflow_lint:\n  - '.github/workflows/**'\n  - '.github/actions/**'\n"},
		{"op": "add", "path": "/jobs/changes/steps/-", "value": {"run": "node tools/queue/cli.ts >> \"$GITHUB_OUTPUT\"", "env": from_filter}},
		{"op": "add", "path": "/jobs/changes/steps/-", "value": keys},
		{"op": "add", "path": "/jobs/changes/steps/-", "value": lookup},
	]))
		with workflows.reports as reports with workflows.report_only as {}
}

install(tools) := {"true": ["workflow_dispatch"], "jobs": {"lint": {"steps": [
	{"uses": "taiki-e/install-action@0000000000000000000000000000000000000000", "with": {"tool": tools}},
]}}}

test_install_without_version if {
	repo := fixtures.with_file(".github/workflows/tools.yml", install("cargo-deny@0.20.2, zizmor"))
	".github/workflows/tools.yml: job \"lint\" installs zizmor with no exact version; name one, as zizmor@1.2.3" in workflows.deny with input as repo
}

test_install_with_versions if {
	denied := workflows.deny with input as fixtures.with_file(".github/workflows/tools.yml", install("cargo-nextest@0.9.148,cargo-llvm-cov@0.9.1"))
	every msg in denied {
		not contains(msg, "tools.yml")
	}
}

apt(packages) := {"runs": {"using": "composite", "steps": [{"uses": "./.github/actions/apt-packages", "with": {"packages": packages}}]}}

test_apt_packages_from_an_expression if {
	repo := fixtures.with_file(".github/actions/build/action.yml", apt("${{ inputs.packages }}"))
	".github/actions/build/action.yml: name the apt packages \"${{ inputs.packages }}\" stands for; locallibrary-cache.yml can't warm an expression" in workflows.deny with input as repo
}

test_apt_packages_from_an_expression_in_a_workflow if {
	wf := {"true": ["workflow_dispatch"], "jobs": {"build": {"steps": apt("${{ matrix.packages }}").runs.steps}}}
	repo := fixtures.with_file(".github/workflows/build.yml", wf)
	".github/workflows/build.yml: name the apt packages \"${{ matrix.packages }}\" stands for; locallibrary-cache.yml can't warm an expression" in workflows.deny with input as repo
	warmer := workflows.deny with input as fixtures.with_file(".github/workflows/locallibrary-cache.yml", wf)
	every msg in warmer {
		not contains(msg, "locallibrary-cache.yml: name the apt packages")
	}
}

test_apt_packages_named if {
	denied := workflows.deny with input as fixtures.with_file(".github/actions/build/action.yml", apt("libasound2-dev valgrind"))
	every msg in denied {
		not contains(msg, "build/action.yml")
	}
}
