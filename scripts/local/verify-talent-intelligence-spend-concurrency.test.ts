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
