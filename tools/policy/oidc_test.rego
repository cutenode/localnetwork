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
