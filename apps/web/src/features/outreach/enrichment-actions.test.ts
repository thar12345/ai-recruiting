// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCampaignMembersSnapshot: vi.fn(),
  retryEnrichmentBatch: vi.fn(),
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
import {
  idleEnrichmentRetryActionState,
  type EnrichmentRetryActionState,
} from "./enrichment-action-state";
import { retryEnrichmentBatchAction } from "./enrichment-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000101",
  id: "00000000-0000-4000-8000-000000000102",
};
const request = {
  roleId: membersRoleId,
  batchId: membersBatchId,
  expectedGeneration: 2,
  idempotencyKey: "fixed-at-user-confirmation:2",
};
const receipt = {
  outcome: "retried",
  batchId: membersBatchId,
  generation: 3,
  requestOutboxId: "00000000-0000-4000-8000-000000000103",
  retriedCount: 2,
};

function form(): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(request))
    data.set(key, String(value));
  return data;
}

describe("unmounted enrichment batch Retry action", () => {
  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(mocks);
    mocks.loadCampaignMembersSnapshot.mockResolvedValue({
      outcome: "loaded",
      snapshot: membersSnapshot(),
    });
    mocks.retryEnrichmentBatch.mockResolvedValue(receipt);
  });

  it("passes the server actor, checked Role batch and exact submitted request to one protected command", async () => {
    const input = form();
    input.append("$ACTION_ID_synthetic", "framework metadata");
    const state = await retryEnrichmentBatchAction(
      idleEnrichmentRetryActionState,
      input,
    );
    expect(state).toEqual({
      status: "success",
      request,
      generation: 3,
      requestOutboxId: receipt.requestOutboxId,
      retriedCount: 2,
      replayed: false,
    });
    expect(mocks.loadCampaignMembersSnapshot).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: membersRoleId,
      offset: 0,
      limit: 1,
    });
    expect(mocks.retryEnrichmentBatch).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      batchId: request.batchId,
      expectedGeneration: 2,
      idempotencyKey: request.idempotencyKey,
      correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
    });
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(
      `/roles/${membersRoleId}/outreach`,
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("does not depend on a visible member row or optional enrichment facet for batch ownership", async () => {
    const snapshot = membersSnapshot();
    mocks.loadCampaignMembersSnapshot.mockResolvedValue({
      outcome: "loaded",
      snapshot: {
        ...snapshot,
        base: { ...snapshot.base, rows: [] },
        enrichment: { kind: "unavailable" },
      },
    });
    expect(
      (await retryEnrichmentBatchAction(idleEnrichmentRetryActionState, form()))
        .status,
    ).toBe("success");
    expect(mocks.retryEnrichmentBatch).toHaveBeenCalledOnce();
  });

  it("replays the same key despite a later archived Role, leaving fresh refusal to SQL", async () => {
    const snapshot = membersSnapshot();
    mocks.loadCampaignMembersSnapshot.mockResolvedValue({
      outcome: "loaded",
      snapshot: { ...snapshot, base: { ...snapshot.base, roleArchived: true } },
    });
    mocks.retryEnrichmentBatch.mockResolvedValue({
      ...receipt,
      outcome: "replayed",
    });
    expect(
      await retryEnrichmentBatchAction(idleEnrichmentRetryActionState, form()),
    ).toMatchObject({ status: "success", request, replayed: true });
    mocks.retryEnrichmentBatch.mockResolvedValue({ outcome: "not_found" });
    expect(
      await retryEnrichmentBatchAction(idleEnrichmentRetryActionState, form()),
    ).toEqual({ status: "error", code: "not_found", request });
  });

  it.each([
    "extra",
    "duplicate",
    "missing",
    "file",
    "upper_uuid",
    "generation_fraction",
    "generation_leading_zero",
    "generation_overflow",
    "key_empty",
  ])("refuses %s form before creating a database", async (kind) => {
    const input = form();
    if (kind === "extra") input.set("actorMemberId", actor.id);
    if (kind === "duplicate") input.append("batchId", membersBatchId);
    if (kind === "missing") input.delete("idempotencyKey");
    if (kind === "file") input.set("batchId", new Blob([membersBatchId]));
    if (kind === "upper_uuid")
      input.set("roleId", "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA");
    if (kind === "generation_fraction") input.set("expectedGeneration", "2.5");
    if (kind === "generation_leading_zero")
      input.set("expectedGeneration", "02");
    if (kind === "generation_overflow")
      input.set("expectedGeneration", String(Number.MAX_SAFE_INTEGER));
    if (kind === "key_empty") input.set("idempotencyKey", "");
    expect(
      await retryEnrichmentBatchAction(idleEnrichmentRetryActionState, input),
    ).toEqual({ status: "error", code: "invalid_request", request: null });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each(["actor_forbidden", "role_not_found", "unavailable"])(
    "does not mutate after scoped read %s",
    async (outcome) => {
      mocks.loadCampaignMembersSnapshot.mockResolvedValue({ outcome });
      const state = await retryEnrichmentBatchAction(
        idleEnrichmentRetryActionState,
        form(),
      );
      expect(state).toEqual(
        outcome === "unavailable"
          ? { status: "unconfirmed", request }
          : {
              status: "error",
              code: outcome === "role_not_found" ? "not_found" : outcome,
              request,
            },
      );
      expect(mocks.retryEnrichmentBatch).not.toHaveBeenCalled();
    },
  );

  it.each([
    "foreign_batch",
    "wrong_role",
    "no_campaign",
    "missing_batches",
    "duplicate_batches",
    "malformed_company",
  ])("fails closed for %s", async (kind) => {
    const snapshot = membersSnapshot();
    mocks.loadCampaignMembersSnapshot.mockResolvedValue({
      outcome: "loaded",
      snapshot: {
        ...snapshot,
        base: {
          ...snapshot.base,
          roleId:
            kind === "wrong_role"
              ? "00000000-0000-4000-8000-000000000199"
              : membersRoleId,
          campaignId: kind === "no_campaign" ? null : snapshot.base.campaignId,
          companyId:
            kind === "malformed_company"
              ? "00000000-0000-0000-0000-000000000000"
              : snapshot.base.companyId,
        },
        batches:
          kind === "missing_batches"
            ? { kind: "unavailable" }
            : kind === "foreign_batch"
              ? { kind: "available", value: [] }
              : kind === "duplicate_batches" &&
                  snapshot.batches.kind === "available"
                ? {
                    kind: "available",
                    value: [
                      ...snapshot.batches.value,
                      ...snapshot.batches.value,
                    ],
                  }
                : snapshot.batches,
      },
    });
    expect(
      await retryEnrichmentBatchAction(idleEnrichmentRetryActionState, form()),
    ).toEqual(
      kind === "foreign_batch"
        ? { status: "error", code: "not_found", request }
        : { status: "unconfirmed", request },
    );
    expect(mocks.retryEnrichmentBatch).not.toHaveBeenCalled();
  });

  it.each([
    "actor_forbidden",
    "stale_generation",
    "nothing_to_retry",
    "idempotency_conflict",
  ])(
    "preserves SQL refusal %s and creates no automatic retry",
    async (outcome) => {
      mocks.retryEnrichmentBatch.mockResolvedValue({ outcome });
      expect(
        await retryEnrichmentBatchAction(
          idleEnrichmentRetryActionState,
          form(),
        ),
      ).toEqual({ status: "error", code: outcome, request });
      expect(mocks.retryEnrichmentBatch).toHaveBeenCalledOnce();
      if (outcome === "stale_generation")
        expect(mocks.revalidatePath).toHaveBeenCalledOnce();
    },
  );

  it.each(["retry_after", "batch_in_progress", "recovering"])(
    "returns factual %s timing and preserves the request",
    async (code) => {
      const time = "2026-09-08T10:00:00.000Z";
      mocks.retryEnrichmentBatch.mockResolvedValue(
        code === "retry_after"
          ? { outcome: code, nextEligibleAt: time }
          : { outcome: "unavailable", reasonCode: code },
      );
      expect(
        await retryEnrichmentBatchAction(
          idleEnrichmentRetryActionState,
          form(),
        ),
      ).toEqual({
        status: "waiting",
        code,
        nextEligibleAt: code === "retry_after" ? time : null,
        request,
      });
      expect(mocks.retryEnrichmentBatch).toHaveBeenCalledOnce();
    },
  );

  it("returns one intent for a double-clicked submission of the same request", async () => {
    mocks.retryEnrichmentBatch
      .mockResolvedValueOnce(receipt)
      .mockResolvedValueOnce({ ...receipt, outcome: "replayed" });
    const [first, second] = await Promise.all([
      retryEnrichmentBatchAction(idleEnrichmentRetryActionState, form()),
      retryEnrichmentBatchAction(idleEnrichmentRetryActionState, form()),
    ]);
    expect(first).toMatchObject({
      status: "success",
      request,
      replayed: false,
    });
    expect(second).toMatchObject({
      status: "success",
      request,
      replayed: true,
    });
    expect(second).toMatchObject({
      generation: 3,
      requestOutboxId: receipt.requestOutboxId,
      retriedCount: receipt.retriedCount,
    });
    expect(
      mocks.retryEnrichmentBatch.mock.calls.map(([value]) => ({
        batchId: value.batchId,
        expectedGeneration: value.expectedGeneration,
        idempotencyKey: value.idempotencyKey,
      })),
    ).toEqual([
      {
        batchId: request.batchId,
        expectedGeneration: request.expectedGeneration,
        idempotencyKey: request.idempotencyKey,
      },
      {
        batchId: request.batchId,
        expectedGeneration: request.expectedGeneration,
        idempotencyKey: request.idempotencyKey,
      },
    ]);
  });

  it("waits while ambiguity is unresolved and passes the later explicit Retry through unchanged", async () => {
    mocks.retryEnrichmentBatch
      .mockResolvedValueOnce({
        outcome: "unavailable",
        reasonCode: "recovering",
      })
      .mockResolvedValueOnce(receipt);
    const waiting = await retryEnrichmentBatchAction(
      idleEnrichmentRetryActionState,
      form(),
    );
    expect(waiting).toEqual({
      status: "waiting",
      code: "recovering",
      nextEligibleAt: null,
      request,
    });
    expect(mocks.retryEnrichmentBatch).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(await retryEnrichmentBatchAction(waiting, form())).toMatchObject({
      status: "success",
      request,
      retriedCount: receipt.retriedCount,
      replayed: false,
    });
    expect(mocks.retryEnrichmentBatch).toHaveBeenCalledTimes(2);
    expect(
      mocks.retryEnrichmentBatch.mock.calls.map(
        ([value]) => value.idempotencyKey,
      ),
    ).toEqual([request.idempotencyKey, request.idempotencyKey]);
  });

  it("retains the submitted key after an unknown commit and lets the caller replay it exactly", async () => {
    mocks.retryEnrichmentBatch
      .mockRejectedValueOnce(new Error("private SQL context"))
      .mockResolvedValueOnce({ ...receipt, outcome: "replayed" });
    const unknown = await retryEnrichmentBatchAction(
      idleEnrichmentRetryActionState,
      form(),
    );
    expect(unknown).toEqual({ status: "unconfirmed", request });
    expect(mocks.retryEnrichmentBatch).toHaveBeenCalledTimes(1);
    expect(await retryEnrichmentBatchAction(unknown, form())).toMatchObject({
      status: "success",
      request,
      replayed: true,
    });
    expect(
      mocks.retryEnrichmentBatch.mock.calls.map(
        ([value]) => value.idempotencyKey,
      ),
    ).toEqual([request.idempotencyKey, request.idempotencyKey]);
  });

  it("ignores client-supplied previous state as an authority for request or actor", async () => {
    const previous: EnrichmentRetryActionState = {
      status: "unconfirmed",
      request: {
        ...request,
        batchId: "00000000-0000-4000-8000-000000000199",
        idempotencyKey: "forged-previous-key",
      },
    };
    expect(await retryEnrichmentBatchAction(previous, form())).toMatchObject({
      status: "success",
      request,
    });
    expect(mocks.retryEnrichmentBatch).toHaveBeenCalledWith(
      expect.objectContaining({
        batchId: membersBatchId,
        idempotencyKey: request.idempotencyKey,
      }),
    );
  });

  it("retains confirmed success if closing or revalidation fails", async () => {
    mocks.close.mockRejectedValue(new Error("private close error"));
    mocks.revalidatePath.mockImplementationOnce(() => {
      throw new Error("refresh unavailable");
    });
    expect(
      await retryEnrichmentBatchAction(idleEnrichmentRetryActionState, form()),
    ).toMatchObject({ status: "success", request });
    expect(mocks.retryEnrichmentBatch).toHaveBeenCalledOnce();
  });

  it("keeps a malformed command result unconfirmed rather than inventing failure", async () => {
    mocks.retryEnrichmentBatch.mockResolvedValue({ ...receipt, generation: 4 });
    expect(
      await retryEnrichmentBatchAction(idleEnrichmentRetryActionState, form()),
    ).toEqual({ status: "unconfirmed", request });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("lets the auth guard redirect before input or database work", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("guard redirect"));
    await expect(
      retryEnrichmentBatchAction(idleEnrichmentRetryActionState, form()),
    ).rejects.toThrow("guard redirect");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
