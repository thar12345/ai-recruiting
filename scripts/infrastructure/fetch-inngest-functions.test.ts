import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("./fetch-inngest-functions.sh", import.meta.url),
);

const curlStub = String.raw`#!/bin/bash
for argument in "$@"; do
  case "$argument" in https://*) url="$argument" ;; esac
done
previous=""
for argument in "$@"; do
  if [[ "$previous" == "--output" ]]; then output="$argument"; fi
  previous="$argument"
done
echo "$url" | cut -d '?' -f 2 >> "$TEST_REQUESTS"
limit="$(echo "$url" | grep -o 'limit=[0-9]*' | cut -d = -f 2)"
start=0
if [[ "$url" == *cursor=c%20* ]]; then start="$(echo "$url" | grep -o 'cursor=c%20[0-9]*' | sed 's/.*%20//')"; fi
status=200
if [[ "$TEST_FAIL" == 1 ]]; then
  status=403
  echo '{"errors":[{"code":"forbidden","message":"no access"}]}' > "$output"
elif (( limit > 100 )); then
  status=400
  echo '{"errors":[{"code":"invalid_field_format","message":"Limit cannot exceed 100"}]}' > "$output"
else
  end=$(( start + limit ))
  more=true
  if [[ "$TEST_FOREVER" != 1 && "$end" -ge "$TEST_TOTAL" ]]; then end="$TEST_TOTAL"; more=false; fi
  jq --null-input --argjson start "$start" --argjson end "$end" --argjson limit "$limit" --argjson more "$more" '
    {data: [range($start; $end) | {id: ("f" + tostring)}],
     page: ({limit: $limit, hasMore: $more} + (if $more then {cursor: ("c " + ($end | tostring))} else {} end))}
  ' > "$output"
fi
printf '%s' "$status"
`;

function run(environment: Record<string, string>) {
  const directory = mkdtempSync(path.join(tmpdir(), "provena-inngest-fetch-"));
  const requests = path.join(directory, "requests.txt");
  const output = path.join(directory, "functions.json");
  writeFileSync(path.join(directory, "curl"), curlStub, { mode: 0o700 });
  writeFileSync(requests, "");
  try {
    const result = spawnSync("bash", [script, output], {
      encoding: "utf8",
      env: {
        PATH: [directory, "/usr/local/bin", "/usr/bin", "/bin"].join(
          path.delimiter,
        ),
        INNGEST_API_KEY: "synthetic-key",
        TEST_REQUESTS: requests,
        ...environment,
      },
    });
    const requested = readFileSync(requests, "utf8").trim().split("\n");
    let merged: unknown;
    try {
      merged = JSON.parse(readFileSync(output, "utf8"));
    } catch {
      merged = undefined;
    }
    return { result, requested, merged };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("reads a registry larger than one page by following the cursor", () => {
  const { result, requested, merged } = run({ TEST_TOTAL: "102" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(requested, ["limit=100", "limit=100&cursor=c%20100"]);
  const body = merged as {
    data: { id: string }[];
    page: { hasMore: boolean };
  };
  assert.equal(body.data.length, 102);
  assert.equal(new Set(body.data.map(({ id }) => id)).size, 102);
  assert.equal(body.page.hasMore, false);
});

test("a registry that fits one page needs one request", () => {
  const { result, requested, merged } = run({ TEST_TOTAL: "100" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(requested, ["limit=100"]);
  assert.equal((merged as { data: unknown[] }).data.length, 100);
});

test("a walk that does not reach the end keeps hasMore set", () => {
  const { result, requested, merged } = run({
    TEST_TOTAL: "0",
    TEST_FOREVER: "1",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(requested.length, 5);
  assert.equal((merged as { page: { hasMore: boolean } }).page.hasMore, true);
});

test("an API failure exits closed and names the error code", () => {
  const { result, merged } = run({ TEST_TOTAL: "1", TEST_FAIL: "1" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /returned HTTP 403/u);
  assert.match(result.stderr, /forbidden: no access/u);
  assert.equal(merged, undefined);
});
