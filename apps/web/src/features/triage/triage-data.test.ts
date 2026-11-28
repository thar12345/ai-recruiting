// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadConfig: vi.fn(),
  reporter: vi.fn(),
  loadTriageBadge: vi.fn(),
  loadTriageCounts: vi.fn(),
  loadTriageInbox: vi.fn(),
  loadTriageThread: vi.fn(),
  loadTriageThreadWithClientState: vi.fn(),
  slackEnabled: vi.fn(),
  requireActiveMember: vi.fn(),
  unstableRethrow: vi.fn(),
  webLogger: { error: vi.fn(), warn: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/navigation", () => ({ unstable_rethrow: mocks.unstableRethrow }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/features/companies/company-slack-channel-data", () => ({
  slackClientApprovalEnabled: mocks.slackEnabled,
}));
vi.mock("@/observability", () => ({ webLogger: mocks.webLogger }));
vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => mocks.reporter,
}));

import { loadTriageBadgeData, loadTriageBadgeSnapshot } from "./badge-data";
import { loadTriageCountsData } from "./counts-data";
import { loadTriageInboxData } from "./inbox-data";
import { loadTriageThreadData } from "./thread-data";

const actor = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
};
const generatedAt = "2026-09-16T10:00:00.000000+00:00";
const zeroCounts = { interested: 0, not_interested: 0, other: 0, unmatched: 0 };
const inboxQuery = {
  companyId: null,
  cursor: null,
  includeClosed: false,
  roleId: null,
  scope: null,
  search: null,
  tab: "interested",
} as const;

function loadedPage(actorHasAssignedRoles: boolean) {
  return {
    actorHasAssignedRoles,
    generatedAt,
    nextCursor: null,
    outcome: "loaded",
    rows: [],
  };
}

