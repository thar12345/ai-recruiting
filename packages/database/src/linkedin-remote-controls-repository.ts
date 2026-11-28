import type {
  LinkedInControlExecutionClaim,
  LinkedInControlExecutionResult,
  LinkedInControlExecutionState,
  LinkedInControlExecutionView,
  LinkedInControlFencedOutcome,
  LinkedInControlOperation,
  LinkedInControlOperatorReason,
  LinkedInControlSpecificationInputs,
  LinkedInControlSpecificationPort,
  LinkedInControlDraftPort,
  LinkedInControlUnknownReason,
  LinkedInRemoteControlReadPort,
  LinkedInRemoteControlStorePort,
  LinkedInRoleResumeResult,
  OutreachActor,
} from "@provena/application";
import {
  publicationCount as count,
  publicationKeys as exact,
  publicationRecord as record,
  publicationUuid as uuid,
} from "./publication-values.ts";
import { isLinkedInControlInventoryIncomplete } from "./linkedin-control-errors.ts";

type Execute = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type Fence = Readonly<{
  executionId: string;
  claimToken: string;
  claimGeneration: number;
}>;

export type LinkedInRemoteControlsRepository = LinkedInRemoteControlStorePort &
  LinkedInControlSpecificationPort &
  LinkedInControlDraftPort &
  LinkedInRemoteControlReadPort;

const operations: readonly LinkedInControlOperation[] = [
  "pause_campaign",
  "stop_lead",
];
const states: readonly LinkedInControlExecutionState[] = [
  "requested",
  "claimed",
  "dispatching",
  "acknowledged",
  "observed_paused",
  "observed_contradiction",
  "observed_inactive",
  "unknown",
  "no_remote_resource",
  "operator_required",
];
const unknownReasons: readonly LinkedInControlUnknownReason[] = [
  "mutation_unresolved",
  "read_unavailable",
  "scope_mismatch",
  "lead_not_visible",
  "member_unresolved",
];
const operatorReasons: readonly LinkedInControlOperatorReason[] = [
  "participation_unresolved",
  "stage_resource_unknown",
  "provider_not_found",
  "provider_rejected",
  "unauthorized_exhausted",
  "spec_unbuildable",
  "contradiction_exhausted",
  "unknown_exhausted",
];
const campaignStatuses = [
  "DRAFT",
  "SCHEDULED",
  "IN_PROGRESS",
  "PAUSED",
  "FINISHED",
] as const;
const leadStatuses = [
  "Pending",
  "InSequence",
  "Finished",
  "Paused",
  "Failed",
] as const;

function enumeration<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  const found = allowed.find((item) => item === value);
  if (found === undefined)
    throw new Error("Invalid LinkedIn remote control value.");
  return found;
}
function nullable<T>(value: unknown, parse: (v: unknown) => T): T | null {
  return value === null ? null : parse(value);
}
// Readers of database rows accept every value the SQL constraints accept, so a
// row the database stored can never fail to parse; only shape drift fails.
function text(value: unknown, max = Number.POSITIVE_INFINITY): string {
  if (typeof value !== "string" || value.length > max)
    throw new Error("Invalid LinkedIn remote control text.");
  return value;
}
function rowUuid(value: unknown): string {
  const s = text(value);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(s)
  )
    throw new Error("Invalid LinkedIn remote control identifier.");
  return s;
}
/** Mirrors the numeric resource checks on stages, participations and sender
 * accounts: 16 digits for list/campaign ids, 19 for account ids. */
function providerId(value: unknown, digits = 16): string {
  const s = text(value);
  if (!new RegExp(`^[1-9][0-9]{0,${digits - 1}}$`, "u").test(s))
    throw new Error("Invalid LinkedIn provider identity.");
  return s;
}
// Exactly the characters private.linkedin_delivery_member_id_valid trims.
const memberPadding = new Set(
  [
    32, 9, 10, 13, 12, 11, 160, 65279, 5760, 8192, 8193, 8194, 8195, 8196, 8197,
    8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288,
  ].map((code) => String.fromCharCode(code)),
);
/** Mirrors private.linkedin_delivery_member_id_valid. Its [[:cntrl:]] class is
 * at least the ASCII controls, so rejecting only those never refuses a stored
 * identity. */
