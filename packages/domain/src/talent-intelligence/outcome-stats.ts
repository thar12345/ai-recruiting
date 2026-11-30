/**
 * What worked: the funnel of people through a search, read from the outcome record for one Role's kind of
 * job, under the client's data-use rule.
 *
 * These doors are the one deliberate reader of decisions across Roles. Every older table keeps the rule
 * that a Role never reads another Role's decision; the outcome record is the only table these doors read.
 * The opt-in rule and the kind-of-role rule run in SQL (`private.outcome_stats_units`), so no event row
 * leaves the database. The tables here are the reviewed statement of that SQL:
 * `scripts/database/talent-intelligence-outcome-stats-catalogue.test.ts` holds every list, step rule and
 * limit equal to the migration's literals, and `outcome-stats.vectors.json` is run by both TypeScript and
 * pgTAP.
 *
 * A figure is always inside one kind of role (the Role's function and a seniority range that overlaps), so
 * sales and engineering never mix. A Role with no recorded kind has only its own client's events.
 */

import {
  roleBrainSeniorityLevelRank,
  type RoleBrainSeniorityBand,
  type RoleBrainSeniorityLevel,
} from "../role-brain-seniority-band.ts";
import {
  classifyTalentRoleFunction,
  type TalentFunctionKey,
} from "./role-function.ts";

/** This client's own events, or those and other clients' events whose training-use flag allowed it then. */
export const outcomeStatsScopes = ["this_client", "pooled"] as const;
export type OutcomeStatsScope = (typeof outcomeStatsScopes)[number];

/** Whether the Role has a kind of role to compare within, or only its own client's events. */
export const outcomeStatsKindBases = ["role_kind", "role_only"] as const;
export type OutcomeStatsKindBasis = (typeof outcomeStatsKindBases)[number];

export const outcomeFunnelSteps = [
  "reviewed",
  "cpl_approved",
  "contacted",
  "replied",
  "replied_interested",
  "sent_to_client",
  "client_approved",
  "interviewed",
  "hired",
] as const;
export type OutcomeFunnelStep = (typeof outcomeFunnelSteps)[number];

/** One way an event reaches a step: the stages it may have and, when not null, the outcomes. */
export type OutcomeFunnelStepAlternative = Readonly<{
  stages: readonly string[];
  outcomes: readonly string[] | null;
}>;

export type OutcomeFunnelStepRule = Readonly<{
  previous: OutcomeFunnelStep | null;
  alternatives: readonly OutcomeFunnelStepAlternative[];
}>;

function alternative(
  stages: readonly string[],
  outcomes: readonly string[] | null,
): OutcomeFunnelStepAlternative {
  return Object.freeze({
    outcomes: outcomes === null ? null : Object.freeze([...outcomes]),
    stages: Object.freeze([...stages]),
  });
}

function stepRule(
  previous: OutcomeFunnelStep | null,
  alternatives: readonly OutcomeFunnelStepAlternative[],
): OutcomeFunnelStepRule {
  return Object.freeze({
    alternatives: Object.freeze([...alternatives]),
    previous,
  });
}

/**
 * A unit has a step when it has at least one counted current event matching one of its alternatives.
 * "Sent to the client" is a submission, the client's decision or an introduction; "approved by the client"
 * is the client's approval or an introduction, because a Role with client review off is decided by the
 * introduction; "interviewed" is any state from interviewing on.
 */
export const outcomeFunnelStepRules: Readonly<
  Record<OutcomeFunnelStep, OutcomeFunnelStepRule>
> = Object.freeze({
  client_approved: stepRule("sent_to_client", [
    alternative(["client_decided"], ["approved"]),
    alternative(["introduced"], null),
  ]),
  contacted: stepRule("cpl_approved", [alternative(["contacted"], null)]),
  cpl_approved: stepRule("reviewed", [
    alternative(["cpl_reviewed"], ["approved"]),
  ]),
  hired: stepRule("interviewed", [alternative(["hired"], null)]),
  interviewed: stepRule("client_approved", [
    alternative(["interviewing", "offer", "offer_declined", "hired"], null),
  ]),
  replied: stepRule("contacted", [alternative(["replied"], null)]),
  replied_interested: stepRule("replied", [
    alternative(["replied"], ["interested"]),
  ]),
  reviewed: stepRule(null, [alternative(["cpl_reviewed"], null)]),
  sent_to_client: stepRule("replied_interested", [
    alternative(["submitted", "client_decided", "introduced"], null),
  ]),
});

export const outcomeFunnelGroupings = [
  "none",
  "employer",
  "employer_background",
  "source_group",
  "market_signal",
  "target_company",
  "role",
] as const;
export type OutcomeFunnelGrouping = (typeof outcomeFunnelGroupings)[number];

/** Groupings that name something only the client owns, so a pooled answer refuses them. */
export const outcomeFunnelThisClientOnlyGroupings = [
  "target_company",
  "role",
] as const;

export const outcomeSourceGroupKeys = [
  "mentioned",
  "member",
  "recommended",
  "market",
  "autonomous_untargeted",
  "chat_search",
  "chat_import",
  "unknown",
] as const;
export type OutcomeSourceGroupKey = (typeof outcomeSourceGroupKeys)[number];

export const outcomeEmployerKeys = ["tracked", "untracked", "unknown"] as const;
export type OutcomeEmployerKey = (typeof outcomeEmployerKeys)[number];