describe("Triage region loaders", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue({
      close: mocks.close,
      loadTriageBadge: mocks.loadTriageBadge,
      loadTriageCounts: mocks.loadTriageCounts,
      loadTriageInbox: mocks.loadTriageInbox,
      loadTriageThread: mocks.loadTriageThread,
      loadTriageThreadWithClientState: mocks.loadTriageThreadWithClientState,
    });
    mocks.loadConfig.mockReset().mockReturnValue({
      databaseUrl: "postgresql://test-only",
    });
    mocks.requireActiveMember.mockReset().mockResolvedValue({
      authUserId: actor.actorAuthUserId,
      id: actor.actorMemberId,
    });
    mocks.unstableRethrow.mockReset();
    mocks.reporter.mockReset();
    mocks.webLogger.error.mockReset();
    mocks.webLogger.warn.mockReset();
    mocks.loadTriageBadge.mockReset();
    mocks.loadTriageCounts.mockReset();
    mocks.loadTriageInbox.mockReset();
    mocks.loadTriageThread.mockReset();
    mocks.loadTriageThreadWithClientState.mockReset();
    mocks.slackEnabled.mockReset().mockReturnValue(false);
  });

  it("T18 keeps My roles for a Member who owns a Role", async () => {
    mocks.loadTriageInbox.mockResolvedValue(loadedPage(true));
    const data = await loadTriageInboxData(inboxQuery);
    expect(data).toMatchObject({
      status: "ready",
      view: { scope: "my_roles" },
    });
    expect(mocks.loadTriageInbox).toHaveBeenCalledExactlyOnceWith({
      actor,
      companyId: null,
      cursor: null,
      includeClosed: false,
      limit: 50,
      roleId: null,
      scope: "my_roles",
      search: null,
      tab: "interested",
    });
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      {
        readDiagnostics: mocks.reporter,
        runtime: "web",
      },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("T18 falls back to All roles for a Member who owns none", async () => {
    mocks.loadTriageInbox
      .mockResolvedValueOnce(loadedPage(false))
      .mockResolvedValueOnce(loadedPage(false));
    mocks.loadTriageCounts.mockResolvedValue({
      actorHasAssignedRoles: false,
      counts: zeroCounts,
      generatedAt,
      outcome: "loaded",
    });
    expect(await loadTriageInboxData(inboxQuery)).toMatchObject({
      status: "ready",
      view: { scope: "all_roles" },
    });
    expect(
      mocks.loadTriageInbox.mock.calls.map(([query]) => query.scope),
    ).toEqual(["my_roles", "all_roles"]);
    expect(
      await loadTriageCountsData({
        companyId: null,
        roleId: null,
        scope: null,
        search: null,
      }),
    ).toMatchObject({ status: "ready", view: { scope: "all_roles" } });
    expect(
      mocks.loadTriageCounts.mock.calls.map(([query]) => query.scope),
    ).toEqual(["my_roles", "all_roles"]);
  });

  it("T18 falls back with a cursor and keeps it for the All roles read", async () => {
    const cursor = {
      companyId: null,
      conversationId: "33333333-3333-4333-8333-333333333333",
      groupLastActivityAt: generatedAt,
      lastInboundAt: generatedAt,
      roleId: null,
      unread: false,
    };
    mocks.loadTriageInbox
      .mockResolvedValueOnce(loadedPage(false))
      .mockResolvedValueOnce(loadedPage(false));
    expect(await loadTriageInboxData({ ...inboxQuery, cursor })).toMatchObject({
      status: "ready",
      view: { emptyState: { kind: "none" }, scope: "all_roles" },
    });
    expect(
      mocks.loadTriageInbox.mock.calls.map(([query]) => [
        query.scope,
        query.cursor,
      ]),
    ).toEqual([
      ["my_roles", cursor],
      ["all_roles", cursor],
    ]);
  });

  it("an explicit scope is never overridden", async () => {
    mocks.loadTriageInbox.mockResolvedValue(loadedPage(false));
    expect(
      await loadTriageInboxData({ ...inboxQuery, scope: "my_roles" }),
    ).toMatchObject({ status: "ready", view: { scope: "my_roles" } });
    expect(mocks.loadTriageInbox).toHaveBeenCalledOnce();
  });

  it("maps refused filters to not_found and forbidden to unavailable", async () => {
    mocks.loadTriageInbox.mockResolvedValue({ outcome: "invalid_request" });
    mocks.loadTriageCounts.mockResolvedValue({ outcome: "actor_forbidden" });
    mocks.loadTriageBadge.mockResolvedValue({ outcome: "actor_forbidden" });
    expect(await loadTriageInboxData(inboxQuery)).toEqual({
      status: "not_found",
    });
    expect(
      await loadTriageCountsData({
        companyId: null,
        roleId: null,
        scope: "all_roles",
        search: null,
      }),
    ).toEqual({ correlationId: expect.any(String), status: "unavailable" });
    expect(await loadTriageBadgeData()).toEqual({
      correlationId: expect.any(String),
      status: "unavailable",
    });
    expect(mocks.webLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "counts",
        outcome: "actor_forbidden",
      }),
      "triage_read_refused",
    );
  });

  it.each(["not_found", "invalid_request"])(
    "TS54 a thread read answering %s is not_found",
    async (outcome) => {
      mocks.loadTriageThread.mockResolvedValue({ outcome });
      expect(await loadTriageThreadData("not-a-thread")).toEqual({
        status: "not_found",
      });
      expect(mocks.loadTriageThread).toHaveBeenCalledWith({
        actor,
        conversationId: "not-a-thread",
      });
    },
  );

  it("keeps the protected base thread read available when the optional client projection throws", async () => {
    mocks.slackEnabled.mockReturnValue(true);
    mocks.loadTriageThreadWithClientState.mockRejectedValue(
      new Error("projection unavailable"),
    );
    mocks.loadTriageThread.mockResolvedValue({ outcome: "not_found" });
    expect(await loadTriageThreadData("thread")).toEqual({
      status: "not_found",
    });
    expect(mocks.loadTriageThreadWithClientState).toHaveBeenCalledWith({
      ...actor,
      conversationId: "thread",
    });
    expect(mocks.loadTriageThread).toHaveBeenCalledWith({
      actor,
      conversationId: "thread",
    });
  });

  it("does not retry an explicit client-state authorization refusal through the base read", async () => {
    mocks.slackEnabled.mockReturnValue(true);
    mocks.loadTriageThreadWithClientState.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    expect(await loadTriageThreadData("thread")).toMatchObject({
      status: "unavailable",
    });
    expect(mocks.loadTriageThread).not.toHaveBeenCalled();
  });

  it("maps a loaded badge to its count", async () => {
    mocks.loadTriageBadge.mockResolvedValue({
      count: 4,
      generatedAt,
      linkedinReviewCount: 0,
      outcome: "loaded",
    });
    expect(await loadTriageBadgeData()).toEqual({
      status: "ready",
      view: { count: 4, generatedAt },
    });
  });

  it("counts pending LinkedIn reviews beside the email count", async () => {
    mocks.loadTriageBadge.mockResolvedValue({
      count: 4,
      generatedAt,
      linkedinReviewCount: 2,
      outcome: "loaded",
    });
    expect(await loadTriageBadgeData()).toEqual({
      status: "ready",
      view: { count: 6, generatedAt },
    });
    mocks.loadTriageBadge.mockResolvedValue({
      count: 0,
      generatedAt,
      linkedinReviewCount: 1,
      outcome: "loaded",
    });
    expect((await loadTriageBadgeSnapshot()).count).toBe(1);
  });

  it.each([
    {
      result: {
        count: 4,
        generatedAt,
        linkedinReviewCount: 0,
        outcome: "loaded",
      },
      count: 4,
    },
    {
      result: {
        count: 0,
        generatedAt,
        linkedinReviewCount: 0,
        outcome: "loaded",
      },
      count: null,
    },
    { result: { outcome: "actor_forbidden" }, count: null },
  ])(
    "identifies a fresh badge read even when its count is $count",
    async ({ result, count }) => {
      mocks.loadTriageBadge.mockResolvedValue(result);
      const clock = vi.spyOn(Date, "now");
      try {
        clock.mockReturnValue(1_000);
        expect(await loadTriageBadgeSnapshot()).toEqual({
          count,
          readAt: 1_000,
        });
        clock.mockReturnValue(2_000);
        expect(await loadTriageBadgeSnapshot()).toEqual({
          count,
          readAt: 2_000,
        });
      } finally {
        clock.mockRestore();
      }
    },
  );

  it.each([
    ["badge", () => loadTriageBadgeData(), mocks.loadTriageBadge],
    [
      "counts",
      () =>
        loadTriageCountsData({
          companyId: null,
          roleId: null,
          scope: null,
          search: null,
        }),
      mocks.loadTriageCounts,
    ],
    ["inbox", () => loadTriageInboxData(inboxQuery), mocks.loadTriageInbox],
    ["thread", () => loadTriageThreadData("thread"), mocks.loadTriageThread],
  ] as const)(
    "TS52/TS53/TS55 the %s loader never throws and logs no error detail",
    async (operation, load, read) => {
      read.mockRejectedValue(new Error("secret row content"));
      mocks.close.mockRejectedValue(new Error("close failed"));
      const data = await load();
      expect(data).toEqual({
        correlationId: expect.any(String),
        status: "unavailable",
      });
      expect(mocks.webLogger.error).toHaveBeenCalledExactlyOnceWith(
        {
          category: "unexpected",
          code: undefined,
          correlation_id:
            data.status === "unavailable" ? data.correlationId : null,
          failure_stage: "read",
          operation,
        },
        "triage_read_failed",
      );
      expect(mocks.reporter).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: `triage_${operation}`,
          outcome: "failure",
          stage: "loader",
        }),
      );
      expect(
        JSON.stringify([
          mocks.webLogger.error.mock.calls,
          mocks.reporter.mock.calls,
        ]),
      ).not.toContain("secret");
    },
  );

  it("configuration and Member guard failures are unavailable, not thrown", async () => {
    mocks.loadConfig.mockImplementation(() => {
      throw new Error("missing");
    });
    expect(await loadTriageBadgeData()).toMatchObject({
      status: "unavailable",
    });
    expect(mocks.webLogger.error).toHaveBeenLastCalledWith(
      expect.objectContaining({ failure_stage: "configuration" }),
      "triage_read_failed",
    );
    mocks.requireActiveMember.mockRejectedValue(
      new Error("Authentication is unavailable."),
    );
    expect(await loadTriageBadgeData()).toMatchObject({
      status: "unavailable",
    });
    expect(mocks.webLogger.error).toHaveBeenLastCalledWith(
      expect.objectContaining({ failure_stage: "actor" }),
      "triage_read_failed",
    );
  });

  it("lets the Member guard's redirect through as control flow", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mocks.requireActiveMember.mockRejectedValue(redirect);
    mocks.unstableRethrow.mockImplementation((error: unknown) => {
      if (error === redirect) throw error;
    });
    await expect(loadTriageBadgeData()).rejects.toBe(redirect);
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
