package results_test

import data.fixtures
import data.results

ci := fixtures.file(".github/workflows/site-ci.yml")

with_ci(patch) := fixtures.with_file(".github/workflows/site-ci.yml", json.patch(ci, patch))

msg(condition) := sprintf(".github/workflows/site-ci.yml: `if: %s` lets through any result but failure and cancelled, and GitHub reports others (abandoned); check for success instead", [condition])

test_fixture_passes if {
	count(results.deny) == 0 with input as fixtures.repo
}

test_job_if_names_only_failing_results if {
	condition := "needs.changes.result != 'failure'"
	msg(condition) in results.deny with input as with_ci([{"op": "add", "path": "/jobs/verify/if", "value": condition}])
}

test_step_if_names_only_failing_results if {
	condition := "${{ !contains(needs.*.result, 'cancelled') }}"
	msg(condition) in results.deny with input as with_ci([{"op": "add", "path": "/jobs/passed/steps/0/if", "value": condition}])
}

test_if_names_passing_results if {
	allowed := with_ci([
		{"op": "add", "path": "/jobs/verify/if", "value": "needs.changes.result == 'success'"},
		{"op": "add", "path": "/jobs/passed/steps/0/if", "value": false},
	])
	count(results.deny) == 0 with input as allowed
}

called := {
	"true": {"workflow_call": {"outputs": {"retried": {"value": "${{ jobs.lost.outputs.lost }}"}}}},
	"jobs": {
		"build": {"runs-on": "ubuntu-latest"},
		"test": {"needs": "build", "if": "always() && inputs.tests && needs.build.result == 'success'"},
	},
}

with_called(patch) := fixtures.with_file(".github/workflows/called.yml", json.patch(called, patch))

after_msg := ".github/workflows/called.yml#test: its `if` should start `always() && ` and check the results it needs, as GitHub's own cancel can skip it with work to do and the gate would pass that as nothing to do"

test_retried_call_runs_jobs_after_others_under_always if {
	count(results.deny) == 0 with input as with_called([])
}

test_retried_call_job_after_another_under_success if {
	after_msg in results.deny with input as with_called([{"op": "replace", "path": "/jobs/test/if", "value": "inputs.tests"}])
}

test_retried_call_job_after_another_without_if if {
	after_msg in results.deny with input as with_called([{"op": "remove", "path": "/jobs/test/if"}])
}

test_call_without_retried_keeps_success if {
	count(results.deny) == 0 with input as with_called([
		{"op": "remove", "path": "/true/workflow_call/outputs"},
		{"op": "remove", "path": "/jobs/test/if"},
	])
}
