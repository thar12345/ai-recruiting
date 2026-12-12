import assert from "node:assert/strict";
import test from "node:test";
import { parseLinkedInInboxConcurrencyArguments } from "./verify-linkedin-inbox-concurrency.ts";

test("LinkedIn inbox concurrency requires the verified local port and disposable confirmation", () => {
  assert.equal(
    parseLinkedInInboxConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  assert.equal(
    parseLinkedInInboxConcurrencyArguments([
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
    assert.equal(parseLinkedInInboxConcurrencyArguments(arguments_), false);
  }
});
