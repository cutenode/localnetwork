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

test_repository_scripts_need_checkout if {
	checkout_msg in steps.deny with input as workflow([{"run": "x=$(tools/gh-api.sh repos/o/r | jq .a)"}])
}

jq_msg(path) := sprintf("%s: `gh api --jq` (or `-q`, `--template`) fails without GitHub's status when a reply isn't JSON; pipe tools/gh-api.sh's output into jq instead", [path])

test_gh_api_filters if {
	every run in [
		`gh api repos/o/r --jq .a`,
		"gh api \"repos/o/r/pulls/$N\" \\\n  --jq '.draft'",
		`x=$(gh api graphql -f query="$Q" -q .data)`,
		`gh api repos/o/r --template '{{.a}}' | tee out`,
		`gh api --jq=.a repos/o/r`,
	] {
		jq_msg(".github/workflows/build.yml") in steps.deny with input as workflow([{"run": run}])
	}
	jq_msg(".github/actions/build/action.yml") in steps.deny with input as action({"shell": "bash", "run": "gh api x -q .a"})
}

test_gh_api_without_filters if {
	every run in [
		`tools/gh-api.sh repos/o/r | jq -r .a`,
		`gh api -X DELETE "repos/o/r/caches/$id"; echo --jq x`,
		`gh api repos/o/r --silent`,
		"gh api repos/o/r > out.json\njq -r .a out.json",
	] {
		not jq_msg(".github/workflows/build.yml") in steps.deny with input as workflow([{"run": run}])
	}
}

event_msg := ".github/workflows/build.yml: a step with the pull_request event reads the pull request from the API; read it with tools/pull-request.sh, which takes it from the event"

event_step(run) := {"env": {"NUMBER": "${{ github.event.pull_request.number }}"}, "run": run}

test_event_fields_from_api if {
	every step in [
		event_step(`tools/gh-api.sh "repos/$R/pulls/$NUMBER" | jq .draft`),
		event_step(`gh api repos/$R/pulls/$NUMBER > pr.json`),
		event_step(`gh pr view "$NUMBER" --json labels`),
		{"run": `gh api "repos/$R/pulls/${{ github.event.pull_request.number }}"`},
	] {
		event_msg in steps.deny with input as workflow([step])
	}
}

test_event_fields_from_event if {
	every step in [
		event_step(`tools/pull-request.sh | jq .draft`),
		event_step(`tools/gh-api.sh --paginate "repos/$R/pulls/$NUMBER/files?per_page=100"`),
		{"run": `tools/gh-api.sh "repos/$R/pulls/$number"`},
	] {
		not event_msg in steps.deny with input as workflow([step])
	}
}
