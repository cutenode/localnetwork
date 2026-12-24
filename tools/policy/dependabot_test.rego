package dependabot_test

import data.dependabot
import data.fixtures

tracked_with(files) := fixtures.with_file("/scratch/tracked-files.json", {"files": array.concat(fixtures.file("/scratch/tracked-files.json").files, files)})

test_fixture_passes if {
	count(dependabot.deny) == 0 with input as fixtures.repo
}

test_root_lockfile_by_directory if {
	count(dependabot.deny) == 0 with input as tracked_with(["Cargo.lock"])
}

test_lockfile_not_updated if {
	denied := dependabot.deny with input as tracked_with(["apps/tool/bench/package-lock.json"])
	denied == {".github/dependabot.yml: add /apps/tool/bench to the npm entry's directories, so Dependabot updates apps/tool/bench/package-lock.json"}
}

test_other_ecosystem_does_not_count if {
	denied := dependabot.deny with input as tracked_with(["apps/site/Cargo.lock"])
	denied == {".github/dependabot.yml: add /apps/site to the cargo entry's directories, so Dependabot updates apps/site/Cargo.lock"}
}

dependabot_with(cargo) := fixtures.with_file(".github/dependabot.yml", {"updates": [
	object.union({"package-ecosystem": "cargo", "directory": "/"}, cargo),
	{"package-ecosystem": "npm", "directories": ["/", "/apps/site"], "versioning-strategy": "increase"},
	{"package-ecosystem": "rust-toolchain", "directory": "/"},
]})

test_cargo_strategy_dependabot_takes if {
	count(dependabot.deny) == 0 with input as dependabot_with({"versioning-strategy": "auto"})
}

test_cargo_strategy_dependabot_rejects if {
	denied := dependabot.deny with input as dependabot_with({"versioning-strategy": "increase"})
	denied == {`.github/dependabot.yml: the cargo entry's versioning-strategy is increase, which Dependabot rejects; use one of ["auto", "lockfile-only"]`}
}

test_toolchain_by_directory if {
	count(dependabot.deny) == 0 with input as tracked_with(["rust-toolchain.toml"])
}

test_toolchain_not_updated if {
	denied := dependabot.deny with input as tracked_with(["apps/tool/rust-toolchain.toml"])
	denied == {".github/dependabot.yml: add /apps/tool to the rust-toolchain entry's directories, so Dependabot updates apps/tool/rust-toolchain.toml"}
}

dependabot_with_groups(groups) := dependabot_with({"versioning-strategy": "auto", "groups": groups})

minor_patch := {"patterns": ["*"], "update-types": ["minor", "patch"]}

test_majors_grouped if {
	count(dependabot.deny) == 0 with input as dependabot_with_groups({
		"cargo-security": {"applies-to": "security-updates", "patterns": ["*"]},
		"pinned": {"patterns": ["lefthook"]},
		"cargo": minor_patch,
		"cargo-majors": {"patterns": ["*"], "update-types": ["major"]},
	})
}

test_majors_not_grouped if {
	denied := dependabot.deny with input as dependabot_with_groups({
		"cargo": minor_patch,
		"cargo-majors": {"applies-to": "security-updates", "patterns": ["*"], "update-types": ["major"]},
	})
	denied == {".github/dependabot.yml: the cargo entry groups only some updates; add a group with update-types [major], so its majors come in one pull request"}
}
