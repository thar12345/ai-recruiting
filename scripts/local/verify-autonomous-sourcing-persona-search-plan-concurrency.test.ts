import assert from "node:assert/strict";
import test from "node:test";
import { parseAutonomousSourcingPersonaSearchPlanConcurrencyArguments } from "./verify-autonomous-sourcing-persona-search-plan-concurrency.js";

test("persona search plan race proof requires the fixed local port and disposable-state acknowledgement", () => {
  assert.equal(
    parseAutonomousSourcingPersonaSearchPlanConcurrencyArguments([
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
      parseAutonomousSourcingPersonaSearchPlanConcurrencyArguments(args),
      false,
    );
});