function memberId(value: unknown): string {
  const s = text(value);
  if (
    s.length < 1 ||
    s.length > 4096 ||
    /[\u0000-\u001F\u007F]/u.test(s) ||
    memberPadding.has(s.charAt(0)) ||
    memberPadding.has(s.charAt(s.length - 1))
  )
    throw new Error("Invalid LinkedIn member identity.");
  return s;
}
/** Mirrors linkedin_stage_participations_profile_check. */
function profileUrl(value: unknown): string {
  const s = text(value);
  if (!/^https:\/\/www[.]linkedin[.]com\/in\/[^/?#]+\/$/u.test(s))
    throw new Error("Invalid LinkedIn control profile.");
  return s;
}
/** PostgreSQL jsonb timestamptz output, including second-level offsets. */
function timestamp(value: unknown): string {
  const s = text(value, 64);
  if (
    !/^\d{4,}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}(?::\d{2}){0,2})$/u.test(
      s,
    )
  )
    throw new Error("Invalid LinkedIn control timestamp.");
  return s;
}
function positive(value: unknown): number {
  const n = count(value);
  if (n < 1) throw new Error("Invalid LinkedIn claim generation.");
  return n;
}
function actor(value: OutreachActor): OutreachActor {
  exact(value, ["actorMemberId", "actorAuthUserId"]);
  return {
    actorMemberId: uuid(value.actorMemberId),
    actorAuthUserId: uuid(value.actorAuthUserId),
  };
}
function fence(value: Fence): Fence {
  exact(value, ["executionId", "claimToken", "claimGeneration"]);
  return {
    executionId: uuid(value.executionId),
    claimToken: uuid(value.claimToken),
    claimGeneration: positive(value.claimGeneration),
  };
}
function response(value: unknown): unknown {
  if (!Array.isArray(value) || value.length !== 1)
    throw new Error("Invalid LinkedIn remote control rows.");
  return exact(value[0], ["result"]).result;
}
function refusal<T extends string>(
  value: unknown,
  allowed: readonly T[],
): Readonly<{ outcome: T }> {
  return { outcome: enumeration(exact(value, ["outcome"]).outcome, allowed) };
}

const claimKeys = [
  "executionId",
  "claimToken",
  "claimGeneration",
  "operation",
  "companyId",
  "roleId",
  "stageId",
  "participationId",
  "providerCampaignId",
  "providerAccountId",
  "workspaceId",
  "profileUrl",
  "providerMemberId",
  "attempts",
];
function claim(
  value: unknown,
  claimToken: string,
): LinkedInControlExecutionClaim {
  const r = exact(value, claimKeys);
  const operation = enumeration(r.operation, operations);
  const parsed: LinkedInControlExecutionClaim = {
    executionId: rowUuid(r.executionId),
    claimToken: rowUuid(r.claimToken),
    claimGeneration: positive(r.claimGeneration),
    operation,
    companyId: rowUuid(r.companyId),
    roleId: rowUuid(r.roleId),
    stageId: rowUuid(r.stageId),
    participationId: nullable(r.participationId, rowUuid),
    providerCampaignId: providerId(r.providerCampaignId),
    providerAccountId: providerId(r.providerAccountId, 19),
    workspaceId: text(r.workspaceId),
    profileUrl: nullable(r.profileUrl, profileUrl),
    providerMemberId: nullable(r.providerMemberId, memberId),
    attempts: positive(r.attempts),
  };
  if (
    parsed.claimToken !== claimToken ||
    (operation === "stop_lead") !== (parsed.participationId !== null) ||
    (operation === "stop_lead") !== (parsed.profileUrl !== null) ||
    (operation === "pause_campaign" && parsed.providerMemberId !== null)
  )
    throw new Error("Invalid LinkedIn control claim scope.");
  return parsed;
}

