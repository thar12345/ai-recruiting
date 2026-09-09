import { describe, expect, it } from "vitest";

import {
  canonicalInstantlyDeliveryIdentity,
  deriveInstantlyDeliveryKey,
  type InstantlyDeliveryIdentityFields,
} from "../../src/sending/webhook-identity.ts";

const identity = (
  patch: Partial<InstantlyDeliveryIdentityFields> = {},
): InstantlyDeliveryIdentityFields => ({
  eventType: "email_sent",
  leadEmail: "Candidate@Example.COM",
  occurredAt: new Date("2026-09-08T16:30:00Z"),
  providerCampaignId: "22222222-2222-4222-8222-222222222222",
  providerEmailId: null,
  stepOrdinal: 1,
  ...patch,
});

describe("Instantly delivery identity", () => {
  it("canonicalizes email casing and preserves explicit nulls", () => {
    expect(JSON.parse(canonicalInstantlyDeliveryIdentity(identity()))).toEqual({
      namespace: "instantly-delivery-v1",
      event_type: "email_sent",
      timestamp: "2026-09-08T16:30:00.000Z",
      campaign_id: "22222222-2222-4222-8222-222222222222",
      lead_email: "candidate@example.com",
      step: 1,
      email_id: null,
    });
  });

  it("derives one stable SHA-256 vector for canonical duplicates", async () => {
    const expected =
      "7b3145879f2765d202dc741433fed0a3df655499ec1a05f3d6b1c52a5394f444";
    expect(await deriveInstantlyDeliveryKey(identity())).toBe(expected);
    expect(
      await deriveInstantlyDeliveryKey(
        identity({ leadEmail: " candidate@example.com " }),
      ),
    ).toBe(expected);
  });

  it.each([
    { eventType: "candidate@example.com" },
    { leadEmail: "not-an-email" },
    { occurredAt: new Date("invalid") },
    { providerCampaignId: "not-a-uuid" },
    { providerEmailId: "x".repeat(256) },
    { stepOrdinal: 10_001 },
  ])("rejects malformed direct identity input %j", (patch) => {
    expect(() => canonicalInstantlyDeliveryIdentity(identity(patch))).toThrow(
      "invalid_instantly_delivery_identity",
    );
  });

  it.each([
    { eventType: "email_bounced" },
    { leadEmail: "other@example.com" },
    { occurredAt: new Date("2026-09-08T16:31:00Z") },
    { providerCampaignId: "33333333-3333-4333-8333-333333333333" },
    { providerEmailId: "email-1" },
    { stepOrdinal: 2 },
  ])("changes when a stable fact field changes %j", async (patch) => {
    expect(await deriveInstantlyDeliveryKey(identity(patch))).not.toBe(
      await deriveInstantlyDeliveryKey(identity()),
    );
  });
});
