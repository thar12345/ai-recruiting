import assert from "node:assert/strict";
import test from "node:test";
import { parseMcpCallAdmissionConcurrencyArguments } from "./verify-mcp-call-admission-concurrency.ts";
test("MCP call admission concurrency only admits the disposable local port with confirmation", () => {
  assert.equal(
    parseMcpCallAdmissionConcurrencyArguments([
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
    assert.equal(parseMcpCallAdmissionConcurrencyArguments(args), false);
});
