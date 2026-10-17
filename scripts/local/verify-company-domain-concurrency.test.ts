import assert from "node:assert/strict";
import test from "node:test";
import { parseCompanyDomainConcurrencyArguments } from "./verify-company-domain-concurrency.ts";

test("company domain concurrency requires disposable confirmation and the exact local port", () => {
  assert.equal(
    parseCompanyDomainConcurrencyArguments([
      "--confirm-disposable-local",
      "--database-port=54322",
    ]),
    true,
  );
  for (const args of [
    [],
    ["--confirm-disposable-local"],
    ["--database-port=54322"],
    ["--confirm-disposable-local", "--database-port=54323"],
    [
      "--confirm-disposable-local",
      "--database-port=54322",
      "--host=production",
    ],
  ]) {
    assert.equal(parseCompanyDomainConcurrencyArguments(args), false);
  }
});
