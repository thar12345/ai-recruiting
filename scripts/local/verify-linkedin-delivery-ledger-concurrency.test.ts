import assert from "node:assert/strict";
import test from "node:test";
import { parseLinkedInDeliveryLedgerConcurrencyArguments } from "./verify-linkedin-delivery-ledger-concurrency.ts";

test("LinkedIn delivery ledger concurrency requires the verified local port and disposable confirmation", () => {
  assert.equal(
    parseLinkedInDeliveryLedgerConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  assert.equal(
    parseLinkedInDeliveryLedgerConcurrencyArguments([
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
      parseLinkedInDeliveryLedgerConcurrencyArguments(arguments_),
      false,
    );
  }
});
