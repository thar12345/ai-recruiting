import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseTalentPoolConcurrencyArguments } from "./verify-talent-pool-concurrency.ts";

test("talent pool concurrency only admits the disposable local port with confirmation", () => {
  assert.equal(
    parseTalentPoolConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  assert.equal(
    parseTalentPoolConcurrencyArguments([
      "--confirm-disposable-local",
      "--database-port=54322",
    ]),
    true,
  );
  for (const args of [
    [],
    ["--database-port=54322"],
    ["--confirm-disposable-local"],
    ["--database-port=54323", "--confirm-disposable-local"],
    ["--database-port=5432", "--confirm-disposable-local"],
    [
      "--database-port=54322",
      "--confirm-disposable-local",
      "--host=production",
    ],
    ["--database-port=54322", "--database-port=54322"],
    ["--confirm-disposable-local", "--confirm-disposable-local"],
  ])
    assert.equal(parseTalentPoolConcurrencyArguments(args), false);
});

const lane = readFileSync(
  new URL("./verify-talent-pool-concurrency.ts", import.meta.url),
  "utf8",
);

test("the lane takes the locks of the doors that lock a candidacy for update, in descending order, with the shortest timeout a Member action has", () => {
  const locks = lane.slice(
    lane.indexOf("const lockLikeTriage"),
    lane.indexOf("\n  try {"),
  );
  assert.notEqual(locks, lane);
  assert.match(lane, /const contenderLockTimeout = "500ms"/u);
  assert.match(locks, /set local lock_timeout = '\$\{contenderLockTimeout\}'/u);
  for (const table of ["companies", "roles", "people", "candidacies"])
    assert.match(locks, new RegExp(`from app\\.${table} where id = `, "u"));
  assert.equal([...locks.matchAll(/for update/gu)].length, 4);
  assert.equal([...locks.matchAll(/order by id desc for update/gu)].length, 3);
  assert.ok(
    locks.indexOf("app.companies") < locks.indexOf("app.roles") &&
      locks.indexOf("app.roles") < locks.indexOf("app.people") &&
      locks.indexOf("app.people") < locks.indexOf("app.candidacies"),
    "the order of the triage doors: Company, Role, Person, candidacy",
  );
});

test("the lane proves an uncommitted refresh page does not block a candidacy lock on the same rows", () => {
  const scenario = lane.slice(
    lane.indexOf('step = "A page first"'),
    lane.indexOf('step = "B action first"'),
  );
  assert.notEqual(scenario, lane);
  const order = [
    'refresher.query("begin")',
    "await page()",
    "await lockLikeTriage(contender)",
    'contender.query("commit")',
    'refresher.query("commit")',
  ].map((text) => scenario.indexOf(text));
  assert.ok(order.every((place) => place >= 0));
  assert.deepEqual(
    order,
    [...order].sort((left, right) => left - right),
    "the page is open while the locks are taken",
  );
  assert.match(scenario, /entryStates\(\), "open,open"/u);
});

test("the lane proves a page writes its entries while a candidacy lock is held", () => {
  const scenario = lane.slice(
    lane.indexOf('step = "B action first"'),
    lane.indexOf('step = "done"'),
  );
  assert.notEqual(scenario, lane);
  const order = [
    "await lockLikeTriage(contender)",
    'refresher.query("begin")',
    "set local lock_timeout",
    "await page()",
    'refresher.query("commit")',
    'contender.query("commit")',
  ].map((text) => scenario.indexOf(text));
  assert.ok(order.every((place) => place >= 0));
  assert.deepEqual(
    order,
    [...order].sort((left, right) => left - right),
    "the locks are held while the page runs",
  );
  assert.match(scenario, /entryStates\(\), "open,open"/u);
});

test("a page of the lane reads only the two fixture people and opens an entry for each", () => {
  assert.match(lane, /const cursorBeforeFixture = "ffffffff-ffff-4000/u);
  assert.match(lane, /private\.refresh_talent_pool_entries\(2::integer\)/u);
  assert.match(lane, /assert\.equal\(row\.read_count, 2\)/u);
  assert.match(lane, /assert\.equal\(row\.opened_count, 2\)/u);
});

test("the lane takes its fixtures and entries back and restores the pass state", () => {
  assert.match(lane, /delete from app\.talent_pool_entries where person_id/u);
  assert.match(lane, /delete from app\.outcome_events where person_id/u);
  assert.match(lane, /delete from app\.candidacies where person_id/u);
  assert.match(lane, /delete from app\.companies where id = \$1::uuid/u);
  assert.match(
    lane,
    /update app\.talent_pool_refresh_state\s+set after_person_id = \$1::uuid, pass_started_at/u,
  );
});
