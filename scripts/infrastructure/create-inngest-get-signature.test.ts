import assert from "node:assert/strict";
import test from "node:test";

import { createInngestGetSignature } from "./create-inngest-get-signature.js";

test("creates the Inngest SDK signature for an empty GET body", () => {
  assert.equal(
    createInngestGetSignature("signkey-test-abcdef", 1_700_000_000),
    "t=1700000000&s=a6316393e56415c5b9d4e801d2ed5b61559d80bc199a8ef04bebcfd1f2c0fec3",
  );
});

test("rejects malformed signing inputs", () => {
  for (const [signingKey, timestamp] of [
    ["abcdef", 1_700_000_000],
    ["signkey-test-", 1_700_000_000],
    ["signkey-test-abcdef", 0],
    ["signkey-test-abcdef", 1.5],
  ] as const) {
    assert.throws(() => createInngestGetSignature(signingKey, timestamp));
  }
});
