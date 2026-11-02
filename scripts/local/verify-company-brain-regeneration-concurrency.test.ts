import assert from "node:assert/strict";
import test from "node:test";
import { parseCompanyBrainRegenerationConcurrencyArguments } from "./verify-company-brain-regeneration-concurrency.js";

test("regeneration race proof requires the fixed local port and disposable-state acknowledgement", () => {
  assert.equal(
    parseCompanyBrainRegenerationConcurrencyArguments([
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
      parseCompanyBrainRegenerationConcurrencyArguments(args),
      false,
    );
});
