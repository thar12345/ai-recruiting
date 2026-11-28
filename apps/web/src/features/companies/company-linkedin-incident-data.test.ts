// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCompany: vi.fn(),
  loadConfig: vi.fn(),
  loadRole: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  loadCompanyLinkedInIncidentsData,
  loadRoleLinkedInIncidentData,
} from "./company-linkedin-incident-data";

const actor = {
  id: "00000000-0000-4000-8000-000000000101",
  authUserId: "00000000-0000-4000-8000-000000000102",
};
const identity = {
  companyId: "00000000-0000-4000-8000-000000000301",
  name: "Warp",
};
const roleId = "00000000-0000-4000-8000-000000000401";
const incident = {
  incidentId: "00000000-0000-4000-8000-000000000501",
  episode: 2,
  senderAccountId: "00000000-0000-4000-8000-000000000601",
  senderFullName: "Jane Hiring",
  openedAt: "2026-11-22T09:00:00.000Z",
  openedBy: "health",
  taskId: "00000000-0000-4000-8000-000000000701",
  taskStatus: "open",
  ownerMemberId: "00000000-0000-4000-8000-000000000102",
  ownerName: "Riley CPL",
  ownerAuthorized: false,
  ownerLockVersion: 3,
  ownerChangedAt: null,
  viewerIsOwner: false,
  affectedRoles: [{ roleId, title: "Staff Engineer", current: true }],
  affectedRolesTruncated: false,
  reconnectRoleId: roleId,
};

describe("LinkedIn incident loaders", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadConfig.mockReturnValue({ databaseUrl: "postgresql://synthetic" });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadCompanyLinkedInSenderIncidents: mocks.loadCompany,
      loadRoleLinkedInSenderIncident: mocks.loadRole,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.loadCompany.mockResolvedValue({
      outcome: "loaded",
      companyId: identity.companyId,
      incidents: [incident],
      incidentsTruncated: false,
      eligibleMembers: [{ id: actor.id, displayName: "Sam" }],
      eligibleMembersTruncated: true,
    });
    mocks.loadRole.mockResolvedValue({
      outcome: "loaded",
      roleId,
      incident: { ...incident, companySlug: "warp" },
      incidentCount: 1,
    });
  });

  it("projects the Company incidents for the authenticated Member", async () => {
    const state = await loadCompanyLinkedInIncidentsData(identity);
    expect(mocks.loadCompany).toHaveBeenCalledExactlyOnceWith(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      { companyId: identity.companyId },
    );
    expect(state).toEqual({
      status: "ready",
      view: {
        companyId: identity.companyId,
        companyName: "Warp",
        viewerMemberId: actor.id,
        incidents: [
          {
            incidentId: incident.incidentId,
            episode: 2,
            senderAccountId: incident.senderAccountId,
            senderFullName: "Jane Hiring",
            openedAt: incident.openedAt,
            ownerMemberId: incident.ownerMemberId,
            ownerName: "Riley CPL",
            ownerAuthorized: false,
            ownerLockVersion: 3,
            viewerIsOwner: false,
            affectedRoles: incident.affectedRoles,
            affectedRolesTruncated: false,
            reconnectRoleId: roleId,
          },
        ],
        incidentsTruncated: false,
        eligibleMembers: [{ id: actor.id, displayName: "Sam" }],
        eligibleMembersTruncated: true,
      },
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["actor_forbidden", "not_found"])(
    "reads a Company %s refusal as unavailable, never as no incidents",
    async (outcome) => {
      mocks.loadCompany.mockResolvedValueOnce({ outcome });
      await expect(loadCompanyLinkedInIncidentsData(identity)).resolves.toEqual(
        { status: "unavailable" },
      );
    },
  );

  it("reads a thrown Company read as unavailable and still closes", async () => {
    mocks.loadCompany.mockRejectedValueOnce(new Error("synthetic"));
    await expect(loadCompanyLinkedInIncidentsData(identity)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("refuses a malformed Company id before opening a database", async () => {
    await expect(
      loadCompanyLinkedInIncidentsData({ ...identity, companyId: "warp" }),
    ).resolves.toEqual({ status: "unavailable" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("preserves the authentication redirect", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(loadCompanyLinkedInIncidentsData(identity)).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("projects the Role's incident link", async () => {
    await expect(loadRoleLinkedInIncidentData(roleId)).resolves.toEqual({
      status: "ready",
      incident: {
        senderAccountId: incident.senderAccountId,
        senderFullName: "Jane Hiring",
        companySlug: "warp",
        incidentCount: 1,
      },
    });
    expect(mocks.loadRole).toHaveBeenCalledExactlyOnceWith(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      { roleId },
    );
  });

  it("reports a Role without an incident as ready with none", async () => {
    mocks.loadRole.mockResolvedValueOnce({
      outcome: "loaded",
      roleId,
      incident: null,
      incidentCount: 0,
    });
    await expect(loadRoleLinkedInIncidentData(roleId)).resolves.toEqual({
      status: "ready",
      incident: null,
    });
  });

  it.each([
    [
      "refusal",
      () => mocks.loadRole.mockResolvedValueOnce({ outcome: "not_found" }),
    ],
    [
      "throw",
      () => mocks.loadRole.mockRejectedValueOnce(new Error("synthetic")),
    ],
  ])("reads a Role %s as unavailable", async (_name, arrange) => {
    arrange();
    await expect(loadRoleLinkedInIncidentData(roleId)).resolves.toEqual({
      status: "unavailable",
    });
  });

  it("refuses a malformed Role id before opening a database", async () => {
    await expect(loadRoleLinkedInIncidentData("role")).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
