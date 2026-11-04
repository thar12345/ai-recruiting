// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCampaignMembersSnapshot: vi.fn(),
  dismissPublicationBatchSummary: vi.fn(),
  acknowledgeCampaignBounces: vi.fn(),
  publishCampaignMembers: vi.fn(),
  revalidatePath: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  memberFixture,
  membersBatchId,
  membersBounceToken,
  membersRoleId,
  membersSnapshot,
} from "@/test/members-fixture";
import {
  idleBounceAcknowledgementState,
  idleMembersDismissalState,
} from "./members-action-state";
import {
  acknowledgeBouncesAction,
  dismissMembersBatchAction,
  publishCampaignMembersAction,
} from "./members-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000101",
  id: "00000000-0000-4000-8000-000000000102",
};
function form(): FormData {
  const value = new FormData();
  value.set("roleId", membersRoleId);
  value.set("batchId", membersBatchId);
  return value;
}

describe("per-Member batch dismissal", () => {
  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(mocks);
    mocks.loadCampaignMembersSnapshot.mockResolvedValue({
      outcome: "loaded",
      snapshot: membersSnapshot(),
    });
    mocks.dismissPublicationBatchSummary.mockResolvedValue({
      outcome: "dismissed",
    });
  });

  it.each(["dismissed", "already_dismissed"])(
    "acknowledges %s using the server actor and protected Role scope",
    async (outcome) => {
      mocks.dismissPublicationBatchSummary.mockResolvedValue({ outcome });
      const posted = form();
      posted.set("$ACTION_ID_synthetic", "ignored framework metadata");
      expect(
        await dismissMembersBatchAction(idleMembersDismissalState, posted),
      ).toEqual({ status: "success", batchId: membersBatchId });
      expect(mocks.loadCampaignMembersSnapshot).toHaveBeenCalledWith({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        roleId: membersRoleId,
        offset: 0,
        limit: 1,
      });
      expect(mocks.dismissPublicationBatchSummary).toHaveBeenCalledWith({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        batchId: membersBatchId,
      });
      expect(mocks.revalidatePath).toHaveBeenCalledWith(
        `/roles/${membersRoleId}/outreach`,
      );
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("records another Member's acknowledgement independently", async () => {
    mocks.requireActiveMember.mockResolvedValue({
      ...actor,
      id: "00000000-0000-4000-8000-000000000103",
    });
    await dismissMembersBatchAction(idleMembersDismissalState, form());
    expect(mocks.dismissPublicationBatchSummary).toHaveBeenCalledWith(
      expect.objectContaining({
        actorMemberId: "00000000-0000-4000-8000-000000000103",
      }),
    );
  });

  it.each(["extra", "duplicate", "invalid_uuid", "file"])(
    "refuses a %s boundary before opening a database",
    async (kind) => {
      const value = form();
      if (kind === "extra") value.set("actorMemberId", actor.id);
      if (kind === "duplicate") value.append("batchId", membersBatchId);
      if (kind === "invalid_uuid") value.set("roleId", "other/role");
      if (kind === "file") value.set("batchId", new Blob([membersBatchId]));
      expect(
        await dismissMembersBatchAction(idleMembersDismissalState, value),
      ).toEqual({ status: "error", code: "invalid_request" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.dismissPublicationBatchSummary).not.toHaveBeenCalled();
    },
  );

  it.each(["actor_forbidden", "role_not_found", "unavailable"])(
    "fails closed when the protected Role read returns %s",
    async (outcome) => {
      mocks.loadCampaignMembersSnapshot.mockResolvedValue({ outcome });
      expect(
        await dismissMembersBatchAction(idleMembersDismissalState, form()),
      ).toEqual({
        status: "error",
        code: outcome === "role_not_found" ? "not_found" : outcome,
      });
      expect(mocks.dismissPublicationBatchSummary).not.toHaveBeenCalled();
    },
  );

  it.each(["archived", "other_role_batch", "unreadable_batches"])(
    "makes no acknowledgement for %s",
    async (kind) => {
      const snapshot = membersSnapshot();
      mocks.loadCampaignMembersSnapshot.mockResolvedValue({
        outcome: "loaded",
        snapshot: {
          ...snapshot,
          base: { ...snapshot.base, roleArchived: kind === "archived" },
          batches:
            kind === "unreadable_batches"
              ? { kind: "unavailable" }
              : kind === "other_role_batch"
                ? { kind: "available", value: [] }
                : snapshot.batches,
        },
      });
      const result = await dismissMembersBatchAction(
        idleMembersDismissalState,
        form(),
      );
      expect(result.status).toBe("error");
      expect(mocks.dismissPublicationBatchSummary).not.toHaveBeenCalled();
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    },
  );

  it.each(["actor_forbidden", "not_found"])(
    "preserves a concurrent command refusal: %s",
    async (outcome) => {
      mocks.dismissPublicationBatchSummary.mockResolvedValue({ outcome });
      expect(
        await dismissMembersBatchAction(idleMembersDismissalState, form()),
      ).toEqual({ status: "error", code: outcome });
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    },
  );

  it("does not claim success or refresh on a failed write", async () => {
    mocks.dismissPublicationBatchSummary.mockRejectedValue(
      new Error("private database detail"),
    );
    expect(
      await dismissMembersBatchAction(idleMembersDismissalState, form()),
    ).toEqual({ status: "error", code: "unavailable" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("lets the auth guard refuse before any database work", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("guard redirect"));
    await expect(
      dismissMembersBatchAction(idleMembersDismissalState, form()),
    ).rejects.toThrow("guard redirect");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("public Publish command", () => {
  const candidacyId = "20000000-0000-4000-8000-000000000001";
  const idempotencyKey = "30000000-0000-4000-8000-000000000001";
  const request = {
    roleId: membersRoleId,
    candidacyIds: [candidacyId],
    idempotencyKey,
  };
  const published = {
    outcome: "published",
    batchId: membersBatchId,
    campaignVersionId: "40000000-0000-4000-8000-000000000001",
    publishedCount: 1,
    exclusions: { schemaVersion: 1, excluded: [] },
  };

  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(mocks);
    mocks.publishCampaignMembers.mockResolvedValue(published);
  });

  it("re-establishes the caller and sends the protected command the exact request", async () => {
    await expect(publishCampaignMembersAction(request)).resolves.toEqual(
      published,
    );
    expect(mocks.requireActiveMember).toHaveBeenCalled();
    expect(mocks.publishCampaignMembers).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: membersRoleId,
      candidacyIds: [candidacyId],
      idempotencyKey,
      correlationId: expect.any(String),
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${membersRoleId}`,
      "layout",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("passes the caller's key through unchanged so a repeat replays", async () => {
    mocks.publishCampaignMembers.mockResolvedValue({
      ...published,
      outcome: "replayed",
    });
    await expect(publishCampaignMembersAction(request)).resolves.toMatchObject({
      outcome: "replayed",
    });
    await expect(publishCampaignMembersAction(request)).resolves.toMatchObject({
      outcome: "replayed",
    });
    for (const call of mocks.publishCampaignMembers.mock.calls)
      expect(call[0]).toMatchObject({ idempotencyKey });
  });

  it.each([
    { candidacyIds: [candidacyId] },
    { ...request, roleId: "not-a-uuid" },
    { ...request, candidacyIds: [] },
    { ...request, candidacyIds: [candidacyId, candidacyId] },
    { ...request, extra: true },
    null,
  ])("refuses a malformed request without any command: %j", async (input) => {
    await expect(publishCampaignMembersAction(input)).resolves.toEqual({
      outcome: "invalid_request",
    });
    expect(mocks.publishCampaignMembers).not.toHaveBeenCalled();
  });

  it("reports a proven pre-commit failure as such", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("private connection details");
    });
    await expect(publishCampaignMembersAction(request)).resolves.toEqual({
      outcome: "precommit_unavailable",
    });
    expect(mocks.publishCampaignMembers).not.toHaveBeenCalled();
  });

  it("never claims a lost response proves nothing committed", async () => {
    mocks.publishCampaignMembers.mockRejectedValue(
      new Error("private SQL details"),
    );
    await expect(publishCampaignMembersAction(request)).resolves.toEqual({
      outcome: "outcome_unknown",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([
    "actor_forbidden",
    "campaign_archived",
    "client_review_required",
    "check_unavailable",
    "idempotency_conflict",
  ])("returns the protected command's own refusal %s", async (outcome) => {
    mocks.publishCampaignMembers.mockResolvedValue({ outcome });
    await expect(publishCampaignMembersAction(request)).resolves.toEqual({
      outcome,
    });
    // A refusal changed nothing, so nothing is revalidated.
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("keeps a committed publication when the refresh itself fails", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("refresh failed");
    });
    await expect(publishCampaignMembersAction(request)).resolves.toEqual(
      published,
    );
  });

  it("releases the database and does not swallow a revocation redirect", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mocks.requireActiveMember.mockRejectedValue(redirect);
    await expect(publishCampaignMembersAction(request)).rejects.toBe(redirect);
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("Role-wide bounce acknowledgement", () => {
  const bounced = (index: number) =>
    memberFixture(index, { status: "blocked", blockedReason: "email_bounced" });
  function bounceForm(token = membersBounceToken): FormData {
    const value = new FormData();
    value.set("roleId", membersRoleId);
    value.set("token", token);
    return value;
  }
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(mocks);
    mocks.loadCampaignMembersSnapshot.mockResolvedValue({
      outcome: "loaded",
      snapshot: membersSnapshot([bounced(1), bounced(2)]),
    });
    mocks.acknowledgeCampaignBounces.mockResolvedValue({
      outcome: "acknowledged",
      acknowledgedCount: 2,
    });
  });

  it.each([
    { outcome: "acknowledged", acknowledgedCount: 2 },
    { outcome: "already_acknowledged" },
  ])(
    "acknowledges the rendered bounces as the server actor and refreshes: %j",
    async (result) => {
      mocks.acknowledgeCampaignBounces.mockResolvedValue(result);
      const posted = bounceForm();
      posted.set("$ACTION_ID_synthetic", "ignored framework metadata");
      expect(
        await acknowledgeBouncesAction(idleBounceAcknowledgementState, posted),
      ).toEqual({ status: "success" });
      expect(mocks.loadCampaignMembersSnapshot).toHaveBeenCalledWith({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        roleId: membersRoleId,
        offset: 0,
        limit: 1,
      });
      expect(mocks.acknowledgeCampaignBounces).toHaveBeenCalledWith({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        roleId: membersRoleId,
        token: membersBounceToken,
        correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      });
      expect(mocks.revalidatePath).toHaveBeenCalledWith(
        `/roles/${membersRoleId}/outreach`,
      );
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it.each([
    [
      "a missing token",
      () => {
        const value = new FormData();
        value.set("roleId", membersRoleId);
        return value;
      },
    ],
    ["a malformed token", () => bounceForm("ABC")],
    [
      "an extra field",
      () => {
        const value = bounceForm();
        value.set("batchId", membersBatchId);
        return value;
      },
    ],
    [
      "a repeated field",
      () => {
        const value = bounceForm();
        value.append("token", membersBounceToken);
        return value;
      },
    ],
    [
      "a malformed Role",
      () => {
        const value = bounceForm();
        value.set("roleId", "not-a-role");
        return value;
      },
    ],
  ])("refuses %s before any database work", async (_, build) => {
    expect(
      await acknowledgeBouncesAction(idleBounceAcknowledgementState, build()),
    ).toEqual({ status: "error", code: "invalid_request" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", { outcome: "actor_forbidden" }],
    ["not_found", { outcome: "role_not_found" }],
    ["unavailable", { outcome: "unavailable" }],
  ])(
    "refuses a %s scope read without writing or refreshing",
    async (code, read) => {
      mocks.loadCampaignMembersSnapshot.mockResolvedValue(read);
      expect(
        await acknowledgeBouncesAction(
          idleBounceAcknowledgementState,
          bounceForm(),
        ),
      ).toEqual({ status: "error", code });
      expect(mocks.acknowledgeCampaignBounces).not.toHaveBeenCalled();
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    },
  );

  it("refuses an archived Role", async () => {
    const snapshot = membersSnapshot([bounced(1)]);
    mocks.loadCampaignMembersSnapshot.mockResolvedValue({
      outcome: "loaded",
      snapshot: { ...snapshot, base: { ...snapshot.base, roleArchived: true } },
    });
    expect(
      await acknowledgeBouncesAction(
        idleBounceAcknowledgementState,
        bounceForm(),
      ),
    ).toEqual({ status: "error", code: "archived" });
    expect(mocks.acknowledgeCampaignBounces).not.toHaveBeenCalled();
  });

  it("refreshes instead of hiding a bounce that arrived after the render", async () => {
    expect(
      await acknowledgeBouncesAction(
        idleBounceAcknowledgementState,
        bounceForm("1".repeat(64)),
      ),
    ).toEqual({ status: "error", code: "stale" });
    expect(mocks.acknowledgeCampaignBounces).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${membersRoleId}/outreach`,
    );
  });

  it("refreshes when the protected door finds the token stale", async () => {
    mocks.acknowledgeCampaignBounces.mockResolvedValue({ outcome: "stale" });
    expect(
      await acknowledgeBouncesAction(
        idleBounceAcknowledgementState,
        bounceForm(),
      ),
    ).toEqual({ status: "error", code: "stale" });
    expect(mocks.revalidatePath).toHaveBeenCalledOnce();
  });

  it("does not claim success or refresh on a failed write", async () => {
    mocks.acknowledgeCampaignBounces.mockRejectedValue(new Error("offline"));
    expect(
      await acknowledgeBouncesAction(
        idleBounceAcknowledgementState,
        bounceForm(),
      ),
    ).toEqual({ status: "error", code: "unavailable" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("lets the auth guard refuse before any database work", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("redirect"));
    await expect(
      acknowledgeBouncesAction(idleBounceAcknowledgementState, bounceForm()),
    ).rejects.toThrow("redirect");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
