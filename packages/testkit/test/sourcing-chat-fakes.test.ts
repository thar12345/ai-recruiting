import { describe, expect, it } from "vitest";

import { sourcingSearchSpecSchema } from "@provena/contracts";

import { FakeSourcingChatAgent } from "../src/index.js";

const request = Object.freeze({
  baseSpec: null,
  companyName: "Warp",
  memberMessage: "Find founding account executives",
  model: "synthetic-model",
  outputSchema: {},
  promptTemplate: "synthetic prompt",
  recentTurns: Object.freeze([]),
  roleTitle: "Staff Platform Engineer",
  schemaVersion: 2,
  sources: Object.freeze([]),
  tools: null,
});

/** A minimal `{definitions, executeRound}` pair the "resolves" scenario
 * actually drives, grounding one company id the way the real tool executor
 * would after a `resolve(company, ["Ramp"])` call. */
const groundingTools = Object.freeze({
  definitions: Object.freeze([]),
  executeRound: async (
    calls: readonly Readonly<{ callId: string; rawArguments: string }>[],
  ) =>
    Object.freeze({
      outcome: "completed" as const,
      outputs: calls.map((call) =>
        Object.freeze({
          callId: call.callId,
          output: JSON.stringify({
            untrustedToolResult: {
              results: [
                {
                  matches: [
                    {
                      companyId: 101,
                      confidence: 0.98,
                      domain: "ramp.com",
                      name: "Ramp",
                    },
                  ],
                  query: "Ramp",
                },
              ],
            },
          }),
        }),
      ),
      toolCallCount: calls.length,
    }),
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
});
