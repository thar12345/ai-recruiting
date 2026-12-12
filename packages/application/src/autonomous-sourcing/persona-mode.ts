import type {
  AutonomousSourcingPersonaMode,
  AutonomousSourcingPersonaModeMoveOutcome,
} from "@provena/domain";

import type { AutonomousSourcingActor } from "../autonomous-sourcing.ts";

/**
 * A Role's autonomous sourcing runs in one of two persona modes and moves from `per_company` to
 * `role_personas` once, never back. The move is a Member command behind a feature gate: while the gate
 * is off it is refused here, before the database is reached. Nothing here carries a person, a persona
 * or a company, only a Role id, a mode and a lock version.
 */

export type MoveAutonomousSourcingToRolePersonasCommand =
  AutonomousSourcingActor &
    Readonly<{
      roleId: string;
      expectedLockVersion: bigint;
      idempotencyKey: string;
      correlationId: string;
    }>;

/** The door's closed outcomes, and `feature_disabled` for the gate. */
export type MoveAutonomousSourcingToRolePersonasOutcome =
  AutonomousSourcingPersonaModeMoveOutcome | "feature_disabled";

export type MoveAutonomousSourcingToRolePersonasResult = Readonly<{
  outcome: MoveAutonomousSourcingToRolePersonasOutcome;
  /** The mode as the database holds it; null when the outcome names no Role state. */
  personaMode: AutonomousSourcingPersonaMode | null;
  lockVersion: bigint | null;
  wasReplayed: boolean;
}>;

export type AutonomousSourcingPersonaModesResult =
  | Readonly<{
      outcome: "loaded";
      /** One entry for each listed Role that exists. */
      modes: ReadonlyMap<string, AutonomousSourcingPersonaMode>;
    }>
  | Readonly<{ outcome: "actor_forbidden" | "invalid_request" }>;

export interface AutonomousSourcingPersonaModePort {
  /**
   * Reads the persona mode of up to 500 Roles. A Role with no settings row is `per_company`. It
   * locks nothing and writes nothing.
   */
  loadAutonomousSourcingPersonaModes: (
    actor: AutonomousSourcingActor,
    roleIds: readonly string[],
  ) => Promise<AutonomousSourcingPersonaModesResult>;
  /**
   * Moves a Role to `role_personas`, and refuses while a cycle or a target list build is open. A Role
   * already there answers `unchanged`, and a repeat of a finished request answers `replayed`. It keeps
   * the Role's switch and pause, and opens no cycle.
   */
  moveAutonomousSourcingToRolePersonas: (
    command: MoveAutonomousSourcingToRolePersonasCommand,
  ) => Promise<MoveAutonomousSourcingToRolePersonasResult>;
}

export async function loadAutonomousSourcingPersonaModes(
  port: Pick<
    AutonomousSourcingPersonaModePort,
    "loadAutonomousSourcingPersonaModes"
  >,
  actor: AutonomousSourcingActor,
  roleIds: readonly string[],
) {
  return port.loadAutonomousSourcingPersonaModes(actor, roleIds);
}

export async function moveAutonomousSourcingToRolePersonas(
  port: Pick<
    AutonomousSourcingPersonaModePort,
    "moveAutonomousSourcingToRolePersonas"
  >,
  command: MoveAutonomousSourcingToRolePersonasCommand,
  options: Readonly<{ rolePersonasEnabled: boolean }>,
): Promise<MoveAutonomousSourcingToRolePersonasResult> {
  if (!options.rolePersonasEnabled) {
    return {
      outcome: "feature_disabled",
      personaMode: null,
      lockVersion: null,
      wasReplayed: false,
    };
  }
  return port.moveAutonomousSourcingToRolePersonas(command);
}
