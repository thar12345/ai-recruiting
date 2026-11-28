import assert from "node:assert/strict";
import test from "node:test";
import {
  createLinkedInSenderIncidentFixtureSql,
  parseLinkedInSenderIncidentConcurrencyArguments,
} from "./verify-linkedin-sender-incident-concurrency.ts";

test("LinkedIn sender incident concurrency requires the verified local port and disposable confirmation", () => {
  assert.equal(
    parseLinkedInSenderIncidentConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  assert.equal(
    parseLinkedInSenderIncidentConcurrencyArguments([
      "--confirm-disposable-local",
      "--database-port=54322",
    ]),
    true,
  );
  for (const arguments_ of [
    [],
    ["--confirm-disposable-local"],
    ["--database-port=54323", "--confirm-disposable-local"],
    ["--database-port=54322", "--database-port=54322"],
    ["--database-port=54322", "--confirm-disposable-local", "--extra"],
  ]) {
    assert.equal(
      parseLinkedInSenderIncidentConcurrencyArguments(arguments_),
      false,
    );
  }
});

test("LinkedIn sender incident fixture SQL refuses unsafe identifiers", () => {
  assert.match(
    createLinkedInSenderIncidentFixtureSql("0a1b2c3d", "1001", "10017"),
    /^begin;[\s\S]*commit;$/u,
  );
  for (const [prefix, workspace, account] of [
    ["0A1B2C3D", "1001", "10017"],
    ["0a1b2c3d'", "1001", "10017"],
    ["0a1b2c3d", "0", "10017"],
    ["0a1b2c3d", "1001", "x"],
  ] as const) {
    assert.throws(() =>
      createLinkedInSenderIncidentFixtureSql(prefix, workspace, account),
    );
  }
});
