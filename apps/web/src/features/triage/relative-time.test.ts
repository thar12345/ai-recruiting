// @vitest-environment node

import { describe, expect, it } from "vitest";

import { toTriageRelativeTime } from "./relative-time";

const generatedAt = "2026-09-16T10:00:00.000000+00:00";

describe("toTriageRelativeTime", () => {
  it("reads under a minute, and a time after the reference, as now", () => {
    expect(
      toTriageRelativeTime("2026-09-16T09:59:30Z", generatedAt, "UTC"),
    ).toEqual({ kind: "now" });
    expect(
      toTriageRelativeTime("2026-09-16T10:05:00Z", generatedAt, "UTC"),
    ).toEqual({ kind: "now" });
  });

  it("reads minutes under an hour and hours for the rest of the day", () => {
    expect(
      toTriageRelativeTime("2026-09-16T09:15:00Z", generatedAt, "UTC"),
    ).toEqual({ count: 45, kind: "minutes" });
    expect(
      toTriageRelativeTime("2026-09-16T08:00:00Z", generatedAt, "UTC"),
    ).toEqual({ count: 2, kind: "hours" });
    expect(
      toTriageRelativeTime("2026-09-16T00:00:00Z", generatedAt, "UTC"),
    ).toEqual({ count: 10, kind: "hours" });
  });

  it("reads the previous calendar day as Yesterday, even under a day ago", () => {
    expect(
      toTriageRelativeTime("2026-09-15T23:30:00Z", generatedAt, "UTC"),
    ).toEqual({ kind: "yesterday" });
    expect(
      toTriageRelativeTime("2026-09-15T00:00:00Z", generatedAt, "UTC"),
    ).toEqual({ kind: "yesterday" });
  });

  it("reads anything older as a date", () => {
    expect(
      toTriageRelativeTime("2026-09-04T11:02:00Z", generatedAt, "UTC"),
    ).toEqual({ at: new Date("2026-09-04T11:02:00Z"), kind: "date" });
  });

  it("takes calendar days in the given time zone", () => {
    // 23:30 UTC on the 15th is 08:30 on the 16th in Tokyo, the same day as
    // the reference's 19:00 there.
    expect(
      toTriageRelativeTime("2026-09-15T23:30:00Z", generatedAt, "Asia/Tokyo"),
    ).toEqual({ count: 10, kind: "hours" });
  });

  it("falls back to a date for an unreadable timestamp", () => {
    const result = toTriageRelativeTime("not a time", generatedAt, "UTC");
    expect(result.kind).toBe("date");
  });
});
