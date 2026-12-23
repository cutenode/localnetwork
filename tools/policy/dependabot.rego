# Dependabot updates every lockfile and rust-toolchain.toml: the folder of each one the repository
# tracks is in an entry for its ecosystem in .github/dependabot.yml. Each entry's
# versioning-strategy is one its ecosystem takes: SchemaStore's schema allows every value for every
# ecosystem, and GitHub only reports a wrong one once it's on main. An entry whose groups take only
# some update types has a majors group.
package dependabot

import data.lib

ecosystems := {
	"Cargo.lock": "cargo",
	"package-lock.json": "npm",
	"pnpm-lock.yaml": "npm",
	"rust-toolchain.toml": "rust-toolchain",
}

# The folder a lockfile or toolchain file is in, as dependabot.yml names it: "/" or "/fuzz".
folder(path, name) := "/" if path == name

folder(path, name) := trim_suffix(sprintf("/%s", [path]), sprintf("/%s", [name])) if path != name

deny contains msg if {
	some path in lib.tracked_files
	parts := split(path, "/")
	name := parts[count(parts) - 1]
	ecosystem := ecosystems[name]
	dir := folder(path, name)
	not updated(ecosystem, dir)
	msg := sprintf(".github/dependabot.yml: add %s to the %s entry's directories, so Dependabot updates %s", [dir, ecosystem, path])
}

# The values GitHub's check names when it rejects another one.
strategies := {"cargo": {"auto", "lockfile-only"}}

deny contains msg if {
	some update in lib.file(".github/dependabot.yml").updates
	allowed := strategies[update["package-ecosystem"]]
	strategy := update["versioning-strategy"]
	not strategy in allowed
	msg := sprintf(".github/dependabot.yml: the %s entry's versioning-strategy is %s, which Dependabot rejects; use one of %v", [update["package-ecosystem"], strategy, sort(allowed)])
}

# An entry that groups its minor and patch updates groups its majors too, or each major comes as a
# pull request of its own (46 at once on 2026-12-23).
deny contains msg if {
	some update in lib.file(".github/dependabot.yml").updates
	some group in version_groups(update)
	not "major" in group["update-types"]
	not majors_grouped(update)
	msg := sprintf(".github/dependabot.yml: the %s entry groups only some updates; add a group with update-types [major], so its majors come in one pull request", [update["package-ecosystem"]])
}

# Groups with no applies-to take version updates.
version_groups(update) := [group |
	some group in object.get(update, "groups", {})
	object.get(group, "applies-to", "version-updates") == "version-updates"
	group["update-types"]
]

majors_grouped(update) if {
	some group in version_groups(update)
	"major" in group["update-types"]
}

updated(ecosystem, dir) if {
	some update in lib.file(".github/dependabot.yml").updates
	update["package-ecosystem"] == ecosystem
	some pattern in (lib.string_set(object.get(update, "directory", [])) | lib.string_set(object.get(update, "directories", [])))
	lib.matches(pattern, dir)
}
