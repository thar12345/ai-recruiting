/**
 * What worked: how people fared for a Role's kind of job, read from the outcome record. Each question is
 * one database door in a worker and an active-Member variant: the funnel, the same steps for a list of
 * tracked companies, the most common reject and pass reasons, and what the client said against what it did.
 *
 * The client is always the Role's: no door and no use case here takes one, so no caller can widen what it
 * reads. The opt-in rule and the kind-of-role rule run in the database; what comes back is counts, rates,
 * codes, words and tracked company ids, never a person, a client or another client's Role. A rate is
 * withheld, not zero, when too few people reached the step before it.
 *
 * The sweep also records each Role's kind here: the function needs the title rules that only TypeScript
 * has, so a page of Roles is read, decided with `decideTalentRoleKind` and written back.
 */

import {
  decideTalentRoleKind,
  outcomeCompanyQuestionMaximum,
  outcomeFunnelGroupings,
  outcomeFunnelThisClientOnlyGroupings,
  outcomeStatsScopes,
  talentRoleKindPageSize,
  type OutcomeEmployerKey,
  type OutcomeFunnelGrouping,
  type OutcomeFunnelStepCounts,
  type OutcomeSaidVersusDidGroup,
  type OutcomeSourceGroupKey,
  type OutcomeStatsKindBasis,
  type OutcomeStatsScope,
  type RoleBrainSeniorityBand,
  type RoleBrainSeniorityLevel,
  type TalentFunctionKey,
  type TalentRoleKind,
} from "@provena/domain";

import { isUuid } from "../agent-conversation.ts";
import type { TalentIntelligenceActor } from "./spend.ts";

/** What every answer says about itself. Never a client. */
export type OutcomeStatsHeader = Readonly<{
  roleId: string;
  scope: OutcomeStatsScope;
  kindBasis: OutcomeStatsKindBasis;
  functionKey: TalentFunctionKey | null;
  seniorityMin: RoleBrainSeniorityLevel | null;
  seniorityMax: RoleBrainSeniorityLevel | null;
  windowMonths: number;
  windowStart: Date;
  asOf: Date;
  minimumSample: number;
  policyVersion: number;
}>;

/** What a group of people has in common, by the grouping of the answer. */
export type OutcomeFunnelGroupKey =
  | Readonly<{ employer: OutcomeEmployerKey; marketCompanyId: string | null }>
  | Readonly<{
      functionKey: TalentFunctionKey | null;
      seniorityMin: string | null;
      seniorityMax: string | null;
    }>
  | Readonly<{ sourceGroup: OutcomeSourceGroupKey }>
  | Readonly<{ signalKind: string }>
  | Readonly<{ targetName: string | null }>
  | Readonly<{ roleId: string }>;

export type OutcomeFunnelGroup = Readonly<{
  key: OutcomeFunnelGroupKey;
  steps: readonly OutcomeFunnelStepCounts[];
}>;

export type OutcomeFunnel = Readonly<{
  header: OutcomeStatsHeader;
  unitCount: number;
  totals: readonly OutcomeFunnelStepCounts[];
  grouping: OutcomeFunnelGrouping;
  groups: readonly OutcomeFunnelGroup[];
  hiddenGroupCount: number;
}>;

export type OutcomeCompanyFunnel = Readonly<{
  marketCompanyId: string;
  steps: readonly OutcomeFunnelStepCounts[];
}>;

export type OutcomeCompanyOutcomes = Readonly<{
  header: OutcomeStatsHeader;
  companies: readonly OutcomeCompanyFunnel[];
}>;

export type OutcomeReasonCount = Readonly<{
  reasonList: string;
  code: string;
  count: number;
  shareBasisPoints: number | null;
}>;

export type OutcomeRejectReasons = Readonly<{
  header: OutcomeStatsHeader;
  cplRejections: Readonly<{
    rejectedCount: number;
    reasons: readonly OutcomeReasonCount[];
    hiddenReasonCount: number;
  }>;
  clientPasses: Readonly<{
    passedCount: number;
    reasons: readonly OutcomeReasonCount[];
    hiddenReasonCount: number;
  }>;
}>;

export type OutcomeNamedShare = Readonly<{
  named: number;
  total: number;
  shareBasisPoints: number | null;
}>;

