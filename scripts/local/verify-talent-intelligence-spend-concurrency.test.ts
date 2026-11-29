import assert from "node:assert/strict";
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
