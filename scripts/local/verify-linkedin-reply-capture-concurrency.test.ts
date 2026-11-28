import assert from "node:assert/strict";
import test from "node:test";
import {
  createLinkedInReplyCaptureFixtureSql,
  parseLinkedInReplyCaptureConcurrencyArguments,
} from "./verify-linkedin-reply-capture-concurrency.ts";

test("LinkedIn reply capture concurrency requires the verified local port and disposable confirmation", () => {
  assert.equal(
    parseLinkedInReplyCaptureConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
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
      parseLinkedInReplyCaptureConcurrencyArguments(arguments_),
      false,
    );
  }
});

test("LinkedIn reply capture fixture SQL refuses unsafe identifiers", () => {
  assert.match(
    createLinkedInReplyCaptureFixtureSql("0a1b2c3d", "1001"),
    /^begin;[\s\S]*commit;$/u,
  );
  for (const [prefix, workspace] of [
    ["0A1B2C3D", "1001"],
    ["0a1b2c3d'", "1001"],
    ["0a1b2c3d", "0"],
  ] as const) {
    assert.throws(() =>
      createLinkedInReplyCaptureFixtureSql(prefix, workspace),
    );
  }
});
