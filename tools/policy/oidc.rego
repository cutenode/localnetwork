# Every leg of a matrix gets its job's permissions, so a job that signs in to Azure only on some
# legs hands the OIDC token Azure trusts to the others too, and to whatever their builds run
# (LOC-1313). The legs that sign in get a job of their own, as locallibrary-release.yml's
# build-windows-artifacts.
package oidc

import data.lib

deny contains msg if {
	some path in lib.paths(".github/workflows/*.yml")
	wf := lib.file(path)
	some id, job in wf.jobs
	object.get(job, "permissions", object.get(wf, "permissions", {}))["id-token"] == "write"
	some step in object.get(job, "steps", [])
	startswith(object.get(step, "uses", ""), "azure/login@")
	regex.match(`\b(matrix|runner)\.`, sprintf("%v", [object.get(step, "if", "")]))
	msg := sprintf("%s: job %q signs in to Azure on some legs only, but they all get its `id-token: write`; give those legs a job of their own", [path, id])
}
