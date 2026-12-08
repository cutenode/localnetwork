# An app that runs as a service has a service in .railway/railway.ts that builds its Dockerfile
# (.github/NEW_PROJECT.md, "A new TypeScript app"). tools/policy/inputs.ts evaluates that file into
# railway-project.json, the project as Railway's SDK describes it.
package railway

import data.lib

project := f.contents if {
	some f in input
	regex.match(`(^|/)railway-project\.json$`, f.path)
}

services := [r | some r in project.resources; r.type == "service"]

deny contains msg if {
	some dockerfile in lib.paths("apps/*/Dockerfile")
	not dockerfile in {s.build.dockerfilePath | some s in services}
	msg := sprintf("%s: add a service to .railway/railway.ts that builds it", [dockerfile])
}

deny contains msg if {
	some s in services
	not object.get(s, ["build", "dockerfilePath"], "") in lib.paths("apps/*/Dockerfile")
	msg := sprintf(".railway/railway.ts: service %q should build an app's Dockerfile, named from the repository root", [s.name])
}

deny contains msg if {
	some s in services
	object.get(s, ["deploy", "healthcheckPath"], "") == ""
	msg := sprintf(".railway/railway.ts: service %q needs a healthcheck", [s.name])
}

# The website keeps SQLite and its background jobs in one process (apps/web/README.md, Deploying).
deny contains msg if {
	some s in services
	s.build.dockerfilePath == "apps/web/Dockerfile"
	replicas := sum([r.numReplicas | some r in object.get(s, ["deploy", "multiRegionConfig"], {})])
	replicas != 1
	msg := sprintf(".railway/railway.ts: service %q is the website, which runs as exactly one instance", [s.name])
}

# Railway parses a Dockerfile itself before it builds one, and fails the deploy on a RUN flag other than a
# cache mount whose id names the service (https://docs.railway.com/builds/dockerfiles#cache-mounts), as it
# did on --network=none (LOC-1304).
deny contains msg if {
	some dockerfile in lib.paths("apps/*/Dockerfile")
	some step in lib.file(dockerfile)
	step.Cmd == "run"
	some flag in step.Flags
	not startswith(flag, "--mount=type=cache,id=s/")
	msg := sprintf("%s: Railway's builder refuses `RUN %s`, and takes only a cache mount whose id is s/<service id>-<target>", [dockerfile, flag])
}

# Railway refuses a VOLUME line: a service's volume is a Railway volume, in .railway/railway.ts.
deny contains msg if {
	some dockerfile in lib.paths("apps/*/Dockerfile")
	some step in lib.file(dockerfile)
	step.Cmd == "volume"
	msg := sprintf("%s: Railway's builder refuses VOLUME; mount a Railway volume in .railway/railway.ts instead", [dockerfile])
}
