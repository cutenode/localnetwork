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
