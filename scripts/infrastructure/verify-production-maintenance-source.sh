#!/usr/bin/env bash
set -euo pipefail

# Candidate names bind the checked workflow and maintenance artifacts to one commit.
test "${GITHUB_EVENT_NAME}" = workflow_dispatch
test "${GITHUB_REPOSITORY}" = provena-eng/provena-os
[[ "${GITHUB_SHA}" =~ ^[a-f0-9]{40}$ ]]
test "$(git rev-parse HEAD)" = "${GITHUB_SHA}"
if [[ "${GITHUB_REF}" = "refs/heads/release-candidate/${GITHUB_SHA}" ]]; then
  case "${SOURCE_PROFILE}" in outreach|weekly_sending|blank_subjects|company_brain|chat_sourcing_exa|client_mailbox_production|linkedin|runtime_20261129) ;; *) exit 1 ;; esac
  source_sha="${GITHUB_SHA}"
else
  test "${GITHUB_REF}" = refs/heads/production-release
  source_sha="$(jq --exit-status --raw-output '.releaseSha' infrastructure/vercel/production-release.json)"
  [[ "${source_sha}" =~ ^[a-f0-9]{40}$ ]]
  git diff --exit-code "${source_sha}" "${GITHUB_SHA}" -- . ':!infrastructure/vercel/production-release.json'
fi
test "$(gh api "repos/${GITHUB_REPOSITORY}/git/ref/heads/main" --jq '.object.sha')" = "${source_sha}"
test "$(gh api "repos/${GITHUB_REPOSITORY}/git/ref/${GITHUB_REF#refs/}" --jq '.object.sha')" = "${GITHUB_SHA}"
gh api "repos/${GITHUB_REPOSITORY}/actions/runs?head_sha=${source_sha}&event=push&per_page=100" | jq --exit-status --arg sha "${source_sha}" '
  [.workflow_runs[] | select(.head_sha == $sha and .head_branch == "main" and .event == "push")] as $runs |
  all(["CI", "Database"][]; . as $name |
    [$runs[] | select(.name == $name)] | sort_by(.created_at, .run_attempt) | last |
    .status == "completed" and .conclusion == "success")
' > /dev/null
