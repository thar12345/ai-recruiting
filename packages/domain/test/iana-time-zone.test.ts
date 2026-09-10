import { describe, expect, it } from "vitest";

import {
  parseReviewedIanaTimeZone,
  reviewedIanaTimeZoneMaximumCodePoints,
} from "../src/iana-time-zone.ts";

describe("reviewed IANA time zones", () => {
  it.each(["UTC", "America/Toronto", "Pacific/Auckland"])(
    "preserves the canonical reviewed identifier %s",
    (timeZone) => {
      expect(parseReviewedIanaTimeZone(timeZone)).toBe(timeZone);
    },
  );

  it.each([
    ["america/toronto", "America/Toronto"],
    ["US/Eastern", "America/New_York"],
    ["America/Argentina/Buenos_Aires", "America/Buenos_Aires"],
    ["Asia/Kolkata", "Asia/Calcutta"],
  ])("canonicalizes the accepted alias %s", (timeZone, canonical) => {
    expect(parseReviewedIanaTimeZone(timeZone)).toBe(canonical);
  });

  it.each([
    null,
    1,
    "",
    " America/Toronto",
    "America/Toronto ",
    "America\\Toronto",
    "America/Not_A_Zone",
    "Etc/Unknown",
    "America/Toronto\u0000",
    "Am\u0065\u0301rica/Toronto",
  ])("rejects an unreviewable value %#", (timeZone) => {
    expect(parseReviewedIanaTimeZone(timeZone)).toBeNull();
  });

  it("enforces the stored identifier bound by Unicode code point", () => {
    expect(reviewedIanaTimeZoneMaximumCodePoints).toBe(255);
    expect(parseReviewedIanaTimeZone(`America/${"a".repeat(248)}`)).toBeNull();
  });
});
