import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parseAutonomousSourcingTargetListConcurrencyArguments } from "./verify-autonomous-sourcing-target-list-concurrency.js";

test("target list race proof requires the fixed local port and disposable-state acknowledgement", () => {
  assert.equal(
    parseAutonomousSourcingTargetListConcurrencyArguments([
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
      parseAutonomousSourcingTargetListConcurrencyArguments(args),
      false,
    );
});

test("the lane races a pin against the persona plan that drops a low-approval company, in both orders", async () => {
  const source = await readFile(
    new URL(
      "./verify-autonomous-sourcing-target-list-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const lane = source.slice(source.indexOf("async function main()"));
  assert.ok(
    lane.indexOf("await planningRace(") <
      lane.indexOf("await pinDuringPlanning("),
    "the pin race runs beside the planning race, after it",
  );
  const race = source.slice(
    source.indexOf("async function pinDuringPlanning("),
    source.indexOf("async function excludeAfterDispatch("),
  );
  // The plan holds the cycle first: the stale pin is refused and the company stays dropped.
  assert.match(
    race,
    /assert\.equal\(refused\.rows\[0\]\?\.outcome, "state_conflict"\)/u,
  );
  assert.match(race, /reason: "low_approval",\s+status: "dropped"/u);
  // The pin holds it first: the company is planned and never dropped.
  assert.match(race, /status: "queued"/u);
  assert.match(race, /assert\.equal\(keptAudit\.rows\[0\]\?\.rows, 0\)/u);
  // Both blocks are proven with pg_blocking_pids, never with a sleep.
  assert.equal(race.match(/await blocked\(owner,/gu)?.length, 2);
});