export type OutcomeSaidVersusDid = Readonly<{
  header: OutcomeStatsHeader;
  groups: readonly Readonly<{
    group: OutcomeSaidVersusDidGroup;
    steps: readonly OutcomeFunnelStepCounts[];
  }>[];
  namedShareOfCplApproved: OutcomeNamedShare;
  namedShareOfClientApproved: OutcomeNamedShare;
}>;

type Refused = Readonly<{
  outcome: "invalid_request" | "role_not_found";
}>;
type PooledRefused = Refused | Readonly<{ outcome: "pooled_unavailable" }>;

export type OutcomeFunnelPortResult =
  Readonly<{ outcome: "loaded"; funnel: OutcomeFunnel }> | PooledRefused;
export type OutcomeCompanyOutcomesPortResult =
  | Readonly<{ outcome: "loaded"; companyOutcomes: OutcomeCompanyOutcomes }>
  | PooledRefused;
export type OutcomeRejectReasonsPortResult =
  | Readonly<{ outcome: "loaded"; rejectReasons: OutcomeRejectReasons }>
  | PooledRefused;
export type OutcomeSaidVersusDidPortResult =
  | Readonly<{ outcome: "loaded"; saidVersusDid: OutcomeSaidVersusDid }>
  | Refused;

type Forbidden = Readonly<{ outcome: "actor_forbidden" }>;
export type OutcomeFunnelMemberResult = OutcomeFunnelPortResult | Forbidden;
export type OutcomeCompanyOutcomesMemberResult =
  OutcomeCompanyOutcomesPortResult | Forbidden;
export type OutcomeRejectReasonsMemberResult =
  OutcomeRejectReasonsPortResult | Forbidden;
export type OutcomeSaidVersusDidMemberResult =
  OutcomeSaidVersusDidPortResult | Forbidden;

export type OutcomeFunnelQuery = Readonly<{
  roleId: string;
  scope: OutcomeStatsScope;
  grouping: OutcomeFunnelGrouping;
}>;
export type OutcomeCompanyOutcomesQuery = Readonly<{
  roleId: string;
  scope: OutcomeStatsScope;
  marketCompanyIds: readonly string[];
}>;
export type OutcomeRejectReasonsQuery = Readonly<{
  roleId: string;
  scope: OutcomeStatsScope;
}>;
export type OutcomeSaidVersusDidQuery = Readonly<{ roleId: string }>;

/** A Role with what its kind needs: the title rule's input, the Member's correction and the approved band. */
export type TalentRoleKindInput = Readonly<{
  roleId: string;
  roleTitle: string;
  functionCorrection: TalentFunctionKey | null;
  seniorityBand: RoleBrainSeniorityBand | null;
}>;

export type TalentRoleKindInputsPortResult =
  | Readonly<{
      outcome: "loaded";
      roles: readonly TalentRoleKindInput[];
      /** The page was short, so the cursor the database keeps is back at the first Role. */
      lapFinished: boolean;
    }>
  /** Another run holds the cursor: nothing was read. */
  | Readonly<{ outcome: "busy" }>
  | Readonly<{ outcome: "invalid_request" }>;

export type TalentRoleKindWrite = Readonly<{
  roleId: string;
  /** Null removes the Role's kind. */
  kind: TalentRoleKind | null;
}>;

