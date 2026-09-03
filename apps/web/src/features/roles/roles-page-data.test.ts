// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadRolesDashboard: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  searchActiveRoleCompanies: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadRolesDashboard: mocks.loadRolesDashboard,
  searchActiveRoleCompanies: mocks.searchActiveRoleCompanies,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({
      databaseUrl: "postgresql://test-only",
      internalServiceToken: "test-only-internal-service-token-long-enough",
      workflowsInternalBaseUrl: "https://workflows-staging.provena.example",
    }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadRolesPageData } from "./roles-page-data";

const actor = Object.freeze({
  authUserId: "00000000-0000-4000-8000-000000000201",
  id: "00000000-0000-4000-8000-000000000101",
});
const roleId = "00000000-0000-4000-8000-000000000301";
const companyId = "00000000-0000-4000-8000-000000000401";
const assigneeId = "00000000-0000-4000-8000-000000000501";
const database = Object.freeze({ close: mocks.close });

function loadedResult(activity: "available" | "unavailable" = "available") {
  return Object.freeze({
    asOf: new Date("2026-09-01T16:00:00.000Z"),
    counts: Object.freeze({ active: 2, archived: 4, draft: 1 }),
    filter: "active" as const,
    ok: true as const,
    rows: Object.freeze([
      Object.freeze({
        activity:
          activity === "available"
            ? Object.freeze({
                availability: "available" as const,
                contactedCount: 0,
                inSequenceCount: 0,
              })
            : Object.freeze({ availability: "unavailable" as const }),
        assignee: Object.freeze({
          displayName: "Ada Operator",
          email: "ada@example.invalid",
          memberId: assigneeId,
        }),
        company: Object.freeze({
          companyId,
          name: "Acme",
          slug: "acme",
        }),
        health: Object.freeze({
          approvalSignal: "behind_target" as const,
          approvedThisWeek: 1,
          oldestPendingBusinessDays: 3,
          pendingCount: 2,
          pendingSignal: "overdue" as const,
          totalSubmitted: 8,
          weeklyTarget: 3,
        }),
        roleId,
        status: "paused" as const,
        title: "Account Executive",
      }),
    ]),
  });
}

describe("loadRolesPageData", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadRolesDashboard.mockReset().mockResolvedValue(loadedResult());
    mocks.searchActiveRoleCompanies.mockReset().mockResolvedValue({
      companies: [
        {
          companyId,
          name: "Acme",
          primaryDomain: "acme.example",
          slug: "acme",
        },
      ],
      ok: true,
    });
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
  });

  it("rechecks the actor and returns only the serializable dashboard DTO", async () => {
    const result = await loadRolesPageData("active");

    expect(result).toEqual({
      status: "ready",
      view: {
        companyOptions: [
          {
            companyId,
            name: "Acme",
            primaryDomain: "acme.example",
            slug: "acme",
          },
        ],
        counts: { active: 2, archived: 4, draft: 1 },
        filter: "active",
        rows: [
          {
            activity: {
              availability: "available",
              contactedCount: 0,
              inSequenceCount: 0,
            },
            assigneeLabel: "Ada Operator",
            company: { name: "Acme", slug: "acme" },
            health: {
              approvalSignal: "behind_target",
              approvedThisWeek: 1,
              oldestPendingBusinessDays: 3,
              pendingCount: 2,
              pendingSignal: "overdue",
              totalSubmitted: 8,
              weeklyTarget: 3,
            },
            roleId,
            status: "paused",
            title: "Account Executive",
          },
        ],
      },
    });
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      {
        runtime: "web",
        suppressionActor: {
          authUserId: actor.authUserId,
          memberId: actor.id,
        },
      },
    );
    expect(mocks.loadRolesDashboard).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        asOf: expect.any(Date),
        filter: "active",
      }),
    );
    expect(mocks.searchActiveRoleCompanies).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      limit: 50,
      query: "",
    });
    expect(JSON.stringify(result)).not.toContain(assigneeId);
    expect(JSON.stringify(result)).not.toContain("ada@example.invalid");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("preserves activity dependency failure instead of fabricating zero", async () => {
    mocks.loadRolesDashboard.mockResolvedValue(loadedResult("unavailable"));

    await expect(loadRolesPageData("active")).resolves.toMatchObject({
      status: "ready",
      view: { rows: [{ activity: { availability: "unavailable" } }] },
    });
  });

  it("closes the database before redirecting a forbidden actor", async () => {
    mocks.loadRolesDashboard.mockResolvedValue({
      error: { code: "roles_dashboard_forbidden", kind: "forbidden" },
      ok: false,
    });

    await expect(loadRolesPageData("draft")).rejects.toThrow(
      "redirect:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("closes the database before redirecting a forbidden company search", async () => {
    mocks.searchActiveRoleCompanies.mockResolvedValue({
      error: { code: "roles_dashboard_forbidden", kind: "forbidden" },
      ok: false,
    });

    await expect(loadRolesPageData("active")).rejects.toThrow(
      "redirect:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["create", "query", "close"] as const)(
    "degrades a %s failure to unavailable",
    async (failure) => {
      if (failure === "create") {
        mocks.createDatabase.mockImplementation(() => {
          throw new Error("private create detail");
        });
      } else if (failure === "query") {
        mocks.loadRolesDashboard.mockRejectedValue(
          new Error("private query detail"),
        );
      } else {
        mocks.close.mockRejectedValue(new Error("private close detail"));
      }

      await expect(loadRolesPageData("archived")).resolves.toEqual({
        status: "unavailable",
      });
      expect(mocks.redirect).not.toHaveBeenCalled();
    },
  );
});
