#!/usr/bin/env bash
# `gh api <arguments>`, printing GitHub's JSON reply for jq to read. gh's own --jq parses the reply
# before it looks at the status, so a 5xx whose body wasn't JSON failed CI with only "invalid
# character 'S' looking for beginning of value" (LOC-1637). Here a failed call, or a reply that isn't
# JSON, fails with gh's error, which names the HTTP status, and the start of the body.
set -euo pipefail

reply=$(mktemp)
error=$(mktemp)
trap 'rm -f "$reply" "$error"' EXIT

if gh api "$@" > "$reply" 2> "$error" && jq empty "$reply" 2> /dev/null; then
  cat "$reply"
  exit
fi

{
  echo "gh api $* failed: $(cat "$error")"
  echo "GitHub's reply:"
  head -c 2000 "$reply"
  echo
} >&2
exit 1
