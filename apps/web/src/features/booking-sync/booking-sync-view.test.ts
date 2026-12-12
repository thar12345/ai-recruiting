import { describe, expect, it } from "vitest";

import type { BookingLinkTool, BookingProvider } from "@provena/contracts";

import {
  bookingFailureReason,
  calendlyLinkNotOwned,
  linkToolFitsConnection,
  readSignInRefusal,
  signInRefusalFor,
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

describe("a worker error code as the page explains it", () => {
  it.each([
    ["google_calendar_scope_missing", "google_calendar", "scopeMissing"],
    ["calendly_scope_missing", "calendly", "scopeMissing"],
    ["google_calendar_too_many_events", "google_calendar", "tooManyEvents"],
    [
      "google_calendar_refresh_token_missing",
      "google_calendar",
      "refreshTokenMissing",
    ],
    ["google_calendar_oauth_rejected", "google_calendar", "oauthRejected"],
    ["calcom_oauth_rejected", "calcom", "oauthRejected"],
    [
      "google_calendar_credential_rejected",
      "google_calendar",
      "credentialRejected",
    ],
    [
      "google_calendar_credential_rejected_profile_401",
      "google_calendar",
      "credentialRejected",
    ],
  ])("reads %s", (code, provider, reason) => {
    expect(bookingFailureReason(code)).toEqual({ provider, reason });
  });

  it.each([
    null,
    "webhook_unhealthy",
    "google_calendar_id_token_invalid",
    "google_calendar_credential_rejectedx",
    "outlook_scope_missing",
    "scope_missing",
  ])("gives no reason for %s", (code) => {
    expect(bookingFailureReason(code)).toBeNull();
  });
});

describe("a provider's sign-in refusal", () => {
  it.each([
    ["access_denied", "declined"],
    ["admin_policy_enforced", "admin_blocked"],
    ["server_error", "failed"],
    ["<script>", "failed"],
  ])("maps %s to %s", (error, refusal) => {
    expect(signInRefusalFor(error)).toBe(refusal);
  });

  it("reads only the refusals the callback writes", () => {
    for (const value of ["declined", "admin_blocked", "failed"])
      expect(readSignInRefusal(value)).toBe(value);
    for (const value of [undefined, "other_provider", ["declined"], "x"])
      expect(readSignInRefusal(value)).toBeNull();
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
