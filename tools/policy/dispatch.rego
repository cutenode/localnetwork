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
# allows only main, and the token in sccache-read only reads the build cache.
# It matches only an expression whose fallback is sccache-read, so a run off main never gets
# sccache-write.
sccache(environment) if regex.match(`^\$\{\{ .+ && 'sccache-write' \|\| 'sccache-read' \}\}$`, environment.name)
