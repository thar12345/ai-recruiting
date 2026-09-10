import { describe, expect, it } from "vitest";

import {
  outboxEventNames,
  sourcingResultEvaluateRequestedEventName,
  sourcingResultEvaluateRequestedSchema,
} from "../src/index.ts";

const event = Object.freeze({
  schemaVersion: 1,
  sourcingRunId: "00000000-0000-4000-8000-000000000001",
  workItemId: "00000000-0000-4000-8000-000000000002",
  roleId: "00000000-0000-4000-8000-000000000003",
  generation: 1,
  deliveryOrdinal: 0,
  correlationId: "00000000-0000-4000-8000-000000000004",
});

describe("sourcing result evaluation event", () => {
  it("accepts the exact identifiers-only delivery envelope", () => {
    expect(sourcingResultEvaluateRequestedSchema.parse(event)).toEqual(event);
  });

  it.each([
    ["profile", { profile: { email: "private@example.test" } }],
    ["prompt", { prompt: "private prompt" }],
    ["claim", { claimToken: "private claim" }],
    ["receipt", { providerResponseId: "private receipt" }],
  ])("rejects an extra %s field", (_label, addition) => {
    expect(
      sourcingResultEvaluateRequestedSchema.safeParse({
        ...event,
        ...addition,
      }).success,
    ).toBe(false);
  });

  it("requires a positive generation and a non-negative safe ordinal", () => {
    expect(
      sourcingResultEvaluateRequestedSchema.safeParse({
        ...event,
        generation: 0,
      }).success,
    ).toBe(false);
    expect(
      sourcingResultEvaluateRequestedSchema.safeParse({
        ...event,
        deliveryOrdinal: -1,
      }).success,
    ).toBe(false);
    expect(
      sourcingResultEvaluateRequestedSchema.safeParse({
        ...event,
        deliveryOrdinal: Number.MAX_SAFE_INTEGER + 1,
      }).success,
    ).toBe(false);
  });

  it("is not registered as an outbox business-intent event", () => {
    expect(outboxEventNames).not.toContain(
      sourcingResultEvaluateRequestedEventName,
    );
  });
});
