import assert from "node:assert/strict";
import { createServer } from "node:net";
import test from "node:test";

import {
  parseEnrichmentIntegrationFailureStage,
  requireAvailableLocalPorts,
} from "./verify-workflow-runtime.js";

test("enrichment diagnostics expose only exact fixed stage markers", () => {
  for (const stage of [
    "prepare",
    "topology",
    "empty-state",
    "exercise",
    "cleanup",
  ]) {
    assert.equal(
      parseEnrichmentIntegrationFailureStage(
        `provena_enrichment_runtime_stage:${stage}\n`,
      ),
      stage,
    );
  }
  for (const value of [
    "synthetic-private-response",
    "provena_enrichment_runtime_stage:exercise",
    "provena_enrichment_runtime_stage:unknown",
    "provena_enrichment_runtime_stage:exercise synthetic-private-response",
    "synthetic-private-response provena_enrichment_runtime_stage:exercise",
  ])
    assert.equal(parseEnrichmentIntegrationFailureStage(value), null);
  assert.equal(
    parseEnrichmentIntegrationFailureStage(
      "synthetic-private-response\nprovena_enrichment_runtime_stage:cleanup\nsynthetic-stack",
    ),
    "cleanup",
  );
});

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
