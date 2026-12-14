import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  archiveRole,
  loadRoleIdentity,
  loadRolesDashboard,
  searchActiveRoleCompanies,
  updateRoleHiringManager,
  updateRoleSchedulingUrl,
  type RoleDashboardPort,
} from "../src/role-dashboard.js";

const actor = Object.freeze({
  actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
});
const roleId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const asOf = new Date("2026-09-01T16:00:00.000Z");
const storedRow = Object.freeze({
  assignee: Object.freeze({
    displayName: "Ari CPL",
    email: "ari@example.com",
    memberId: actor.actorMemberId,
  }),
  company: Object.freeze({
    companyId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    name: "Acme",
    slug: "acme",
  }),
  health: Object.freeze({
    approvedThisWeek: 1,
    oldestPendingBusinessDays: 3,
    pendingCount: 2,
    totalSubmitted: 8,
    weeklyTarget: 3,
  }),
  roleId,
  status: "active" as const,
  title: "Account Executive",
});

describe("Role dashboard application", () => {
  let port: RoleDashboardPort;
  let loadRoleActivity: ReturnType<
    typeof vi.fn<RoleDashboardPort["loadRoleActivity"]>
  >;
  let loadRoleDashboardPort: ReturnType<
    typeof vi.fn<RoleDashboardPort["loadRoleDashboard"]>
  >;
  let loadRoleIdentityPort: ReturnType<
    typeof vi.fn<RoleDashboardPort["loadRoleIdentity"]>
  >;
  let searchActiveRoleCompaniesPort: ReturnType<
    typeof vi.fn<RoleDashboardPort["searchActiveRoleCompanies"]>
  >;

  beforeEach(() => {
    loadRoleActivity = vi
      .fn<RoleDashboardPort["loadRoleActivity"]>()
      .mockResolvedValue({
        facts: [{ contactedCount: 5, inSequenceCount: 4, roleId }],
        outcome: "loaded",
      });
    loadRoleDashboardPort = vi
      .fn<RoleDashboardPort["loadRoleDashboard"]>()
      .mockResolvedValue({
        counts: { active: 1, archived: 0, draft: 0 },
        outcome: "loaded",
        rows: [storedRow],
      });
    loadRoleIdentityPort = vi
      .fn<RoleDashboardPort["loadRoleIdentity"]>()
      .mockResolvedValue({
        identity: {
          company: storedRow.company,
          setup: {
            hiringManagerEmail: "hm@acme.example",
            hiringManagerName: "Hiring Manager",
            jobDescription: null,
            schedulingUrl: null,
            slackChannelConfigured: false,
            weeklyApprovalTarget: 3,
          },
          roleId,
          status: "active",
          title: storedRow.title,
        },
        outcome: "loaded",
      });
    searchActiveRoleCompaniesPort = vi
      .fn<RoleDashboardPort["searchActiveRoleCompanies"]>()
      .mockResolvedValue({
        companies: [
          {
            ...storedRow.company,
            logoVersion: null,
            primaryDomain: "acme.example",
          },
        ],
        outcome: "loaded",
      });
    port = {
      loadRoleActivity,
      loadRoleDashboard: loadRoleDashboardPort,
      loadRoleIdentity: loadRoleIdentityPort,
      searchActiveRoleCompanies: searchActiveRoleCompaniesPort,
      archiveRole: vi
        .fn()
        .mockResolvedValue({ outcome: "archived", releasedInboxCount: 2 }),
      updateRoleSchedulingUrl: vi
        .fn()
        .mockResolvedValue({ outcome: "updated" }),
      updateRoleHiringManager: vi
        .fn()
        .mockResolvedValue({ outcome: "updated" }),
    };
  });

  it("normalizes a hiring manager pair before its protected update and refuses an invalid email", async () => {
    const update = vi.mocked(port.updateRoleHiringManager);
    const command = {
      ...actor,
      roleId,
      expectedHiringManagerName: null,
      expectedHiringManagerEmail: null,
      hiringManagerName: "  Sam\n Lee ",
      hiringManagerEmail: " Sam.Lee@Acme.Example ",
      correlationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    };
    await expect(updateRoleHiringManager(port, command)).resolves.toEqual({
      outcome: "updated",
    });
    expect(update).toHaveBeenCalledWith({
      ...command,
      hiringManagerName: "Sam Lee",
      hiringManagerEmail: "sam.lee@acme.example",
    });
    await expect(
      updateRoleHiringManager(port, {
        ...command,
        hiringManagerName: "",
        hiringManagerEmail: " ",
      }),
    ).resolves.toEqual({ outcome: "updated" });
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        hiringManagerName: null,
        hiringManagerEmail: null,
      }),
    );
    await expect(
      updateRoleHiringManager(port, {
        ...command,
        hiringManagerEmail: "sam@@acme.example",
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(update).toHaveBeenCalledTimes(2);
  });

  it("normalizes a scheduling link before its protected update and refuses an invalid host", async () => {
    const update = vi.mocked(port.updateRoleSchedulingUrl);
    await expect(
      updateRoleSchedulingUrl(port, {
        ...actor,
        roleId,
        expectedSchedulingUrl: null,
        schedulingUrl: " https://cal.com/ari/interview ",
        correlationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      }),
    ).resolves.toEqual({ outcome: "updated" });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        schedulingUrl: "https://cal.com/ari/interview",
      }),
    );
    await expect(
      updateRoleSchedulingUrl(port, {
        ...actor,
        roleId,
        expectedSchedulingUrl: null,
        schedulingUrl: "https://evil.example/interview",
        correlationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("archives a Role only through the protected command and returns its outcome unchanged", async () => {
    const archive = vi.mocked(port.archiveRole);
    const command = {
      ...actor,
      roleId,
      correlationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    };
    await expect(archiveRole(port, command)).resolves.toEqual({
      outcome: "archived",
      releasedInboxCount: 2,
    });
    expect(archive).toHaveBeenCalledExactlyOnceWith(command);
    archive.mockResolvedValueOnce({ outcome: "outreach_in_flight" });
    await expect(archiveRole(port, command)).resolves.toEqual({
      outcome: "outreach_in_flight",
    });
  });

  it("combines stored health with available activity and operator signals", async () => {
    await expect(
      loadRolesDashboard(port, { ...actor, asOf, filter: "active" }),
    ).resolves.toEqual({
      asOf,
      counts: { active: 1, archived: 0, draft: 0 },
      filter: "active",
      ok: true,
      rows: [
        {
          activity: {
            availability: "available",
            contactedCount: 5,
            inSequenceCount: 4,
          },
          assignee: storedRow.assignee,
          company: storedRow.company,
          health: {
            ...storedRow.health,
            approvalSignal: "behind_target",
            pendingSignal: "overdue",
          },
          roleId,
          status: "active",
          title: storedRow.title,
        },
      ],
    });
    expect(loadRoleActivity).toHaveBeenCalledWith({
      ...actor,
      asOf,
      roleIds: [roleId],
    });
  });

  it.each(["unavailable", "rejected"] as const)(
    "preserves the dashboard and marks activity unavailable when the activity read is %s",
    async (mode) => {
      if (mode === "rejected") {
        loadRoleActivity.mockRejectedValue(new Error("private driver detail"));
      } else {
        loadRoleActivity.mockResolvedValue({ outcome: "unavailable" });
      }

      const result = await loadRolesDashboard(port, {
        ...actor,
        asOf,
        filter: "active",
      });

      expect(result).toMatchObject({
        ok: true,
        rows: [{ activity: { availability: "unavailable" } }],
      });
    },
  );

  it("fails the whole read closed if the actor is revoked between base and activity reads", async () => {
    loadRoleActivity.mockResolvedValue({ outcome: "actor_forbidden" });

    await expect(
      loadRolesDashboard(port, { ...actor, asOf, filter: "active" }),
    ).resolves.toEqual({
      error: { code: "roles_dashboard_forbidden", kind: "forbidden" },
      ok: false,
    });
  });

  it("does not call the activity seam for an empty dashboard", async () => {
    loadRoleDashboardPort.mockResolvedValue({
      counts: { active: 0, archived: 1, draft: 0 },
      outcome: "loaded",
      rows: [],
    });

    await loadRolesDashboard(port, { ...actor, asOf, filter: "active" });

    expect(loadRoleActivity).not.toHaveBeenCalled();
  });

  it("rejects an invalid as-of timestamp before reaching the port", async () => {
    await expect(
      loadRolesDashboard(port, {
        ...actor,
        asOf: new Date(Number.NaN),
        filter: "active",
      }),
    ).resolves.toEqual({
      error: { code: "roles_dashboard_invalid_query", kind: "validation" },
      ok: false,
    });
    expect(loadRoleDashboardPort).not.toHaveBeenCalled();
  });

  it("treats an invalid actor identity as forbidden before reaching a port", async () => {
    await expect(
      loadRolesDashboard(port, {
        ...actor,
        actorMemberId: "not-a-member",
        asOf,
        filter: "active",
      }),
    ).resolves.toEqual({
      error: { code: "roles_dashboard_forbidden", kind: "forbidden" },
      ok: false,
    });
    expect(loadRoleDashboardPort).not.toHaveBeenCalled();
  });

  it("loads a stored Role identity and maps missing or malformed ids to not-found", async () => {
    await expect(loadRoleIdentity(port, { ...actor, roleId })).resolves.toEqual(
      {
        identity: {
          company: storedRow.company,
          setup: {
            hiringManagerEmail: "hm@acme.example",
            hiringManagerName: "Hiring Manager",
            jobDescription: null,
            schedulingUrl: null,
            slackChannelConfigured: false,
            weeklyApprovalTarget: 3,
          },
          roleId,
          status: "active",
          title: storedRow.title,
        },
        ok: true,
      },
    );

    await expect(
      loadRoleIdentity(port, { ...actor, roleId: "not-a-uuid" }),
    ).resolves.toEqual({
      error: { code: "role_not_found", kind: "not_found" },
      ok: false,
    });
    expect(loadRoleIdentityPort).toHaveBeenCalledTimes(1);
  });

  it("normalizes Company search text and rejects unsafe bounds", async () => {
    await searchActiveRoleCompanies(port, {
      ...actor,
      limit: 20,
      query: "  Acme  ",
    });
    expect(searchActiveRoleCompaniesPort).toHaveBeenCalledWith({
      ...actor,
      limit: 20,
      query: "Acme",
    });

    await expect(
      searchActiveRoleCompanies(port, { ...actor, limit: 51, query: "" }),
    ).resolves.toMatchObject({
      error: { code: "role_company_search_invalid_query" },
      ok: false,
    });
  });
});
