#!/usr/bin/env bash
set -euo pipefail

mode="${1:-}"
case "${mode}" in prepare|activate) ;; *) echo 'Usage: configure-release-batches.sh prepare|activate' >&2; exit 1 ;; esac
repo="provena-eng/provena-os"
test "$(gh repo view --json nameWithOwner --jq '.nameWithOwner')" = "${repo}"
root="repos/${repo}"
gate="$(gh api "${root}/actions/variables?per_page=100" --paginate --jq '.variables[] | select(.name == "RELEASE_BATCHES_ENABLED") | .value')"
test -z "${gate}" || { echo 'Pause RELEASE_BATCHES_ENABLED before changing release configuration.' >&2; exit 1; }

if [[ "${mode}" == "activate" ]]; then
  # Compare Git blob identities, never credentials or application data.
  for file in .github/workflows/release-batches.yml .github/workflows/observe-release-batch.yml .github/workflows/deploy-staging.yml .github/workflows/deploy-production.yml scripts/infrastructure/release-batches.ts scripts/infrastructure/release-batches-cli.ts scripts/infrastructure/observe-release-window.ts scripts/infrastructure/observe-release-health.sh scripts/infrastructure/read-inngest-functions.sh; do
    remote_blob="$(gh api "${root}/contents/${file}?ref=main" --jq '.sha')"
    test "${remote_blob}" = "$(git hash-object "${file}")" || { echo "Reviewed release code differs from main: ${file}" >&2; exit 1; }
  done
fi
for workflow in deploy-staging.yml deploy-production.yml observe-release-batch.yml prepare-staging-maintenance.yml prepare-production-sourcing-maintenance.yml backup-staging-maintenance.yml backup-production-sourcing-maintenance.yml scoped-sending-health.yml; do
  # The observer need not exist on the default branch during preparation.
  if [[ "${workflow}" == "observe-release-batch.yml" && "${mode}" == "prepare" ]]; then continue; fi
  gh api "${root}/actions/workflows/${workflow}/runs?per_page=100" --jq '[.workflow_runs[] | select(.status != "completed")] | length == 0' | jq --exit-status ' . == true' > /dev/null
done

for environment in staging production; do
  gh api "${root}/environments/${environment}" --jq '.deployment_branch_policy | .custom_branch_policies == true and .protected_branches == false' | jq --exit-status '. == true' > /dev/null
  policies="$(gh api "${root}/environments/${environment}/deployment-branch-policies?per_page=100")"
  jq --exit-status --arg env "${environment}" '
    .total_count == (.branch_policies | length) and all(.branch_policies[];
      .type == "branch" and (.name == "release-candidate/*" or ($env == "staging" and .name == "main") or ($env == "production" and .name == "production-release")))
  ' <<< "${policies}" > /dev/null
  if ! jq --exit-status 'any(.branch_policies[]; .name == "release-candidate/*")' <<< "${policies}" > /dev/null; then
    gh api --method POST "${root}/environments/${environment}/deployment-branch-policies" --input - > /dev/null <<'JSON'
{"name":"release-candidate/*","type":"branch"}
JSON
  fi
  if [[ "${environment}" == "production" && "${mode}" == "activate" ]]; then
    while IFS= read -r policy_id; do
      [[ "${policy_id}" =~ ^[0-9]+$ ]]
      gh api --method DELETE "${root}/environments/production/deployment-branch-policies/${policy_id}"
    done < <(jq --raw-output '.branch_policies[] | select(.name == "production-release") | .id' <<< "${policies}")
  fi
done
if [[ "${mode}" == "activate" ]]; then
  # Recheck after removing legacy access: a job admitted during configuration must finish first.
  for workflow in deploy-staging.yml deploy-production.yml observe-release-batch.yml prepare-staging-maintenance.yml prepare-production-sourcing-maintenance.yml backup-staging-maintenance.yml backup-production-sourcing-maintenance.yml scoped-sending-health.yml; do
    gh api "${root}/actions/workflows/${workflow}/runs?per_page=100" --jq '[.workflow_runs[] | select(.status != "completed")] | length == 0' | jq --exit-status '. == true' > /dev/null
  done
  node scripts/infrastructure/release-batches-cli.ts policy "${repo}" "https://github.com/${repo}/actions/runs/1"
  gh variable set RELEASE_BATCHES_ENABLED --repo "${repo}" --body '1'
  gh workflow run release-batches.yml --repo "${repo}" --ref main -f operation=tick
  echo 'Automatic release batches enabled. Observe the Release batches workflow.'
else
  echo 'Candidate branch policies prepared. Automation remains off; existing manual policies remain available.'
fi
