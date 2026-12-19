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

workflow(steps) := fixtures.with_file(".github/workflows/build.yml", {"jobs": {"build": {"steps": steps}}})

checkout_msg := ".github/workflows/build.yml: job build runs the repository's files without an actions/checkout step before them"

test_repository_files_need_checkout if {
	checkout_msg in steps.deny with input as workflow([{"run": "node tools/build/cli.ts"}])
	checkout_msg in steps.deny with input as workflow([{"run": "cd apps/web\nnode ../../tools/build/cli.ts"}])
	checkout_msg in steps.deny with input as workflow([{"uses": "./.github/actions/pnpm-install"}])
	checkout_msg in steps.deny with input as workflow([{"run": "node tools/build/cli.ts"}, {"uses": "actions/checkout@abc"}])
}

test_checked_out_or_no_repository_files if {
	count(steps.deny) == 0 with input as workflow([{"uses": "actions/checkout@abc"}, {"run": "node tools/build/cli.ts"}])
	count(steps.deny) == 0 with input as workflow([{"run": "node --version"}, {"uses": "actions/upload-artifact@abc"}])
	count(steps.deny) == 0 with input as workflow([{"run": "node -e 'console.log(1)'"}])
}
