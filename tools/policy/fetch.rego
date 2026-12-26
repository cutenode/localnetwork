# A fetch from GitHub sometimes stalls: in a week of CI (12-18 to 12-25), 8 of about 4,500
# actions/checkout fetches took 2 to 10 minutes where the rest took about 10 s, at any depth, in pull
# requests and merge groups alike, while the same run's other jobs fetched the same commit in 10 s.
# Five of them ran out their job's time limit (LOC-1977). git waits on a stalled connection for as
# long as it takes, and actions/checkout retries only a fetch that fails, so every workflow that
# checks out sets git's low-speed limit: a fetch that moves under 1 KB/s for a minute fails, and
# checkout's retry fetches again.
package fetch

import data.lib

limits := {"GIT_HTTP_LOW_SPEED_LIMIT": 1000, "GIT_HTTP_LOW_SPEED_TIME": 60}

deny contains msg if {
	some path in lib.paths(".github/workflows/*.yml")
	some job in lib.file(path).jobs
	some step in object.get(job, "steps", [])
	startswith(object.get(step, "uses", ""), "actions/checkout@")
	some key, value in limits
	object.get(lib.file(path), ["env", key], null) != value
	msg := sprintf("%s: add `%s: %d` to the workflow's `env`, so a stalled checkout fails and fetches again instead of using up the job's time limit", [path, key, value])
}
