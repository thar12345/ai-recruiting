// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCampaignMembersSnapshot: vi.fn(),
  dismissPublicationBatchSummary: vi.fn(),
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
  membersBatchId,
  membersRoleId,
  membersSnapshot,
} from "@/test/members-fixture";
import { idleMembersDismissalState } from "./members-action-state";
import { dismissMembersBatchAction } from "./members-actions";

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
