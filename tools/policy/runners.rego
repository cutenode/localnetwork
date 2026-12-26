# A job's name names the runner it runs on. An expression in `runs-on` can move a job to another
# runner while its name still says the old one, as #1359 would have done to a merge queue group's
# macOS jobs (LOC-1759). So a runner label the name shows, as text or as a matrix value GitHub puts
# in it, has to be the label `runs-on` names, or come from the matrix key `runs-on` is.
package runners

import data.lib

# A GitHub-hosted runner label: macos-latest, macos-15-intel, ubuntu-24.04-arm, windows-2022.
label := `\b(macos|ubuntu|windows)-(latest|[0-9]+(\.[0-9]+)?)(-[a-z0-9]+)*\b`

deny contains msg if {
	some path in lib.paths(".github/workflows/*.yml")
	some id, job in lib.file(path).jobs

	# A job that calls a workflow has no runner of its own; the called workflow's jobs are checked.
	runs_on := job["runs-on"]
	some shown in shown_labels(job)
	not truthful(runs_on, shown)
	msg := sprintf("%s: job %q's name says %s, but `runs-on: %v` can pick another runner; name the runner it runs on", [path, id, shown.label, runs_on])
}

# The runner labels in the job's name, each with the matrix key it comes from, if any.
shown_labels(job) := {{"label": l, "key": k} | some k in shown_keys(job); some l in regex.find_n(label, json.marshal(values(job, k)), -1)} | {{"label": l} | some l in regex.find_n(label, object.get(job, "name", ""), -1)}

truthful(runs_on, shown) if shown.label in lib.string_set(runs_on)

truthful(runs_on, shown) if {
	is_string(runs_on)
	shown.key == regex.find_all_string_submatch_n(`^\$\{\{\s*matrix\.([A-Za-z0-9_-]+)\s*\}\}$`, runs_on, 1)[0][1]
}

# The matrix keys GitHub puts in the job's name: the ones the name uses, or, when it uses none, all of
# them, in parentheses after it.
shown_keys(job) := {k | some k in matrix_keys(job); regex.match(sprintf(`\bmatrix\.%s\b`, [k]), job.name)} if {
	contains(object.get(job, "name", ""), "matrix.")
}

shown_keys(job) := matrix_keys(job) if not contains(object.get(job, "name", ""), "matrix.")

matrix_keys(job) := {k | some k, _ in matrix(job); not k in {"include", "exclude"}} | {k | some entry in includes(job); some k, _ in entry}

# A key's values, in its list or in the expression that makes it, and in `include`.
values(job, key) := [object.get(matrix(job), key, null), [object.get(entry, key, null) | some entry in includes(job)]]

includes(job) := [entry | some entry in object.get(matrix(job), "include", []); is_object(entry)]

# A matrix that is one expression (`fromJSON(...)`) has no values to read.
matrix(job) := m if {
	m := object.get(job, ["strategy", "matrix"], {})
	is_object(m)
}

matrix(job) := {} if not is_object(object.get(job, ["strategy", "matrix"], {}))
