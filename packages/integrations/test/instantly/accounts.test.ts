import { describe, expect, it } from "vitest";

import {
  assertNoPersonalData,
  context,
  createHarness,
  EMAIL,
  fixture,
  fixtureWith,
  installNetworkGuard,
  jsonResponse,
} from "./support.ts";

installNetworkGuard();

const SECOND_EMAIL = "sample@example.invalid";

describe("readMailboxes", () => {
  it("maps a warming mailbox field by field", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("account-warming-documented.json")),
    );

    const outcome = await harness.adapter.readMailboxes(
      { emails: [EMAIL] },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: [
        {
          accountStatus: "active",
          dailyLimit: 30,
          email: EMAIL,
          firstName: "Sarah",
          lastName: "Chen",
          setupPending: false,
          slowRampEnabled: true,
          warmupScore: 85,
          warmupStartedAt: new Date("2026-09-02T12:30:00.000Z"),
          warmupStatus: "active",
        },
      ],
    });
    expect(harness.requests).toHaveLength(1);
    expect(harness.requests[0]?.method).toBe("GET");
    expect(decodeURIComponent(harness.requests[0]?.url.pathname ?? "")).toBe(
      `/api/v2/accounts/${EMAIL}`,
    );
    expect(harness.events).toEqual([
      expect.objectContaining({
        method: "read_mailboxes",
        outcome: "accepted",
        statusBucket: "http_2xx",
        unknownEnumCount: 0,
      }),
    ]);
  });

  it("maps a connection error with warm-up paused", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("account-connection-error-documented.json")),
    );

    const outcome = await harness.adapter.readMailboxes(
      { emails: [EMAIL] },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: [
        expect.objectContaining({
          accountStatus: "connection_error",
          warmupScore: 41,
          warmupStatus: "paused",
        }),
      ],
    });
  });

  it("reads each requested mailbox in order under one deadline", async () => {
    const harness = createHarness((request) =>
      jsonResponse(
        fixtureWith("account-warming-documented.json", {
          email: decodeURIComponent(
            request.url.pathname.split("/").at(-1) ?? "",
          ),
        }),
      ),
    );

    const outcome = await harness.adapter.readMailboxes(
      { emails: [EMAIL, SECOND_EMAIL] },
      context(),
    );

    expect(outcome.outcome).toBe("accepted");
    expect(
      outcome.outcome === "accepted" && outcome.value.map((row) => row.email),
    ).toEqual([EMAIL, SECOND_EMAIL]);
    expect(harness.requests).toHaveLength(2);
    expect(harness.events).toHaveLength(1);
  });

  it.each([0, 1, 2])(
    "preserves available mailboxes when account %i returns 404",
    async (missingIndex) => {
      const emails = [EMAIL, SECOND_EMAIL, "pending@example.invalid"];
      const missingEmail = emails[missingIndex];
      const harness = createHarness((request) => {
        const email = decodeURIComponent(
          request.url.pathname.split("/").at(-1) ?? "",
        );
        return email === missingEmail
          ? jsonResponse({ message: "Account not found" }, 404)
          : jsonResponse(
              fixtureWith("account-warming-documented.json", { email }),
            );
      });

      const outcome = await harness.adapter.readMailboxes(
        { emails },
        context(),
      );

      expect(outcome.outcome).toBe("accepted");
      expect(
        outcome.outcome === "accepted" && outcome.value.map((row) => row.email),
      ).toEqual(emails.filter((email) => email !== missingEmail));
      expect(harness.requests).toHaveLength(3);
      expect(harness.events).toHaveLength(1);
      assertNoPersonalData("telemetry", harness.events);
    },
  );

  it("returns no observations when every requested account returns 404", async () => {
    const harness = createHarness(() =>
      jsonResponse({ message: "Account not found" }, 404),
    );

    expect(
      await harness.adapter.readMailboxes(
        { emails: [EMAIL, SECOND_EMAIL] },
        context(),
      ),
    ).toEqual({ outcome: "accepted", value: [] });
    expect(harness.requests).toHaveLength(2);
  });

  it("treats null and absent optional fields as unknown, not as values", async () => {
    const harness = createHarness(() =>
      jsonResponse(
        fixtureWith("account-warming-documented.json", {
          enable_slow_ramp: null,
          stat_warmup_score: undefined,
          timestamp_warmup_start: null,
        }),
      ),
    );

    const outcome = await harness.adapter.readMailboxes(
      { emails: [EMAIL] },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: [
        expect.objectContaining({
          slowRampEnabled: null,
          warmupScore: null,
          warmupStartedAt: null,
        }),
      ],
    });
  });

  it.each([null, undefined])(
    "normalizes an unreported managed-account daily limit (%s)",
    async (dailyLimit) => {
      const harness = createHarness(() =>
        jsonResponse(
          fixtureWith("account-warming-documented.json", {
            daily_limit: dailyLimit,
          }),
        ),
      );

      const outcome = await harness.adapter.readMailboxes(
        { emails: [EMAIL] },
        context(),
      );

      expect(outcome).toEqual({
        outcome: "accepted",
        value: [expect.objectContaining({ dailyLimit: null })],
      });
    },
  );

  it("folds an undocumented warmup_status to paused and counts it", async () => {
    const harness = createHarness(() =>
      jsonResponse(
        fixtureWith("account-warming-documented.json", { warmup_status: 7 }),
      ),
    );

    const outcome = await harness.adapter.readMailboxes(
      { emails: [EMAIL] },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: [expect.objectContaining({ warmupStatus: "paused" })],
    });
    expect(harness.events).toEqual([
      expect.objectContaining({ outcome: "accepted", unknownEnumCount: 1 }),
    ]);
  });

  it("folds an undocumented account status to paused and counts it", async () => {
    const harness = createHarness(() =>
      jsonResponse(
        fixtureWith("account-warming-documented.json", { status: 9 }),
      ),
    );

    const outcome = await harness.adapter.readMailboxes(
      { emails: [EMAIL] },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: [expect.objectContaining({ accountStatus: "paused" })],
    });
    expect(harness.events[0]?.unknownEnumCount).toBe(1);
  });

  it("rejects a mailbox without warmup_status as malformed", async () => {
    const harness = createHarness(() =>
      jsonResponse(
        fixtureWith("account-warming-documented.json", {
          warmup_status: undefined,
        }),
      ),
    );

    const outcome = await harness.adapter.readMailboxes(
      { emails: [EMAIL] },
      context(),
    );

    expect(outcome).toEqual({
      errorCode: "provider_response_malformed",
      kind: "invalid_request",
      outcome: "rejected",
      retryable: false,
    });
    assertNoPersonalData("outcome", outcome);
    expect(harness.events).toEqual([
      expect.objectContaining({
        code: "provider_response_malformed",
        outcome: "rejected",
        statusBucket: "http_2xx",
      }),
    ]);
  });
});

