package pnpm_test

import data.fixtures
import data.pnpm

workspace(contents) := fixtures.with_file("pnpm-workspace.yaml", contents)

test_fixture_passes if {
	count(pnpm.deny) == 0 with input as fixtures.repo
}

test_exact_versions_pass if {
	count(pnpm.deny) == 0 with input as workspace({
		"allowBuilds": {"lefthook@2.2.2": true, "@scope/pkg@1.0.0-rc.1": true, "esbuild": false},
		"trustPolicyExclude": ["@yarnpkg/libzip@3.2.2"],
		"minimumReleaseAgeExclude": ["chromium-bidi@157.0.8090-0"],
	})
}

test_bare_build_approval if {
	denied := pnpm.deny with input as workspace({"allowBuilds": {"lefthook": true}})
	denied == {"pnpm-workspace.yaml: allowBuilds's lefthook has to name one version (name@x.y.z), or every later release gets through unreviewed"}
}

test_range_build_approval if {
	denied := pnpm.deny with input as workspace({"allowBuilds": {"@scope/pkg@^1.0.0": true}})
	denied == {"pnpm-workspace.yaml: allowBuilds's @scope/pkg@^1.0.0 has to name one version (name@x.y.z), or every later release gets through unreviewed"}
}

test_bare_exclusions if {
	denied := pnpm.deny with input as workspace({"trustPolicyExclude": ["chokidar"], "minimumReleaseAgeExclude": ["@atproto/*"]})
	denied == {
		"pnpm-workspace.yaml: trustPolicyExclude's chokidar has to name one version (name@x.y.z), or every later release gets through unreviewed",
		"pnpm-workspace.yaml: minimumReleaseAgeExclude's @atproto/* has to name one version (name@x.y.z), or every later release gets through unreviewed",
	}
}

# conftest gives each of the lockfile's two documents as its own input.
locked(exceptions, packages) := array.concat(workspace(exceptions), [
	{"path": "pnpm-lock.yaml", "contents": {"importers": {".": {"packageManagerDependencies": {"pnpm": {"version": "12.30.1"}}}}, "packages": {"pnpm@12.30.1": {}}}},
	{"path": "pnpm-lock.yaml", "contents": {"packages": packages}},
])

test_locked_versions_pass if {
	count(pnpm.deny) == 0 with input as locked(
		{"allowBuilds": {"@ast-grep/cli@0.51.0": true, "esbuild": false}, "trustPolicyExclude": ["lefthook@2.2.2"]},
		{"@ast-grep/cli@0.51.0": {}, "lefthook@2.2.2": {}, "esbuild@0.27.0": {}},
	)
}

test_versions_the_lockfile_moved_past if {
	denied := pnpm.deny with input as locked(
		{"allowBuilds": {"@ast-grep/cli@0.51.0": true}, "trustPolicyExclude": ["lefthook@2.2.2"]},
		{"@ast-grep/cli@0.51.4": {}, "@ast-grep/cli-darwin-arm64@0.51.4": {}, "lefthook@2.3.3": {}},
	)
	denied == {
		"pnpm-workspace.yaml: allowBuilds's @ast-grep/cli@0.51.0 isn't in pnpm-lock.yaml, which has [@ast-grep/cli@0.51.4]: read the new version's install script, approve it with `pnpm approve-builds <name>@<version>` and remove this entry",
		"pnpm-workspace.yaml: trustPolicyExclude's lefthook@2.2.2 isn't in pnpm-lock.yaml, which has [lefthook@2.3.3]: remove this entry, and exclude the new version only if the install says it fails the trust policy as well",
	}
}

test_version_of_a_package_no_longer_locked if {
	denied := pnpm.deny with input as locked({"minimumReleaseAgeExclude": ["chokidar@4.0.3"]}, {"chokidar-cli@4.0.3": {}})
	denied == {"pnpm-workspace.yaml: minimumReleaseAgeExclude's chokidar@4.0.3 isn't in pnpm-lock.yaml, which has []: remove this entry, and exclude the new version only if the install says it's too new as well"}
}

harden(checks) := fixtures.with_file("/scratch/harden.json", {"harden": [{"manager": "pnpm", "folder": ".", "report": {"checks": checks}}]})

test_harden_runner_alone_unmet_passes if {
	count(pnpm.deny) == 0 with input as harden([{"id": "p_age", "satisfied": 1}, {"id": "p_runner", "satisfied": 0}])
}

test_harden_unmet_check if {
	denied := pnpm.deny with input as harden([{"id": "p_age", "satisfied": 0}, {"id": "p_scripts", "satisfied": 0}, {"id": "p_runner", "satisfied": 0}])
	denied == {".: weaker than `harden defaults -p pnpm -l strict` sets it (all but the runner): p_age p_scripts"}
}

test_harden_empty_report if {
	denied := pnpm.deny with input as fixtures.with_file("/scratch/harden.json", {"harden": [{"manager": "npm", "folder": "apps/b", "report": {}}]})
	denied == {"apps/b: `harden check -p npm` reported no checks"}
}
