/**
 * The talent intelligence policy as the application sees it: the settings in force, and a Member's
 * command that saves a new version with a reason. Any active Member may save; the actor and the
 * reason are audited.
 */

import type {
  TalentIntelligencePolicyProblemCode,
  TalentIntelligencePolicyRequestProblemCode,
} from "@provena/domain";

import type { TalentIntelligenceActor } from "./spend.ts";

/** `migration` is the seeded version; `member` is one a Member saved. */
export type TalentIntelligencePolicyOrigin = "migration" | "member";

export type TalentIntelligenceCurrentPolicy = Readonly<{
  policyVersionId: string;
  versionNumber: number;
  origin: TalentIntelligencePolicyOrigin;
  /** When the version was written. */
  changedAt: Date;
  /**
   * The Member's free-text reason, 1 to 1000 characters; null for the seeded version. Plain text:
   * never markup, and never logged.
   */
  reason: string | null;
  /** Every setting by column name, in the unit the column stores. */
  settings: Readonly<Record<string, number>>;
}>;

/** One reason a save was refused: a malformed request, or a setting outside its limits. */
export type TalentIntelligencePolicySaveProblem = Readonly<{
  setting: string;
  code:
    | TalentIntelligencePolicyProblemCode
    | TalentIntelligencePolicyRequestProblemCode;
  minimum: number | null;
  maximum: number | null;
}>;

export type SaveTalentIntelligencePolicyCommand = Readonly<{
  /** The version number the Member read. */
  expectedVersion: number;
  /** The settings to change, by column name. */
  changes: Readonly<Record<string, number>>;
  reason: string;
  correlationId: string;
}>;

export type SaveTalentIntelligencePolicyResult =
  | Readonly<{
      outcome: "changed";
      versionNumber: number;
      policyVersionId: string;
      changedKeys: readonly string[];
    }>
  | Readonly<{
      outcome: "unchanged";
      versionNumber: number;
      policyVersionId: string;
    }>
  | Readonly<{
      outcome: "version_conflict";
      versionNumber: number;
      policyVersionId: string;
    }>
  | Readonly<{
      outcome: "invalid_request";
      problems: readonly TalentIntelligencePolicySaveProblem[];
    }>
  | Readonly<{ outcome: "actor_forbidden" }>;

export interface TalentIntelligencePolicyPort {
  loadTalentIntelligencePolicy: (
    actor: TalentIntelligenceActor,
  ) => Promise<
    | Readonly<{ outcome: "loaded"; policy: TalentIntelligenceCurrentPolicy }>
    | Readonly<{ outcome: "actor_forbidden" }>
  >;
  saveTalentIntelligencePolicy: (
    actor: TalentIntelligenceActor,
    command: SaveTalentIntelligencePolicyCommand,
  ) => Promise<SaveTalentIntelligencePolicyResult>;
}

export async function loadTalentIntelligencePolicy(
  port: Pick<TalentIntelligencePolicyPort, "loadTalentIntelligencePolicy">,
  actor: TalentIntelligenceActor,
) {
  return port.loadTalentIntelligencePolicy(actor);
}

export async function saveTalentIntelligencePolicy(
  port: Pick<TalentIntelligencePolicyPort, "saveTalentIntelligencePolicy">,
  actor: TalentIntelligenceActor,
  command: SaveTalentIntelligencePolicyCommand,
) {
  return port.saveTalentIntelligencePolicy(actor, command);
}