describe("readWarmupAnalytics", () => {
  it("maps the aggregate for each requested mailbox", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("warmup-analytics-one-email-documented.json")),
    );

    const outcome = await harness.adapter.readWarmupAnalytics(
      { emails: [EMAIL] },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: [
        {
          email: EMAIL,
          healthScore: 87,
          landedInbox: 13,
          landedSpam: 2,
          received: 15,
          sent: 15,
        },
      ],
    });
    expect(harness.requests[0]?.method).toBe("POST");
    expect(harness.requests[0]?.url.pathname).toBe(
      "/api/v2/accounts/warmup-analytics",
    );
    expect(harness.requests[0]?.body).toEqual({ emails: [EMAIL] });
  });

  it("returns nothing for mailboxes the provider has no data for", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("warmup-analytics-empty.json")),
    );

    const outcome = await harness.adapter.readWarmupAnalytics(
      { emails: [EMAIL, SECOND_EMAIL] },
      context(),
    );

    expect(outcome).toEqual({ outcome: "accepted", value: [] });
  });

  it("reads an omitted count as zero and an absent score as null", async () => {
    const harness = createHarness(() =>
      jsonResponse({
        aggregate_data: { [EMAIL]: { sent: 4, landed_inbox: 4, received: 4 } },
        email_date_data: {},
      }),
    );

    const outcome = await harness.adapter.readWarmupAnalytics(
      { emails: [EMAIL] },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: [
        {
          email: EMAIL,
          healthScore: null,
          landedInbox: 4,
          landedSpam: 0,
          received: 4,
          sent: 4,
        },
      ],
    });
  });
});

