package dispatch_test

import data.dispatch
import data.fixtures

deploy(on, job_if) := {"true": on, "jobs": {"deploy": object.union({"environment": "production", "steps": [{"run": "true"}]}, job_if)}}

msg := ".github/workflows/deploy.yml: job \"deploy\" runs in an environment and can be started from any branch; give it `if: github.ref == 'refs/heads/main'`"

test_fixture_passes if {
	count(dispatch.deny) == 0 with input as fixtures.repo
}

test_dispatched_environment_job_without_ref_check if {
	repo := fixtures.with_file(".github/workflows/deploy.yml", deploy({"workflow_dispatch": null}, {}))
	msg in dispatch.deny with input as repo
}

test_dispatched_environment_job_on_main if {
	repo := fixtures.with_file(".github/workflows/deploy.yml", deploy({"workflow_dispatch": null}, {"if": "github.ref == 'refs/heads/main'"}))
	count(dispatch.deny) == 0 with input as repo
}

test_environment_job_without_dispatch if {
	repo := fixtures.with_file(".github/workflows/deploy.yml", deploy({"workflow_call": null}, {}))
	count(dispatch.deny) == 0 with input as repo
}

sccache(name) := {"true": {"workflow_dispatch": null}, "jobs": {"deploy": {"environment": {"name": name, "deployment": false}, "steps": [{"run": "true"}]}}}

test_dispatched_sccache_job if {
	name := "${{ github.ref == 'refs/heads/main' && 'sccache-write' || 'sccache-read' }}"
	repo := fixtures.with_file(".github/workflows/deploy.yml", sccache(name))
	count(dispatch.deny) == 0 with input as repo
}

test_dispatched_sccache_write_job if {
	repo := fixtures.with_file(".github/workflows/deploy.yml", sccache("sccache-write"))
	msg in dispatch.deny with input as repo
}

test_dispatched_sccache_job_falling_back_to_write if {
	name := "${{ github.ref != 'refs/heads/main' && 'sccache-read' || 'sccache-write' }}"
	repo := fixtures.with_file(".github/workflows/deploy.yml", sccache(name))
	msg in dispatch.deny with input as repo
}
