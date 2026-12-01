import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseAutonomousRejectRedactionConcurrencyArguments } from "./verify-autonomous-reject-redaction-concurrency.js";

test("reject redaction race proof requires the fixed local port and disposable-state acknowledgement", () => {
  assert.equal(
    parseAutonomousRejectRedactionConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  for (const args of [
    [],
    ["--database-port=54322"],
    ["--confirm-disposable-local"],
    ["--database-port=54323", "--confirm-disposable-local"],
    ["--database-port=54322", "--database-port=54322"],
    ["--database-port=54322", "--confirm-disposable-local", "--extra"],
  ])
    assert.equal(
      parseAutonomousRejectRedactionConcurrencyArguments(args),
      false,
    );
});

const source = readFileSync(
  new URL(
    "./verify-autonomous-reject-redaction-concurrency.ts",
    import.meta.url,
  ),
  "utf8",
);

function between(start: string, end: string): string {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `${start} is present`);
  const to = source.indexOf(end, from);
  assert.notEqual(to, -1, `${end} follows`);
  return source.slice(from, to);
}

test("the lane races the career facts write against the redaction in both orders", () => {
  assert.match(
    source,
    /private\.write_person_career_facts\(\$1::uuid,\$2::uuid,1,/u,
  );
  // The write holds the profile first: the redaction skips it and the facts survive.
  const writeFirst = between(
    "async function careerWriteFirst(",
    "async function careerRedactionFirst(",
  );
  assert.match(writeFirst, /outcome, "written"/u);
  assert.match(writeFirst, /isBlocked\(owner, pid\.rows\[0\]\.pid\), false/u);
  assert.match(writeFirst, /redacted_count, 0/u);
  assert.match(writeFirst, /careerFactsCount\(owner, drawn\), 1/u);
  assert.match(writeFirst, /redacted, false/u);
  // The redaction holds it first: the write is proven blocked, then answers snapshot_redacted.
  const redactionFirst = between(
    "async function careerRedactionFirst(",
    "async function main(",
  );
  assert.match(redactionFirst, /await blocked\(owner, pid\.rows\[0\]\.pid\)/u);
  assert.match(redactionFirst, /outcome, "snapshot_redacted"/u);
  assert.match(redactionFirst, /careerFactsCount\(owner, drawn\), 0/u);
  assert.match(redactionFirst, /redacted, true/u);
  assert.doesNotMatch(source, /setTimeout\([^)]*\d{4,}/u);
});

test("the lane runs the career facts scenarios after the approval ones, on a profile a write may use", () => {
  const main = between("async function main(", "if (\n  process.argv[1]");
  const order = [
    "await approvalFirst(",
    "await redactionFirst(",
    "await careerWriteFirst(",
    "await careerRedactionFirst(",
  ].map((call) => main.indexOf(call));
  assert.ok(order.every((index) => index !== -1));
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
  // A career fact is built only from an Exa profile of schema 5 that is the person's current one.
  assert.match(source, /profile_schema_version,provider,full_name/u);
  assert.match(source, /values\(\$1::uuid,\$2::uuid,5,'exa',\$3,/u);
  assert.match(source, /set current_profile_snapshot_id=\$1::uuid/u);
});
