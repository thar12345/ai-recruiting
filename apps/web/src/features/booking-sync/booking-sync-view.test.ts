import { describe, expect, it } from "vitest";

import type { BookingLinkTool, BookingProvider } from "@provena/contracts";

import {
  calendlyLinkNotOwned,
  linkToolFitsConnection,
} from "./booking-sync-view";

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

describe("a Role's Calendly link against the hiring manager's own page", () => {
  const connection = {
    id: "00000000-0000-4000-8000-000000000001",
    provider: "calendly" as BookingProvider,
    status: "connected" as const,
    workOperation: null,
    lastErrorCode: null,
    connectedAt: null,
    emailMismatch: false,
    schedulingUrl: "https://calendly.com/lee",
  };

  it.each<[BookingLinkTool | null, string | null, boolean]>([
    ["calendly", "https://calendly.com/acme/round-robin", true],
    ["calendly", "https://calendly.com/lee/intro", false],
    ["calendly", null, false],
    ["calendly", "not a link", false],
    ["calcom", "https://calendly.com/acme/round-robin", false],
    [null, "https://calendly.com/acme/round-robin", false],
  ])("a %s link %s is flagged: %s", (linkTool, schedulingUrl, flagged) => {
    expect(calendlyLinkNotOwned({ linkTool, schedulingUrl }, connection)).toBe(
      flagged,
    );
  });

  it("needs a recorded page and a Calendly connection", () => {
    const team = {
      linkTool: "calendly" as const,
      schedulingUrl: "https://calendly.com/acme/round-robin",
    };
    expect(calendlyLinkNotOwned(team, null)).toBe(false);
    expect(
      calendlyLinkNotOwned(team, { ...connection, schedulingUrl: null }),
    ).toBe(false);
    expect(
      calendlyLinkNotOwned(team, { ...connection, provider: "calcom" }),
    ).toBe(false);
    expect(
      calendlyLinkNotOwned(team, {
        ...connection,
        provider: "google_calendar",
      }),
    ).toBe(false);
  });
});
