import assert from "node:assert/strict";
import test from "node:test";
import { parseClientConnectionControlConcurrencyArguments } from "./verify-client-connection-control-concurrency.ts";
test("client connection control concurrency only admits the disposable local port with confirmation", () => {
  assert.equal(
    parseClientConnectionControlConcurrencyArguments([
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
    assert.equal(parseClientConnectionControlConcurrencyArguments(args), false);
});
