package steps_test

import data.fixtures
import data.steps

action(step) := fixtures.with_file(".github/actions/build/action.yml", {"runs": {"using": "composite", "steps": [step]}})

test_fixture_passes if {
	count(steps.deny) == 0 with input as fixtures.repo
}

test_step_uses_and_runs if {
	denied := steps.deny with input as action({"uses": "./.github/actions/pnpm-install", "shell": "bash", "run": "pnpm build"})
	".github/actions/build/action.yml: a step that uses ./.github/actions/pnpm-install can't have `shell`; give that its own step" in denied
	".github/actions/build/action.yml: a step that uses ./.github/actions/pnpm-install can't have `run`; give that its own step" in denied
}

test_step_uses_with_inputs if {
	count(steps.deny) == 0 with input as action({"uses": "./.github/actions/pnpm-install", "with": {"args": "--filter x"}})
}