describe("configureMailbox", () => {
  it.each([true, false])(
    "patches only the requested slow ramp value (%s)",
    async (slowRamp) => {
      const harness = createHarness(() =>
        jsonResponse(fixture("account-warming-documented.json")),
      );

      const outcome = await harness.adapter.configureMailbox(
        { email: EMAIL, slowRamp },
        context(),
      );

      expect(outcome).toEqual({ outcome: "accepted", value: null });
      expect(harness.requests[0]?.method).toBe("PATCH");
      expect(decodeURIComponent(harness.requests[0]?.url.pathname ?? "")).toBe(
        `/api/v2/accounts/${EMAIL}`,
      );
      expect(harness.requests[0]?.body).toEqual({ enable_slow_ramp: slowRamp });
    },
  );

  it("leaves the daily limit unchanged when omitted", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("account-warming-documented.json")),
    );

    await harness.adapter.configureMailbox(
      { email: EMAIL, firstName: "Sarah", lastName: "Chen" },
      context(),
    );

    expect(harness.requests[0]?.body).toEqual({
      first_name: "Sarah",
      last_name: "Chen",
    });
  });

  it.each([75, 150] as const)(
    "writes the explicitly requested %s-email provider limit",
    async (dailyLimit) => {
      const harness = createHarness(() =>
        jsonResponse(fixture("account-warming-documented.json")),
      );
      await harness.adapter.configureMailbox(
        { email: EMAIL, dailyLimit },
        context(),
      );
      expect(harness.requests[0]?.body).toEqual({ daily_limit: dailyLimit });
    },
  );

  it("refuses an unsupported daily limit before HTTP", async () => {
    const harness = createHarness(() => jsonResponse({}));
    const outcome = await harness.adapter.configureMailbox(
      // @ts-expect-error Exercise the untrusted runtime boundary.
      { email: EMAIL, dailyLimit: 151 },
      context(),
    );
    expect(outcome).toMatchObject({
      outcome: "rejected",
      errorCode: "provider_request_invalid",
      retryable: false,
    });
    expect(harness.requests).toHaveLength(0);
  });

  // Provena composes the closing into the message, so the account's signature
  // is left at the null a new account starts with. The field is nullable in the
  // v2 spec and nothing here ever names it, in either direction.
  it("never writes an account signature", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("account-warming-documented.json")),
    );

    await harness.adapter.configureMailbox(
      { email: EMAIL, firstName: "Sarah", lastName: "Chen", slowRamp: true },
      context(),
    );

    expect(
      Object.keys(harness.requests[0]?.body as Record<string, unknown>),
    ).not.toContain("signature");
  });
});

describe("enableWarmup", () => {
  it("returns the job the provider opened", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("background-job-pending-documented.json")),
    );

    const outcome = await harness.adapter.enableWarmup(
      { emails: [EMAIL, SECOND_EMAIL] },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: { jobId: "675266e304a8e55b17f0228b" },
    });
    expect(harness.requests[0]?.method).toBe("POST");
    expect(harness.requests[0]?.url.pathname).toBe(
      "/api/v2/accounts/warmup/enable",
    );
    expect(harness.requests[0]?.body).toEqual({
      emails: [EMAIL, SECOND_EMAIL],
    });
  });
});
