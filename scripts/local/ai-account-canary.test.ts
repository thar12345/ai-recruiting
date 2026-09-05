import assert from "node:assert/strict";
import { it } from "node:test";

import {
  canaryCases,
  type CanaryCaseId,
  type CanaryDependencies,
} from "./ai-account-canary-core.js";
import { runCanaryCli } from "./ai-account-canary.js";

const commit = "a".repeat(40);

it("routes the continuation CLI to only the unfinished bounded cohort", async (context) => {
  context.mock.method(console, "log", () => undefined);
  const caseIds: CanaryCaseId[] = [];
  const dependencies: CanaryDependencies = {
    createInvoker: async () => async (caseId) => {
      caseIds.push(caseId);
      return {
        errorCategory: null,
        schemaAccepted: true,
        semanticAccepted: true,
        usage: {
          inputTokens: 1,
          outputTokens: 1,
          status: "reported",
          toolCalls: 0,
        },
      };
    },
    now: () => new Date(0),
    preflight: async () => ({
      backlogCount: 0,
      commit,
      commitMatches: true,
      context: {},
      credentialVerified: true,
      predecessorVerified: true,
      priorExecution: false,
      promptsVerified: true,
      remainingBudgetUsd: 45,
      targetVerified: true,
    }),
    record: async () => undefined,
  };

  const exitCode = await runCanaryCli(
    [
      "continue",
      "--confirm-reviewed-a14-continuation",
      commit,
      "workspace-owner",
      "workflows-openai-project",
    ],
    dependencies,
  );

  assert.equal(exitCode, 0);
  assert.deepEqual(
    caseIds,
    canaryCases.slice(2).map(({ id }) => id),
  );
});

it("rejects a continuation without its distinct confirmation label", async (context) => {
  context.mock.method(console, "error", () => undefined);
  let preflightCalls = 0;
  const exitCode = await runCanaryCli(
    [
      "continue",
      "--confirm-reviewed-a14",
      commit,
      "workspace-owner",
      "workflows-openai-project",
    ],
    {
      createInvoker: async () => {
        throw new Error("unreachable");
      },
      now: () => new Date(0),
      preflight: async () => {
        preflightCalls += 1;
        throw new Error("unreachable");
      },
      record: async () => undefined,
    },
  );

  assert.equal(exitCode, 2);
  assert.equal(preflightCalls, 0);
});