/** The two group names of the market signal grouping that are not a signal kind. */
export const outcomeSignalBuckets = ["none", "untracked"] as const;

export const outcomeRejectReasonLists = [
  "autonomous_review_quick_picks",
  "candidate_review_rejection",
] as const;
export const outcomeClientPassReasonLists = [
  "slack_client_pass_reasons",
] as const;

/**
 * A code that names one Role's Brain item (`brain:<id>` or a bare uuid) means something only for that Role,
 * so counts group every such code under one word.
 */
export const outcomeRoleBrainItemCode = "role_brain_item";
export const outcomeRoleBrainItemCodePattern =
  /^(brain:.+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/u;

export const outcomeSaidVersusDidGroups = [
  "named",
  "not_named",
  "unknown",
] as const;
export type OutcomeSaidVersusDidGroup =
  (typeof outcomeSaidVersusDidGroups)[number];
export const outcomeSaidVersusDidSteps = [
  "reviewed",
  "cpl_approved",
  "sent_to_client",
  "client_approved",
] as const satisfies readonly OutcomeFunnelStep[];

export const outcomeFunnelGroupMaximum = 100;
export const outcomeReasonTopMaximum = 20;
export const outcomeCompanyQuestionMaximum = 500;
/** Roles one kind page reads, and the most the door accepts. */
export const talentRoleKindPageSize = 500;
export const talentRoleKindPageMaximum = 1000;
export const talentRoleKindRoundsPerSweep = 20;

export const outcomeStatsReadOutcomes = [
  "loaded",
  "pooled_unavailable",
  "invalid_request",
  "role_not_found",
] as const;
export type OutcomeStatsReadOutcome = (typeof outcomeStatsReadOutcomes)[number];
export const outcomeStatsMemberReadOutcomes = [
  ...outcomeStatsReadOutcomes,
  "actor_forbidden",
] as const;
export type OutcomeStatsMemberReadOutcome =
  (typeof outcomeStatsMemberReadOutcomes)[number];
/** `busy` is a cursor another run holds: nothing was read. */
export const talentRoleKindInputOutcomes = [
  "loaded",
  "busy",
  "invalid_request",
] as const;
export const talentRoleKindRecordOutcomes = [
  "recorded",
  "invalid_request",
] as const;

/**
 * Of the people who reached the step before, the share who also reached this one, in basis points rounded
 * down. Null when fewer than the minimum reached the previous step, so a handful of people never gives a
 * rate; the counts are still returned.
 */
export function outcomeStepRateBasisPoints(
  continued: number,
  previousReached: number,
  minimumSample: number,
): number | null {
  for (const value of [continued, previousReached, minimumSample]) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError("A funnel count is a whole number from 0.");
    }
  }
  if (continued > previousReached) {
    throw new RangeError("More people continued than reached the step before.");
  }
  if (previousReached === 0 || previousReached < minimumSample) return null;
  return Math.floor((continued * 10_000) / previousReached);
}

/** Whether two seniority ranges share at least one level of the Role Brain ladder. */
export function talentRoleSeniorityBandsOverlap(
  first: Readonly<{
    min: RoleBrainSeniorityLevel;
    max: RoleBrainSeniorityLevel;
  }>,
  second: Readonly<{
    min: RoleBrainSeniorityLevel;
    max: RoleBrainSeniorityLevel;
  }>,
): boolean {
  return (
    roleBrainSeniorityLevelRank(first.min) <=
      roleBrainSeniorityLevelRank(second.max) &&
    roleBrainSeniorityLevelRank(first.max) >=
      roleBrainSeniorityLevelRank(second.min)
  );
}

/** The word a reason code is counted under. */
export function outcomeReasonCodeGroup(code: string): string {
  return outcomeRoleBrainItemCodePattern.test(code)
    ? outcomeRoleBrainItemCode
    : code;
}

export type TalentRoleKind = Readonly<{
  functionKey: TalentFunctionKey;
  seniorityMin: RoleBrainSeniorityLevel;
  seniorityMax: RoleBrainSeniorityLevel;
}>;

export type TalentRoleKindInputs = Readonly<{
  roleTitle: string;
  functionCorrection: TalentFunctionKey | null;
  seniorityBand: RoleBrainSeniorityBand | null;
}>;

/**
 * The kind of job a Role is hired for: the function the role brief reads (a Member's correction, else the
 * title rule) and the approved Role Brain's seniority band. It is the same rule `decideTalentRoleBrief`
 * applies, without the brief's other parts, so a Role with an approved band and a function has a kind even
 * when the Role is archived or its client inactive. Null when either is missing.
 */
export function decideTalentRoleKind(
  inputs: TalentRoleKindInputs,
): TalentRoleKind | null {
  const functionKey =
    inputs.functionCorrection ?? classifyTalentRoleFunction(inputs.roleTitle);
  const band = inputs.seniorityBand;
  if (functionKey === null || band === null) return null;
  return Object.freeze({
    functionKey,
    seniorityMax: band.levelMax,
    seniorityMin: band.levelMin,
  });
}

/** The counts of one step for a set of people. `continued` is those who also reached the step before. */
export type OutcomeFunnelStepCounts = Readonly<{
  step: OutcomeFunnelStep;
  reached: number;
  continued: number | null;
  rateBasisPoints: number | null;
}>;
