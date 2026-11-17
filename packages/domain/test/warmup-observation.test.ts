import { describe, expect, it } from "vitest";

import {
  identityDiffers,
  identityHash,
  projectInboxObservation,
  type InboxHealthStatus,
  type ObservedMailbox,
  type ObservedMailboxAccountStatus,
  type ObservedMailboxWarmupStatus,
  type ObservedWarmupAnalytics,
  type ProjectedInboxWarmupStatus,
} from "../src/index.js";

const now = new Date("2026-09-10T12:00:00.000Z");
const startedAt = new Date("2026-09-05T06:00:00.000Z");
const sendingInboxId = "00000000-0000-4000-8000-000000003101";

function observation(
  overrides: Partial<ObservedMailbox> = {},
): ObservedMailbox {
  return Object.freeze({
    accountStatus: "active",
    dailyLimit: 30,
    firstName: "Sample",
    lastName: "Mailbox",
    setupPending: false,
    slowRampEnabled: true,
    warmupStartedAt: startedAt,
    warmupStatus: "active",
    ...overrides,
  });
}

const analytics: ObservedWarmupAnalytics = Object.freeze({
  healthScore: 88,
  landedInbox: 40,
  sent: 42,
});

function project(
  mailbox: ObservedMailbox | null,
  overrides: Partial<{
    analytics: ObservedWarmupAnalytics | null;
    warmupStatus: "not_started" | "paused" | "ready" | "retired" | "warming";
  }> = {},
) {
  return projectInboxObservation({
    analytics:
      overrides.analytics === undefined ? analytics : overrides.analytics,
    candidate: {
      origin: "provisioned",
      sendingInboxId,
      warmupStatus: overrides.warmupStatus ?? "not_started",
    },
    now,
    observation: mailbox,
  });
}

const warmupStatuses: readonly ObservedMailboxWarmupStatus[] = [
  "active",
  "paused",
  "banned",
  "spam_folder_unknown",
  "suspended",
];
const accountStatuses: readonly ObservedMailboxAccountStatus[] = [
  "active",
  "paused",
  "maintenance",
  "connection_error",
  "soft_bounce_error",
  "sending_error",
];

type Expected = Readonly<{
  healthStatus: InboxHealthStatus;
  warmupStatus: ProjectedInboxWarmupStatus;
}>;

/**
 * The mapping table: a ban or suspension is terminal whatever the account
 * says; an account error pauses whatever warm-up says; the rest follow the
 * warm-up status with the spam-folder state labelled.
 */
function expected(
  warmup: ObservedMailboxWarmupStatus,
  account: ObservedMailboxAccountStatus,
): Expected {
  if (warmup === "banned") {
    return { healthStatus: "banned", warmupStatus: "failed" };
  }
  if (warmup === "suspended") {
    return { healthStatus: "suspended", warmupStatus: "failed" };
  }
  if (
    account === "connection_error" ||
    account === "soft_bounce_error" ||
    account === "sending_error"
  ) {
    return { healthStatus: account, warmupStatus: "paused" };
  }
  if (warmup === "active") {
    return { healthStatus: "healthy", warmupStatus: "warming" };
  }
  if (warmup === "paused") {
    return { healthStatus: "healthy", warmupStatus: "paused" };
  }
  return { healthStatus: "spam_folder_unknown", warmupStatus: "warming" };
}

describe("projectInboxObservation", () => {
  describe.each(warmupStatuses)("warm-up %s", (warmupStatus) => {
    it.each(accountStatuses)("with account %s", (accountStatus) => {
      const write = project(observation({ accountStatus, warmupStatus }));
      const { healthStatus, warmupStatus: status } = expected(
        warmupStatus,
        accountStatus,
      );

      expect(write).toEqual({
        origin: "provisioned",
        healthStatus,
        observedAt: now,
        providerReportedDailyCap: 30,
        sendingInboxId,
        setupPending: false,
        slowRampEnabled: true,
        warmupHealthScore: 88,
        warmupInboxCount: 40,
        warmupSentCount: 42,
        warmupStartedAt: startedAt,
        warmupStatus: status,
      });
    });
  });

  it("writes not_started only when the provider reports the account with no warm-up clock", () => {
    expect(
      project(observation({ warmupStatus: "paused", warmupStartedAt: null })),
    ).toMatchObject({
      healthStatus: "healthy",
      warmupStartedAt: null,
      warmupStatus: "not_started",
    });
    expect(
      project(
        observation({
          accountStatus: "connection_error",
          warmupStartedAt: null,
        }),
      ),
    ).toMatchObject({
      healthStatus: "connection_error",
      warmupStatus: "not_started",
    });
  });

  it("keeps a failed mailbox failed without a clock", () => {
    expect(
      project(observation({ warmupStartedAt: null, warmupStatus: "banned" })),
    ).toMatchObject({ warmupStartedAt: null, warmupStatus: "failed" });
  });

  it("skips a mailbox the provider does not report rather than resetting it", () => {
    expect(project(null, { warmupStatus: "warming" })).toBeNull();
    expect(project(null, { warmupStatus: "not_started" })).toBeNull();
  });

  it("never projects a write for a retired mailbox", () => {
    expect(project(observation(), { warmupStatus: "retired" })).toBeNull();
  });

  it("keeps the candidate's status and marks the write while setup is pending", () => {
    expect(
      project(observation({ setupPending: true, warmupStartedAt: null }), {
        warmupStatus: "not_started",
      }),
    ).toMatchObject({
      healthStatus: "setup_pending",
      setupPending: true,
      warmupStatus: "not_started",
    });
    expect(
      project(observation({ setupPending: true }), { warmupStatus: "warming" }),
    ).toMatchObject({
      healthStatus: "setup_pending",
      setupPending: true,
      warmupStartedAt: startedAt,
      warmupStatus: "warming",
    });
  });

  it("reads the score and counts from analytics and leaves them null without any", () => {
    expect(project(observation(), { analytics: null })).toMatchObject({
      warmupHealthScore: null,
      warmupInboxCount: null,
      warmupSentCount: null,
    });
    expect(
      project(observation(), {
        analytics: { healthScore: null, landedInbox: 3, sent: 4 },
      }),
    ).toMatchObject({
      warmupHealthScore: null,
      warmupInboxCount: 3,
      warmupSentCount: 4,
    });
  });

  it("drops a score or cap the store would refuse rather than failing the write", () => {
    expect(
      project(observation({ dailyLimit: 0 }), {
        analytics: { healthScore: 101, landedInbox: -1, sent: 2.5 },
      }),
    ).toMatchObject({
      providerReportedDailyCap: null,
      warmupHealthScore: null,
      warmupInboxCount: null,
      warmupSentCount: null,
    });
  });

  it("stores slow ramp as false when the provider has not recorded it", () => {
    expect(project(observation({ slowRampEnabled: null }))).toMatchObject({
      slowRampEnabled: false,
    });
    expect(project(observation({ slowRampEnabled: false }))).toMatchObject({
      slowRampEnabled: false,
    });
  });
});

