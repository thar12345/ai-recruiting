import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleContactCountsPort } from "@provena/application";

import {
  createRoleDashboardRepository,
  type RoleDashboardQueryExecutor,
} from "../src/role-dashboard-repository.js";

const actor = Object.freeze({
  actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
});
const roleId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const asOf = new Date("2026-09-01T16:00:00.000Z");
const safeDatabaseError = "The runtime database is unavailable.";

const dashboardRow = Object.freeze({
  activeCount: 1n,
  approvedThisWeek: 1n,
  archivedCount: 2n,
  assigneeDisplayName: "Ari CPL",
  assigneeEmail: "ari@example.com",
  assigneeMemberId: actor.actorMemberId,
  companyId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  companyName: "Acme",
  companySlug: "acme",
  draftCount: 3n,
  oldestPendingBusinessDays: 3,
  outcome: "loaded",
  pendingCount: 2n,
  roleId,
  roleStatus: "active",
  roleTitle: "Account Executive",
  totalSubmitted: 8n,
  weeklyTarget: 3,
});

const identityWithoutIntake = Object.freeze({
  companyId: dashboardRow.companyId,
  companyName: "Acme",
  companySlug: "acme",
  hiringManagerEmail: null,
  hiringManagerName: null,
  jobDescriptionSourceKind: null,
  jobDescriptionSourceUrl: null,
  jobDescriptionVersionId: null,
  outcome: "loaded",
  roleId,
  roleStatus: "draft",
  roleTitle: "Account Executive",
  schedulingUrl: null,
  slackChannelConfigured: false,
  weeklyApprovalTarget: 5,
});