function fenced(value: unknown): LinkedInControlFencedOutcome {
  const row = record(value);
  if (row.outcome !== "recorded")
    return refusal(value, ["stale", "not_found", "invalid_request"]);
  const r = exact(value, ["outcome", "state"]);
  return { outcome: "recorded", state: enumeration(r.state, states) };
}

function resultPayload(result: LinkedInControlExecutionResult): string {
  switch (result.kind) {
    case "acknowledged":
      exact(result, ["kind"]);
      return JSON.stringify({ kind: "acknowledged" });
    case "readback": {
      exact(result, [
        "kind",
        "campaignStatus",
        "leadStatus",
        "providerMemberId",
      ]);
      return JSON.stringify({
        kind: "readback",
        campaignStatus: nullable(result.campaignStatus, (v) =>
          enumeration(v, campaignStatuses),
        ),
        leadStatus: nullable(result.leadStatus, (v) =>
          enumeration(v, leadStatuses),
        ),
        providerMemberId: nullable(result.providerMemberId, memberId),
      });
    }
    case "unknown":
      exact(result, ["kind", "reason"]);
      return JSON.stringify({
        kind: "unknown",
        reason: enumeration(result.reason, unknownReasons),
      });
    case "retryable": {
      exact(result, ["kind", "errorCode"]);
      if (!/^[a-z_]{1,40}$/u.test(result.errorCode))
        throw new Error("Invalid LinkedIn control error code.");
      return JSON.stringify({ kind: "retryable", errorCode: result.errorCode });
    }
    case "operator_required":
      exact(result, ["kind", "reason"]);
      return JSON.stringify({
        kind: "operator_required",
        reason: enumeration(
          result.reason,
          operatorReasons.filter(
            (reason) =>
              reason !== "participation_unresolved" &&
              reason !== "stage_resource_unknown",
          ),
        ),
      });
    default:
      throw new Error("Invalid LinkedIn control result.");
  }
}

const specificationKeys = [
  "stage",
  "campaignName",
  "providerListId",
  "externalReference",
  "connectionNote",
  "recruitingMessage",
  "senderFirstName",
  "senderTitle",
  "roleTitle",
  "companyName",
];
function specification(value: unknown): LinkedInControlSpecificationInputs {
  const r = exact(value, specificationKeys);
  const stage = enumeration(r.stage, ["invite", "message"] as const);
  const externalReference = rowUuid(r.externalReference);
  const campaignName = text(r.campaignName);
  if (campaignName !== `pv-li-${stage}-${externalReference}`)
    throw new Error("Invalid LinkedIn control specification scope.");
  return {
    stage,
    campaignName,
    providerListId: nullable(r.providerListId, providerId),
    externalReference,
    connectionNote: text(r.connectionNote),
    recruitingMessage: text(r.recruitingMessage),
    senderFirstName: nullable(r.senderFirstName, text),
    senderTitle: nullable(r.senderTitle, text),
    roleTitle: text(r.roleTitle),
    companyName: text(r.companyName),
  };
}

const viewKeys = [
  "executionId",
  "operation",
  "stageId",
  "enrollmentId",
  "state",
  "unknownReason",
  "operatorReason",
  "possibleDispatchAt",
  "acknowledgedAt",
  "observedAt",
  "quiescence",
  "revision",
];
function view(value: unknown): LinkedInControlExecutionView {
  const r = exact(value, viewKeys);
  if (r.quiescence !== "unproven")
    throw new Error("Invalid LinkedIn control quiescence.");
  const parsed: LinkedInControlExecutionView = {
    executionId: rowUuid(r.executionId),
    operation: enumeration(r.operation, operations),
    stageId: nullable(r.stageId, rowUuid),
    enrollmentId: nullable(r.enrollmentId, rowUuid),
    state: enumeration(r.state, states),
    unknownReason: nullable(r.unknownReason, (v) =>
      enumeration(v, unknownReasons),
    ),
    operatorReason: nullable(r.operatorReason, (v) =>
      enumeration(v, operatorReasons),
    ),
    possibleDispatchAt: nullable(r.possibleDispatchAt, timestamp),
    acknowledgedAt: nullable(r.acknowledgedAt, timestamp),
    observedAt: nullable(r.observedAt, timestamp),
    quiescence: "unproven",
    revision: count(r.revision),
  };
  if (
    (parsed.state === "unknown") !== (parsed.unknownReason !== null) ||
    (parsed.state === "operator_required") !==
      (parsed.operatorReason !== null) ||
    (parsed.operation === "pause_campaign" &&
      (parsed.stageId === null || parsed.enrollmentId !== null)) ||
    (parsed.operation === "stop_lead" && parsed.enrollmentId === null) ||
    (parsed.stageId === null &&
      parsed.operatorReason !== "participation_unresolved")
  )
    throw new Error("Invalid LinkedIn control execution view.");
  return parsed;
}

