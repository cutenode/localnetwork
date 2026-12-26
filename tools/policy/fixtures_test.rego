# A small repository that passes every policy, as conftest would give it to them, for the tests
# to break one file at a time.
package fixtures

passed_if := "always()"

passed_steps := [
	{"uses": "actions/checkout@abc"},
	{"uses": "./.github/actions/gate", "with": {"needs": "${{ toJSON(needs) }}", "work": "${{ toJSON(needs.changes.outputs) }}"}},
]

base_step := {"id": "base", "uses": "./.github/actions/last-passed"}

# The changes job's steps, filtering on `filter`.
changes_steps(filter) := [{"uses": "actions/checkout@abc"}, base_step, {"uses": "dorny/paths-filter@abc", "with": {"base": "${{ steps.base.outputs.sha }}", "filters": filter}}]

# A gated workflow whose changes job filters on `filter`.
workflow(on, name, filter) := {
	"true": on,
	"env": {"GIT_HTTP_LOW_SPEED_LIMIT": 1000, "GIT_HTTP_LOW_SPEED_TIME": 60},
	"defaults": {"run": {"shell": "bash"}},
	"concurrency": {"group": name, "cancel-in-progress": true},
	"jobs": {
		"changes": {"steps": changes_steps(filter)},
		"passed": {"name": name, "if": passed_if, "needs": ["changes"], "steps": passed_steps},
	},
}

package_fields := {
	"edition": {"workspace": true},
	"rust-version": {"workspace": true},
	"license": {"workspace": true},
	"repository": {"workspace": true},
}

