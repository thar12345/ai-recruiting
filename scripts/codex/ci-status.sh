#!/usr/bin/env bash
# Read both PR workflows for the current remote head. Never dispatch, rerun or mutate CI.
set +x
set -euo pipefail
[[ $# == 1 && "$1" =~ ^[1-9][0-9]*$ ]] || {
  echo 'Usage: bash scripts/codex/ci-status.sh PR_NUMBER' >&2
  exit 3
}
export GH_PROMPT_DISABLED=1 GH_PAGER=cat
provena_repo=provena-eng/provena-os
provena_pr="$1"
provena_head="$(gh api "repos/${provena_repo}/pulls/${provena_pr}" --hostname github.com --jq .head.sha)" || exit 3
[[ "$provena_head" =~ ^[0-9a-f]{40}$ ]] || exit 3
provena_results='[]'
for provena_workflow in ci.yml database.yml; do
  provena_runs="$(gh api "repos/${provena_repo}/actions/workflows/${provena_workflow}/runs" \
    --hostname github.com --method GET -f "head_sha=${provena_head}" -f event=pull_request -f per_page=100)" || exit 3
  provena_row="$(jq -ce --arg sha "$provena_head" --arg workflow "$provena_workflow" --argjson pr "$provena_pr" '
    [.workflow_runs[] | select(.head_sha == $sha and .event == "pull_request")
      | select(any(.pull_requests[]; .number == $pr))]
    | sort_by(.id) | last
    | if . == null then {workflow: $workflow, status: "missing", conclusion: null}
      else {workflow: $workflow, id, run_attempt, status, conclusion, url: .html_url} end
  ' <<< "$provena_runs")" || exit 3
  provena_results="$(jq -ce --argjson row "$provena_row" '. + [$row]' <<< "$provena_results")"
done
provena_latest_head="$(gh api "repos/${provena_repo}/pulls/${provena_pr}" --hostname github.com --jq .head.sha)" || exit 3
[[ "$provena_latest_head" == "$provena_head" ]] || {
  echo 'The PR changed while checking CI; run this command again.' >&2
  exit 2
}
jq -n --arg head "$provena_head" --argjson pr "$provena_pr" --argjson workflows "$provena_results" \
  '{pr: $pr, head: $head, workflows: $workflows}'
if jq -e 'all(.[]; .status == "completed" and .conclusion == "success")' <<< "$provena_results" >/dev/null; then
  exit 0
fi
if jq -e 'any(.[]; .status == "completed" and .conclusion != "success")' <<< "$provena_results" >/dev/null; then
  exit 1
fi
exit 2
