#!/bin/sh

set -eu

mode=apply

usage() {
  printf '%s\n' "Usage: OP_WORKLOAD_ID=<id> OP_ENVIRONMENT_ID=<id> ./setup-1password-integration.sh [--check]"
}

fail() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

note() {
  printf '%s\n' "$*"
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "required command not found: $1"
}

case "${1-}" in
  "")
    ;;
  --check)
    mode=check
    ;;
  -h|--help)
    usage
    exit 0
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac

require_command gh
require_command jq

script_dir=$(CDPATH='' cd "$(dirname "$0")" && pwd)
cd "$script_dir"

gh auth status -h github.com >/dev/null 2>&1 || fail "gh is not authenticated to github.com"

repository=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
case "$repository" in
  ojilab-cloud/template-cf-stack)
    fail "run this script in a repository generated from the template"
    ;;
  ojilab-cloud/*)
    ;;
  *)
    fail "repository must belong to ojilab-cloud: $repository"
    ;;
esac

read_variable() {
  variable_name=$1
  gh variable list --repo "$repository" --json name,value \
    --jq ".[] | select(.name == \"$variable_name\") | .value"
}

verify_integration_key() {
  repository_secrets=$(gh secret list --repo "$repository" --json name) ||
    fail "cannot list repository secrets: $repository"
  secret_names=$(printf '%s\n' "$repository_secrets" | jq -r '.[].name') ||
    fail "invalid repository secrets response"
  if printf '%s\n' "$secret_names" | grep -qx OP_INTEGRATION_KEY; then
    fail "repository secret OP_INTEGRATION_KEY overrides the organization secret; remove it with: gh secret delete OP_INTEGRATION_KEY --repo $repository"
  fi

  organization_secret=$(gh api orgs/ojilab-cloud/actions/secrets/OP_INTEGRATION_KEY) ||
    fail "organization secret OP_INTEGRATION_KEY is missing or inaccessible; ask an organization administrator to check it"
  visibility=$(printf '%s\n' "$organization_secret" | jq -r .visibility)
  case "$visibility" in
    all)
      ;;
    private)
      repository_visibility=$(gh repo view "$repository" --json isPrivate --jq .isPrivate)
      [ "$repository_visibility" = true ] || fail "organization secret OP_INTEGRATION_KEY is only available to private repositories"
      ;;
    selected)
      selected_repositories=$(gh api --paginate --slurp orgs/ojilab-cloud/actions/secrets/OP_INTEGRATION_KEY/repositories) ||
        fail "cannot list selected repositories for organization secret OP_INTEGRATION_KEY"
      printf '%s\n' "$selected_repositories" | jq -e --arg repository "$repository" \
        'any(.[].repositories[]; .full_name == $repository)' >/dev/null ||
        fail "organization secret OP_INTEGRATION_KEY is not available to $repository"
      ;;
    *)
      fail "unknown organization secret visibility: $visibility"
      ;;
  esac
}

verify_configuration() {
  actual_workload_id=$(read_variable OP_WORKLOAD_ID)
  actual_environment_id=$(read_variable OP_ENVIRONMENT_ID)

  [ -n "$actual_workload_id" ] || fail "missing repository variable: OP_WORKLOAD_ID"
  [ -n "$actual_environment_id" ] || fail "missing repository variable: OP_ENVIRONMENT_ID"

  if [ -n "${OP_WORKLOAD_ID-}" ]; then
    [ "$actual_workload_id" = "$OP_WORKLOAD_ID" ] || fail "OP_WORKLOAD_ID differs"
  fi
  if [ -n "${OP_ENVIRONMENT_ID-}" ]; then
    [ "$actual_environment_id" = "$OP_ENVIRONMENT_ID" ] || fail "OP_ENVIRONMENT_ID differs"
  fi
}

verify_integration_key

if [ "$mode" = apply ]; then
  [ -n "${OP_WORKLOAD_ID-}" ] || fail "OP_WORKLOAD_ID is required"
  [ -n "${OP_ENVIRONMENT_ID-}" ] || fail "OP_ENVIRONMENT_ID is required"

  note "Configuring 1Password integration for $repository"
  gh variable set OP_WORKLOAD_ID --repo "$repository" --body "$OP_WORKLOAD_ID"
  gh variable set OP_ENVIRONMENT_ID --repo "$repository" --body "$OP_ENVIRONMENT_ID"
fi

verify_configuration
note "1Password integration verified: $repository"