export type RecordTalentRoleKindsPortResult =
  | Readonly<{
      outcome: "recorded";
      recordedCount: number;
      removedCount: number;
      unchangedCount: number;
      missingCount: number;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

export interface OutcomeStatsWorkerPort {
  loadOutcomeFunnelForRole(
    query: OutcomeFunnelQuery,
  ): Promise<OutcomeFunnelPortResult>;
  loadCompanyOutcomesForRole(
    query: OutcomeCompanyOutcomesQuery,
  ): Promise<OutcomeCompanyOutcomesPortResult>;
  loadRejectReasonsForRole(
    query: OutcomeRejectReasonsQuery,
  ): Promise<OutcomeRejectReasonsPortResult>;
  loadClientSaidVersusDid(
    query: OutcomeSaidVersusDidQuery,
  ): Promise<OutcomeSaidVersusDidPortResult>;
  loadTalentRoleKindInputs(
    query: Readonly<{ limit: number }>,
  ): Promise<TalentRoleKindInputsPortResult>;
  recordTalentRoleKinds(
    command: Readonly<{ kinds: readonly TalentRoleKindWrite[] }>,
  ): Promise<RecordTalentRoleKindsPortResult>;
}

export interface OutcomeStatsMemberPort {
  loadOutcomeFunnelForRoleForMember(
    actor: TalentIntelligenceActor,
    query: OutcomeFunnelQuery,
  ): Promise<OutcomeFunnelMemberResult>;
  loadCompanyOutcomesForRoleForMember(
    actor: TalentIntelligenceActor,
    query: OutcomeCompanyOutcomesQuery,
  ): Promise<OutcomeCompanyOutcomesMemberResult>;
  loadRejectReasonsForRoleForMember(
    actor: TalentIntelligenceActor,
    query: OutcomeRejectReasonsQuery,
  ): Promise<OutcomeRejectReasonsMemberResult>;
  loadClientSaidVersusDidForMember(
    actor: TalentIntelligenceActor,
    query: OutcomeSaidVersusDidQuery,
  ): Promise<OutcomeSaidVersusDidMemberResult>;
}

type WorkerDoors<Method extends keyof OutcomeStatsWorkerPort> = Readonly<{
  doors: Pick<OutcomeStatsWorkerPort, Method>;
}>;
type MemberDoors<Method extends keyof OutcomeStatsMemberPort> = Readonly<{
  doors: Pick<OutcomeStatsMemberPort, Method>;
}>;

const invalid = Object.freeze({ outcome: "invalid_request" as const });
const forbidden = Object.freeze({ outcome: "actor_forbidden" as const });

function scopeIsValid(scope: string): scope is OutcomeStatsScope {
  return (outcomeStatsScopes as readonly string[]).includes(scope);
}

function groupingIsValid(
  scope: OutcomeStatsScope,
  grouping: string,
): grouping is OutcomeFunnelGrouping {
  return (
    (outcomeFunnelGroupings as readonly string[]).includes(grouping) &&
    !(
      scope === "pooled" &&
      (outcomeFunnelThisClientOnlyGroupings as readonly string[]).includes(
        grouping,
      )
    )
  );
}

function companyIdsAreValid(ids: readonly string[]): boolean {
  return (
    ids.length >= 1 &&
    ids.length <= outcomeCompanyQuestionMaximum &&
    ids.every((id) => isUuid(id)) &&
    new Set(ids.map((id) => id.toLowerCase())).size === ids.length
  );
}

function actorIsValid(actor: TalentIntelligenceActor): boolean {
  return isUuid(actor.actorMemberId) && isUuid(actor.actorAuthUserId);
}

/** The funnel of a Role. A request the database would refuse is refused here without a call. */
export async function loadOutcomeFunnelForRole(
  dependencies: WorkerDoors<"loadOutcomeFunnelForRole">,
  query: OutcomeFunnelQuery,
): Promise<OutcomeFunnelPortResult> {
  if (
    !isUuid(query.roleId) ||
    !scopeIsValid(query.scope) ||
    !groupingIsValid(query.scope, query.grouping)
  ) {
    return invalid;
  }
  return dependencies.doors.loadOutcomeFunnelForRole(query);
}

export async function loadCompanyOutcomesForRole(
  dependencies: WorkerDoors<"loadCompanyOutcomesForRole">,
  query: OutcomeCompanyOutcomesQuery,
): Promise<OutcomeCompanyOutcomesPortResult> {
  if (
    !isUuid(query.roleId) ||
    !scopeIsValid(query.scope) ||
    !companyIdsAreValid(query.marketCompanyIds)
  ) {
    return invalid;
  }
  return dependencies.doors.loadCompanyOutcomesForRole(query);
}

export async function loadRejectReasonsForRole(
  dependencies: WorkerDoors<"loadRejectReasonsForRole">,
  query: OutcomeRejectReasonsQuery,
): Promise<OutcomeRejectReasonsPortResult> {
  if (!isUuid(query.roleId) || !scopeIsValid(query.scope)) return invalid;
  return dependencies.doors.loadRejectReasonsForRole(query);
}

export async function loadClientSaidVersusDid(
  dependencies: WorkerDoors<"loadClientSaidVersusDid">,
  query: OutcomeSaidVersusDidQuery,
): Promise<OutcomeSaidVersusDidPortResult> {
  if (!isUuid(query.roleId)) return invalid;
  return dependencies.doors.loadClientSaidVersusDid(query);
}

export async function loadOutcomeFunnelForRoleForMember(
  dependencies: MemberDoors<"loadOutcomeFunnelForRoleForMember">,
  actor: TalentIntelligenceActor,
  query: OutcomeFunnelQuery,
): Promise<OutcomeFunnelMemberResult> {
  if (!actorIsValid(actor)) return forbidden;
  if (
    !isUuid(query.roleId) ||
    !scopeIsValid(query.scope) ||
    !groupingIsValid(query.scope, query.grouping)
  ) {
    return invalid;
  }
  return dependencies.doors.loadOutcomeFunnelForRoleForMember(actor, query);
}

export async function loadCompanyOutcomesForRoleForMember(
  dependencies: MemberDoors<"loadCompanyOutcomesForRoleForMember">,
  actor: TalentIntelligenceActor,
  query: OutcomeCompanyOutcomesQuery,
): Promise<OutcomeCompanyOutcomesMemberResult> {
  if (!actorIsValid(actor)) return forbidden;
  if (
    !isUuid(query.roleId) ||
    !scopeIsValid(query.scope) ||
    !companyIdsAreValid(query.marketCompanyIds)
  ) {
    return invalid;
  }
  return dependencies.doors.loadCompanyOutcomesForRoleForMember(actor, query);
}

export async function loadRejectReasonsForRoleForMember(
  dependencies: MemberDoors<"loadRejectReasonsForRoleForMember">,
  actor: TalentIntelligenceActor,
  query: OutcomeRejectReasonsQuery,
): Promise<OutcomeRejectReasonsMemberResult> {
  if (!actorIsValid(actor)) return forbidden;
  if (!isUuid(query.roleId) || !scopeIsValid(query.scope)) return invalid;
  return dependencies.doors.loadRejectReasonsForRoleForMember(actor, query);
}

export async function loadClientSaidVersusDidForMember(
  dependencies: MemberDoors<"loadClientSaidVersusDidForMember">,
  actor: TalentIntelligenceActor,
  query: OutcomeSaidVersusDidQuery,
): Promise<OutcomeSaidVersusDidMemberResult> {
  if (!actorIsValid(actor)) return forbidden;
  if (!isUuid(query.roleId)) return invalid;
  return dependencies.doors.loadClientSaidVersusDidForMember(actor, query);
}

// ---------------------------------------------------------------------------
// The port the ranking reads
// ---------------------------------------------------------------------------

export type CompanyOutcomeStatsCompany = Readonly<{
  marketCompanyId: string;
  reviewed: number;
  cplApproved: number;
  /** Null when fewer people than the minimum were reviewed: missing, not zero. */
  cplApprovalRateBasisPoints: number | null;
  contacted: number;
  repliedInterested: number;
  sentToClient: number;
  clientApproved: number;
  /** Null when fewer people than the minimum were sent to the client: missing, not zero. */
  clientApprovalRateBasisPoints: number | null;
  hired: number;
}>;

export type CompanyOutcomeStatsAnswer =
  | Readonly<{
      outcome: "available";
      scope: OutcomeStatsScope;
      kindBasis: OutcomeStatsKindBasis;
      minimumSample: number;
      windowMonths: number;
      policyVersion: number;
      companies: readonly CompanyOutcomeStatsCompany[];
    }>
  | Readonly<{
      outcome: "unavailable";
      reason: "role_not_found" | "invalid_request";
    }>;

/**
 * How people from each of a list of tracked companies fared for a Role's kind of job. The ranking reads it
 * for its reasons; it adds the outcome part when it lands, and there is no stand-in because this comes first.
 */
export type CompanyOutcomeStatsInput = Readonly<{
  roleId: string;
  marketCompanyIds: readonly string[];
}>;

export interface CompanyOutcomeStats {
  forRole(input: CompanyOutcomeStatsInput): Promise<CompanyOutcomeStatsAnswer>;
}

function stepOf(
  steps: readonly OutcomeFunnelStepCounts[],
  name: OutcomeFunnelStepCounts["step"],
): OutcomeFunnelStepCounts {
  const step = steps.find((candidate) => candidate.step === name);
  if (step === undefined) throw new Error("A funnel lacks a step.");
  return step;
}

/**
 * Asks for the pooled figures first, and for this client's own when the Role has no kind to pool within.
 * The answer says which scope it is, so a caller never takes one client's figures for the pool's.
 */
export function createCompanyOutcomeStats(
  doors: Pick<OutcomeStatsWorkerPort, "loadCompanyOutcomesForRole">,
): CompanyOutcomeStats {
  return Object.freeze({
    async forRole(input: CompanyOutcomeStatsInput) {
      const request = {
        marketCompanyIds: input.marketCompanyIds,
        roleId: input.roleId,
      };
      let result = await loadCompanyOutcomesForRole(
        { doors },
        { ...request, scope: "pooled" },
      );
      if (result.outcome === "pooled_unavailable") {
        result = await loadCompanyOutcomesForRole(
          { doors },
          { ...request, scope: "this_client" },
        );
      }
      if (result.outcome === "loaded") {
        const { header, companies } = result.companyOutcomes;
        return Object.freeze({
          companies: Object.freeze(
            companies.map((company) =>
              Object.freeze({
                clientApprovalRateBasisPoints: stepOf(
                  company.steps,
                  "client_approved",
                ).rateBasisPoints,
                clientApproved: stepOf(company.steps, "client_approved")
                  .reached,
                contacted: stepOf(company.steps, "contacted").reached,
                cplApprovalRateBasisPoints: stepOf(
                  company.steps,
                  "cpl_approved",
                ).rateBasisPoints,
                cplApproved: stepOf(company.steps, "cpl_approved").reached,
                hired: stepOf(company.steps, "hired").reached,
                marketCompanyId: company.marketCompanyId,
                repliedInterested: stepOf(company.steps, "replied_interested")
                  .reached,
                reviewed: stepOf(company.steps, "reviewed").reached,
                sentToClient: stepOf(company.steps, "sent_to_client").reached,
              }),
            ),
          ),
          kindBasis: header.kindBasis,
          minimumSample: header.minimumSample,
          outcome: "available" as const,
          policyVersion: header.policyVersion,
          scope: header.scope,
          windowMonths: header.windowMonths,
        });
      }
      return Object.freeze({
        outcome: "unavailable" as const,
        reason:
          result.outcome === "role_not_found"
            ? ("role_not_found" as const)
            : ("invalid_request" as const),
      });
    },
  });
}

// ---------------------------------------------------------------------------
// A Role's kind, recorded by the sweep
// ---------------------------------------------------------------------------

export type RecordTalentRoleKindsPageResult =
  | Readonly<{
      outcome: "recorded" | "empty";
      /** The page was short: the database's cursor is back at the first Role and a lap is counted. */
      lapFinished: boolean;
      readCount: number;
      recordedCount: number;
      removedCount: number;
      unchangedCount: number;
      missingCount: number;
    }>
  /** Another run holds the cursor, so nothing was read: skipped, not unchanged. */
  | Readonly<{ outcome: "busy" }>
  | Readonly<{ outcome: "invalid_request" }>;

/**
 * The next page of Roles from the cursor the database keeps: reads what each kind needs, decides it with the
 * title rules, and writes the page in one call. The cursor moves past the page when it is read, so a run
 * that stops continues where it left off. A Role with no function or no approved band has no kind, so its
 * row is removed. The answer is counts, never a title or a Role id.
 */
export async function recordTalentRoleKindsPage(
  dependencies: WorkerDoors<
    "loadTalentRoleKindInputs" | "recordTalentRoleKinds"
  >,
): Promise<RecordTalentRoleKindsPageResult> {
  const page = await dependencies.doors.loadTalentRoleKindInputs({
    limit: talentRoleKindPageSize,
  });
  if (page.outcome === "busy")
    return Object.freeze({ outcome: "busy" as const });
  if (page.outcome !== "loaded") return invalid;
  if (page.roles.length === 0) {
    return Object.freeze({
      lapFinished: page.lapFinished,
      missingCount: 0,
      outcome: "empty" as const,
      readCount: 0,
      recordedCount: 0,
      removedCount: 0,
      unchangedCount: 0,
    });
  }
  const written = await dependencies.doors.recordTalentRoleKinds({
    kinds: page.roles.map((role) =>
      Object.freeze({
        kind: decideTalentRoleKind({
          functionCorrection: role.functionCorrection,
          roleTitle: role.roleTitle,
          seniorityBand: role.seniorityBand,
        }),
        roleId: role.roleId,
      }),
    ),
  });
  if (written.outcome !== "recorded") return invalid;
  return Object.freeze({
    lapFinished: page.lapFinished,
    missingCount: written.missingCount,
    outcome: "recorded" as const,
    readCount: page.roles.length,
    recordedCount: written.recordedCount,
    removedCount: written.removedCount,
    unchangedCount: written.unchangedCount,
  });
}
