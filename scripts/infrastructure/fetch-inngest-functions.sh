#!/usr/bin/env bash
# The public API accepts at most 100 functions per page. Combine every page
# before the caller checks its exact deployment manifest.
set +x
set -euo pipefail
[[ $# == 1 && -n "${INNGEST_API_KEY:-}" ]] || exit 1
provena_output_file="$1"
provena_page_dir="$(mktemp -d "${TMPDIR:-/tmp}/provena-inngest-functions.XXXXXX")"
trap 'rm -rf "${provena_page_dir}"' EXIT
printf '{"data":[]}' > "${provena_page_dir}/combined.json"
provena_cursor=''
provena_seen_cursors='[]'
for ((provena_page = 0; provena_page < 10; provena_page++)); do
  provena_arguments=(--silent --show-error --fail-with-body --retry 3 --retry-all-errors --retry-delay 2 --connect-timeout 10 --max-time 30 --get --header "Authorization: Bearer ${INNGEST_API_KEY}" --data-urlencode 'limit=100' --output "${provena_page_dir}/page.json")
  if [[ -n "${provena_cursor}" ]]; then
    provena_arguments+=(--data-urlencode "cursor=${provena_cursor}")
  fi
  curl "${provena_arguments[@]}" 'https://api.inngest.com/v2/apps/provena-workflows/functions'
  jq --exit-status '
    ((.data // []) | type) == "array" and ((.data // []) | length) <= 100 and
    all((.data // [])[]; (.id | type) == "string" and (.id | length) > 0) and
    (.page | type) == "object" and .page.limit == 100 and
    (.page.hasMore == null or (.page.hasMore | type) == "boolean")
  ' "${provena_page_dir}/page.json" > /dev/null
  jq --slurp '{data: (.[0].data + (.[1].data // []))}' "${provena_page_dir}/combined.json" "${provena_page_dir}/page.json" > "${provena_page_dir}/next.json"
  mv "${provena_page_dir}/next.json" "${provena_page_dir}/combined.json"
  if [[ "$(jq --raw-output '.page.hasMore // false' "${provena_page_dir}/page.json")" == 'false' ]]; then
    jq --exit-status '([.data[].id] | length) == ([.data[].id] | unique | length)' "${provena_page_dir}/combined.json" > /dev/null
    mv "${provena_page_dir}/combined.json" "${provena_output_file}"
    printf '200'
    exit 0
  fi
  provena_cursor="$(jq --exit-status --raw-output '.page.cursor | select(type == "string" and length > 0)' "${provena_page_dir}/page.json")"
  jq --exit-status --arg cursor "${provena_cursor}" 'index($cursor) == null' <<< "${provena_seen_cursors}" > /dev/null
  provena_seen_cursors="$(jq --compact-output --arg cursor "${provena_cursor}" '. + [$cursor]' <<< "${provena_seen_cursors}")"
done
printf 'Inngest function registry exceeded its supported pagination bound.\n' >&2
exit 1
