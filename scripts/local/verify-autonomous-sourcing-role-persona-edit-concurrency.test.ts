import assert from "node:assert/strict";
import test from "node:test";
import { parseAutonomousSourcingRolePersonaEditConcurrencyArguments } from "./verify-autonomous-sourcing-role-persona-edit-concurrency.js";

test("role persona edit race proof requires the fixed local port and disposable-state acknowledgement", () => {
  assert.equal(
    parseAutonomousSourcingRolePersonaEditConcurrencyArguments([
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
      parseAutonomousSourcingRolePersonaEditConcurrencyArguments(args),
      false,
    );
});
