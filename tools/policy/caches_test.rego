package caches_test

import data.caches
import data.fixtures

action(step) := {"runs": {"using": "composite", "steps": [step]}}

store := {"uses": "actions/cache@sha", "with": {"path": "${{ steps.store.outputs.path }}", "key": "pnpm-store-x"}}

off_main := ".github/actions/build/action.yml: save the pnpm store on main only; start the step's `if` with `github.ref == 'refs/heads/main' &&`"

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

test_pnpm_store_saved_off_main if {
	every step in [
		store,
		object.union(store, {"if": "github.ref != 'refs/heads/main'"}),
		object.union(store, {"if": "github.event_name == 'push' || github.ref == 'refs/heads/main'"}),
		{"uses": "actions/cache/save@sha", "with": {"path": "~/.local/share/pnpm/store", "key": "deps"}},
	] {
		off_main in caches.deny with input as fixtures.with_file(".github/actions/build/action.yml", action(step))
	}
}

test_pnpm_store_saved_on_main if {
	every step in [
		object.union(store, {"if": "github.ref == 'refs/heads/main'"}),
		object.union(store, {"if": "github.ref == 'refs/heads/main' && inputs.args == ''"}),
		object.union(store, {"uses": "actions/cache/restore@sha"}),
		{"uses": "actions/cache@sha", "with": {"path": "~/.cache/ms-playwright", "key": "playwright-x"}},
	] {
		count(caches.deny) == 0 with input as fixtures.with_file(".github/actions/build/action.yml", action(step))
	}
}
