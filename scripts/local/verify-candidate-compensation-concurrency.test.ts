import assert from "node:assert/strict";
import test from "node:test";
import { parseCandidateCompensationConcurrencyArguments } from "./verify-candidate-compensation-concurrency.js";

test("compensation races require the fixed local port and disposable-state acknowledgement", () => {
  assert.equal(
    parseCandidateCompensationConcurrencyArguments([
      "--database-port=54322",
      "--confirm-disposable-local",
    ]),
    true,
  );
  for (const args of [
    [],
    ["--database-port=54322"],
    ["--confirm-disposable-local"],
    ["--database-port=55996", "--confirm-disposable-local"],
    ["--database-port=54322", "--database-port=54322"],
    ["--database-port=54322", "--confirm-disposable-local", "--extra"],
  ]) {
    assert.equal(parseCandidateCompensationConcurrencyArguments(args), false);
  }
});