describe("identityDiffers", () => {
  const stored = Object.freeze({
    firstName: "Sample",
    lastName: "Mailbox",
    title: "Sample Title",
  });

  it("ignores surrounding whitespace", () => {
    expect(
      identityDiffers(stored, { firstName: " Sample ", lastName: "Mailbox" }),
    ).toBe(false);
  });

  it("treats a changed name or a changed case as a difference", () => {
    expect(
      identityDiffers(stored, { firstName: "Sample", lastName: "Inbox" }),
    ).toBe(true);
    expect(
      identityDiffers(stored, { firstName: "sample", lastName: "Mailbox" }),
    ).toBe(true);
  });

  // The provider holds no title, so a corrected one is nothing to carry there.
  // The effect subject still changes, which is what identityHash is for.
  it("does not report a difference the provider could not be holding", () => {
    expect(
      identityDiffers(
        { firstName: "Sample", lastName: "Mailbox", title: "Different Title" },
        { firstName: "Sample", lastName: "Mailbox" },
      ),
    ).toBe(false);
  });
});

describe("identityHash", () => {
  it("is stable across normalization and changes with the identity", () => {
    const base = identityHash({
      firstName: "Sample",
      lastName: "Mailbox",
      title: "Sample Title",
    });

    expect(base).toMatch(/^[0-9a-f]{32}$/u);
    expect(
      identityHash({
        firstName: " Sample",
        lastName: "Mailbox ",
        title: " Sample Title ",
      }),
    ).toBe(base);
    expect(
      identityHash({
        firstName: "Sample",
        lastName: "Inbox",
        title: "Sample Title",
      }),
    ).not.toBe(base);
    expect(
      identityHash({
        firstName: "Sample",
        lastName: "Mailbox",
        title: "Different Title",
      }),
    ).not.toBe(base);
  });
});

describe("connected inbox observations", () => {
  function connected(account: ObservedMailbox | null) {
    return projectInboxObservation({
      candidate: {
        origin: "client_connected",
        sendingInboxId,
        warmupStatus: "ready",
      },
      analytics: null,
      now,
      observation: account,
    });
  }

  it("becomes ready with active account and paused warmup without clock or analytics", () => {
    expect(
      connected(
        observation({
          warmupStatus: "paused",
          warmupStartedAt: null,
          slowRampEnabled: false,
        }),
      ),
    ).toMatchObject({
      origin: "client_connected",
      healthStatus: "healthy",
      warmupStatus: "ready",
      warmupStartedAt: null,
      warmupHealthScore: null,
      slowRampEnabled: false,
    });
  });

  it.each([true, null])(
    "requires explicit disabled provider ramp (%s)",
    (slowRampEnabled) => {
      expect(
        connected(
          observation({
            dailyLimit: 75,
            slowRampEnabled,
            warmupStartedAt: null,
          }),
        ),
      ).toMatchObject({
        healthStatus: "healthy",
        warmupStatus: "paused",
        slowRampEnabled: true,
      });
    },
  );

  it.each(accountStatuses.filter((status) => status !== "active"))(
    "blocks operational state %s despite a ready prior observation",
    (accountStatus) => {
      expect(
        connected(observation({ accountStatus, warmupStartedAt: null })),
      ).toMatchObject({
        healthStatus: accountStatus,
        warmupStatus: "paused",
        warmupStartedAt: null,
      });
    },
  );

  it("blocks pending setup and missing accounts", () => {
    expect(connected(observation({ setupPending: true }))).toMatchObject({
      healthStatus: "setup_pending",
      setupPending: true,
    });
    expect(connected(null)).toMatchObject({
      healthStatus: "connection_error",
      warmupStatus: "paused",
      providerReportedDailyCap: null,
    });
  });
});
