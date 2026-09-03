// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCompanyBrainState: vi.fn(),
  loadCompanyRoles: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadCompanyBrainState: mocks.loadCompanyBrainState,
  loadCompanyRoles: mocks.loadCompanyRoles,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  loadCompanyBrainPanelData,
  loadCompanyRolesPanelData,
} from "./company-brain-data";

const actor = Object.freeze({
  authUserId: "00000000-0000-4000-8000-000000000201",
  id: "00000000-0000-4000-8000-000000000101",
});
const companyId = "00000000-0000-4000-8000-000000000301";
const roleId = "00000000-0000-4000-8000-000000000401";
const database = Object.freeze({ close: mocks.close });
const asOf = new Date("2026-09-02T12:00:00.000Z");

describe("Company Brain page data", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadCompanyBrainState.mockReset().mockResolvedValue({
      ok: true,
      view: {
        brainId: null,
        companyId,
        content: { state: "absent" },
        lockVersion: null,
        research: {
          attemptCount: 0,
          failureKind: null,
          jobId: null,
          lastAttemptAt: null,
          state: "not_started",
          submittedAt: null,
        },
      },
    });
    mocks.loadCompanyRoles.mockReset().mockResolvedValue({
      ok: true,
      roles: [
        {
          createdAt: new Date("2026-09-01T12:00:00.000Z"),
          roleId,
          status: "draft",
          title: "Stored Role",
        },
      ],
    });
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
  });

  it("loads Brain and Roles through separate active-Member checked reads", async () => {
    const [brain, roles] = await Promise.all([
      loadCompanyBrainPanelData(companyId, asOf),
      loadCompanyRolesPanelData(companyId),
    ]);

    expect(brain).toMatchObject({
      status: "ready",
      view: { companyId, content: { state: "absent" } },
    });
    expect(roles).toEqual({
      roles: [
        {
          createdAt: new Date("2026-09-01T12:00:00.000Z"),
          roleId,
          status: "draft",
          title: "Stored Role",
        },
      ],
      status: "ready",
    });
    expect(mocks.createDatabase).toHaveBeenCalledTimes(2);
    expect(mocks.loadCompanyBrainState).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      asOf,
      companyId,
    });
    expect(mocks.loadCompanyRoles).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      companyId,
    });
    expect(mocks.close).toHaveBeenCalledTimes(2);
  });

  it("contains Brain and Roles failures in their own panels", async () => {
    mocks.loadCompanyBrainState.mockRejectedValueOnce(
      new Error("private Brain detail"),
    );
    await expect(loadCompanyBrainPanelData(companyId, asOf)).resolves.toEqual({
      status: "unavailable",
    });

    await expect(loadCompanyRolesPanelData(companyId)).resolves.toMatchObject({
      status: "ready",
      roles: [{ roleId }],
    });

    mocks.loadCompanyRoles.mockResolvedValueOnce({
      error: { code: "company_forbidden", kind: "forbidden" },
      ok: false,
    });
    await expect(loadCompanyRolesPanelData(companyId)).resolves.toEqual({
      status: "unavailable",
    });
  });

  it("closes each database and degrades close failure locally", async () => {
    mocks.close.mockRejectedValueOnce(new Error("private close detail"));

    await expect(loadCompanyBrainPanelData(companyId, asOf)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalled();
  });
});
