/**
 * The talent role brief: the few plain things talent intelligence needs to know about a Role, read
 * through one port so that no other talent intelligence code reads a Brain table. A brief is either
 * ready, with a fingerprint of its content, or not ready with the missing parts named. Nothing
 * downstream guesses a missing part.
 */

import {
  type RoleBrainSeniorityBand,
  type RoleBrainSeniorityLevel,
} from "../role-brain-seniority-band.ts";
import {
  classifyTalentRoleFunction,
  type TalentFunctionKey,
} from "./role-function.ts";

export type TalentRoleBriefItem = Readonly<{ key: string; text: string }>;

/**
 * Where a brief was read from. Only the approved Role Brain exists today; a second source widens the
 * union.
 */
export type TalentRoleBriefSourceRef = Readonly<{
  kind: "role_brain";
  versionId: string;
  versionNumber: number;
  approvedAt: Date;
}>;

export type TalentRoleBriefClientStage = Readonly<{
  headcount: number | null;
  growthBasisPoints: number | null;
  latestRound: string | null;
  /** `YYYY-MM-DD`. */
  latestRoundOn: string | null;
  fundingTotalUsd: number | null;
  source: "provider" | "member";
}>;

/** What a source gives for one Role, before the brief is decided. */
export type TalentRoleBriefInputs = Readonly<{
  roleId: string;
  companyId: string;
  companyName: string;
  companyDomain: string | null;
  roleTitle: string;
  /** A Member's correction of the function, which beats the title rules. */
  functionCorrection: TalentFunctionKey | null;
  /** Null when the Role has no approved Role Brain. */
  approved: Readonly<{
    source: TalentRoleBriefSourceRef;
    seniorityBand: RoleBrainSeniorityBand | null;
    mustHaves: readonly TalentRoleBriefItem[];
    targetCompanies: readonly TalentRoleBriefItem[];
    locationRules: readonly TalentRoleBriefItem[];
  }> | null;
  clientStage: TalentRoleBriefClientStage | null;
}>;

export type TalentRoleBriefFunctionSource = "rule" | "member";

/** A brief without its fingerprint. */
export type TalentRoleBriefContent = Readonly<{
  roleId: string;
  companyId: string;
  companyName: string;
  companyDomain: string | null;
  title: string;
  function: Readonly<{
    key: TalentFunctionKey;
    source: TalentRoleBriefFunctionSource;
  }>;
  seniority: Readonly<{
    min: RoleBrainSeniorityLevel;
    max: RoleBrainSeniorityLevel;
  }>;
  locationRules: readonly string[];
  clientStage: TalentRoleBriefClientStage | null;
  targetCompanies: readonly TalentRoleBriefItem[];
  mustHaves: readonly TalentRoleBriefItem[];
  source: TalentRoleBriefSourceRef;
}>;

export type TalentRoleBrief = TalentRoleBriefContent &
  Readonly<{ fingerprint: string }>;

/** In the fixed order a not-ready answer lists them. A missing client stage is not one of them. */
export const talentRoleBriefMissingParts = [
  "approved_role_brain",
  "seniority_band",
  "function",
] as const;

export type TalentRoleBriefMissingPart =
  (typeof talentRoleBriefMissingParts)[number];

export type TalentRoleBriefDecision =
  | Readonly<{ outcome: "ready"; content: TalentRoleBriefContent }>
  | Readonly<{
      outcome: "not_ready";
      missing: readonly TalentRoleBriefMissingPart[];
    }>;

/**
 * Ready only when there is an approved Role Brain with a seniority band and a function. The function
 * is the Member's correction, else the title rule. The level range is the band's, unchanged; its
 * years are not part of the brief.
 */
export function decideTalentRoleBrief(
  inputs: TalentRoleBriefInputs,
): TalentRoleBriefDecision {
  const ruleFunction = classifyTalentRoleFunction(inputs.roleTitle);
  const functionKey = inputs.functionCorrection ?? ruleFunction;
  const approved = inputs.approved;
  const band = approved?.seniorityBand ?? null;

  const missing: TalentRoleBriefMissingPart[] = [];
  if (approved === null) missing.push("approved_role_brain");
  if (band === null) missing.push("seniority_band");
  if (functionKey === null) missing.push("function");
  if (approved === null || band === null || functionKey === null) {
    return Object.freeze({
      missing: Object.freeze(missing),
      outcome: "not_ready" as const,
    });
  }

  return Object.freeze({
    content: Object.freeze({
      clientStage: inputs.clientStage,
      companyDomain: inputs.companyDomain,
      companyId: inputs.companyId,
      companyName: inputs.companyName,
      function: Object.freeze({
        key: functionKey,
        source:
          inputs.functionCorrection === null
            ? ("rule" as const)
            : ("member" as const),
      }),
      locationRules: Object.freeze(
        approved.locationRules.map((item) => item.text),
      ),
      mustHaves: approved.mustHaves,
      roleId: inputs.roleId,
      seniority: Object.freeze({ max: band.levelMax, min: band.levelMin }),
      source: approved.source,
      targetCompanies: approved.targetCompanies,
      title: inputs.roleTitle,
    }),
    outcome: "ready" as const,
  });
}

export const talentRoleBriefFingerprintVersion = 1;

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    Uint8Array.from(bytes).buffer,
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * SHA-256 over a canonical JSON array of the brief's content in a fixed field order, led by
 * `talentRoleBriefFingerprintVersion`. It changes exactly when what a job reads from the brief
 * changes: the source version, the approval time, whether the function came from a rule or a Member,
 * the items' stable keys, the stage's source and the band's years are left out. A change to the
 * field list or the order needs a new version.
 */
export async function talentRoleBriefFingerprint(
  content: TalentRoleBriefContent,
): Promise<string> {
  const stage = content.clientStage;
  return sha256Hex(
    JSON.stringify([
      talentRoleBriefFingerprintVersion,
      content.roleId,
      content.companyId,
      content.companyName,
      content.companyDomain,
      content.title,
      content.function.key,
      content.seniority.min,
      content.seniority.max,
      content.locationRules,
      content.mustHaves.map((item) => item.text),
      content.targetCompanies.map((item) => item.text),
      stage === null
        ? null
        : [
            stage.headcount,
            stage.growthBasisPoints,
            stage.latestRound,
            stage.latestRoundOn,
            stage.fundingTotalUsd,
          ],
    ]),
  );
}
