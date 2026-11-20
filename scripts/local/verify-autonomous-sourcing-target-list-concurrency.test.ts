import assert from "node:assert/strict";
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
