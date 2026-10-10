#!/usr/bin/env bash
# Print every file:line that still names the previous schema head revision.
# Usage: find-head-pins.sh <previous-head-revision>
set -euo pipefail

if [[ $# -ne 1 || ! $1 =~ ^[0-9]{14}$ ]]; then
  echo "usage: find-head-pins.sh <14-digit previous head revision>" >&2
  exit 2
fi

cd "$(git rev-parse --show-toplevel)"

# grep exits 1 when nothing matches. That is a valid answer, not a failure.
status=0
grep -rnI --fixed-strings \
  --exclude-dir=node_modules \
  --exclude-dir=migrations \
  -e "$1" \
  supabase/tests scripts packages .github || status=$?

if [[ ${status} -gt 1 ]]; then
  exit "${status}"
fi
