import { describe, expect, it } from "vitest";

import {
  sourcingSearchSpecSchema,
  sourcingStrategyAnalysisRawOutputSchema,
} from "@provena/contracts";

import { FakeSourcingChatAgent } from "../src/index.js";

const request = Object.freeze({
  answers: null,
  baseEstimate: null,
  baseSpec: null,
  companyName: "Warp",
  jobDescriptionText: null,
  memberMessage: "Find founding account executives",
  model: "synthetic-model",
  outputSchema: {},
  promptText: null,
  promptTemplate: "synthetic prompt",
  queryPlan: null,
  reasoningEffort: null,
  recentTurns: Object.freeze([]),
  roleTitle: "Staff Platform Engineer",
  schemaVersion: 2,
  sources: Object.freeze([]),
  tools: null,
  turnKind: "message" as const,
});

/** A minimal `{definitions, executeRound}` pair the "resolves" and
 * "searches_web" scenarios actually drive, grounding one company id the way
 * the real tool executor would after a `resolve(company, ["Ramp"])` or
 * `resolve(company, ["Mercury"])` call. */
const groundedMatchesByQuery: Readonly<
  Record<string, Readonly<{ companyId: number; domain: string; name: string }>>
> = Object.freeze({
  Mercury: Object.freeze({
    companyId: 202,
    domain: "mercury.com",
    name: "Mercury",
  }),
  Ramp: Object.freeze({ companyId: 101, domain: "ramp.com", name: "Ramp" }),
});

const groundingTools = Object.freeze({
  definitions: Object.freeze([]),
  executeRound: async (
    calls: readonly Readonly<{ callId: string; rawArguments: string }>[],
  ) =>
    Object.freeze({
      outcome: "completed" as const,
      outputs: calls.map((call) => {
        const { queries } = JSON.parse(call.rawArguments) as {
          queries: readonly string[];
        };
        return Object.freeze({
          callId: call.callId,
          output: JSON.stringify({
            untrustedToolResult: {
              results: queries.map((query) => ({
                matches: groundedMatchesByQuery[query]
                  ? [{ ...groundedMatchesByQuery[query], confidence: 0.98 }]
                  : [],
                query,
              })),
            },
          }),
        });
      }),
      toolCallCount: calls.length,
    }),
  // F12 (PRO-262): the "searches_web" scenario's own hosted round; it never
  // reaches `executeRound`.
  hostedWebSearch: Object.freeze({ remainingCalls: () => 2 }),
  recordHostedRound: async () =>
    Object.freeze({ outcome: "ok" as const, toolCallCount: 1 }),
});

describe("sourcing chat agent fake", () => {
  it("returns a schema-valid spec and records the request", async () => {
    const fake = new FakeSourcingChatAgent("canned");
    const result = await fake.respond(request);

    expect(result.outcome).toBe("drafted");
    if (result.outcome === "drafted") {
      expect(sourcingSearchSpecSchema.safeParse(result.spec).success).toBe(
        true,
      );
    }
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]).toBe(request);
  });

  it("produces output the schema rejects on request", async () => {
    const fake = new FakeSourcingChatAgent("schema_violation");
    const result = await fake.respond(request);
    expect(result.outcome).toBe("drafted");
    if (result.outcome === "drafted") {
      expect(sourcingSearchSpecSchema.safeParse(result.spec).success).toBe(
        false,
      );
    }
  });

  it("answers a null-spec clarifying question with a stated assumption", async () => {
    const fake = new FakeSourcingChatAgent("question");
    const result = await fake.respond(request);
    expect(result.outcome).toBe("drafted");
    if (result.outcome !== "drafted") return;
    expect(result.spec).toBeNull();
    expect(result.assumptions).toHaveLength(1);
    expect(result.reply.length).toBeGreaterThan(0);
  });

  it("returns a named failure when configured to fail", async () => {
    const fake = new FakeSourcingChatAgent({
      errorCode: "provider_timeout",
      kind: "failure",
      retryable: true,
    });
    const result = await fake.respond(request);
    expect(result).toEqual({
      errorCode: "provider_timeout",
      outcome: "failed",
      retryable: true,
    });
  });

  it("switches scenario after construction", async () => {
    const fake = new FakeSourcingChatAgent("canned");
    fake.setScenario({
      errorCode: "provider_refused",
      kind: "failure",
      retryable: false,
    });
    const result = await fake.respond(request);
    expect(result.outcome).toBe("failed");
  });

  it("drives the real tool loop and grounds the returned company id (resolves scenario)", async () => {
    const fake = new FakeSourcingChatAgent("resolves");
    const result = await fake.respond({ ...request, tools: groundingTools });

    expect(result.outcome).toBe("drafted");
    if (result.outcome !== "drafted") return;
    expect(result.spec).toEqual({
      filters: [
        {
          companyIds: [101],
          field: "past_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["Ramp"],
        },
      ],
      ranking: [],
      sort: "stable",
    });
  });

  it("fails closed when the resolves scenario is driven with no tools offered", async () => {
    const fake = new FakeSourcingChatAgent("resolves");
    const result = await fake.respond(request);
    expect(result).toEqual({
      errorCode: "configuration_unavailable",
      outcome: "failed",
      retryable: false,
    });
  });

  it("drives a hosted web_search round then the real resolve tool loop (searches_web scenario)", async () => {
    const fake = new FakeSourcingChatAgent("searches_web");
    const result = await fake.respond({ ...request, tools: groundingTools });

    expect(result.outcome).toBe("drafted");
    if (result.outcome !== "drafted") return;
    expect(result.spec).toEqual({
      filters: [
        {
          companyIds: [202],
          field: "past_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["Mercury"],
        },
      ],
      ranking: [],
      sort: "stable",
    });
  });

  it("fails closed when the searches_web scenario is driven with no tools offered", async () => {
    const fake = new FakeSourcingChatAgent("searches_web");
    const result = await fake.respond(request);
    expect(result).toEqual({
      errorCode: "configuration_unavailable",
      outcome: "failed",
      retryable: false,
    });
  });
});

describe("the analyzes scenario (PRO-467)", () => {
  it("answers an analysis in the model's own shape, which the contract's raw schema accepts", async () => {
    const fake = new FakeSourcingChatAgent("analyzes");
    const result = await fake.respond({ ...request, turnKind: "analysis" });

    expect(result.outcome).toBe("analyzed");
    if (result.outcome !== "analyzed") return;
    expect(
      sourcingStrategyAnalysisRawOutputSchema.safeParse(result.analysis)
        .success,
    ).toBe(true);
    expect(result.analysis.verdict).toBe("too_broad");
    expect(result.analysis.suggestions).toHaveLength(1);
    expect(result.analysis.suggestions[0]?.kind).toBe("add_requirement");
    expect(fake.requests).toHaveLength(1);
  });

  it("returns a fresh answer each time, so one test cannot change another's", async () => {
    const fake = new FakeSourcingChatAgent("analyzes");
    const first = await fake.respond({ ...request, turnKind: "analysis" });
    const second = await fake.respond({ ...request, turnKind: "analysis" });
    expect(first).not.toBe(second);
    if (first.outcome !== "analyzed" || second.outcome !== "analyzed") return;
    expect(first.analysis).not.toBe(second.analysis);
  });
});
