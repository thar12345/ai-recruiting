import { describe, expect, it, vi } from "vitest";

import {
  loadAutonomousSourcingPersonaModes,
  moveAutonomousSourcingToRolePersonas,
  type AutonomousSourcingPersonaModePort,
  type MoveAutonomousSourcingToRolePersonasCommand,
  type MoveAutonomousSourcingToRolePersonasResult,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const command: MoveAutonomousSourcingToRolePersonasCommand = {
  actorAuthUserId: id(1),
  actorMemberId: id(2),
  correlationId: id(900),
  expectedLockVersion: 0n,
  idempotencyKey: id(901),
  roleId: id(100),
};

function portOf(
  result: MoveAutonomousSourcingToRolePersonasResult,
): AutonomousSourcingPersonaModePort & {
  moveAutonomousSourcingToRolePersonas: ReturnType<typeof vi.fn>;
} {
  return {
    loadAutonomousSourcingPersonaModes: vi.fn(async () => ({
      outcome: "loaded" as const,
      modes: new Map([[id(100), "role_personas" as const]]),
    })),
    moveAutonomousSourcingToRolePersonas: vi.fn(async () => result),
  };
}

describe("moveAutonomousSourcingToRolePersonas", () => {
  it("refuses with feature_disabled and never reaches the port while the gate is off", async () => {
    const port = portOf({
      outcome: "moved",
      personaMode: "role_personas",
      lockVersion: 1n,
      wasReplayed: false,
    });
    await expect(
      moveAutonomousSourcingToRolePersonas(port, command, {
        rolePersonasEnabled: false,
      }),
    ).resolves.toEqual({
      outcome: "feature_disabled",
      personaMode: null,
      lockVersion: null,
      wasReplayed: false,
    });
    expect(port.moveAutonomousSourcingToRolePersonas).not.toHaveBeenCalled();
  });

  it("passes the command to the port unchanged and returns its answer while the gate is on", async () => {
    const answer: MoveAutonomousSourcingToRolePersonasResult = {
      outcome: "cycle_active",
      personaMode: "per_company",
      lockVersion: 4n,
      wasReplayed: false,
    };
    const port = portOf(answer);
    await expect(
      moveAutonomousSourcingToRolePersonas(port, command, {
        rolePersonasEnabled: true,
      }),
    ).resolves.toBe(answer);
    expect(port.moveAutonomousSourcingToRolePersonas).toHaveBeenCalledOnce();
    expect(port.moveAutonomousSourcingToRolePersonas).toHaveBeenCalledWith(
      command,
    );
  });
});

describe("loadAutonomousSourcingPersonaModes", () => {
  it("asks the port for the listed Roles as the actor", async () => {
    const port = portOf({
      outcome: "moved",
      personaMode: "role_personas",
      lockVersion: 1n,
      wasReplayed: false,
    });
    const actor = {
      actorAuthUserId: command.actorAuthUserId,
      actorMemberId: command.actorMemberId,
    };
    const answer = await loadAutonomousSourcingPersonaModes(port, actor, [
      id(100),
    ]);
    expect(answer).toEqual({
      outcome: "loaded",
      modes: new Map([[id(100), "role_personas"]]),
    });
    expect(port.loadAutonomousSourcingPersonaModes).toHaveBeenCalledWith(
      actor,
      [id(100)],
    );
  });
});
