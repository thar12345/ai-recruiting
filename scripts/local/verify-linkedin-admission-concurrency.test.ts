import assert from "node:assert/strict";
import test from "node:test";
import { parseLinkedInAdmissionConcurrencyArguments } from "./verify-linkedin-admission-concurrency.ts";

test("LinkedIn admission concurrency requires the verified local port and disposable confirmation", () => {
  assert.equal(
    parseLinkedInAdmissionConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  assert.equal(
    parseLinkedInAdmissionConcurrencyArguments([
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
    assert.equal(parseLinkedInAdmissionConcurrencyArguments(arguments_), false);
  }
});
