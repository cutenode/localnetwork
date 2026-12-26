package fetch_test

import data.fetch
import data.fixtures

rust := fixtures.file(".github/workflows/rust.yml")

with_rust(contents) := fixtures.with_file(".github/workflows/rust.yml", contents)

limit_msg := ".github/workflows/rust.yml: add `GIT_HTTP_LOW_SPEED_LIMIT: 1000` to the workflow's `env`, so a stalled checkout fails and fetches again instead of using up the job's time limit"

time_msg := ".github/workflows/rust.yml: add `GIT_HTTP_LOW_SPEED_TIME: 60` to the workflow's `env`, so a stalled checkout fails and fetches again instead of using up the job's time limit"

test_fixture_passes if {
	count(fetch.deny) == 0 with input as fixtures.repo
}

test_checkout_without_limits if {
	fetch.deny == {limit_msg, time_msg} with input as with_rust(json.remove(rust, ["env"]))
}

test_checkout_with_another_limit if {
	broken := json.patch(rust, [{"op": "replace", "path": "/env/GIT_HTTP_LOW_SPEED_TIME", "value": 600}])
	fetch.deny == {time_msg} with input as with_rust(broken)
}

# A workflow that checks nothing out, such as labels.yml's fixture, fetches nothing.
test_workflow_without_checkout if {
	count(fetch.deny) == 0 with input as fixtures.with_file(".github/workflows/labels.yml", {"jobs": {"sync": {"steps": [{"run": "true"}]}}})
}
