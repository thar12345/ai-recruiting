#!/usr/bin/env bash
set -euo pipefail

# A missing or unusable comparison always selects the full fast suite.
code=true
if [[ "${GITHUB_EVENT_NAME:-}" == pull_request ]]; then
  base="${CI_BASE_SHA:-}"
  head="${CI_HEAD_SHA:-}"
  if [[ -n "$base" && -n "$head" ]] && git cat-file -e "${base}^{commit}" && git cat-file -e "${head}^{commit}"; then
    changes="$(git diff --name-only --no-renames "${base}...${head}")"
  else
    changes=""
  fi
elif [[ "${GITHUB_EVENT_NAME:-}" == push ]]; then
  base="${CI_BEFORE_SHA:-}"
  head="${CI_HEAD_SHA:-}"
  if [[ -n "$base" && -n "$head" && ! "$base" =~ ^0+$ ]] && git cat-file -e "${base}^{commit}" && git cat-file -e "${head}^{commit}"; then
    changes="$(git diff --name-only --no-renames "$base" "$head")"
  else
    changes=""
  fi
else
  changes=""
fi

if [[ -n "$changes" ]] && ! printf '%s\n' "$changes" | grep -Ev '^(docs/[^[:space:]]+\.md|README\.md)$' > /dev/null; then
  code=false
fi
recovery=false
if [[ "$code" == true && -z "$changes" ]]; then
  recovery=true
elif [[ "$code" == true ]] && printf '%s\n' "$changes" | grep -Eq '^(scripts/backup/|[.]github/workflows/(backup[^/]*|recovery-drills)[.]yml$|scripts/infrastructure/(production-backup[^/]*|recovery-drills-workflow)[.]test[.]ts$|scripts/database/provision-hosted-database[.]ts$|packages/config/src/(backup[.]ts|staging-backup[.]ts|internal/backup-env[.]ts)$|package[.]json$)'; then
  recovery=true
fi
printf 'run_code=%s\nrun_recovery=%s\n' "$code" "$recovery" | tee -a "${GITHUB_OUTPUT:-/dev/null}"
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  printf 'Change classification: `%s` (unknown comparisons run code checks).\n' "$([[ "$code" == true ]] && echo code || echo prose-only)" >> "$GITHUB_STEP_SUMMARY"
fi
