import assert from "node:assert/strict";
import test from "node:test";
import { parseContextRequestConcurrencyArguments } from "./verify-context-request-concurrency.ts";

test("context request concurrency only runs against the disposable local port with confirmation", () => {
  assert.equal(
    parseContextRequestConcurrencyArguments([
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
    assert.equal(parseContextRequestConcurrencyArguments(args), false);
});
