import assert from "node:assert/strict";
import test from "node:test";
import { parseContextBrainBuildConcurrencyArguments } from "./verify-context-brain-build-concurrency.ts";

test("context brain build concurrency only runs against the disposable local port with confirmation", () => {
  assert.equal(
    parseContextBrainBuildConcurrencyArguments([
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
    assert.equal(parseContextBrainBuildConcurrencyArguments(args), false);
});
