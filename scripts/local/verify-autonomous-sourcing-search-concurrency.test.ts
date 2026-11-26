import assert from "node:assert/strict";
import test from "node:test";
import { parseAutonomousSourcingSearchConcurrencyArguments } from "./verify-autonomous-sourcing-search-concurrency.js";

test("search race proof requires the fixed local port and disposable-state acknowledgement", () => {
  assert.equal(
    parseAutonomousSourcingSearchConcurrencyArguments([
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
      parseAutonomousSourcingSearchConcurrencyArguments(args),
      false,
    );
});
