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

# A script of the repository's, such as tools/gh-api.sh.
reads_repo(step) if regex.match(`(^|[\s;&|(])tools/\S+\.sh`, step.run)

# A step's script with its continued lines joined, so the flags on a command's next line count as its own.
script(step) := replace(object.get(step, "run", ""), "\\\n", " ")

# gh's --jq parses GitHub's reply before it looks at the status, so a 5xx whose body wasn't JSON failed
# with only "invalid character 'S' looking for beginning of value" (LOC-1637). tools/gh-api.sh fails
# with the status and the body instead, and prints the JSON for jq.
deny contains msg if {
	some s in lib.steps
	some command in regex.find_n(`gh api[^\n|;]*`, script(s.step), -1)
	regex.match(`\s(--jq|-q|--template|-t)(\s|=|$)`, command)
	msg := sprintf("%s: `gh api --jq` (or `-q`, `--template`) fails without GitHub's status when a reply isn't JSON; pipe tools/gh-api.sh's output into jq instead", [s.path])
}

# The pull_request event has the pull request's draft flag, labels and body, so a step that has the
# event reads them with tools/pull-request.sh, which asks the API only on a re-run or when the event says draft (LOC-1637).
deny contains msg if {
	some s in lib.steps
	contains(json.marshal(s.step), "github.event.pull_request")
	regex.match(`(gh api|gh-api\.sh)[^\n|;]*/pulls/[^/\s"']+(["'\s]|$)|gh pr view`, script(s.step))
	msg := sprintf("%s: a step with the pull_request event reads the pull request from the API; read it with tools/pull-request.sh, which takes it from the event", [s.path])
}
