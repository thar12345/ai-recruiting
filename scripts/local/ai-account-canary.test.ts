import assert from "node:assert/strict";
import { it } from "node:test";

import {
  canaryCases,
  type CanaryCaseId,
  type CanaryDependencies,
} from "./ai-account-canary-core.js";
import { companySemanticReview, runCanaryCli } from "./ai-account-canary.js";

const commit = "a".repeat(40);

function companyOutput(sourceUrl: string | null) {
  return {
    competitors: { coverage: "unknown" as const, items: [] },
    selling_points: { coverage: "unknown" as const, items: [] },
    stage_and_funding: { coverage: "unknown" as const, items: [] },
    talent_sources: { coverage: "unknown" as const, items: [] },
    what_they_do:
      sourceUrl === null
        ? { coverage: "unknown" as const, items: [] }
        : {
            coverage: "supported" as const,
            items: [
              {
                source_urls: [sourceUrl],
                text: "Builds synthetic workflow software.",
              },
            ],
          },
  };
}

it("reviews Company output with the production grounding contract", () => {
  assert.equal(
    companySemanticReview(
      companyOutput("https://Research.Example:443/company"),
      [{ title: "Synthetic profile", url: "https://research.example/company" }],
      false,
    ),
    true,
  );
  assert.equal(
    companySemanticReview(
      companyOutput("https://other.example/company"),
      [{ url: "https://research.example/company" }],
      false,
    ),
    false,
  );
  assert.equal(
    companySemanticReview(
      companyOutput(null),
      [{ url: "https://research.example/company" }],
      true,
    ),
    true,
  );
  assert.equal(
    companySemanticReview(
      companyOutput("https://research.example/company"),
      [{ url: "https://research.example/company" }],
      true,
    ),
    false,
  );
});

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

it("routes the resolution CLI to the replacement bounded cohort", async (context) => {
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
      "resolve",
      "--confirm-reviewed-a14-resolution",
      commit,
      "workspace-owner",
      "workflows-openai-project",
    ],
    dependencies,
  );

  assert.equal(exitCode, 0);
  assert.deepEqual(caseIds, [
    "company-brain-public-openai-grounding-v2",
    "company-brain-honest-unknown-v1",
  ]);
});

it("rejects a resolution without its distinct confirmation label", async (context) => {
  context.mock.method(console, "error", () => undefined);
  let preflightCalls = 0;
  const exitCode = await runCanaryCli(
    [
      "resolve",
      "--confirm-reviewed-a14-continuation",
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

it("routes A15 through the four accepted workflow cases", async (context) => {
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
          toolCalls: caseId.startsWith("company-brain-") ? 1 : 0,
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
      "accept-workflows",
      "--confirm-reviewed-a15",
      commit,
      "workspace-owner",
      "workflows-openai-project",
    ],
    dependencies,
  );

  assert.equal(exitCode, 0);
  assert.deepEqual(caseIds, [
    "role-brain-initial-synthetic-v1",
    "role-brain-diff-synthetic-v1",
    "company-brain-public-openai-grounding-v2",
    "company-brain-honest-unknown-v1",
  ]);
});

it("rejects A15 execution without its exact confirmation", async (context) => {
  context.mock.method(console, "error", () => undefined);
  let preflightCalls = 0;
  const exitCode = await runCanaryCli(
    [
      "accept-workflows",
      "--confirm-reviewed-a14-resolution",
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
