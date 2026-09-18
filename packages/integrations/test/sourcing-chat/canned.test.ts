import { describe, expect, it } from "vitest";

import { sourcingSearchSpecSchema } from "@provena/contracts";

import { cannedSourcingChatAgent } from "../../src/sourcing-chat/canned.ts";

const baseRequest = Object.freeze({
  baseSpec: null,
  companyName: "Warp",
  memberMessage: "This text is never read.",
  model: "gpt-5.6-luna",
  outputSchema: {},
  promptTemplate: "This prompt is a placeholder.",
  roleTitle: "Founding Account Executive",
  schemaVersion: 1,
  sources: Object.freeze([]),
});

describe("the canned sourcing chat agent", () => {
  it("returns a fixed, schema-valid spec for a first turn with no base", async () => {
    const outcome = await cannedSourcingChatAgent.respond(baseRequest);
    expect(outcome.outcome).toBe("drafted");
    if (outcome.outcome !== "drafted") return;
    expect(sourcingSearchSpecSchema.safeParse(outcome.spec).success).toBe(true);
    expect(outcome.reply.length).toBeGreaterThan(0);
    expect(outcome.costMinor).toBe(0);
    expect(outcome.inputTokenCount).toBe(0);
    expect(outcome.outputTokenCount).toBe(0);
  });

  it("never reads the member's message into the spec", async () => {
    const first = await cannedSourcingChatAgent.respond(baseRequest);
    const second = await cannedSourcingChatAgent.respond(
      Object.freeze({
        ...baseRequest,
        memberMessage: "A completely different request naming other things",
      }),
    );
    expect(first).toEqual(second);
  });

  it("adds one fixed chip to an existing base spec that lacks it", async () => {
    const base = Object.freeze({
      filters: Object.freeze([
        Object.freeze({
          companyIds: null,
          field: "current_title",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: Object.freeze(["Founding Account Executive"]),
        }),
      ]),
      ranking: Object.freeze([]),
      sort: "stable",
    });
    const parsedBase = sourcingSearchSpecSchema.parse(base);
    const outcome = await cannedSourcingChatAgent.respond(
      Object.freeze({ ...baseRequest, baseSpec: parsedBase }),
    );
    expect(outcome.outcome).toBe("drafted");
    if (outcome.outcome !== "drafted") return;
    const parsed = sourcingSearchSpecSchema.safeParse(outcome.spec);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.filters).toHaveLength(2);
    expect(parsed.data.filters[1]).toMatchObject({
      field: "person_country",
      mode: "include",
      values: ["United States"],
    });
  });

  it("returns the base spec unchanged when the fixed chip is already present", async () => {
    const base = Object.freeze({
      filters: Object.freeze([
        Object.freeze({
          companyIds: null,
          field: "person_country",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: Object.freeze(["United States"]),
        }),
      ]),
      ranking: Object.freeze([]),
      sort: "stable",
    });
    const parsedBase = sourcingSearchSpecSchema.parse(base);
    const outcome = await cannedSourcingChatAgent.respond(
      Object.freeze({ ...baseRequest, baseSpec: parsedBase }),
    );
    expect(outcome.outcome).toBe("drafted");
    if (outcome.outcome !== "drafted") return;
    expect(outcome.spec).toEqual(parsedBase);
  });
});
