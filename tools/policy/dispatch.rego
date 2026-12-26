# Anyone who can push a branch can start a workflow_dispatch run from it, so a job that runs with an
# environment's secrets skips every ref but main. The run takes the workflow from the branch it starts
# on, where this `if` could be gone, so the environment's deployment branch rule has to say main too
# (LOC-1351).
package dispatch

import data.lib
import data.workflows

deny contains msg if {
	some path in lib.paths(".github/workflows/*.yml")
	wf := lib.file(path)
	workflows.runs_on(workflows.triggers(wf), "workflow_dispatch")
	some id, job in wf.jobs
	job.environment
	not sccache(job.environment)
	not contains(object.get(job, "if", ""), "github.ref == 'refs/heads/main'")
	msg := sprintf("%s: job %q runs in an environment and can be started from any branch; give it `if: github.ref == 'refs/heads/main'`", [path, id])
}

# .github/actions/sccache's environments, which any branch may run in: sccache-write's branch rule
# allows only main and merge queue groups, and the token in sccache-read only reads the build cache.
# It matches only an expression whose fallback is sccache-read, so a pull request's run never
# gets sccache-write.
sccache(environment) if regex.match(`^\$\{\{ .+ && 'sccache-write' \|\| 'sccache-read' \}\}$`, environment.name)

# The one expression that picks sccache-write, for main and merge queue groups. A pull request's run
# (from any branch or fork) and Dependabot's get sccache-read, whose token only reads (LOC-1951).
sccache_environment := "${{ (github.ref == 'refs/heads/main' || github.event_name == 'merge_group') && 'sccache-write' || 'sccache-read' }}"

deny contains msg if {
	some path in lib.paths(".github/workflows/*.yml")
	some id, job in lib.file(path).jobs
	name := environment_name(job.environment)
	contains(name, "sccache-write")
	name != sccache_environment
	msg := sprintf("%s: job %q picks sccache-write by its own rule; name its environment `%s`, so only main and merge queue groups get the write token", [path, id, sccache_environment])
}

environment_name(environment) := environment.name if is_object(environment)

environment_name(environment) := environment if is_string(environment)
