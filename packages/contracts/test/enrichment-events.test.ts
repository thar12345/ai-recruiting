import { findUnsafeEventValues } from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  campaignMemberEnrichmentRequestedEventName,
  campaignMemberEnrichmentRequestedSchema,
  isOutboxEventName,
} from "../src/index.js";

const payload = {
  schemaVersion: 1,
  workItemId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  membershipId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  generation: 0,
  requestOutboxId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  deliveryOrdinal: 0,
  correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
};

describe("enrichment child delivery envelope", () => {
  it("carries only existing work identity and bounded transport controls", () => {
    expect(campaignMemberEnrichmentRequestedSchema.parse(payload)).toEqual(
      payload,
    );
    expect(findUnsafeEventValues(payload)).toEqual([]);
    expect(isOutboxEventName(campaignMemberEnrichmentRequestedEventName)).toBe(
      false,
    );
  });

  it.each([
    null,
    { ...payload, schemaVersion: 2 },
    { ...payload, workItemId: "not-a-uuid" },
    { ...payload, membershipId: null },
    { ...payload, requestOutboxId: null },
    { ...payload, correlationId: "synthetic@example.test" },
    { ...payload, generation: -1 },
    { ...payload, generation: 0.5 },
    { ...payload, generation: Number.MAX_SAFE_INTEGER + 1 },
    { ...payload, deliveryOrdinal: -1 },
    { ...payload, deliveryOrdinal: 0.5 },
    { ...payload, deliveryOrdinal: Number.MAX_SAFE_INTEGER + 1 },
    { ...payload, profileUrl: "https://www.linkedin.com/in/synthetic" },
    { ...payload, emailAddress: "synthetic@example.test" },
    { ...payload, claimToken: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" },
  ])("refuses malformed or expanded delivery %j", (value) => {
    expect(
      campaignMemberEnrichmentRequestedSchema.safeParse(value).success,
    ).toBe(false);
  });

  it("preserves a fresh durable ordinal without changing business intent", () => {
    const next = { ...payload, deliveryOrdinal: 2 };
    expect(campaignMemberEnrichmentRequestedSchema.parse(next)).toEqual(next);
    expect(next.requestOutboxId).toBe(payload.requestOutboxId);
  });
});
