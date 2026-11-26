import { describe, expect, it, vi } from "vitest";

import {
  loadAutonomousSourcingHome,
  setAutonomousSourcing,
  type AutonomousSourcingHome,
  type AutonomousSourcingPort,
  type SetAutonomousSourcingCommand,
} from "../src/autonomous-sourcing.js";

const actor = Object.freeze({
  actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
});

const command: SetAutonomousSourcingCommand = Object.freeze({
  ...actor,
  correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  enabled: true,
  expectedLockVersion: BigInt(0),
  idempotencyKey: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
});

describe("autonomous sourcing commands", () => {
  it("reads the home through the port with the actor and returns it unchanged", async () => {
    const home: AutonomousSourcingHome = Object.freeze({
      policy: Object.freeze({
        companiesPerCycle: 15,
        cycleCapMicroUsd: 75_000_000,
        monthlyRoleCapMicroUsd: 500_000_000,
        policyVersionId: "11111111-1111-4111-8111-111111111111",
        profilesPerCompany: 50,
        versionNumber: 1,
      }),
      roles: Object.freeze([]),
      truncated: false,
    });
    const loaded = Object.freeze({ home, outcome: "loaded" as const });
    const port: Pick<AutonomousSourcingPort, "loadAutonomousSourcingHome"> = {
      loadAutonomousSourcingHome: vi.fn().mockResolvedValue(loaded),
    };

    await expect(loadAutonomousSourcingHome(port, actor)).resolves.toBe(loaded);
    expect(port.loadAutonomousSourcingHome).toHaveBeenCalledExactlyOnceWith(
      actor,
    );
  });

  it("hands the whole command to the port and returns its answer unchanged", async () => {
    const enabled = Object.freeze({
      enabled: true,
      lockVersion: BigInt(1),
      outcome: "enabled" as const,
      wasReplayed: false,
    });
    const port: Pick<AutonomousSourcingPort, "setAutonomousSourcing"> = {
      setAutonomousSourcing: vi.fn().mockResolvedValue(enabled),
    };

    await expect(setAutonomousSourcing(port, command)).resolves.toBe(enabled);
    expect(port.setAutonomousSourcing).toHaveBeenCalledExactlyOnceWith(command);
  });

  it("does not hide a refusal or a fault", async () => {
    const refused = Object.freeze({
      enabled: false,
      lockVersion: BigInt(0),
      outcome: "role_brain_not_approved" as const,
      wasReplayed: false,
    });

    await expect(
      setAutonomousSourcing(
        { setAutonomousSourcing: vi.fn().mockResolvedValue(refused) },
        command,
      ),
    ).resolves.toBe(refused);
    await expect(
      setAutonomousSourcing(
        { setAutonomousSourcing: vi.fn().mockRejectedValue(new Error("down")) },
        command,
      ),
    ).rejects.toThrow("down");
    await expect(
      loadAutonomousSourcingHome(
        {
          loadAutonomousSourcingHome: vi
            .fn()
            .mockRejectedValue(new Error("down")),
        },
        actor,
      ),
    ).rejects.toThrow("down");
  });
});
