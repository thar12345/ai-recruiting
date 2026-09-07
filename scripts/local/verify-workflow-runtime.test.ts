import assert from "node:assert/strict";
import { createServer } from "node:net";
import test from "node:test";

import { requireAvailableLocalPorts } from "./verify-workflow-runtime.js";

test("the workflow smoke refuses an occupied port without stopping its owner", async () => {
  const owner = createServer();
  await new Promise<void>((resolve, reject) => {
    owner.once("error", reject);
    owner.listen({ host: "127.0.0.1", port: 0 }, resolve);
  });
  try {
    const address = owner.address();
    assert(address !== null && typeof address !== "string");
    await assert.rejects(requireAvailableLocalPorts([address.port]));
    assert.equal(owner.listening, true);
  } finally {
    await new Promise<void>((resolve, reject) => {
      owner.close((error) => (error === undefined ? resolve() : reject(error)));
    });
  }
});
