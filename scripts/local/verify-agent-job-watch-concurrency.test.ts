import assert from "node:assert/strict";
import test from "node:test";
import { parseAgentJobWatchConcurrencyArguments } from "./verify-agent-job-watch-concurrency.ts";

test("Agent job watch concurrency only admits the disposable local port with confirmation", () => {
  assert.equal(
    parseAgentJobWatchConcurrencyArguments([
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
    assert.equal(parseAgentJobWatchConcurrencyArguments(args), false);
});
