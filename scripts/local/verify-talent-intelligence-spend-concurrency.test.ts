import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseTalentIntelligenceSpendConcurrencyArguments } from "./verify-talent-intelligence-spend-concurrency.ts";

test("talent intelligence spend concurrency only admits the disposable local port with confirmation", () => {
  assert.equal(
    parseTalentIntelligenceSpendConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  assert.equal(
    parseTalentIntelligenceSpendConcurrencyArguments([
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
    assert.equal(parseTalentIntelligenceSpendConcurrencyArguments(args), false);
});

const lane = readFileSync(
  new URL("./verify-talent-intelligence-spend-concurrency.ts", import.meta.url),
  "utf8",
);

test("the lane races two begins of one company's monthly enrichment and proves one fetch and one reservation", () => {
  const scenario = lane.slice(lane.indexOf('step = "G setup"'));
  assert.notEqual(scenario, lane);
  assert.match(
    lane,
    /private\.begin_market_company_enrichment\(\$1::uuid, 'enrich', \$2::text\)/u,
  );
  // The second begin is proven blocked behind the first's open transaction by the shared race helper.
  assert.match(
    scenario,
    /race\(\s*\(\) => beginEnrichment\(first\),\s*\(\) => beginEnrichment\(second\),?\s*\)/u,
  );
  assert.match(scenario, /raceG\.held\.outcome, "admitted"/u);
  assert.match(scenario, /raceG\.contended\.outcome, "not_eligible"/u);
  assert.match(scenario, /written\.fetches, "1"/u);
  assert.match(scenario, /written\.reservations, "1"/u);
  assert.match(scenario, /'market-company-enrichment:' \|\| \$2::text/u);
  assert.ok(
    scenario.indexOf("written.reservation_id") <
      scenario.indexOf('step = "done"'),
  );
});

test("the lane opens the pacing before the race and takes the synthetic rows back, the fetch before the company", () => {
  assert.match(
    lane,
    /update app\.crust_token_rate_gate\s+set next_allowed_at = '-infinity', cooldown_until = null/u,
  );
  const cleanup = lane.slice(
    lane.lastIndexOf("for (const reservationId of created)"),
  );
  assert.ok(
    cleanup.indexOf("delete from app.market_company_enrichment_fetches") >= 0,
  );
  assert.ok(
    cleanup.indexOf("delete from app.market_company_enrichment_fetches") <
      cleanup.indexOf("delete from app.market_companies"),
  );
  // The reservations are given back before the rows that name them are deleted.
  assert.ok(
    cleanup.indexOf("settleSql") <
      cleanup.indexOf("delete from app.market_company_enrichment_fetches"),
  );
});

test("the lane races two Member requests for one person and proves one request and one event", () => {
  const scenario = lane.slice(
    lane.indexOf('step = "H setup"'),
    lane.indexOf('step = "I setup"'),
  );
  assert.notEqual(scenario, "");
  assert.match(
    lane,
    /private\.request_person_profile_refresh\(\s*\$1::uuid, \$2::uuid, \$3::uuid, null::uuid, \$4::text, \$5::uuid\)/u,
  );
  // The two calls use different keys, so only the person's open request can stop the second.
  assert.match(
    scenario,
    /race\(\s*\(\) => requestRefresh\(first, `tiv-\$\{run\}-h1`\),\s*\(\) => requestRefresh\(second, `tiv-\$\{run\}-h2`\),?\s*\)/u,
  );
  assert.match(scenario, /raceH\.held\.outcome, "requested"/u);
  assert.match(scenario, /raceH\.contended\.outcome, "already_requested"/u);
  assert.match(
    scenario,
    /raceH\.contended\.refreshId, raceH\.held\.refreshId/u,
  );
  assert.match(scenario, /requested\.refreshes, "1"/u);
  assert.match(scenario, /requested\.events, "1"/u);
  assert.match(lane, /grant provena_web, provena_worker to postgres/u);
  // The holds of the earlier scenarios are given back before the fixture is built.
  assert.ok(
    scenario.indexOf("settleSql") < scenario.indexOf("insert into app.members"),
  );
});

test("the lane races two begins of one pending refresh and proves one admission and one reservation", () => {
  const scenario = lane.slice(
    lane.indexOf('step = "I setup"'),
    lane.indexOf('step = "done"'),
  );
  assert.notEqual(scenario, "");
  assert.match(lane, /private\.begin_person_profile_refresh\(\$1::uuid\)/u);
  assert.match(
    scenario,
    /race\(\s*\(\) => beginRefresh\(first\),\s*\(\) => beginRefresh\(second\),?\s*\)/u,
  );
  assert.match(
    scenario,
    /update app\.crust_token_rate_gate\s+set next_allowed_at = '-infinity', cooldown_until = null/u,
  );
  assert.match(scenario, /raceI\.held, "admitted"/u);
  assert.match(scenario, /raceI\.contended, "not_eligible"/u);
  assert.match(scenario, /begun\.status, "dispatching"/u);
  assert.match(scenario, /begun\.reservations, "1"/u);
  assert.match(scenario, /created\.push\(begun\.reservation_id\)/u);
});

test("the lane takes the refresh fixture back as the owner, the snapshot only with its immutability trigger off", () => {
  const cleanup = lane.slice(lane.indexOf("if (refreshFixture !== null)"));
  assert.notEqual(cleanup, lane);
  // The holds go back before the rows that name them are deleted.
  assert.ok(
    lane.lastIndexOf("for (const reservationId of created)") <
      lane.indexOf("if (refreshFixture !== null)"),
  );
  const order = [
    "delete from app.outbox_events",
    "delete from app.person_moves",
    "delete from app.person_profile_refreshes",
    "disable trigger person_profile_snapshots_immutable",
    "delete from app.person_profile_snapshots",
    "enable trigger person_profile_snapshots_immutable",
    "delete from app.people",
    "delete from app.members",
    "delete from auth.users",
  ].map((text) => cleanup.indexOf(text));
  assert.ok(order.every((index) => index >= 0));
  assert.deepEqual(
    [...order].sort((a, b) => a - b),
    order,
  );
});
