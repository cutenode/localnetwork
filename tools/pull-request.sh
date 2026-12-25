#!/usr/bin/env bash
# Prints the run's pull request as JSON, from the pull_request event that started the run, so reading
# its draft flag, labels or body can't fail on GitHub's API (LOC-1637). Two cases need GitHub's
# current copy, through tools/gh-api.sh: a re-run gets the same event, so only the API shows a label
# added or a body edited since, and an event can still say draft when the pull request was marked
# ready a second after the push and GitHub started no run for that (#211).
set -euo pipefail

if [ "$GITHUB_RUN_ATTEMPT" = 1 ] && [ "$(jq .pull_request.draft "$GITHUB_EVENT_PATH")" = false ]; then
  jq .pull_request "$GITHUB_EVENT_PATH"
else
  "$(dirname "$0")/gh-api.sh" "repos/$GH_REPO/pulls/$(jq .pull_request.number "$GITHUB_EVENT_PATH")"
fi
