package reads_test

import data.fixtures
import data.reads

# The repository's reads, of a file and of a folder, are in their readers' filters.
test_fixture_passes if {
	count(reads.deny) == 0 with input as fixtures.repo
}

with_reads(list) := fixtures.with_file("/scratch/reads.json", {"reads": list})

test_read_outside_the_filter if {
	".github/labels.yml: crates/x/src/lib.rs reads it, so add it to the locallibrary or locallibrary_md or locallibrary_readmes paths filter" in reads.deny with input as with_reads([{"from": "crates/x/src/lib.rs", "path": ".github/labels.yml"}])
}

test_read_the_filter_excludes if {
	"crates/y/README.md: apps/locallibrary/src/x.rs reads it, so add it to the locallibrary or locallibrary_md paths filter" in reads.deny with input as with_reads([{"from": "apps/locallibrary/src/x.rs", "path": "crates/y/README.md"}])
}

test_read_of_a_folder_outside_the_filter if {
	"docs/: crates/x/tests/a.rs reads it, so add it to the locallibrary or locallibrary_md or locallibrary_readmes paths filter" in reads.deny with input as with_reads([{"from": "crates/x/tests/a.rs", "path": "docs/"}])
}

# locallibrary's filter leaves out Markdown, so a doc its tests read is in locallibrary_md.
test_read_of_its_own_doc_another_of_its_filters_has if {
	count(reads.deny) == 0 with input as with_reads([{"from": "apps/locallibrary/src/help/tests.rs", "path": "apps/locallibrary/docs/commands.md"}])
}

test_read_of_its_own_doc_none_of_its_filters_has if {
	"apps/locallibrary/README.md: apps/locallibrary/src/x.rs reads it, so add it to the locallibrary or locallibrary_md paths filter" in reads.deny with input as with_reads([{"from": "apps/locallibrary/src/x.rs", "path": "apps/locallibrary/README.md"}])
}

# Bombadil is in apps/locallibrary/, but only a weekly run reads what its specs read.
test_read_from_a_folder_no_pull_request_runs if {
	count(reads.deny) == 0 with input as with_reads([{"from": "apps/locallibrary/bombadil/lib.mjs", "path": "docs/a.pdb"}])
}

test_read_from_the_longest_folder if {
	"docs/a.pdb: apps/locallibrary/bombadil/lib.mjs reads it, so add it to the locallibrary paths filter" in reads.deny with input as with_reads([{"from": "apps/locallibrary/bombadil/lib.mjs", "path": "docs/a.pdb"}])
		with reads.readers as {"apps/": set(), "apps/locallibrary/bombadil/": {"locallibrary"}}
}

test_read_any_of_several_filters_can_have if {
	"crates/x/README.md: tools/a.test.ts reads it, so add it to the repo_checks or repo_checks_md paths filter" in reads.deny with input as with_reads([{"from": "tools/a.test.ts", "path": "crates/x/README.md"}])
}

test_read_from_a_folder_with_no_filters if {
	"scripts/a.ts: it reads crates/x/src/lib.rs, so add its folder to reads.rego's readers with the filters that run its checks" in reads.deny with input as with_reads([{"from": "scripts/a.ts", "path": "crates/x/src/lib.rs"}])
}
