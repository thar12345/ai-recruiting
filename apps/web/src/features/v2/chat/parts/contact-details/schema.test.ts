// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  contactDetailsPendingSample,
  contactDetailsSample,
  contactDetailsSuppressedSample,
} from "@/features/v2/sample-data/chat/contact-details";

import { resolveV2ChatPart } from "../validate";
import { contactDetailsSchema } from "./schema";

const at = Date.UTC(2026, 9, 4);

describe("contactDetailsSchema", () => {
  it("accepts the enriched, pending and suppressed samples", () => {
    for (const sample of [
      contactDetailsSample,
      contactDetailsPendingSample,
      contactDetailsSuppressedSample,
    ]) {
      expect(contactDetailsSchema.safeParse(sample).success).toBe(true);
    }
  });

  it("strips a value from a person on the do-not-contact list", () => {
    const result = contactDetailsSchema.safeParse({
      name: "Marcus Hill",
      headline: "Account Executive at Ledgerline",
      doNotContact: true,
      listedSince: at,
      rows: [
        {
          channel: "email",
          status: "verified",
          checkedAt: at,
          value: "marcus.hill@example.com",
        },
      ],
    });

    expect(result.success).toBe(true);
    expect(JSON.stringify(result.data)).not.toContain("marcus.hill");
  });

  it("rejects a repeated channel", () => {
    const row = { channel: "email", status: "pending" } as const;

    expect(
      contactDetailsSchema.safeParse({
        ...contactDetailsPendingSample,
        rows: [row, row],
      }).success,
    ).toBe(false);
  });

  it("rejects a found status without a value", () => {
    expect(
      contactDetailsSchema.safeParse({
        ...contactDetailsSample,
        rows: [{ channel: "email", status: "verified", checkedAt: at }],
      }).success,
    ).toBe(false);
  });

  it("rejects an unknown status, an empty list and a list on without a date", () => {
    expect(
      contactDetailsSchema.safeParse({
        ...contactDetailsSample,
        rows: [{ channel: "email", status: "unknown" }],
      }).success,
    ).toBe(false);
    expect(
      contactDetailsSchema.safeParse({ ...contactDetailsSample, rows: [] })
        .success,
    ).toBe(false);
    expect(
      contactDetailsSchema.safeParse({
        ...contactDetailsSuppressedSample,
        listedSince: undefined,
      }).success,
    ).toBe(false);
  });

  it("gives the unsupported card for a payload that fails", () => {
    expect(
      resolveV2ChatPart({
        kind: "contact-details",
        data: { ...contactDetailsSample, rows: "none" },
      }),
    ).toEqual({ status: "unsupported" });
  });
});
