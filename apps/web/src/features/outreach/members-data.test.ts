// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCampaignMembersSnapshot: vi.fn(),
  loadReadyPool: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  enrichmentDetailFixture,
  enrichmentFacetsFixture,
  memberFixture,
  membersRoleId,
  membersSnapshot,
} from "@/test/members-fixture";
import { loadMembersData } from "./members-data";

describe("Members protected snapshot loader", () => {
  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: "auth",
      id: "member",
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(mocks);
    mocks.loadCampaignMembersSnapshot.mockResolvedValue({
      outcome: "loaded",
      snapshot: membersSnapshot(),
    });
    mocks.loadReadyPool.mockResolvedValue({ outcome: "loaded", rows: [] });
  });

  it("uses the coordinator once with server actor, 50-row page and no sibling query", async () => {
    const data = await loadMembersData(membersRoleId, 3);
    expect(data.status).toBe("ready");
    expect(mocks.loadCampaignMembersSnapshot).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: "auth",
      actorMemberId: "member",
      roleId: membersRoleId,
      offset: 100,
      limit: 50,
    });
    // The Enrichment facet reader is createDatabase's own default now, so the
    // loader passes no reader override. The case below proves the facet still
    // arrives, rather than this asserting the option that used to carry it.
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      {
        runtime: "web",
      },
    );
    expect(mocks.loadReadyPool).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["role_not_found", "actor_forbidden", "unavailable"])(
    "does not fall back to fixtures on %s",
    async (outcome) => {
      mocks.loadCampaignMembersSnapshot.mockResolvedValue({ outcome });
      expect(await loadMembersData(membersRoleId, 1)).toEqual({
        status: outcome === "role_not_found" ? "not_found" : "unavailable",
      });
      expect(mocks.loadReadyPool).not.toHaveBeenCalled();
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("isolates the optional Ready pool failure from the empty persisted snapshot", async () => {
    mocks.loadCampaignMembersSnapshot.mockResolvedValue({
      outcome: "loaded",
      snapshot: membersSnapshot([]),
    });
    mocks.loadReadyPool.mockRejectedValue(new Error("private failure"));
    expect(await loadMembersData(membersRoleId, 1)).toMatchObject({
      status: "ready",
      view: { summary: { kind: "empty", readyCount: null }, rows: [] },
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("does not load a Ready selection for an archived Role", async () => {
    const snapshot = membersSnapshot([]);
    mocks.loadCampaignMembersSnapshot.mockResolvedValue({
      outcome: "loaded",
      snapshot: { ...snapshot, base: { ...snapshot.base, roleArchived: true } },
    });
    expect(await loadMembersData(membersRoleId, 1)).toMatchObject({
      status: "ready",
      view: { archived: true },
    });
    expect(mocks.loadReadyPool).not.toHaveBeenCalled();
  });

  it("redacts thrown failures and still releases the web database", async () => {
    mocks.loadCampaignMembersSnapshot.mockRejectedValue(
      new Error("private SQL details"),
    );
    expect(await loadMembersData(membersRoleId, 1)).toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});

describe("Publish's read of the Enrichment facet", () => {
  const actorAuthUserId = "00000000-0000-4000-8000-000000000101";
  const actorMemberId = "00000000-0000-4000-8000-000000000102";
  const membershipId = "10000000-0000-4000-8000-000000000001";

  function snapshotWith(value: unknown) {
    const snapshot = membersSnapshot([memberFixture(1)]);
    return {
      outcome: "loaded",
      snapshot: {
        ...snapshot,
        enrichment: { kind: "available", value },
      },
    };
  }

  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
  });

  it("reads a facet that matches the exact page it asked for", async () => {
    mocks.loadCampaignMembersSnapshot.mockResolvedValue(
      snapshotWith(
        enrichmentFacetsFixture({
          pendingSlowAfterMinutes: 25,
          details: [enrichmentDetailFixture(membershipId)],
        }),
      ),
    );
    const data = await loadMembersData(membersRoleId, 1);
    expect(data).toMatchObject({
      status: "ready",
      view: { enrichmentAvailable: true },
    });
  });

  it("treats a facet it cannot read as unavailable and keeps the rest of the snapshot", async () => {
    mocks.loadCampaignMembersSnapshot.mockResolvedValue(
      snapshotWith({ members: [], summary: { failedCount: 0 } }),
    );
    const data = await loadMembersData(membersRoleId, 1);
    expect(data).toMatchObject({
      status: "ready",
      view: { enrichmentAvailable: false, total: 1 },
    });
  });
});
