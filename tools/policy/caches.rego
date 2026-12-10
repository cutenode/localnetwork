# What CI saves to the Actions cache, which GitHub caps at 10 GB a repository and empties least
# recently used first, main's caches too.
package caches

import data.lib

# setup-node's `cache: pnpm` saves the store on every miss, which a pull request whose lockfile differs
# from main's always has: each saved a 391 MB copy that served only its own reruns, and they pushed the
# caches past 10 GB (LOC-1414). ./.github/actions/pnpm-install restores main's instead.
deny contains msg if {
	some s in lib.steps
	startswith(object.get(s.step, "uses", ""), "actions/setup-node@")
	s.step["with"].cache == "pnpm"
	msg := sprintf("%s: drop setup-node's `cache: pnpm`, which saves the pnpm store on every ref; install with ./.github/actions/pnpm-install", [s.path])
}

# A step that saves the pnpm store, its key or path naming it, saves on main only: every ref restores
# main's.
deny contains msg if {
	some s in lib.steps
	regex.match(`^actions/cache(/save)?@`, object.get(s.step, "uses", ""))
	some field in ["key", "path"]
	regex.match(`pnpm[-/ ]store`, object.get(s.step, ["with", field], ""))
	not regex.match(`^github\.ref == 'refs/heads/main'( && |$)`, object.get(s.step, "if", ""))
	msg := sprintf("%s: save the pnpm store on main only; start the step's `if` with `github.ref == 'refs/heads/main' &&`", [s.path])
}
