#!/usr/bin/env bash
# The check locallibrary-release.yml's plan job runs before anything is built: does the release
# environment hold the secrets this tag needs?
#   tools/release-secrets.sh release      a locallibrary-vX.Y.Z tag: it ships signed for macOS and
#                                         Windows and goes in the Homebrew tap, or not at all, so
#                                         every APPLE_*, AZURE_* and HOMEBREW_TAP_TOKEN secret has
#                                         to be set.
#   tools/release-secrets.sh prerelease   a version with a suffix (-rc.1): it tests the pipeline,
#                                         so it warns and goes on, unsigned where a secret is
#                                         missing. A prerelease never touches the tap.
# The secrets come in the environment. It writes `windows-sign=true` to $GITHUB_OUTPUT when all
# three AZURE_* are set, `false` otherwise, for the jobs that sign Windows.
set -euo pipefail

signing=(APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_SIGNING_IDENTITY APPLE_API_KEY
  APPLE_API_KEY_ID APPLE_API_ISSUER AZURE_CLIENT_ID AZURE_TENANT_ID AZURE_SUBSCRIPTION_ID)

case ${1:-} in
  release) needed=("${signing[@]}" HOMEBREW_TAP_TOKEN) ;;
  prerelease) needed=("${signing[@]}") ;;
  *)
    echo "Usage: tools/release-secrets.sh release|prerelease" >&2
    exit 2
    ;;
esac

missing=()
for v in "${needed[@]}"; do
  if [ -z "${!v:-}" ]; then missing+=("$v"); fi
done
windows=true
for v in AZURE_CLIENT_ID AZURE_TENANT_ID AZURE_SUBSCRIPTION_ID; do
  if [ -z "${!v:-}" ]; then windows=false; fi
done
echo "windows-sign=$windows" >> "$GITHUB_OUTPUT"

if [ ${#missing[@]} = 0 ]; then
  echo "Every secret a $1 needs is set"
  exit 0
fi
if [ "$1" = prerelease ]; then
  echo "::warning::A prerelease without ${missing[*]}: it ships unsigned where they're missing"
  exit 0
fi
echo "::error::A release needs every signing secret and HOMEBREW_TAP_TOKEN in the release environment. Missing: ${missing[*]}"
exit 1
