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

test("the lane races the market tables after the target list races, each proven by who it waits for", async () => {
  const source = await readFile(
    new URL(
      "./verify-autonomous-sourcing-target-list-concurrency.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const lane = source.slice(source.indexOf("async function main()"));
  const scenarios = [
    "twoRolesConfirmOneCompany",
    "oppositeOrderMerges",
    "reviveByTwoRoles",
    "passAgainstConfirmation",
    "twoReservationsAtTheCap",
    "reserveAgainstSettle",
  ];
  const positions = scenarios.map((name) => lane.indexOf(`await ${name}(`));
  assert.ok(positions.every((position) => position > -1));
  assert.deepEqual(
    positions,
    [...positions].sort((left, right) => left - right),
    "the six market scenarios run in the order the lane names them",
  );
  assert.ok(
    lane.indexOf("await deadLetterBeforeRecord(") < positions[0]!,
    "and after the last target list race",
  );
  for (const [index, name] of scenarios.entries()) {
    const body = source.slice(
      source.indexOf(`async function ${name}(`),
      source.indexOf(
        scenarios[index + 1] === undefined
          ? "async function main()"
          : `async function ${scenarios[index + 1]}(`,
      ),
    );
    assert.ok(
      body.match(/await blockedBy\(/gu),
      `${name} proves its wait with pg_blocking_pids`,
    );
    assert.doesNotMatch(body, /setTimeout/u, `${name} never sleeps`);
  }
  // Every wait names its holder: two companies' sessions, the pass, a reservation.
  assert.equal(source.match(/await blockedBy\(owner,/gu)?.length, 6);
});
