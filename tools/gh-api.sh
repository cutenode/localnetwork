#!/usr/bin/env bash
# `gh api <arguments>`, printing GitHub's JSON reply for jq to read. gh's own --jq parses the reply
# before it looks at the status, so a 5xx whose body wasn't JSON failed CI with only "invalid
# character 'S' looking for beginning of value" (LOC-1637). Here a failed call fails with gh's error,
# which names the HTTP status, and a reply that isn't JSON fails with a line saying so. Both print the
# start of the body.
set -euo pipefail

reply=$(mktemp)
error=$(mktemp)
trap 'rm -f "$reply" "$error"' EXIT

if gh api "$@" > "$reply" 2> "$error"; then
  if jq empty "$reply" 2> /dev/null; then
    cat "$reply"
    exit
  fi
  problem="answered, but the reply isn't JSON"
else
  problem="failed: $(cat "$error")"
fi

{
  echo "gh api $* $problem"
  echo "GitHub's reply:"
  head -c 2000 "$reply"
  echo
} >&2
exit 1
