import { describe, expect, it, vi } from "vitest";

import {
  activateRole,
  loadRoleActivation,
  type ActivateRoleCommand,
  type RoleActivationPort,
} from "../src/role-activation.js";

const actor = Object.freeze({
  actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
});
const roleId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const command: ActivateRoleCommand = Object.freeze({
  ...actor,
  correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  expectedRoleBrainVersionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  expectedRoleLockVersion: BigInt(3),
  idempotencyKey: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  reviewedTimeZone: "America/Toronto",
  roleId,
});

describe("Role activation commands", () => {
  it("reads readiness through the port with the actor and the Role", async () => {
    const loaded = Object.freeze({
      outcome: "loaded" as const,
      snapshot: Object.freeze({
        companyId: "11111111-1111-4111-8111-111111111111",
        readiness: "ready" as const,
        roleBrainVersionId: command.expectedRoleBrainVersionId,
        roleId,
        roleLockVersion: BigInt(3),
        roleStatus: "draft" as const,
        timeZone: null,
      }),
    });
    const port = { loadRoleActivation: vi.fn().mockResolvedValue(loaded) };

    await expect(loadRoleActivation(port, actor, roleId)).resolves.toBe(loaded);
    expect(port.loadRoleActivation).toHaveBeenCalledExactlyOnceWith(
      actor,
      roleId,
    );
  });

  it("hands the whole command to the port and returns its answer unchanged", async () => {
    const activated = Object.freeze({
      activatedAt: new Date("2026-11-16T12:00:00.000Z"),
      outcome: "activated" as const,
      roleId,
      roleLockVersion: BigInt(4),
    });
    const port: Pick<RoleActivationPort, "activateRole"> = {
      activateRole: vi.fn().mockResolvedValue(activated),
    };

    await expect(activateRole(port, command)).resolves.toBe(activated);
    expect(port.activateRole).toHaveBeenCalledExactlyOnceWith(command);
  });

  it("does not hide a refusal or a fault", async () => {
    const refused = Object.freeze({
      activatedAt: null,
      outcome: "role_inactive" as const,
      roleId: null,
      roleLockVersion: null,
    });

    await expect(
      activateRole(
        { activateRole: vi.fn().mockResolvedValue(refused) },
        command,
      ),
    ).resolves.toBe(refused);
    await expect(
      activateRole(
        { activateRole: vi.fn().mockRejectedValue(new Error("down")) },
        command,
      ),
    ).rejects.toThrow("down");
  });
});
