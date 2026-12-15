#!/usr/bin/env bash
# Sets up the production branch Railway deploys, which ci.yml's production job fast-forwards to main
# (.railway/README.md). Run it from the repository, as a repository admin signed in to gh, with the
# Railway CLI linked to the localnetwork.computer project. It's safe to run again: each step checks
# first, and prints what it changed or that nothing needed to.
#   1. Creates `production` at main's head, if it doesn't exist.
#   2. Creates the production-branch environment, which takes jobs from main only.
#   3. Adds a deploy key that can write, and keeps its private half in that environment's
#      PRODUCTION_DEPLOY_KEY secret. GitHub Actions' own token can't be a ruleset's bypass actor, so
#      CI pushes with this key. An existing key is kept while the secret is there too.
#   4. Creates or updates the rulesets in .github/rulesets/production-*.json: no deletion or force
#      push for anyone, and updates from deploy keys only.
#   5. Runs `railway config apply`, which asks before it changes anything.
# A ruleset can only let deploy keys through as a whole, so any deploy key that can write could move
# production. It changes nothing while another one can.
set -euo pipefail

cd "$(dirname "$0")/.."

repo=${GH_REPO:-cutenode/localnetwork}
environment=production-branch
secret=PRODUCTION_DEPLOY_KEY
title="production branch (ci.yml)"

writers=$(gh api "repos/$repo/keys" --jq ".[] | select(.read_only == false and .title != \"$title\") | \"\\(.id) \\(.title)\"")
if [ -n "$writers" ]; then
  echo "Nothing changed: these deploy keys can write, so the production ruleset would let them move production too. Make them read-only or remove them:" >&2
  echo "$writers" >&2
  exit 1
fi

if gh api "repos/$repo/git/ref/heads/production" > /dev/null 2>&1; then
  echo "production: already exists"
else
  main=$(gh api "repos/$repo/git/ref/heads/main" --jq .object.sha)
  gh api -X POST "repos/$repo/git/refs" -f ref=refs/heads/production -f sha="$main" > /dev/null
  echo "production: created at main's $main"
fi

policies=$(gh api "repos/$repo/environments/$environment/deployment-branch-policies" --jq '.branch_policies[].name' 2> /dev/null) || policies=
if [ "$policies" = main ]; then
  echo "$environment environment: already takes jobs from main only"
else
  gh api -X PUT "repos/$repo/environments/$environment" --input - > /dev/null <<< \
    '{"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}'
  if ! grep -qx main <<< "$policies"; then
    gh api -X POST "repos/$repo/environments/$environment/deployment-branch-policies" -f name=main -f type=branch > /dev/null
  fi
  echo "$environment environment: takes jobs from main"
  others=$(grep -vx main <<< "$policies" || true)
  if [ -n "$others" ]; then echo "$environment environment: also allows ${others//$'\n'/, }; remove them in its settings"; fi
fi

keys=$(gh api "repos/$repo/keys" --jq ".[] | select(.title == \"$title\") | .id")
secrets=$(gh secret list -R "$repo" --env "$environment" --json name --jq '.[].name')
if [ -n "$keys" ] && grep -qx "$secret" <<< "$secrets"; then
  echo "deploy key: already set up"
else
  for id in $keys; do
    gh api -X DELETE "repos/$repo/keys/$id"
    echo "deploy key: removed key $id, whose private half wasn't in $secret"
  done
  dir=$(mktemp -d)
  trap 'rm -rf "$dir"' EXIT
  ssh-keygen -q -t ed25519 -N '' -C "$title" -f "$dir/key"
  gh repo deploy-key add "$dir/key.pub" -R "$repo" --allow-write --title "$title" > /dev/null
  gh secret set "$secret" -R "$repo" --env "$environment" < "$dir/key"
  echo "deploy key: added, with its private half in $environment's $secret"
fi

# The fields a ruleset file sets, as GitHub returns them.
fields='{name, target, enforcement, conditions, rules, bypass_actors}'
for file in .github/rulesets/production-*.json; do
  name=$(jq -r .name "$file")
  id=$(gh api "repos/$repo/rulesets" --jq ".[] | select(.name == \"$name\") | .id")
  if [ -z "$id" ]; then
    gh api -X POST "repos/$repo/rulesets" --input "$file" > /dev/null
    echo "ruleset \"$name\": created"
    continue
  fi
  # Read before comparing: a failed read inside the test would count as a difference, not stop.
  current=$(gh api "repos/$repo/rulesets/$id" | jq -S "$fields")
  wanted=$(jq -S "$fields" "$file")
  if [ "$current" = "$wanted" ]; then
    echo "ruleset \"$name\": already matches $file"
  else
    gh api -X PUT "repos/$repo/rulesets/$id" --input "$file" > /dev/null
    echo "ruleset \"$name\": updated to match $file"
  fi
done

railway config apply
