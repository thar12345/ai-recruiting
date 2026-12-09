import assert from "node:assert/strict";
import test from "node:test";
import {
  agentTurnRuntimeSearchInput,
  parseAgentTurnRuntimeArguments,
} from "./verify-agent-turn-runtime.ts";

test("the scripted search explicitly uses role defaults and satisfies the current tool contract", () => {
  const input = agentTurnRuntimeSearchInput(
    "00000000-0000-4000-8000-000000000001",
  );
  assert.equal(input.compensationOverride, null);
  assert.throws(() => agentTurnRuntimeSearchInput("not-a-role-id"));
});

test("Agent turn runtime only admits the disposable local port with confirmation", () => {
  assert.equal(
    parseAgentTurnRuntimeArguments([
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
    assert.equal(parseAgentTurnRuntimeArguments(args), false);
});
