#!/usr/bin/env bash
set -euo pipefail

# Inngest caps one page of the functions listing at 100 entries, so a registry
# larger than that is read by following page.cursor. The merged file keeps the
# single-page shape, and page.hasMore stays true when the bounded walk did not
# reach the end, so a caller's `hasMore == false` check still fails closed.
# Pages and the merge live in files: a listing of real-sized entries is larger
# than the argument length one process can take.
output_file="$1"
base_url="https://api.inngest.com/v2/apps/provena-workflows/functions?limit=100"
max_pages=5
work_dir="$(mktemp -d)"
trap 'rm -rf "${work_dir}"' EXIT
page_file="${work_dir}/page.json"
merged_file="${work_dir}/merged.json"
next_file="${work_dir}/next.json"

echo '{"data":[],"page":{"hasMore":false,"cursor":null}}' > "${merged_file}"
cursor=""
for page_number in $(seq 1 "${max_pages}"); do
  url="${base_url}"
  if [[ -n "${cursor}" ]]; then
    url="${base_url}&cursor=$(jq --raw-output --null-input --arg cursor "${cursor}" '$cursor | @uri')"
  fi
  status="$(curl --silent --show-error \
    --retry 3 \
    --retry-all-errors \
    --retry-delay 2 \
    --connect-timeout 10 \
    --max-time 30 \
    --header "Authorization: Bearer ${INNGEST_API_KEY}" \
    --output "${page_file}" \
    --write-out "%{http_code}" \
    "${url}")"
  if [[ "${status}" != "200" ]]; then
    echo "Inngest functions listing returned HTTP ${status}." >&2
    jq --raw-output '
      [.errors[]? | "\(.code // "unknown"): \(.message // "")"] |
      join("; ")
    ' "${page_file}" >&2 || true
    exit 1
  fi
  jq --exit-status --compact-output --slurpfile merged "${merged_file}" '
    select(.data | type == "array") |
    {
      data: ($merged[0].data + .data),
      page: {hasMore: (.page.hasMore // false), cursor: (.page.cursor // null)}
    }
  ' "${page_file}" > "${next_file}"
  mv "${next_file}" "${merged_file}"
  if [[ "$(jq --raw-output '.page.hasMore' "${merged_file}")" != "true" ]]; then
    break
  fi
  cursor="$(jq --exit-status --raw-output '.page.cursor | select(type == "string" and length > 0)' "${merged_file}")"
done
cp "${merged_file}" "${output_file}"
