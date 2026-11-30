import assert from "node:assert/strict";
import test from "node:test";
import { parseLinkedInControlConcurrencyArguments } from "./verify-linkedin-control-concurrency.ts";

test("LinkedIn control concurrency requires the verified local port and disposable confirmation", () => {
  assert.equal(
    parseLinkedInControlConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  assert.equal(
    parseLinkedInControlConcurrencyArguments([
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
    assert.equal(parseLinkedInControlConcurrencyArguments(arguments_), false);
  }
});
