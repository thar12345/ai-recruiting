import { describe, expect, it } from "vitest";

import type { BookingLinkTool, BookingProvider } from "@provena/contracts";

import { linkToolFitsConnection } from "./booking-sync-view";

describe("a Role's link tool against the hiring manager's connection", () => {
  it.each<[BookingLinkTool | null, BookingProvider, boolean]>([
    ["calcom", "calcom", true],
    ["calendly", "calendly", true],
    ["google_calendar", "google_calendar", true],
    ["calendly", "calcom", false],
    ["google_calendar", "calcom", false],
    ["other", "calcom", false],
    ["calcom", "calendly", false],
    ["other", "calendly", false],
    ["calcom", "google_calendar", true],
    ["calendly", "google_calendar", true],
    ["other", "google_calendar", true],
    [null, "calcom", true],
    [null, "calendly", true],
  ])("a %s link with a %s connection fits: %s", (tool, provider, fits) => {
    expect(linkToolFitsConnection(tool, provider)).toBe(fits);
  });
});
