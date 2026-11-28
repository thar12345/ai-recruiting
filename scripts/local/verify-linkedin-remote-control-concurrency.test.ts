import assert from "node:assert/strict";
import test from "node:test";
import { parseLinkedInRemoteControlConcurrencyArguments } from "./verify-linkedin-remote-control-concurrency.ts";

test("LinkedIn remote control concurrency requires the verified local port and disposable confirmation", () => {
  assert.equal(
    parseLinkedInRemoteControlConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  assert.equal(
    parseLinkedInRemoteControlConcurrencyArguments([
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
      parseLinkedInRemoteControlConcurrencyArguments(arguments_),
      false,
    );
  }
});
