# Every leg of a matrix gets its job's permissions, so a job that signs in to Azure only on some
# legs hands the OIDC token Azure trusts to the others too, and to whatever their builds run
# (LOC-1313). The legs that sign in get a job of their own, as locallibrary-release.yml's
# sign-windows-artifacts.
package oidc

import data.lib

deny contains msg if {
	some path in lib.paths(".github/workflows/*.yml")
	wf := lib.file(path)
	some id, job in wf.jobs
	mints(wf, job)
	some step in object.get(job, "steps", [])
	startswith(object.get(step, "uses", ""), "azure/login@")
	regex.match(`\b(matrix|runner)\.`, sprintf("%v", [object.get(step, "if", "")]))
	msg := sprintf("%s: job %q signs in to Azure on some legs only, but they all get its `id-token: write`; give those legs a job of their own", [path, id])
}

# Azure trusts the token of any job in the `release` environment (the subject tools/release-signing.sh
# gives its federated credential) that can mint one, so such a job runs nothing that could take the
# token and sign with it (LOC-1323): no build, whose dependencies' build scripts would run, and none
# of the repository's code, which a pull request can change. It signs what another job built, with
# GitHub's artifact actions, the Azure sign-in and the signing module, as locallibrary-release.yml's
# sign-windows-artifacts and sign-artifacts do.
deny contains msg if {
	some job in signing_jobs
	some step in object.get(job.job, "steps", [])
	some tool in regex.find_n(`\b(dist build|cargo|rustup|pnpm|npm|yarn)\b`, object.get(step, "run", ""), -1)
	msg := sprintf("%s: job %q runs `%s` with the OIDC token Azure trusts (`id-token: write` in the release environment); build in a job without it", [job.path, job.id, tool])
}

deny contains msg if {
	some job in signing_jobs
	some step in object.get(job.job, "steps", [])
	some code in repository_code(step)
	msg := sprintf("%s: job %q runs the repository's code (%s) with the OIDC token Azure trusts (`id-token: write` in the release environment); run it in a job without the token", [job.path, job.id, code])
}

# The jobs that can mint the token Azure trusts, with their workflow and id.
signing_jobs contains {"path": path, "id": id, "job": job} if {
	some path in lib.paths(".github/workflows/*.yml")
	wf := lib.file(path)
	some id, job in wf.jobs
	mints(wf, job)
	environment(job) == "release"
}

# A checkout, Node to run it, an action of the repository's own, or a script from it.
repository_code(step) := code if {
	uses := object.get(step, "uses", "")
	actions := {uses | some prefix in ["./", "actions/checkout@", "actions/setup-node@"]; startswith(uses, prefix)}
	code := actions | {script | some script in regex.find_n(`\S*\btools/\S*`, object.get(step, "run", ""), -1)}
}

mints(wf, job) if object.get(job, "permissions", object.get(wf, "permissions", {}))["id-token"] == "write"

environment(job) := job.environment if is_string(job.environment)

environment(job) := job.environment.name if is_object(job.environment)
