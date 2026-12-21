# A workflow step that runs an image runs one the pull-image action pulled earlier in its job, by
# name and tag with `docker run --pull=never`. The action takes a Docker Hub image from a mirror
# first and from Docker Hub last: CI pulls anonymously, and Docker Hub's rate limit, which every job
# on a runner shares, failed whole runs (LOC-1585). A step's own `docker pull` would skip that.
package images

import data.lib

pull_image := "./.github/actions/pull-image"

# The images pull-image steps before step `i` of `steps` pulled, by the name and tag they run by.
pulled(steps, i) := {regex.replace(image, `@.*$`, "") |
	some j, step in steps
	j < i
	step.uses == pull_image
	some line in split(step["with"].images, "\n")
	image := trim_space(line)
	image != ""
}

# Each step of each workflow job, with the steps of its job and its index there.
job_steps contains {"path": path, "job": name, "steps": steps, "i": i, "run": step.run} if {
	some path in lib.paths(".github/workflows/*.yml")
	some name, job in lib.file(path).jobs
	steps := object.get(job, "steps", [])
	some i, step in steps
	step.run
}

deny contains msg if {
	some s in job_steps
	regex.match(`\bdocker\s+pull\b`, s.run)
	msg := sprintf("%s: job %s pulls an image in step %d; pull it with %s, which tries Docker Hub's mirrors first", [s.path, s.job, s.i + 1, pull_image])
}

deny contains msg if {
	some s in job_steps
	regex.match(`\bdocker\s+(run|create)\b`, s.run)
	not contains(s.run, "--pull=never")
	msg := sprintf("%s: job %s runs an image in step %d without --pull=never; run the one %s pulled", [s.path, s.job, s.i + 1, pull_image])
}

deny contains msg if {
	some s in job_steps
	regex.match(`\bdocker\s+(run|create)\b`, s.run)
	not runs_pulled(s)
	msg := sprintf("%s: job %s runs an image in step %d that no earlier %s step pulled; pull it there first", [s.path, s.job, s.i + 1, pull_image])
}

runs_pulled(s) if {
	some image in pulled(s.steps, s.i)
	contains(s.run, image)
}