describe("Role dashboard database repository", () => {
  let execute: ReturnType<typeof vi.fn<RoleDashboardQueryExecutor>>;

  beforeEach(() => {
    execute = vi.fn<RoleDashboardQueryExecutor>();
  });

  function repository(roleContactCounts?: RoleContactCountsPort) {
    return createRoleDashboardRepository(
      execute,
      () => new Error(safeDatabaseError),
      roleContactCounts,
    );
  }

  it("updates a scheduling link only through the protected command and validates its outcome", async () => {
    execute.mockResolvedValue([{ outcome: "conflict" }]);
    await expect(
      repository().updateRoleSchedulingUrl({
        ...actor,
        roleId,
        expectedSchedulingUrl: null,
        schedulingUrl: "https://cal.com/ari/interview",
        correlationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      }),
    ).resolves.toEqual({ outcome: "conflict" });
    const [query, ...values] = execute.mock.calls[0] ?? [];
    expect(query?.join("?")).toContain("private.update_role_scheduling_url(");
    expect(values).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
      roleId,
      null,
      "https://cal.com/ari/interview",
      "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    ]);
  });

  it("updates a hiring manager only through the protected command and validates its outcome", async () => {
    execute.mockResolvedValue([{ outcome: "updated" }]);
    await expect(
      repository().updateRoleHiringManager({
        ...actor,
        roleId,
        expectedHiringManagerName: null,
        expectedHiringManagerEmail: null,
        hiringManagerName: "Sam Lee",
        hiringManagerEmail: "sam@acme.example",
        correlationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      }),
    ).resolves.toEqual({ outcome: "updated" });
    const [query, ...values] = execute.mock.calls[0] ?? [];
    expect(query?.join("?")).toContain("private.update_role_hiring_manager(");
    expect(values).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
      roleId,
      null,
      null,
      "Sam Lee",
      "sam@acme.example",
      "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    ]);

    execute.mockResolvedValue([{ outcome: "overwritten" }]);
    await expect(
      repository().updateRoleHiringManager({
        ...actor,
        roleId,
        expectedHiringManagerName: "Sam Lee",
        expectedHiringManagerEmail: null,
        hiringManagerName: null,
        hiringManagerEmail: null,
        correlationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("archives a Role through only the protected command and reports its release count", async () => {
    execute.mockResolvedValue([
      { outcome: "archived", released_inbox_count: 2 },
    ]);
    await expect(
      repository().archiveRole({
        ...actor,
        roleId,
        correlationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      }),
    ).resolves.toEqual({ outcome: "archived", releasedInboxCount: 2 });
    const [query, ...values] = execute.mock.calls[0] ?? [];
    expect(query?.join("?")).toContain("private.archive_role(");
    expect(values).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
      roleId,
      "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    ]);
  });

  it.each([
    "already_archived",
    "outreach_in_flight",
    "intro_send_in_flight",
    "not_found",
    "invalid_request",
    "actor_forbidden",
  ])("returns the %s refusal without a release count", async (outcome) => {
    execute.mockResolvedValue([{ outcome, released_inbox_count: 0 }]);
    await expect(
      repository().archiveRole({
        ...actor,
        roleId,
        correlationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      }),
    ).resolves.toEqual({ outcome });
  });

  it.each([
    [[]],
    [[{ outcome: "archived" }]],
    [[{ outcome: "archived", released_inbox_count: "2" }]],
    [[{ outcome: "archived", released_inbox_count: -1 }]],
    [[{ outcome: "outreach_in_flight", released_inbox_count: 1 }]],
    [[{ outcome: "unknown", released_inbox_count: 0 }]],
    [
      [
        { outcome: "archived", released_inbox_count: 1 },
        { outcome: "archived", released_inbox_count: 1 },
      ],
    ],
    [[{ outcome: "archived", released_inbox_count: 1, extra: true }]],
  ])("refuses a malformed archive result %#", async (rows) => {
    execute.mockResolvedValue(rows);
    await expect(
      repository().archiveRole({
        ...actor,
        roleId,
        correlationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses a malformed archive command before any query", async () => {
    await expect(
      repository().archiveRole({
        ...actor,
        roleId: "not-a-uuid",
        correlationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("loads and strictly maps dashboard rows through only the protected read", async () => {
    execute.mockResolvedValue([dashboardRow]);

    await expect(
      repository().loadRoleDashboard({ ...actor, asOf, filter: "active" }),
    ).resolves.toEqual({
      counts: { active: 1, archived: 2, draft: 3 },
      outcome: "loaded",
      rows: [
        {
          assignee: {
            displayName: "Ari CPL",
            email: "ari@example.com",
            memberId: actor.actorMemberId,
          },
          company: {
            companyId: dashboardRow.companyId,
            name: "Acme",
            slug: "acme",
          },
          health: {
            approvedThisWeek: 1,
            oldestPendingBusinessDays: 3,
            pendingCount: 2,
            totalSubmitted: 8,
            weeklyTarget: 3,
          },
          roleId,
          status: "active",
          title: "Account Executive",
        },
      ],
    });
    const [query, ...values] = execute.mock.calls[0] ?? [];
    expect(query?.join("?")).toContain("private.load_roles_dashboard(");
    expect(query?.join("?")).not.toContain("app.roles");
    expect(values).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
      "active",
      asOf,
    ]);
  });

  it("distinguishes an empty loaded tab from a forbidden actor", async () => {
    execute.mockResolvedValueOnce([
      {
        ...dashboardRow,
        approvedThisWeek: null,
        assigneeDisplayName: null,
        assigneeEmail: null,
        assigneeMemberId: null,
        companyId: null,
        companyName: null,
        companySlug: null,
        oldestPendingBusinessDays: null,
        pendingCount: null,
        roleId: null,
        roleStatus: null,
        roleTitle: null,
        totalSubmitted: null,
        weeklyTarget: null,
      },
    ]);
    await expect(
      repository().loadRoleDashboard({ ...actor, asOf, filter: "active" }),
    ).resolves.toMatchObject({ outcome: "loaded", rows: [] });

    execute.mockResolvedValueOnce([
      Object.fromEntries(
        Object.keys(dashboardRow).map((key) => [
          key,
          key === "outcome" ? "actor_forbidden" : null,
        ]),
      ),
    ]);
    await expect(
      repository().loadRoleDashboard({ ...actor, asOf, filter: "active" }),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
  });

  it.each([
    { ...dashboardRow, oldestPendingBusinessDays: null },
    { ...dashboardRow, roleStatus: "draft" },
    { ...dashboardRow, unknown: "field" },
    { ...dashboardRow, activeCount: BigInt(Number.MAX_SAFE_INTEGER) + 1n },
    { ...dashboardRow, assigneeEmail: null },
  ])("fails closed on malformed dashboard output", async (row) => {
    execute.mockResolvedValue([row]);

    await expect(
      repository().loadRoleDashboard({ ...actor, asOf, filter: "active" }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("loads activity through only the reviewed M13 counts port", async () => {
    const secondRoleId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const loadRoleContactCounts = vi
      .fn<RoleContactCountsPort["loadRoleContactCounts"]>()
      .mockResolvedValueOnce({
        contactedCount: 4,
        inSequenceCount: 2,
        roleId,
      })
      .mockResolvedValueOnce({
        contactedCount: 7,
        inSequenceCount: 3,
        roleId: secondRoleId,
      });

    await expect(
      repository({ loadRoleContactCounts }).loadRoleActivity({
        ...actor,
        asOf,
        roleIds: [roleId.toUpperCase(), secondRoleId],
      }),
    ).resolves.toEqual({
      facts: [
        { contactedCount: 4, inSequenceCount: 2, roleId },
        { contactedCount: 7, inSequenceCount: 3, roleId: secondRoleId },
      ],
      outcome: "loaded",
    });
    expect(loadRoleContactCounts.mock.calls).toEqual([
      [{ ...actor, roleId }],
      [{ ...actor, roleId: secondRoleId }],
    ]);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each(["missing adapter", "refused count", "thrown count"])(
    "fails activity closed on %s without affecting the dashboard read",
    async (failure) => {
      const loadRoleContactCounts =
        vi.fn<RoleContactCountsPort["loadRoleContactCounts"]>();
      if (failure === "refused count")
        loadRoleContactCounts.mockResolvedValue(null);
      if (failure === "thrown count")
        loadRoleContactCounts.mockRejectedValue(
          new Error("database unavailable"),
        );

      const expected =
        failure === "missing adapter"
          ? { outcome: "unavailable" }
          : { facts: [], outcome: "loaded" };
      await expect(
        repository(
          failure === "missing adapter" ? undefined : { loadRoleContactCounts },
        ).loadRoleActivity({ ...actor, asOf, roleIds: [roleId] }),
      ).resolves.toEqual(expected);
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it("isolates one refused Role count from its loaded sibling", async () => {
    const secondRoleId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const loadRoleContactCounts = vi
      .fn<RoleContactCountsPort["loadRoleContactCounts"]>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        contactedCount: 7,
        inSequenceCount: 3,
        roleId: secondRoleId,
      });

    await expect(
      repository({ loadRoleContactCounts }).loadRoleActivity({
        ...actor,
        asOf,
        roleIds: [roleId, secondRoleId],
      }),
    ).resolves.toEqual({
      facts: [{ contactedCount: 7, inSequenceCount: 3, roleId: secondRoleId }],
      outcome: "loaded",
    });
  });

  it("refuses malformed or duplicate activity scope before calling M13", async () => {
    const loadRoleContactCounts =
      vi.fn<RoleContactCountsPort["loadRoleContactCounts"]>();
    const port = repository({ loadRoleContactCounts });

    await expect(
      port.loadRoleActivity({ ...actor, asOf, roleIds: [roleId, roleId] }),
    ).resolves.toEqual({ outcome: "unavailable" });
    await expect(
      port.loadRoleActivity({ ...actor, asOf, roleIds: ["not-a-uuid"] }),
    ).resolves.toEqual({ outcome: "unavailable" });
    await expect(
      port.loadRoleActivity({
        ...actor,
        asOf,
        roleIds: Array.from(
          { length: 101 },
          (_, index) =>
            `00000000-0000-4000-8000-${index.toString().padStart(12, "0")}`,
        ),
      }),
    ).resolves.toEqual({ outcome: "unavailable" });
    expect(loadRoleContactCounts).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it("maps Role identity and active Company search without raw-table access", async () => {
    execute.mockResolvedValueOnce([
      {
        companyId: dashboardRow.companyId,
        companyName: "Acme",
        companySlug: "acme",
        hiringManagerEmail: "hm@acme.example",
        hiringManagerName: "Hiring Manager",
        jobDescriptionSourceKind: "url",
        jobDescriptionSourceUrl: "https://acme.example/jobs/ae",
        jobDescriptionVersionId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
        outcome: "loaded",
        roleId,
        roleStatus: "paused",
        roleTitle: "Account Executive",
        schedulingUrl: "https://cal.example/hm",
        slackChannelConfigured: false,
        weeklyApprovalTarget: 3,
      },
    ]);
    await expect(
      repository().loadRoleIdentity({ ...actor, roleId }),
    ).resolves.toMatchObject({
      identity: { roleId, status: "paused", title: "Account Executive" },
      outcome: "loaded",
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_role_identity(",
    );

    execute.mockResolvedValueOnce([
      {
        companyId: dashboardRow.companyId,
        companyName: "Acme",
        companySlug: "acme",
        logoVersion: "3",
        outcome: "loaded",
        primaryDomain: "acme.example",
      },
    ]);
    await expect(
      repository().searchActiveRoleCompanies({
        ...actor,
        limit: 20,
        query: " Acme ",
      }),
    ).resolves.toEqual({
      companies: [
        {
          companyId: dashboardRow.companyId,
          logoVersion: "3",
          name: "Acme",
          primaryDomain: "acme.example",
          slug: "acme",
        },
      ],
      outcome: "loaded",
    });
    const companySearchSql = execute.mock.calls[1]?.[0].join("?");
    expect(companySearchSql).toContain("private.search_active_role_companies(");
    expect(companySearchSql).toContain("?::pg_catalog.int4");
    expect(companySearchSql).not.toContain("pg_catalog.integer");
    expect(execute.mock.calls[1]?.slice(1)).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
      "Acme",
      20,
    ]);
  });

  it.each([
    { hiringManagerName: null, hiringManagerEmail: null },
    { hiringManagerName: "Sam Lee", hiringManagerEmail: null },
    { hiringManagerName: null, hiringManagerEmail: "sam@acme.example" },
  ])(
    "keeps Roles with missing or partial hiring-manager details readable",
    async (hiringManager) => {
      execute.mockResolvedValue([
        { ...identityWithoutIntake, ...hiringManager },
      ]);

      await expect(
        repository().loadRoleIdentity({ ...actor, roleId }),
      ).resolves.toMatchObject({
        outcome: "loaded",
        identity: {
          roleId,
          setup: {
            ...hiringManager,
            jobDescription: null,
            schedulingUrl: null,
            slackChannelConfigured: false,
            weeklyApprovalTarget: 5,
          },
        },
      });
    },
  );

  it.each([
    { hiringManagerName: "" },
    { hiringManagerName: 42 },
    { hiringManagerEmail: "" },
    { hiringManagerEmail: false },
  ])(
    "still refuses malformed non-null hiring-manager details",
    async (hiringManager) => {
      execute.mockResolvedValue([
        { ...identityWithoutIntake, ...hiringManager },
      ]);

      await expect(
        repository().loadRoleIdentity({ ...actor, roleId }),
      ).rejects.toThrow(safeDatabaseError);
    },
  );

  it.each(["pasted_text", "uploaded_file"] as const)(
    "preserves a succeeded %s JD without inventing a URL",
    async (sourceKind) => {
      const versionId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
      execute.mockResolvedValue([
        {
          ...identityWithoutIntake,
          jobDescriptionVersionId: versionId,
          jobDescriptionSourceKind: sourceKind,
        },
      ]);

      await expect(
        repository().loadRoleIdentity({ ...actor, roleId }),
      ).resolves.toMatchObject({
        outcome: "loaded",
        identity: {
          setup: { jobDescription: { sourceKind, sourceUrl: null, versionId } },
        },
      });
    },
  );

  it("fails closed when Role identity does not match the requested Role", async () => {
    execute.mockResolvedValue([
      {
        companyId: dashboardRow.companyId,
        companyName: "Acme",
        companySlug: "acme",
        hiringManagerEmail: "hm@acme.example",
        hiringManagerName: "Hiring Manager",
        jobDescriptionSourceKind: "url",
        jobDescriptionSourceUrl: "https://acme.example/jobs/ae",
        jobDescriptionVersionId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
        outcome: "loaded",
        roleId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        roleStatus: "active",
        roleTitle: "Wrong Role",
        schedulingUrl: "https://cal.example/hm",
        slackChannelConfigured: false,
        weeklyApprovalTarget: 3,
      },
    ]);

    await expect(
      repository().loadRoleIdentity({ ...actor, roleId }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it.each([["-1"], ["01"], [3]])(
    "fails closed on a malformed Company logo version %j",
    async (logoVersion) => {
      execute.mockResolvedValue([
        {
          companyId: dashboardRow.companyId,
          companyName: "Acme",
          companySlug: "acme",
          logoVersion,
          outcome: "loaded",
          primaryDomain: null,
        },
      ]);

      await expect(
        repository().searchActiveRoleCompanies({
          ...actor,
          limit: 1,
          query: "",
        }),
      ).rejects.toThrow(safeDatabaseError);
    },
  );

  it("fails closed when Company search exceeds the requested limit", async () => {
    execute.mockResolvedValue([
      {
        companyId: dashboardRow.companyId,
        companyName: "Acme",
        companySlug: "acme",
        logoVersion: "3",
        outcome: "loaded",
        primaryDomain: "acme.example",
      },
      {
        companyId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        companyName: "Beta",
        companySlug: "beta",
        logoVersion: null,
        outcome: "loaded",
        primaryDomain: "beta.example",
      },
    ]);

    await expect(
      repository().searchActiveRoleCompanies({
        ...actor,
        limit: 1,
        query: "",
      }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("sanitizes driver failures without exposing their detail", async () => {
    execute.mockRejectedValue(new Error("driver leaked operator@example.com"));

    await expect(
      repository().loadRoleDashboard({ ...actor, asOf, filter: "active" }),
    ).rejects.toThrow(safeDatabaseError);
  });
});
