package pr_artifacts_test

import data.fixtures
import data.pr_artifacts

path := ".github/workflows/publish.yml"

checkout(ref) := {"uses": "actions/checkout@abc", "with": {"ref": ref, "persist-credentials": false}}

# A workflow_run publisher as pr-artifacts.yml is, with `job` merged into its one job.
publisher(job, top) := object.union(
	{"true": {"workflow_run": {"workflows": ["CI"], "types": ["completed"]}}, "jobs": {"publish": object.union(
		{
			"permissions": {"contents": "read", "pull-requests": "write", "actions": "read"},
			"steps": [checkout(pr_artifacts.default_branch), {"run": "node tools/pr-artifacts/cli.ts plan"}, {"uses": "./.github/actions/pr-artifact"}],
		},
		job,
	)}},
	top,
)

checkout_msg := ".github/workflows/publish.yml: job \"publish\" publishes pull request artifacts, so it checks out only `ref: ${{ github.event.repository.default_branch }}`, never a pull request's code"

permissions_msg := ".github/workflows/publish.yml: job \"publish\" publishes pull request artifacts, so give it a permissions map without `contents: write`"

test_fixture_passes if {
	count(pr_artifacts.deny) == 0 with input as fixtures.repo
}

test_publisher_on_the_default_branch_passes if {
	count(pr_artifacts.deny) == 0 with input as fixtures.with_file(path, publisher({}, {"permissions": {}}))
}

test_publisher_checking_out_the_pull_request if {
	pull_request := [checkout("${{ github.event.workflow_run.head_sha }}"), {"uses": "./.github/actions/pr-artifact"}]
	pr_artifacts.deny == {checkout_msg} with input as fixtures.with_file(path, publisher({"steps": pull_request}, {}))
}

test_publisher_checking_out_the_event_ref if {
	pr_artifacts.deny == {checkout_msg} with input as fixtures.with_file(path, publisher({"steps": [{"uses": "actions/checkout@abc"}, {"uses": "./.github/actions/pr-artifact"}]}, {}))
}

test_publisher_that_can_write_contents if {
	pr_artifacts.deny == {permissions_msg} with input as fixtures.with_file(path, publisher({"permissions": {"contents": "write", "pull-requests": "write"}}, {}))
}

test_publisher_with_write_all if {
	pr_artifacts.deny == {permissions_msg} with input as fixtures.with_file(path, publisher({"permissions": "write-all"}, {}))
}

test_publisher_without_permissions if {
	no_permissions := json.remove(publisher({}, {}), ["jobs/publish/permissions"])
	pr_artifacts.deny == {permissions_msg} with input as fixtures.with_file(path, no_permissions)
}

test_publisher_takes_the_workflows_permissions if {
	read_only := json.remove(publisher({}, {"permissions": {"pull-requests": "write"}}), ["jobs/publish/permissions"])
	count(pr_artifacts.deny) == 0 with input as fixtures.with_file(path, read_only)
}

test_other_jobs_may_check_out_and_write if {
	other := {"permissions": {"contents": "write"}, "steps": [{"uses": "actions/checkout@abc"}, {"run": "true"}]}
	count(pr_artifacts.deny) == 0 with input as fixtures.with_file(path, {"jobs": {"build": other}})
}
