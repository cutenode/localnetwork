# A job that publishes pull request artifacts (.github/actions/pr-artifact) holds a token that can
# write the pull request, and pr-artifacts.yml runs it for forks' pull requests too. So it checks out
# only the default branch, never a pull request's code, and its token can't write the repository:
# the pages carry their images as data URIs, so no job needs the `contents: write` attachments do.
package pr_artifacts

import data.lib

default_branch := "${{ github.event.repository.default_branch }}"

# Every job with a step that publishes, as [path, id, job].
publishers contains [path, id, job] if {
	some path in lib.paths(".github/workflows/*.yml")
	some id, job in lib.file(path).jobs
	some step in object.get(job, "steps", [])
	step.uses == "./.github/actions/pr-artifact"
}

deny contains msg if {
	some [path, id, job] in publishers
	some step in job.steps
	startswith(object.get(step, "uses", ""), "actions/checkout@")
	object.get(object.get(step, "with", {}), "ref", "") != default_branch
	msg := sprintf("%s: job %q publishes pull request artifacts, so it checks out only `ref: %s`, never a pull request's code", [path, id, default_branch])
}

deny contains msg if {
	some [path, id, job] in publishers
	not read_only(object.get(job, "permissions", object.get(lib.file(path), "permissions", "unset")))
	msg := sprintf("%s: job %q publishes pull request artifacts, so give it a permissions map without `contents: write`", [path, id])
}

# A map of scopes: `write-all`, `read-all` or no permissions at all leave the token's scopes to the
# repository's settings or grant contents: write.
read_only(granted) if {
	is_object(granted)
	object.get(granted, "contents", "none") != "write"
}
