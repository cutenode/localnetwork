package oidc_test

import data.fixtures
import data.oidc

release(permissions, condition) := fixtures.with_file(".github/workflows/release.yml", {"true": ["push"], "permissions": permissions, "jobs": {"build": {
	"strategy": {"matrix": {"os": ["macos-15", "windows-2022"]}},
	"steps": [{"uses": "azure/login@0000000000000000000000000000000000000000", "if": condition}],
}}})

msg := ".github/workflows/release.yml: job \"build\" signs in to Azure on some legs only, but they all get its `id-token: write`; give those legs a job of their own"

test_fixture_passes if {
	count(oidc.deny) == 0 with input as fixtures.repo
}

test_azure_login_on_some_legs if {
	msg in oidc.deny with input as release({"id-token": "write"}, "${{ contains(matrix.os, 'windows') }}")
}

test_azure_login_on_some_runners if {
	msg in oidc.deny with input as release({"id-token": "write"}, "runner.os == 'Windows'")
}

test_azure_login_on_every_leg if {
	count(oidc.deny) == 0 with input as release({"id-token": "write"}, "${{ needs.plan.outputs.sign == 'true' }}")
}

test_azure_login_without_oidc if {
	count(oidc.deny) == 0 with input as release({"contents": "read"}, "runner.os == 'Windows'")
}

# A job of release.yml with these permissions, environment and steps.
sign(permissions, environment, steps) := fixtures.with_file(".github/workflows/release.yml", {"true": ["push"], "permissions": {"contents": "read"}, "jobs": {"sign": {
	"permissions": permissions,
	"environment": environment,
	"steps": steps,
}}})

token := {"id-token": "write"}

builds(tool) := sprintf(".github/workflows/release.yml: job \"sign\" runs `%s` with the OIDC token Azure trusts (`id-token: write` in the release environment); build in a job without it", [tool])

runs(code) := sprintf(".github/workflows/release.yml: job \"sign\" runs the repository's code (%s) with the OIDC token Azure trusts (`id-token: write` in the release environment); run it in a job without the token", [code])

test_signing_job_that_builds if {
	builds("dist build") in oidc.deny with input as sign(token, "release", [{"run": "dist build --tag=x"}])
}

test_signing_job_that_installs_packages if {
	builds("pnpm") in oidc.deny with input as sign(token, {"name": "release"}, [{"run": "pnpm install --frozen-lockfile"}])
}

test_signing_job_that_checks_out if {
	runs("actions/checkout@0000000000000000000000000000000000000000") in oidc.deny with input as sign(token, "release", [{"uses": "actions/checkout@0000000000000000000000000000000000000000"}])
}

test_signing_job_with_node if {
	runs("actions/setup-node@0000000000000000000000000000000000000000") in oidc.deny with input as sign(token, "release", [{"uses": "actions/setup-node@0000000000000000000000000000000000000000"}])
}

test_signing_job_with_an_action_of_the_repository if {
	runs("./.github/actions/install-dist") in oidc.deny with input as sign(token, "release", [{"uses": "./.github/actions/install-dist"}])
}

test_signing_job_that_runs_a_tool if {
	runs("tools/dist-repack/cli.ts") in oidc.deny with input as sign(token, "release", [{"run": "node tools/dist-repack/cli.ts repack m.json signed"}])
}

test_signing_job_that_signs_only if {
	count(oidc.deny) == 0 with input as sign(token, "release", [
		{"uses": "actions/download-artifact@0000000000000000000000000000000000000000"},
		{"uses": "azure/login@0000000000000000000000000000000000000000"},
		{"run": "Invoke-ArtifactSigning -Files $file.FullName", "shell": "pwsh"},
		{"uses": "actions/upload-artifact@0000000000000000000000000000000000000000"},
	])
}

test_build_without_oidc if {
	count(oidc.deny) == 0 with input as sign({"contents": "read"}, "release", [{"uses": "actions/checkout@0000000000000000000000000000000000000000"}, {"run": "cargo build"}])
}

test_build_with_oidc_elsewhere if {
	count(oidc.deny) == 0 with input as sign(token, "crates-io", [{"uses": "actions/checkout@0000000000000000000000000000000000000000"}, {"run": "cargo publish"}])
}