export function createLinkedInRemoteControlsRepository(
  execute: Execute,
  createError: () => Error,
): LinkedInRemoteControlsRepository {
  async function run<T>(
    operation: () => Promise<unknown>,
    parse: (value: unknown) => T,
    incomplete: () => T,
  ): Promise<T> {
    try {
      return parse(response(await operation()));
    } catch (error) {
      if (isLinkedInControlInventoryIncomplete(error)) return incomplete();
      throw createError();
    }
  }
  function strict<T>(
    operation: () => Promise<unknown>,
    parse: (value: unknown) => T,
  ): Promise<T> {
    return run(operation, parse, () => {
      throw createError();
    });
  }
  return {
    claimLinkedInControlExecutions(command) {
      return run(
        () => {
          exact(command, ["limit", "claimToken", "leaseSeconds"]);
          const limit = count(command.limit);
          const leaseSeconds = count(command.leaseSeconds);
          if (
            limit < 1 ||
            limit > 10 ||
            leaseSeconds < 30 ||
            leaseSeconds > 900
          )
            throw new Error("Invalid LinkedIn claim request.");
          return execute`select private.claim_linkedin_control_executions(${limit}::integer,${uuid(command.claimToken)}::uuid,${leaseSeconds}::integer) as result`;
        },
        (value) => {
          const row = record(value);
          if (row.outcome !== "claimed")
            return refusal(value, ["invalid_request", "incomplete"]);
          exact(row, ["outcome", "claims"]);
          if (!Array.isArray(row.claims) || row.claims.length > command.limit)
            throw new Error("Invalid LinkedIn claim batch.");
          const claims = row.claims.map((item) =>
            claim(item, command.claimToken),
          );
          if (
            new Set(claims.map((item) => item.executionId)).size !==
            claims.length
          )
            throw new Error("Duplicate LinkedIn control claims.");
          return { outcome: "claimed" as const, claims };
        },
        () => ({ outcome: "incomplete" as const }),
      );
    },
    markLinkedInControlDispatching(value) {
      return strict(() => {
        const f = fence(value);
        return execute`select private.mark_linkedin_control_dispatching(${f.executionId}::uuid,${f.claimToken}::uuid,${f.claimGeneration}::bigint) as result`;
      }, fenced);
    },
    recordLinkedInControlResult(value, result) {
      return strict(() => {
        const f = fence(value);
        const payload = resultPayload(result);
        return execute`select private.record_linkedin_control_result(${f.executionId}::uuid,${f.claimToken}::uuid,${f.claimGeneration}::bigint,${payload}::jsonb) as result`;
      }, fenced);
    },
    recordLinkedInControlDraftInactive(value) {
      return strict(
        () => {
          const f = fence(value);
          return execute`select private.record_linkedin_control_draft_inactive(${f.executionId}::uuid,${f.claimToken}::uuid,${f.claimGeneration}::bigint) as result`;
        },
        (result) =>
          record(result).outcome === "start_possible"
            ? refusal(result, ["start_possible"])
            : fenced(result),
      );
    },
    loadLinkedInControlSpecification(value) {
      return strict(
        () => {
          const f = fence(value);
          return execute`select private.load_linkedin_control_specification(${f.executionId}::uuid,${f.claimToken}::uuid,${f.claimGeneration}::bigint) as result`;
        },
        (result) => {
          const row = record(result);
          if (row.outcome !== "loaded")
            return refusal(result, ["stale", "not_found", "invalid_request"]);
          const r = exact(result, ["outcome", "inputs"]);
          return {
            outcome: "loaded" as const,
            inputs: specification(r.inputs),
          };
        },
      );
    },
    loadLinkedInControlExecutions(requestActor, command) {
      return run(
        () => {
          exact(command, ["companyId", "roleId"]);
          const member = actor(requestActor);
          return execute`select private.load_linkedin_control_executions(${member.actorMemberId}::uuid,${member.actorAuthUserId}::uuid,${uuid(command.companyId)}::uuid,${uuid(command.roleId)}::uuid) as result`;
        },
        (value) => {
          const row = record(value);
          if (row.outcome !== "loaded")
            return refusal(value, [
              "actor_forbidden",
              "not_found",
              "invalid_request",
              "incomplete",
            ]);
          exact(row, [
            "outcome",
            "executions",
            "pendingPauseIntentCount",
            "summarizedStops",
            "reviewFingerprint",
          ]);
          if (!Array.isArray(row.executions) || row.executions.length > 1000)
            throw new Error("Incomplete LinkedIn control executions.");
          const fingerprint = text(row.reviewFingerprint, 64);
          if (!/^[a-f0-9]{64}$/u.test(fingerprint))
            throw new Error("Invalid LinkedIn review fingerprint.");
          const stops = exact(row.summarizedStops, [
            "observedPaused",
            "observedInactive",
            "noRemoteResource",
          ]);
          const executions = row.executions.map(view);
          if (
            new Set(executions.map((item) => item.executionId)).size !==
              executions.length ||
            executions.some(
              (item) =>
                item.operation === "stop_lead" &&
                (item.state === "observed_paused" ||
                  item.state === "observed_inactive" ||
                  item.state === "no_remote_resource"),
            )
          )
            throw new Error("Invalid LinkedIn control execution listing.");
          return {
            outcome: "loaded" as const,
            executions,
            pendingPauseIntentCount: count(row.pendingPauseIntentCount),
            summarizedStops: {
              observedPaused: count(stops.observedPaused),
              observedInactive: count(stops.observedInactive),
              noRemoteResource: count(stops.noRemoteResource),
            },
            reviewFingerprint: fingerprint,
          };
        },
        () => ({ outcome: "incomplete" as const }),
      );
    },
    resumeLinkedInRole(requestActor, command) {
      return run(
        () => {
          exact(command, [
            "companyId",
            "roleId",
            "expectedGeneration",
            "reviewFingerprint",
            "idempotencyKey",
            "correlationId",
          ]);
          const member = actor(requestActor);
          if (!/^[a-f0-9]{64}$/u.test(command.reviewFingerprint))
            throw new Error("Invalid LinkedIn review fingerprint.");
          const payload = JSON.stringify({
            companyId: uuid(command.companyId),
            roleId: uuid(command.roleId),
            expectedGeneration: positive(command.expectedGeneration),
            reviewFingerprint: command.reviewFingerprint,
            idempotencyKey: uuid(command.idempotencyKey),
            correlationId: uuid(command.correlationId),
          });
          return execute`select private.resume_linkedin_role(${member.actorMemberId}::uuid,${member.actorAuthUserId}::uuid,${payload}::jsonb) as result`;
        },
        (value): LinkedInRoleResumeResult => {
          const row = record(value);
          if (row.outcome !== "resumed")
            return refusal(value, [
              "conflict",
              "not_resumable",
              "controls_in_flight",
              "review_stale",
              "actor_forbidden",
              "not_found",
              "invalid_request",
              "incomplete",
            ]);
          const r = exact(value, ["outcome", "generation"]);
          const generation = positive(r.generation);
          if (generation < 2)
            throw new Error("Invalid LinkedIn resume generation.");
          return { outcome: "resumed", generation };
        },
        () => ({ outcome: "incomplete" as const }),
      );
    },
  };
}
