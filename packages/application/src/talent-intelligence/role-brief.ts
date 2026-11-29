/**
 * The talent role brief as the application sees it: one port that reads a Role's inputs (the approved
 * Role Brain, the Role, its Company and the client's stage), and a command that turns them into a
 * ready brief or a not-ready answer that names what is missing. A Member can correct a Role's
 * function, and the correction wins over the title rule. Nothing else in talent intelligence reads a
 * Brain table: a second source of briefs implements `TalentRoleBriefSource` and nothing else changes.
 */

import {
  classifyTalentRoleFunction,
  decideTalentRoleBrief,
  talentRoleBriefFingerprint,
  type TalentFunctionKey,
  type TalentRoleBrief,
  type TalentRoleBriefInputs,
  type TalentRoleBriefMissingPart,
} from "@provena/domain";

import type { TalentIntelligenceActor } from "./spend.ts";

/** The seam a second source of briefs implements. Read-only. */
export interface TalentRoleBriefSource {
  readTalentRoleBriefInputs: (
    roleId: string,
  ) => Promise<
    | Readonly<{ outcome: "found"; inputs: TalentRoleBriefInputs }>
    | Readonly<{ outcome: "role_not_found" }>
  >;
}

export type TalentRoleFunctionCorrection = Readonly<{
  functionKey: TalentFunctionKey;
  lockVersion: number;
}>;

export type SetTalentRoleFunctionCommand = Readonly<{
  roleId: string;
  /** Null clears the correction. */
  functionKey: TalentFunctionKey | null;
  /** The correction's version the Member read, 0 when the Role was never corrected. */
  expectedLockVersion: number;
  correlationId: string;
}>;

export type SetTalentRoleFunctionResult =
  | Readonly<{
      outcome: "set";
      functionKey: TalentFunctionKey;
      lockVersion: number;
    }>
  | Readonly<{ outcome: "cleared"; lockVersion: number }>
  | Readonly<{
      outcome: "unchanged" | "version_conflict";
      /**
       * The correction now in force, null when there is none. A cleared correction keeps the version
       * it reached, so the version is 0 only for a Role that was never corrected.
       */
      functionKey: TalentFunctionKey | null;
      lockVersion: number;
    }>
  | Readonly<{
      outcome: "invalid_request" | "role_not_found" | "actor_forbidden";
    }>;

/** The Member-facing doors: a read that also gives the correction's version, and the correction. */
export interface TalentRoleBriefMemberPort {
  readTalentRoleBriefInputsForMember: (
    actor: TalentIntelligenceActor,
    roleId: string,
  ) => Promise<
    | Readonly<{
        outcome: "found";
        inputs: TalentRoleBriefInputs;
        /** The correction's version, which a cleared correction keeps. 0 when never corrected. */
        correctionLockVersion: number;
      }>
    | Readonly<{ outcome: "role_not_found" | "actor_forbidden" }>
  >;
  setTalentRoleFunction: (
    actor: TalentIntelligenceActor,
    command: SetTalentRoleFunctionCommand,
  ) => Promise<SetTalentRoleFunctionResult>;
}

export type LoadTalentRoleBriefResult =
  | Readonly<{ outcome: "ready"; brief: TalentRoleBrief }>
  | Readonly<{
      outcome: "not_ready";
      roleId: string;
      missing: readonly TalentRoleBriefMissingPart[];
    }>
  | Readonly<{ outcome: "role_not_found" }>;

async function decideBrief(
  inputs: TalentRoleBriefInputs,
): Promise<
  Exclude<LoadTalentRoleBriefResult, Readonly<{ outcome: "role_not_found" }>>
> {
  const decision = decideTalentRoleBrief(inputs);
  if (decision.outcome === "not_ready") {
    return Object.freeze({
      missing: decision.missing,
      outcome: "not_ready" as const,
      roleId: inputs.roleId,
    });
  }
  return Object.freeze({
    brief: Object.freeze({
      ...decision.content,
      fingerprint: await talentRoleBriefFingerprint(decision.content),
    }),
    outcome: "ready" as const,
  });
}

/**
 * Reads one Role's brief. Not ready is an answer: it names every missing part and nothing guesses
 * one.
 */
export async function loadTalentRoleBrief(
  source: TalentRoleBriefSource,
  roleId: string,
): Promise<LoadTalentRoleBriefResult> {
  const read = await source.readTalentRoleBriefInputs(roleId);
  if (read.outcome === "role_not_found") {
    return Object.freeze({ outcome: "role_not_found" as const });
  }
  return decideBrief(read.inputs);
}

export type LoadTalentRoleBriefForMemberResult =
  | (Exclude<
      LoadTalentRoleBriefResult,
      Readonly<{ outcome: "role_not_found" }>
    > &
      Readonly<{
        /** What the title rules give, whether or not a Member's correction overrides it. */
        ruleFunction: Exclude<TalentFunctionKey, "other"> | null;
        correction: TalentRoleFunctionCorrection | null;
        /** The version the correction door compares with, whether or not a correction is in force. */
        correctionLockVersion: number;
      }>)
  | Readonly<{ outcome: "role_not_found" | "actor_forbidden" }>;

/**
 * The same brief for a Member's screen, with what the correction door needs: the function the
 * rules give and the correction in force with its version.
 */
export async function loadTalentRoleBriefForMember(
  port: Pick<TalentRoleBriefMemberPort, "readTalentRoleBriefInputsForMember">,
  actor: TalentIntelligenceActor,
  roleId: string,
): Promise<LoadTalentRoleBriefForMemberResult> {
  const read = await port.readTalentRoleBriefInputsForMember(actor, roleId);
  if (read.outcome !== "found") {
    return Object.freeze({ outcome: read.outcome });
  }
  const decided = await decideBrief(read.inputs);
  return Object.freeze({
    ...decided,
    correction:
      read.inputs.functionCorrection === null
        ? null
        : Object.freeze({
            functionKey: read.inputs.functionCorrection,
            lockVersion: read.correctionLockVersion,
          }),
    correctionLockVersion: read.correctionLockVersion,
    ruleFunction: classifyTalentRoleFunction(read.inputs.roleTitle),
  });
}

export async function setTalentRoleFunction(
  port: Pick<TalentRoleBriefMemberPort, "setTalentRoleFunction">,
  actor: TalentIntelligenceActor,
  command: SetTalentRoleFunctionCommand,
) {
  return port.setTalentRoleFunction(actor, command);
}
