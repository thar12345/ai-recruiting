import assert from "node:assert/strict";
import test from "node:test";
import { parseRoleHiringManagerConcurrencyArguments } from "./verify-role-hiring-manager-concurrency.ts";

test("Role hiring manager concurrency only admits the disposable local port with confirmation", () => {
  assert.equal(
    parseRoleHiringManagerConcurrencyArguments([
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
  ])
    assert.equal(parseRoleHiringManagerConcurrencyArguments(args), false);
});
