package runners_test

import data.fixtures
import data.runners

path := ".github/workflows/build.yml"

workflow(job) := {"true": ["push"], "jobs": {"build": job}}

# locallibrary-ci.yml's other-os: `other-os (macos-latest, all)` runs on macos-latest.
other_os := {
	"strategy": {"matrix": {
		"os": "${{ fromJSON(inputs.windows && inputs.macos && '[\"macos-latest\", \"windows-latest\"]' || '[\"windows-latest\"]') }}",
		"part": [1, 2, "lint", "all"],
		"exclude": [
			{"os": "macos-latest", "part": 1},
			{"os": "macos-latest", "part": 2},
			{"os": "macos-latest", "part": "lint"},
			{"os": "windows-latest", "part": "all"},
		],
	}},
	"runs-on": "${{ matrix.os }}",
}

test_fixture_passes if {
	count(runners.deny) == 0 with input as fixtures.repo
}

test_names_the_runner_it_runs_on if {
	every job in [
		other_os,
		{"name": "lint (ubuntu-22.04)", "runs-on": "ubuntu-22.04"},
		{"name": "test (${{ matrix.os }})", "strategy": {"matrix": {"os": ["macos-15-intel", "windows-2022"]}}, "runs-on": "${{matrix.os}}"},
		# A key the name leaves out isn't in it, and a job id like this one names no runner.
		{"name": "sign-windows-artifacts (${{ join(matrix.targets, ', ') }})", "strategy": {"matrix": {"targets": [["x86_64-pc-windows-msvc"]], "runner": ["windows-2022"]}}, "runs-on": "ubuntu-latest"},
		# A matrix that is one expression has no values to show.
		{"strategy": {"matrix": "${{ fromJSON(needs.plan.outputs.matrix) }}"}, "runs-on": "${{ matrix.runner }}"},
		# A job that calls a workflow runs nothing itself.
		{"strategy": {"matrix": {"os": ["macos-latest"]}}, "uses": "./.github/workflows/test.yml", "with": {"os": "${{ matrix.os }}"}},
	] {
		count(runners.deny) == 0 with input as fixtures.with_file(path, workflow(job))
	}
}

# #1359's runs-on: a group's macOS `other-os` job would run on macos-15-intel.
test_name_says_another_runner if {
	lying := object.union(other_os, {"runs-on": "${{ github.event_name == 'merge_group' && matrix.os == 'macos-latest' && 'macos-15-intel' || matrix.os }}"})
	runners.deny == {
		".github/workflows/build.yml: job \"build\"'s name says macos-latest, but `runs-on: ${{ github.event_name == 'merge_group' && matrix.os == 'macos-latest' && 'macos-15-intel' || matrix.os }}` can pick another runner; name the runner it runs on",
		".github/workflows/build.yml: job \"build\"'s name says windows-latest, but `runs-on: ${{ github.event_name == 'merge_group' && matrix.os == 'macos-latest' && 'macos-15-intel' || matrix.os }}` can pick another runner; name the runner it runs on",
	} with input as fixtures.with_file(path, workflow(lying))
}

test_name_shows_a_label_runs_on_does_not_pick if {
	every job in [
		{"name": "lint (ubuntu-latest)", "runs-on": "ubuntu-22.04"},
		{"name": "test (macos-latest)", "strategy": {"matrix": {"os": ["macos-latest"]}}, "runs-on": "${{ matrix.os }}"},
		{"name": "test (${{ matrix.os }})", "strategy": {"matrix": {"os": ["macos-latest"], "runner": ["macos-15-intel"]}}, "runs-on": "${{ matrix.runner }}"},
		{"strategy": {"matrix": {"include": [{"os": "macos-latest", "runner": "macos-15-intel"}, "${{ fromJSON(inputs.extra) }}"]}}, "runs-on": "${{ matrix.runner }}"},
		{"name": "test (windows-latest)", "runs-on": {"group": "windows"}},
	] {
		count(runners.deny) == 1 with input as fixtures.with_file(path, workflow(job))
	}
}
