# What the runner needs of each step, in the workflows and the composite actions, which actionlint
# doesn't read.
package steps

import data.lib

# The runner won't load a step that uses an action and runs a command too: web-install's left every
# web job unable to start (#970).
deny contains msg if {
	some s in lib.steps
	s.step.uses
	some key in ["run", "shell"]
	s.step[key]
	msg := sprintf("%s: a step that uses %s can't have `%s`; give that its own step", [s.path, s.step.uses, key])
}

# A job starts with nothing checked out, so a local action or a script of the repository's fails to load
# in one that doesn't check it out: web-screenshots.yml's merge job failed every run (LOC-1597).
deny contains msg if {
	some path in lib.paths(".github/workflows/*.yml")
	some name, job in lib.file(path).jobs
	some i, step in object.get(job, "steps", [])
	reads_repo(step)
	not checked_out_before(job.steps, i)
	msg := sprintf("%s: job %s runs the repository's files without an actions/checkout step before them", [path, name])
}

checked_out_before(steps, i) if {
	some j, step in steps
	j < i
	startswith(object.get(step, "uses", ""), "actions/checkout@")
}

reads_repo(step) if startswith(step.uses, "./")

# `node <file>`, but not `node --version` or `node -e`.
reads_repo(step) if regex.match(`(^|[\s;&|(])node\s+[^\s-]`, step.run)
