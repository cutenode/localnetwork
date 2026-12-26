# Every file a project's code reads from outside its folder, and every file but code it reads from
# inside it, is in the paths filter of a job that runs that code (.github/NEW_PROJECT.md, "CI").
# The filters are the gated workflows' (workflows.rego).
package reads

import data.lib
import data.workflows

# The filters whose jobs run the code in each folder: its tests, and what embeds or type-checks it.
# A file's folder is the longest of these it's in. The Rust code's tests run for the Markdown they
# read too (locallibrary_md), and the crates' docs, their READMEs, compile for locallibrary_readmes.
readers := {
	"apps/locallibrary/": {"locallibrary", "locallibrary_md"},
	# Bombadil's specs run weekly (locallibrary-scheduled.yml); pull requests only type-check them,
	# which reads nothing from outside its folder.
	"apps/locallibrary/bombadil/": set(),
	"crates/": {"locallibrary", "locallibrary_md", "locallibrary_readmes"},
	"plugins/": {"locallibrary", "locallibrary_md"},
	"vendor/": {"locallibrary", "locallibrary_md", "locallibrary_readmes"},
	"fuzz/": {"locallibrary", "locallibrary_md"},
	"apps/web/": {"web", "web_docs"},
	"apps/localtoolbox/": {"localtoolbox"},
	"packages/atstore/": {"atstore"},
	# The design system, which the website's tests and stories check.
	"packages/ui/": {"web"},
	"tools/": {"repo_checks", "repo_checks_md"},
}

reader(file) := folder if {
	folders := {f | some f, _ in readers; startswith(file, f)}
	longest := max({count(f) | some f in folders})
	some folder in folders
	count(folder) == longest
}

# A file a project's code reads from outside its folder (include_str!, a test reading an issue form
# or another app's JSON, the docs a page bundles), or a doc of its own a test reads, changes what its
# checks see, so its filter has it, even where the file belongs to another tool.
deny contains msg if {
	some read in lib.reads
	not reader(read.from)
	msg := sprintf("%s: it reads %s, so add its folder to reads.rego's readers with the filters that run its checks", [read.from, read.path])
}

deny contains msg if {
	some read in lib.reads
	filters := readers[reader(read.from)]
	count(filters) > 0
	not read_filtered(filters, read.path)
	msg := sprintf("%s: %s reads it, so add it to the %s paths filter", [read.path, read.from, concat(" or ", sort(filters))])
}

read_filtered(filters, path) if {
	some name in filters
	workflows.filtered(name, path)
}

# A folder whose files the code picks at run time is read when a glob of the filter is in it.
read_filtered(filters, path) if {
	endswith(path, "/")
	some name in filters
	some pattern in workflows.filter(name)
	startswith(pattern, path)
}
