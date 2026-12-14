#!/usr/bin/env bash
# The secrets locallibrary-release.yml signs and publishes with, set up the one way CI can't: they
# come from accounts only the maintainer holds. Every step is safe to run again.
#   tools/release-signing.sh          lists which secrets the release environment has (names only).
#   tools/release-signing.sh azure    lets the release environment sign in to Azure: an app
#                                     registration with a federated credential for it, the signer
#                                     role on the Artifact Signing account dist-workspace.toml
#                                     names, and the AZURE_* secrets. Needs `az login` first, and the
#                                     account with its validated identity and certificate profile.
#   tools/release-signing.sh apple    asks for the Developer ID certificate (.p12), its password,
#                                     the signing identity and the App Store Connect API key (.p8,
#                                     key ID, issuer ID), and saves them as the APPLE_* secrets.
#   tools/release-signing.sh tap      asks for the fine-grained token that can write to
#                                     cutenode/homebrew-tap, and saves it as HOMEBREW_TAP_TOKEN.
# The secrets go in the release environment, which deploys only from locallibrary-v* tags, not in
# the repository's. `gh` has to be signed in as a repository admin.
set -euo pipefail
cd "$(dirname "$0")/.."

repo=cutenode/localnetwork
environment=release
app_name="locallibrary release signing"
secrets=(APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_SIGNING_IDENTITY APPLE_API_KEY
  APPLE_API_KEY_ID APPLE_API_ISSUER AZURE_CLIENT_ID AZURE_TENANT_ID AZURE_SUBSCRIPTION_ID
  HOMEBREW_TAP_TOKEN)

# The value comes on stdin, so it's never in gh's arguments, which any process can list.
set_secret() { gh secret set "$1" --repo "$repo" --env "$environment"; }
ask() { local answer; read -rp "$1: " answer; printf '%s' "$answer"; }
ask_file() {
  local path
  read -rp "$1: " path
  path=${path/#\~/$HOME}
  [[ -f $path ]] || { echo "No file at $path" >&2; exit 1; }
  printf '%s' "$path"
}

case ${1:-} in
  "")
    have=$(gh secret list --repo "$repo" --env "$environment" --json name --jq '.[].name')
    for secret in "${secrets[@]}"; do
      if grep -qx "$secret" <<<"$have"; then echo "set      $secret"; else echo "missing  $secret"; fi
    done
    echo "Run tools/release-signing.sh azure, apple or tap to set the missing ones."
    ;;
  azure)
    account=$(sed -n 's/^account-name = "\(.*\)"$/\1/p' dist-workspace.toml)
    [[ -n $account ]] || { echo "No account-name in dist-workspace.toml" >&2; exit 1; }
    tenant=$(az account show --query tenantId -o tsv)
    subscription=$(az account show --query id -o tsv)
    scope=$(az resource list --name "$account" --resource-type Microsoft.CodeSigning/codeSigningAccounts --query '[0].id' -o tsv)
    [[ -n $scope ]] || { echo "No Artifact Signing account named $account in subscription $subscription" >&2; exit 1; }

    client=$(az ad app list --display-name "$app_name" --query '[0].appId' -o tsv)
    if [[ -z $client ]]; then
      client=$(az ad app create --display-name "$app_name" --query appId -o tsv)
    fi
    az ad sp show --id "$client" > /dev/null 2>&1 || az ad sp create --id "$client" > /dev/null
    subject="repo:$repo:environment:$environment"
    if [[ -z $(az ad app federated-credential list --id "$client" --query "[?subject=='$subject'].name" -o tsv) ]]; then
      # az reads `@<path>` as a file's contents; it has no documented form for stdin.
      credential=$(mktemp)
      trap 'rm -f "$credential"' EXIT
      jq -n --arg subject "$subject" \
        '{name: "release-environment", issuer: "https://token.actions.githubusercontent.com", subject: $subject, audiences: ["api://AzureADTokenExchange"]}' > "$credential"
      az ad app federated-credential create --id "$client" --parameters "@$credential" > /dev/null
    fi
    role="Artifact Signing Certificate Profile Signer"
    if [[ -z $(az role assignment list --assignee "$client" --scope "$scope" --role "$role" --query '[0].id' -o tsv) ]]; then
      az role assignment create --assignee "$client" --scope "$scope" --role "$role" > /dev/null
    fi
    echo "$app_name ($client): signs in from the $environment environment, $role on $account"

    printf '%s' "$client" | set_secret AZURE_CLIENT_ID
    printf '%s' "$tenant" | set_secret AZURE_TENANT_ID
    printf '%s' "$subscription" | set_secret AZURE_SUBSCRIPTION_ID
    ;;
  apple)
    p12=$(ask_file 'Developer ID Application certificate (.p12)')
    read -rsp '.p12 password: ' password
    echo
    identity=$(ask 'Signing identity, "Developer ID Application: Name (TEAMID)"')
    p8=$(ask_file 'App Store Connect API key (AuthKey_<key id>.p8)')
    key_id=$(ask 'API key ID')
    issuer=$(ask 'Issuer ID')

    base64 < "$p12" | tr -d '\n' | set_secret APPLE_CERTIFICATE
    printf '%s' "$password" | set_secret APPLE_CERTIFICATE_PASSWORD
    printf '%s' "$identity" | set_secret APPLE_SIGNING_IDENTITY
    set_secret APPLE_API_KEY < "$p8"
    printf '%s' "$key_id" | set_secret APPLE_API_KEY_ID
    printf '%s' "$issuer" | set_secret APPLE_API_ISSUER
    ;;
  tap)
    # gh asks for the value itself, without echoing it.
    gh secret set HOMEBREW_TAP_TOKEN --repo "$repo" --env "$environment"
    ;;
  *)
    echo "Usage: tools/release-signing.sh [azure|apple|tap]" >&2
    exit 1
    ;;
esac
