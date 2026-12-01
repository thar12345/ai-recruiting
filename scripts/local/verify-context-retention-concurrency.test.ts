import assert from "node:assert/strict";
import test from "node:test";
import { parseContextRetentionConcurrencyArguments } from "./verify-context-retention-concurrency.ts";

test("context retention concurrency only runs against the disposable local port with confirmation", () => {
  assert.equal(
    parseContextRetentionConcurrencyArguments([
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
    [
      "--database-port=54322",
      "--confirm-disposable-local",
      "--host=production",
    ],
    ["--database-port=54322", "--database-port=54322"],
    ["--confirm-disposable-local", "--confirm-disposable-local"],
  ])
    assert.equal(parseContextRetentionConcurrencyArguments(args), false);
});
