package caches_test

import data.caches
import data.fixtures

action(step) := {"runs": {"using": "composite", "steps": [step]}}

store := {"uses": "actions/cache@sha", "with": {"path": "${{ steps.store.outputs.path }}", "key": "pnpm-store-x"}}

cached := ".github/actions/build/action.yml: don't cache the pnpm store, whose restore takes longer than the downloads it saves"

test_fixture_passes if {
	count(caches.deny) == 0 with input as fixtures.repo
}

test_setup_node_caches_pnpm if {
	step := {"uses": "actions/setup-node@sha", "with": {"node-version-file": ".node-version", "cache": "pnpm"}}
	wf := {"true": ["workflow_dispatch"], "jobs": {"build": {"steps": [step]}}}
	".github/workflows/build.yml: drop setup-node's `cache: pnpm`, which saves the pnpm store on every ref; install with ./.github/actions/pnpm-install" in caches.deny with input as fixtures.with_file(".github/workflows/build.yml", wf)
	".github/actions/build/action.yml: drop setup-node's `cache: pnpm`, which saves the pnpm store on every ref; install with ./.github/actions/pnpm-install" in caches.deny with input as fixtures.with_file(".github/actions/build/action.yml", action(step))
}

test_setup_node_without_cache if {
	step := {"uses": "actions/setup-node@sha", "with": {"node-version-file": ".node-version"}}
	count(caches.deny) == 0 with input as fixtures.with_file(".github/actions/build/action.yml", action(step))
}

test_pnpm_store_cached if {
	every step in [
		store,
		object.union(store, {"if": "github.ref == 'refs/heads/main'"}),
		object.union(store, {"uses": "actions/cache/restore@sha"}),
		{"uses": "actions/cache/save@sha", "with": {"path": "~/.local/share/pnpm/store", "key": "deps"}},
	] {
		cached in caches.deny with input as fixtures.with_file(".github/actions/build/action.yml", action(step))
	}
}

test_other_caches if {
	step := {"uses": "actions/cache@sha", "with": {"path": "~/.cache/ms-playwright", "key": "playwright-x"}}
	count(caches.deny) == 0 with input as fixtures.with_file(".github/actions/build/action.yml", action(step))
}

buildkit := {"uses": "docker/build-push-action@sha", "if": "github.ref == 'refs/heads/main'", "with": {"target": "base", "cache-to": "type=gha,mode=min"}}

buildkit_off_main := ".github/workflows/build.yml: save BuildKit's cache on main only, from a stage the next build reuses; give the step `if: github.ref == 'refs/heads/main'` and a `target`"

buildkit_workflow(step) := {"true": ["push"], "jobs": {"build": {"steps": [step]}}}

test_buildkit_cache_saved_off_main_or_from_the_final_image if {
	every step in [
		object.remove(buildkit, ["if"]),
		object.union(buildkit, {"if": "github.ref != 'refs/heads/main'"}),
		{"uses": "docker/build-push-action@sha", "with": {"load": true, "cache-to": "${{ github.ref == 'refs/heads/main' && 'type=gha,mode=min' || '' }}"}},
		{"uses": "docker/build-push-action@sha", "if": "github.ref == 'refs/heads/main'", "with": {"cache-to": "type=gha,mode=min"}},
	] {
		buildkit_off_main in caches.deny with input as fixtures.with_file(".github/workflows/build.yml", buildkit_workflow(step))
	}
}

test_buildkit_cache_saved_on_main_from_a_stage if {
	every step in [
		buildkit,
		{"uses": "docker/build-push-action@sha", "with": {"load": true, "cache-from": "type=gha"}},
	] {
		count(caches.deny) == 0 with input as fixtures.with_file(".github/workflows/build.yml", buildkit_workflow(step))
	}
}
