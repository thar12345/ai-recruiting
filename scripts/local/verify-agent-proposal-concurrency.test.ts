import assert from "node:assert/strict";
import test from "node:test";
import { parseAgentProposalConcurrencyArguments } from "./verify-agent-proposal-concurrency.ts";

test("Agent proposal concurrency only admits the disposable local port with confirmation", () => {
  assert.equal(
    parseAgentProposalConcurrencyArguments([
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
    assert.equal(parseAgentProposalConcurrencyArguments(args), false);
});
