import { describe, expect, it, vi } from "vitest";

import type { ActivateRoleOutcome } from "@provena/application";

import { roleActivationExecutor } from "../src/confirmation/role-activation-executor.ts";
import type {
  ProposalExecutorContext,
  ProposalExecutorPorts,
} from "../src/confirmation/index.ts";
import { ids } from "./support.ts";

const proposalId = "00000000-0000-4000-8000-0000000000c1";
const brainVersionId = "00000000-0000-4000-8000-0000000000c2";
const activatedAt = new Date("2026-11-16T12:00:00.000Z");

const payload = {
  expectedRoleBrainVersionId: brainVersionId,
  expectedRoleLockVersion: "7",
  reviewedTimeZone: "America/Toronto",
  roleId: ids.roleA,
};

const activateRole = vi.fn<ProposalExecutorPorts["activateRole"]>();
const context: ProposalExecutorContext = {
  actor: { actorAuthUserId: ids.authUserId, actorMemberId: ids.memberId },
  clock: { now: () => activatedAt },
  correlationId: "00000000-0000-4000-8000-0000000000c3",
  idempotencyKey: proposalId,
  ports: { activateRole } as unknown as ProposalExecutorPorts,
  proposal: {
    conversationId: "00000000-0000-4000-8000-0000000000c4",
    toolCallId: "00000000-0000-4000-8000-0000000000c5",
    turnId: "00000000-0000-4000-8000-0000000000c6",
  },
};

const answer = (outcome: ActivateRoleOutcome) =>
  ({
    activatedAt:
      outcome === "activated" || outcome === "replayed" ? activatedAt : null,
    outcome,
    roleId:
      outcome === "activated" || outcome === "replayed" ? ids.roleA : null,
    roleLockVersion:
      outcome === "activated" || outcome === "replayed" ? BigInt(8) : null,
  }) as const;

describe("the roles_propose_activation executor", () => {
  it("declares the tool's name, version and no gate", () => {
    expect(roleActivationExecutor).toMatchObject({
      gates: [],
      name: "roles_propose_activation",
      version: 1,
    });
  });

  it("activates with exactly what the card showed, keyed on the proposal", async () => {
    activateRole.mockReset();
    activateRole.mockResolvedValue(answer("activated"));

    const execution = await roleActivationExecutor.execute(context, payload);

    expect(activateRole).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      correlationId: context.correlationId,
      expectedRoleBrainVersionId: brainVersionId,
      expectedRoleLockVersion: BigInt(7),
      idempotencyKey: proposalId,
      reviewedTimeZone: "America/Toronto",
      roleId: ids.roleA,
    });
    expect(execution).toEqual({
      outboxEventId: null,
      outcomeCode: "role_activated",
      result: {
        activatedAt: "2026-11-16T12:00:00.000Z",
        roleId: ids.roleA,
        roleLockVersion: "8",
      },
      status: "executed",
    });
  });

  it("settles a replay executed, so a takeover after a crash reports the activation", async () => {
    activateRole.mockReset();
    activateRole.mockResolvedValue(answer("replayed"));

    expect(
      await roleActivationExecutor.execute(context, payload),
    ).toMatchObject({ outcomeCode: "role_activated", status: "executed" });
  });

  it.each([
    ["conflict", "stale", "role_changed"],
    ["role_inactive", "failed", "role_not_draft"],
    ["role_brain_not_approved", "failed", "role_brain_not_approved"],
    ["company_inactive", "failed", "company_inactive"],
    ["time_zone_missing", "failed", "time_zone_missing"],
    ["actor_forbidden", "failed", "actor_forbidden"],
    ["role_not_found", "failed", "role_not_found"],
    ["invalid_request", "failed", "invalid_request"],
  ] as const)(
    "settles the door's %s as %s with code %s and a result of nothing",
    async (outcome, status, outcomeCode) => {
      activateRole.mockReset();
      activateRole.mockResolvedValue(answer(outcome));

      expect(await roleActivationExecutor.execute(context, payload)).toEqual({
        outcomeCode,
        result: null,
        status,
      });
    },
  );

  it("never claims an activation for a Role the door says is no longer a draft", async () => {
    activateRole.mockReset();
    activateRole.mockResolvedValue(answer("role_inactive"));

    const execution = await roleActivationExecutor.execute(context, payload);

    expect(execution.status).toBe("failed");
    expect(execution).not.toHaveProperty("outboxEventId");
  });

  it("holds the proposal when the door answers a success without its result", async () => {
    activateRole.mockReset();
    activateRole.mockResolvedValue({
      activatedAt: null,
      outcome: "activated",
      roleId: null,
      roleLockVersion: null,
    });

    expect(await roleActivationExecutor.execute(context, payload)).toEqual({
      status: "unavailable",
    });
  });

  it("lets a fault reach the confirmation, which holds the proposal", async () => {
    activateRole.mockReset();
    activateRole.mockRejectedValue(new Error("connection lost"));

    await expect(
      roleActivationExecutor.execute(context, payload),
    ).rejects.toThrow("connection lost");
  });

  it.each([
    { ...payload, extra: true },
    { ...payload, expectedRoleLockVersion: "07" },
    { ...payload, expectedRoleLockVersion: 7 },
    { ...payload, expectedRoleBrainVersionId: "nope" },
    { ...payload, reviewedTimeZone: "" },
    { ...payload, roleId: "nope" },
    { roleId: ids.roleA },
    null,
  ])(
    "refuses a payload the tool did not write without calling the door",
    async (bad) => {
      activateRole.mockReset();

      expect(await roleActivationExecutor.execute(context, bad)).toEqual({
        outcomeCode: "payload_invalid",
        result: null,
        status: "failed",
      });
      expect(activateRole).not.toHaveBeenCalled();
    },
  );
});
