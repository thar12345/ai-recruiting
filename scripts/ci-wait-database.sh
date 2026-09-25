#!/usr/bin/env bash
set -euo pipefail

: "${GITHUB_TOKEN:?GitHub Actions token required}"
: "${GITHUB_REPOSITORY:?Repository required}"
: "${CI_REQUIRED_SHA:?Exact commit required}"
: "${GITHUB_EVENT_NAME:?Event required}"

# Database and CI are dispatched independently. Select the newest exact-SHA
# run of the same event, never an older successful attempt or a PR-only result.
attempts="${CI_WAIT_ATTEMPTS:-120}"
[[ "$attempts" =~ ^[1-9][0-9]*$ ]] || exit 2
for attempt in $(seq 1 "$attempts"); do
  runs="$(gh api --method GET "repos/${GITHUB_REPOSITORY}/actions/workflows/database.yml/runs" \
    -f head_sha="$CI_REQUIRED_SHA" -f event="$GITHUB_EVENT_NAME" -f per_page=50)"
  result="$(jq -cr --arg sha "$CI_REQUIRED_SHA" --arg event "$GITHUB_EVENT_NAME" --argjson pr "${CI_PR_NUMBER:-0}" \
    '[.workflow_runs[] | select(.head_sha == $sha and .event == $event and ($pr == 0 or any(.pull_requests[]?; .number == $pr)))] | sort_by(.created_at, .id) | last // empty | {id, status, conclusion}' <<< "$runs")"
  if [[ -n "$result" ]]; then
    status="$(jq -r .status <<< "$result")"
    conclusion="$(jq -r .conclusion <<< "$result")"
    if [[ "$status" == completed ]]; then
      printf 'Database workflow %s completed: %s\n' "$(jq -r .id <<< "$result")" "$conclusion"
      [[ "$conclusion" == success ]]
      exit $?
    fi
  fi
  if [[ "$attempt" == "$attempts" ]]; then break; fi
  sleep 10
done
printf 'No successful Database workflow completed for %s (%s).\n' "$CI_REQUIRED_SHA" "$GITHUB_EVENT_NAME" >&2
exit 1
