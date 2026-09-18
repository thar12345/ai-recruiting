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
});