repo := [
	{"path": "package.json", "contents": {"engines": {"node": ">=24.12"}, "devDependencies": {"oxlint": "1.86.0"}}},
	{"path": "apps/site/package.json", "contents": {
		"type": "module",
		"private": true,
		"engines": {"node": ">=24.12"},
		"devDependencies": {"oxlint": "1.86.0"},
		"scripts": {
			"dev": "vite dev", "build": "vite build", "check": "svelte-check", "lint": "oxlint", "format": "oxfmt",
			"format:check": "oxfmt --check", "test": "vitest run", "test:coverage": "vitest run --coverage",
			"verify": "pnpm format:check && pnpm lint && pnpm check && pnpm test:coverage",
		},
	}},
	{"path": "apps/site/Dockerfile", "contents": []},
	{"path": "packages/kit/package.json", "contents": {"name": "kit"}},
	{"path": "/scratch/railway-project.json", "contents": {"resources": [{
		"type": "service", "name": "site",
		"build": {"dockerfilePath": "apps/site/Dockerfile"},
		"deploy": {"healthcheckPath": "/healthz", "multiRegionConfig": {"us-east4": {"numReplicas": 2}}},
	}]}},
	{"path": "apps/tool/Cargo.toml", "contents": {"package": object.union({"name": "tool", "publish": false}, package_fields), "lints": {"workspace": true}}},
	{"path": "Cargo.toml", "contents": {
		"workspace": {"members": ["apps/tool", "crates/*", "plugins/*", "vendor/pdb"]},
		"profile": {"dev": {"package": {"sha2": {"opt-level": 3}}}},
	}},
	{"path": "deny.toml", "contents": {"licenses": {"allow": ["Apache-2.0", "MIT"]}}},
	{"path": "about.toml", "contents": {"accepted": ["MIT", "Apache-2.0"], "targets": ["aarch64-apple-darwin", "x86_64-unknown-linux-gnu"]}},
	{"path": "dist-workspace.toml", "contents": {"dist": {"targets": ["aarch64-apple-darwin", "x86_64-unknown-linux-gnu"], "include": ["target/NOTICES.md"]}}},
	{"path": ".cargo/config.toml", "contents": {"alias": {"notices": "about generate --output-file target/NOTICES.md about.hbs"}}},
	{"path": "/scratch/Cargo.lock.toml", "contents": {"package": [{"name": "sha2"}, {"name": "tool"}]}},
	{"path": "crates/loclib-x/Cargo.toml", "contents": {
		"package": object.union({"name": "loclib-x", "readme": "README.md", "metadata": {"localnetwork": {"labels": ["tool: core"]}, "docs": {"rs": {"all-features": true, "rustdoc-args": ["--cfg", "docsrs"]}}}}, package_fields),
		"lints": {"workspace": true},
	}},
	{"path": "/scratch/crate-roots.json", "contents": {"roots": {
		"crates/loclib-x/Cargo.toml": {
			"root": "crates/loclib-x/src/lib.rs",
			"attributes": ["#![doc = include_str!(\"../README.md\")]", "#![cfg_attr(docsrs, feature(doc_cfg))]", "#![warn(missing_docs)]"],
		},
	}}},
	{"path": "plugins/p/Cargo.toml", "contents": {"package": object.union({"name": "locallibrary-plugin-p", "publish": false}, package_fields), "lints": {"workspace": true}}},
	{"path": "vendor/pdb/Cargo.toml", "contents": {"package": {"name": "pdb", "edition": "2021", "rust-version": {"workspace": true}, "publish": false}, "lints": {"workspace": true}}},
	{"path": "lefthook.yml", "contents": {
		"lefthook": "pnpm exec lefthook",
		"pre-commit": {"jobs": [
			{"group": {"parallel": true, "jobs": [
				{"root": "apps/site/", "run": "pnpm exec oxfmt {staged_files}"}, {"root": "apps/site/", "run": "pnpm exec oxlint {staged_files}"},
				{"root": "packages/kit/", "run": "pnpm exec oxfmt {staged_files}"}, {"root": "packages/kit/", "run": "pnpm exec oxlint {staged_files}"},
			]}},
			{"run": "git diff HEAD --check -- {staged_files}"},
		]},
		"pre-push": {"piped": true, "jobs": [
			{"root": "apps/site/", "run": "pnpm check"}, {"root": "apps/site/", "run": "pnpm test"},
			{"root": "packages/kit/", "run": "pnpm check"}, {"root": "packages/kit/", "run": "pnpm test"},
		]},
	}},
	{"path": ".github/workflows/site-ci.yml", "contents": {
		"true": {"pull_request": null, "push": {"branches": ["main"]}},
		"env": {"GIT_HTTP_LOW_SPEED_LIMIT": 1000, "GIT_HTTP_LOW_SPEED_TIME": 60},
		"defaults": {"run": {"working-directory": "apps/site", "shell": "bash"}},
		"concurrency": {"group": "ci", "cancel-in-progress": true},
		"jobs": {
			"changes": {"steps": changes_steps("run:\n  - 'apps/**'\n  - 'packages/**'\n  - '!**/*.md'\n")},
			"verify": {"needs": "changes"},
			"e2e": {"needs": "changes", "uses": "./.github/workflows/site-e2e.yml", "permissions": {"contents": "read", "pull-requests": "write"}},
			"passed": {"name": "Site CI passed", "if": passed_if, "needs": ["changes", "verify", "e2e"], "steps": passed_steps},
		},
	}},
	{"path": ".github/workflows/site-e2e.yml", "contents": {
		"true": {"workflow_call": null, "schedule": [{"cron": "0 5 * * 1"}]},
		"defaults": {"run": {"shell": "bash"}},
		"jobs": {
			"test": {"permissions": {"contents": "read"}},
			"report": {"needs": "test", "continue-on-error": true, "permissions": {"pull-requests": "write"}},
		},
	}},
	{"path": ".github/workflows/rust.yml", "contents": workflow("pull_request", "Rust passed", concat("", [
		"locallibrary:\n  - 'crates/**'\n  - 'plugins/**'\n  - 'lexicons/computer/localnetwork/dj/**'\n  - '!Cargo.lock'\n  - '!**/*.md'\n",
		"locallibrary_md:\n  - 'apps/locallibrary/docs/*.md'\n",
	]))},
	{"path": ".github/workflows/deps.yml", "contents": workflow({"pull_request": {"branches": ["main"]}}, "Deps passed", "run:\n  - 'vendor/**'\n")},
	{"path": ".github/workflows/lint.yml", "contents": workflow(["push", "pull_request"], "Lint passed", "run: '.github/**'\n")},
	{"path": ".github/workflows/labels.yml", "contents": {"true": ["push"], "defaults": {"run": {"shell": "bash"}}, "jobs": {"sync": {}}}},
	{"path": ".github/actions/last-passed/action.yml", "contents": {"runs": {"using": "composite", "steps": [
		{"uses": "actions/checkout@abc"},
		{"id": "last", "run": "gh run list", "shell": "bash"},
	]}}},
	{"path": ".github/labels.yml", "contents": {"name": "site"}},
	{"path": ".github/labels.yml", "contents": {"name": "tool"}},
	{"path": ".github/labels.yml", "contents": {"name": "docs"}},
	{"path": ".github/labels.yml", "contents": {"name": "tool: core"}},
	{"path": "/scratch/labeler.json", "contents": {
		"site": [{"changed-files": [{"any-glob-to-any-file": ["apps/site/**"]}]}],
		"tool": [{"changed-files": [{"any-glob-to-any-file": "apps/tool/**"}]}],
		"docs": [{"changed-files": [{"all-globs-to-any-file": ["**/*.md", "!apps/**"]}, {"any-glob-to-all-files": "docs/**/*.txt"}]}],
		"tool: core": [{"changed-files": [{"any-glob-to-any-file": ["crates/**"]}]}],
	}},
	{"path": ".github/dependabot.yml", "contents": {"updates": [
		{"package-ecosystem": "cargo", "directory": "/"},
		{"package-ecosystem": "npm", "directories": ["/", "/apps/site"]},
		{"package-ecosystem": "rust-toolchain", "directory": "/"},
	]}},
	{"path": ".github/ISSUE_TEMPLATE/site-bug.yml", "contents": {"labels": ["bug", "site"]}},
	{"path": ".github/ISSUE_TEMPLATE/tool-bug.yml", "contents": {"labels": ["bug", "tool"]}},
	{"path": ".github/ISSUE_TEMPLATE/feature_request.yml", "contents": {"body": [{"id": "tool", "attributes": {"options": ["site", "tool", "Something new"]}}]}},
	{"path": ".github/rulesets/protect-main.json", "contents": {"rules": [
		{"type": "deletion"},
		{"type": "pull_request", "parameters": {"dismiss_stale_reviews_on_push": true, "require_last_push_approval": true}},
		{"type": "required_status_checks", "parameters": {"required_status_checks": [
			{"context": "Site CI passed", "integration_id": 15368},
			{"context": "Rust passed", "integration_id": 15368},
			{"context": "Deps passed", "integration_id": 15368},
			{"context": "Lint passed", "integration_id": 15368},
		]}},
	]}},
	{"path": "lexicons/computer/localnetwork/tool/record.json", "contents": {"id": "computer.localnetwork.tool.record"}},
	{"path": "lexicons/computer/localnetwork/toolPublishing.json", "contents": {"id": "computer.localnetwork.toolPublishing"}},
	{"path": "lexicons/computer/localnetwork/dj/set.json", "contents": {"id": "computer.localnetwork.dj.set"}},
	{"path": "lexicons/network.json", "contents": {"version": 2, "lexicons": ["community.lexicon.calendar.event"]}},
	{"path": "/scratch/reads.json", "contents": {"reads": [
		{"from": "crates/x/src/lib.rs", "path": "lexicons/computer/localnetwork/dj/set.json"},
		{"from": "apps/locallibrary/src/plugins.rs", "path": "plugins/p/locallibrary-plugin.json"},
		{"from": "crates/x/tests/lexicons.rs", "path": "lexicons/"},
	]}},
	{"path": "/scratch/harden.json", "contents": {"harden": [
		{"manager": "pnpm", "folder": ".", "report": {"checks": [{"id": "p_age", "satisfied": 1}, {"id": "p_runner", "satisfied": 0}]}},
		{"manager": "npm", "folder": "apps/b", "report": {"checks": [{"id": "n_age", "satisfied": 1}, {"id": "n_runner", "satisfied": 0}]}},
	]}},
	{"path": "/scratch/tracked-files.json", "contents": {"files": ["apps/site/src/app.ts", "apps/site/package-lock.json", "README.md", "crates/x/README.md", "docs/b.txt", "apps/tool/x.rs"]}},
]

# The repository with the file at `path` (or every item of a list file) replaced by `contents`.
with_file(path, contents) := array.concat([f | some f in repo; f.path != path], [{"path": path, "contents": contents}])

without_file(path) := [f | some f in repo; f.path != path]

file(path) := f.contents if {
	some f in repo
	f.path == path
}
