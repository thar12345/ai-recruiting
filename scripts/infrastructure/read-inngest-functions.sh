#!/usr/bin/env bash
# Reads every function the Inngest REST API v2 lists for one app and writes
# {"data":[...every function...],"page":{"hasMore":false}} to the output file.
#
# GET /v2/apps/{appId}/functions takes `limit` (1 to 100, default 20) and
# `cursor`, and answers with page.{cursor,hasMore,limit}
# (https://api-docs.inngest.com/api-specs/v2.json). A single request therefore
# cannot read more than 100 functions, so this follows page.cursor until
# page.hasMore is false and merges the pages. The callers' existing inventory,
# count, pause and archive checks then run on the complete registry.
#
# Fails closed: a non-200 response, a page without a data array, a hasMore that
# is not a boolean, hasMore without a cursor, a repeated cursor, more pages than
# the bound, or a function listed twice all exit non-zero without writing the
# output file. INNGEST_API_KEY is read from the environment and never printed.
set -euo pipefail

app_id="${1:-}"
output_file="${2:-}"
[[ "${app_id}" =~ ^[a-z0-9-]+$ ]] || exit 1
test -n "${output_file}"
test -n "${INNGEST_API_KEY:-}"

page_limit=100
maximum_pages=20
work_dir="$(mktemp -d "${output_file}.work.XXXXXX")"
trap 'rm -rf "${work_dir}"' EXIT
page_file="${work_dir}/page.json"
accumulated_file="${work_dir}/functions.json"
next_file="${work_dir}/next.json"

fail() {
  echo "Inngest functions read failed: ${1}." >&2
  exit 1
}

# The accumulated listing can exceed the size of a process argument.
printf '[]\n' > "${accumulated_file}"
cursor=""
seen_cursors=$'\n'
pages=0
while true; do
  pages=$((pages + 1))
  [[ "${pages}" -le "${maximum_pages}" ]] || fail "more than ${maximum_pages} pages"
  url="https://api.inngest.com/v2/apps/${app_id}/functions?limit=${page_limit}"
  if [[ -n "${cursor}" ]]; then
    url="${url}&cursor=$(jq --null-input --raw-output --arg cursor "${cursor}" '$cursor | @uri')"
  fi
  http_status="$(curl --silent --show-error \
    --retry 3 \
    --retry-all-errors \
    --retry-delay 2 \
    --connect-timeout 10 \
    --max-time 30 \
    --header "Authorization: Bearer ${INNGEST_API_KEY}" \
    --output "${page_file}" \
    --write-out "%{http_code}" \
    "${url}")"
  if [[ "${http_status}" != "200" ]]; then
    echo "Inngest functions read returned HTTP ${http_status}." >&2
    jq --raw-output '
      [.errors[]? | "\(.code // "unknown"): \(.message // "")"] |
      join("; ")
    ' "${page_file}" >&2 || true
    exit 1
  fi
  jq --exit-status '
    (.data | type == "array") and
    ((.page.hasMore // false) | type == "boolean") and
    ((.page.hasMore // false) == false or
      ((.page.cursor | type == "string") and (.page.cursor | length > 0)))
  ' "${page_file}" > /dev/null || fail "malformed page ${pages}"
  jq --compact-output --slurpfile accumulated "${accumulated_file}" \
    '$accumulated[0] + .data' "${page_file}" > "${next_file}"
  mv "${next_file}" "${accumulated_file}"
  if [[ "$(jq --raw-output '.page.hasMore // false' "${page_file}")" == "false" ]]; then
    break
  fi
  cursor="$(jq --raw-output '.page.cursor' "${page_file}")"
  [[ "${seen_cursors}" != *$'\n'"${cursor}"$'\n'* ]] || fail "repeated cursor"
  seen_cursors="${seen_cursors}${cursor}"$'\n'
done

jq --exit-status --compact-output '
  select(
    all(.[]; (.id | type == "string")) and
    ([.[].id] | length) == ([.[].id] | unique | length)
  ) | {data: ., page: {hasMore: false}}
' "${accumulated_file}" > "${next_file}" || fail "a function was listed twice or has no id"
mv "${next_file}" "${output_file}"
