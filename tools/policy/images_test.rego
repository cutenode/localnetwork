package images_test

import data.images

pull := {"uses": "./.github/actions/pull-image", "with": {"images": "x/tool:1@sha256:abc\n\nlibrary/db:2\n"}}

workflow(steps) := [{"path": ".github/workflows/ci.yml", "contents": {"jobs": {"lint": {"steps": steps}}}}]

test_a_pulled_image_run_without_pulling_passes if {
	count(images.deny) == 0 with input as workflow([
		{"uses": "actions/checkout@abc"},
		pull,
		{"run": "docker run --rm --pull=never x/tool:1 check"},
		{"run": "echo no docker here"},
	])
}

test_a_steps_own_pull_fails if {
	images.deny == {".github/workflows/ci.yml: job lint pulls an image in step 2; pull it with ./.github/actions/pull-image, which tries Docker Hub's mirrors first"} with input as workflow([pull, {"run": "docker pull x/tool:1"}])
}

test_running_without_pull_never_fails if {
	images.deny == {".github/workflows/ci.yml: job lint runs an image in step 2 without --pull=never; run the one ./.github/actions/pull-image pulled"} with input as workflow([pull, {"run": "docker create x/tool:1"}])
}

test_running_an_image_nothing_pulled_fails if {
	images.deny == {".github/workflows/ci.yml: job lint runs an image in step 1 that no earlier ./.github/actions/pull-image step pulled; pull it there first"} with input as workflow([{"run": "docker run --pull=never x/tool:1"}, pull])
}

test_an_image_another_pull_left_out_fails if {
	count(images.deny) == 1 with input as workflow([pull, {"run": "docker run --pull=never y/other:1"}])
}
