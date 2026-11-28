import assert from "node:assert/strict";
import test from "node:test";
import { parseLinkedInDeliveryConcurrencyArguments } from "./verify-linkedin-delivery-concurrency.ts";

test("LinkedIn delivery concurrency requires the verified local port and disposable confirmation", () => {
  assert.equal(
    parseLinkedInDeliveryConcurrencyArguments([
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
    assert.equal(parseLinkedInDeliveryConcurrencyArguments(arguments_), false);
  }
});
