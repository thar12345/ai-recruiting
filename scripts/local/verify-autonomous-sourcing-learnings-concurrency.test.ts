import assert from "node:assert/strict";
import test from "node:test";
import { parseAutonomousSourcingLearningsConcurrencyArguments } from "./verify-autonomous-sourcing-learnings-concurrency.js";

test("learnings race proof requires the fixed local port and disposable-state acknowledgement", () => {
  assert.equal(
    parseAutonomousSourcingLearningsConcurrencyArguments([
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
      parseAutonomousSourcingLearningsConcurrencyArguments(args),
      false,
    );
});
