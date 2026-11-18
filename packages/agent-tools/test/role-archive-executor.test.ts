import { describe, expect, it, vi } from "vitest";

import type { ArchiveRoleResult } from "@provena/application";

import { roleArchiveExecutor } from "../src/confirmation/role-archive-executor.ts";
import type {
  ProposalExecutorContext,
  ProposalExecutorPorts,
} from "../src/confirmation/index.ts";
import { ids } from "./support.ts";

const proposalId = "00000000-0000-4000-8000-0000000000d1";
const payload = { roleId: ids.roleA };

const archiveRole = vi.fn<ProposalExecutorPorts["archiveRole"]>();
const context: ProposalExecutorContext = {
  actor: { actorAuthUserId: ids.authUserId, actorMemberId: ids.memberId },
  clock: { now: () => new Date("2026-11-16T12:00:00.000Z") },
  correlationId: "00000000-0000-4000-8000-0000000000d3",
  idempotencyKey: proposalId,
  ports: { archiveRole } as unknown as ProposalExecutorPorts,
  proposal: {
    conversationId: "00000000-0000-4000-8000-0000000000d4",
    toolCallId: "00000000-0000-4000-8000-0000000000d5",
    turnId: "00000000-0000-4000-8000-0000000000d6",
  },
};

describe("the roles_propose_archive executor", () => {
  it("declares the tool's name, version and no gate", () => {
    expect(roleArchiveExecutor).toMatchObject({
      gates: [],
      name: "roles_propose_archive",
      version: 1,
    });
  });

  it("archives the Role the card named and reports the mailboxes released", async () => {
    archiveRole.mockReset();
    archiveRole.mockResolvedValue({
      outcome: "archived",
      releasedInboxCount: 3,
    });

    const execution = await roleArchiveExecutor.execute(context, payload);

    expect(archiveRole).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      correlationId: context.correlationId,
      roleId: ids.roleA,
    });
    expect(execution).toEqual({
      outboxEventId: null,
      outcomeCode: "role_archived",
      result: { releasedInboxCount: 3, roleId: ids.roleA },
      status: "executed",
    });
  });

  it("settles an already archived Role executed under its own code, because a takeover after a crash finds exactly that", async () => {
    archiveRole.mockReset();
    archiveRole.mockResolvedValue({ outcome: "already_archived" });

    expect(await roleArchiveExecutor.execute(context, payload)).toEqual({
      outboxEventId: null,
      outcomeCode: "role_already_archived",
      result: { roleId: ids.roleA },
      status: "executed",
    });
  });

  it.each([
    ["outreach_in_flight", "outreach_in_flight"],
    ["intro_send_in_flight", "intro_send_in_flight"],
    ["not_found", "role_not_found"],
    ["invalid_request", "invalid_request"],
    ["actor_forbidden", "actor_forbidden"],
  ] as const)(
    "settles the door's %s as failed with code %s and no result",
    async (outcome, outcomeCode) => {
      archiveRole.mockReset();
      archiveRole.mockResolvedValue({ outcome } satisfies ArchiveRoleResult);

      expect(await roleArchiveExecutor.execute(context, payload)).toEqual({
        outcomeCode,
        result: null,
        status: "failed",
      });
    },
  );

  it("lets a fault reach the confirmation, which holds the proposal", async () => {
    archiveRole.mockReset();
    archiveRole.mockRejectedValue(new Error("connection lost"));

    await expect(roleArchiveExecutor.execute(context, payload)).rejects.toThrow(
      "connection lost",
    );
  });

  it.each([{ ...payload, extra: true }, { roleId: "nope" }, {}, null])(
    "refuses a payload the tool did not write without calling the door",
    async (bad) => {
      archiveRole.mockReset();

      expect(await roleArchiveExecutor.execute(context, bad)).toEqual({
        outcomeCode: "payload_invalid",
        result: null,
        status: "failed",
      });
      expect(archiveRole).not.toHaveBeenCalled();
    },
  );
});
