import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseTalentIntelligenceOutcomeEventsConcurrencyArguments } from "./verify-talent-intelligence-outcome-events-concurrency.ts";

test("outcome events concurrency only admits the disposable local port with confirmation", () => {
  assert.equal(
    parseTalentIntelligenceOutcomeEventsConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  assert.equal(
    parseTalentIntelligenceOutcomeEventsConcurrencyArguments([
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
    [
      "--database-port=54322",
      "--confirm-disposable-local",
      "--host=production",
    ],
    ["--database-port=54322", "--database-port=54322"],
  ])
    assert.equal(
      parseTalentIntelligenceOutcomeEventsConcurrencyArguments(args),
      false,
    );
});

const lane = readFileSync(
  new URL(
    "./verify-talent-intelligence-outcome-events-concurrency.ts",
    import.meta.url,
  ),
  "utf8",
);

test("the lane proves a held cursor row answers busy and writes nothing", () => {
  const scenario = lane.slice(lane.indexOf('step = "A busy"'));
  assert.notEqual(scenario, lane);
  assert.match(
    scenario,
    /from app\.outcome_projection_cursors where source_kind = \$1::text for update/u,
  );
  assert.match(scenario, /busyAnswer\.rows\[0\]\?\.outcome, "busy"/u);
  assert.match(scenario, /\(await eventsOfCandidacy\(\)\)\.length, 0/u);
  assert.match(
    scenario,
    /heldCursor\.scanned_total, startCursor\.scanned_total/u,
  );
});

test("the lane proves a restamp skips a held row and reports it as skipped, not as unchanged", () => {
  const scenario = lane.slice(
    lane.indexOf('step = "B skipped"'),
    lane.indexOf('step = "C detach first"'),
  );
  assert.match(scenario, /where source_id = \$1::uuid for update/u);
  assert.match(scenario, /skipped\.skipped, 1/u);
  assert.match(scenario, /stillStale\[0\]\?\.training_use, "allowed"/u);
  assert.match(scenario, /restamped\.skipped, 0/u);
  assert.match(scenario, /fresh\[0\]\?\.training_use, "unknown"/u);
});

test("the lane proves a detach and a window on the same person leave no linked event, in both orders", () => {
  const first = lane.slice(
    lane.indexOf('step = "C detach first"'),
    lane.indexOf('step = "C window first"'),
  );
  assert.match(first, /lateWindow\.rows\[0\]\?\.outcome, "busy"/u);
  assert.match(first, /\(await eventsOfCandidacy\(\)\)\.length, 0/u);
  const second = lane.slice(lane.indexOf('step = "C window first"'));
  assert.match(second, /await blocked\(owner, detacherPid\)/u);
  assert.match(second, /windowSession\.query\("commit"\)/u);
  assert.match(second, /row\.person_id === null && row\.detached/u);
  assert.match(second, /linked\[0\]\?\.count, "0"/u);
});

test("the lane takes its fixtures back and restores every cursor", () => {
  assert.match(lane, /delete from app\.outcome_events/u);
  assert.match(lane, /delete from app\.candidacies where id = \$1::uuid/u);
  assert.match(
    lane,
    /update app\.outcome_projection_cursors\s+set after_id = \$2::uuid/u,
  );
});
