import {
  linkedInDeliveryDeferralCodes,
  linkedInDeliveryDispatchStates,
  linkedInDeliveryRefusalCodes,
  type LinkedInControlSpecificationInputs,
  type LinkedInDeliveryAdmission,
  type LinkedInDeliveryClaimResult,
  type LinkedInDeliveryDispatchClaim,
  type LinkedInDeliveryDispatchFence,
  type LinkedInDeliveryDispatchMark,
  type LinkedInDeliveryDispatchResult,
  type LinkedInDeliveryLeadReadback,
  type LinkedInDeliveryObservationClaim,
  type LinkedInDeliveryObservationFence,
  type LinkedInDeliveryObservationResult,
  type LinkedInDeliveryObservationSettlement,
  type LinkedInDeliveryObservationStorePort,
  type LinkedInDeliveryRecordOutcome,
  type LinkedInDeliveryStorePort,
} from "@provena/application";
import {
  publicationCount as count,
  publicationKeys as exact,
  publicationRecord as record,
  publicationUuid as uuid,
} from "./publication-values.ts";

type Execute = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type LinkedInDeliveryRepository = LinkedInDeliveryStorePort &
  LinkedInDeliveryObservationStorePort;

const campaignStatuses = [
  "DRAFT",
  "SCHEDULED",
  "IN_PROGRESS",
  "PAUSED",
  "FINISHED",
] as const;
const leadCampaignStatuses = [
  "Pending",
  "InSequence",
  "Finished",
  "Paused",
  "Failed",
] as const;
const connectionStatuses = [
  "None",
  "ConnectionSent",
  "ConnectionAccepted",
] as const;
const messageStatuses = ["None", "MessageSent", "MessageReply"] as const;
const operatorReasons = [
  "participation_conflict",
  "spec_unbuildable",
  "provider_rejected",
  "campaign_not_draft",
  "campaign_settings_unverified",
] as const;
const unknownReasons = ["mutation_unresolved", "lease_lapsed"] as const;

function enumeration<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  const found = allowed.find((item) => item === value);
  if (found === undefined) throw new Error("Invalid LinkedIn delivery value.");
  return found;
}
function nullable<T>(value: unknown, parse: (v: unknown) => T): T | null {
  return value === null ? null : parse(value);
}
// Row readers accept every value the SQL constraints accept, so a stored row
// never fails to parse; only shape drift does.
function text(value: unknown, max = Number.POSITIVE_INFINITY): string {
  if (typeof value !== "string" || value.length > max)
    throw new Error("Invalid LinkedIn delivery text.");
  return value;
}
function rowUuid(value: unknown): string {
  const s = text(value);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(s)
  )
    throw new Error("Invalid LinkedIn delivery identifier.");
  return s;
}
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
function profileUrl(value: unknown): string {
  const s = text(value);
  if (!/^https:\/\/www[.]linkedin[.]com\/in\/[^/?#]+\/$/u.test(s))
    throw new Error("Invalid LinkedIn delivery profile.");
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
    throw new Error("Invalid LinkedIn delivery timestamp.");
  return s;
}
function positive(value: unknown): number {
  const n = count(value);
  if (n < 1) throw new Error("Invalid LinkedIn delivery generation.");
  return n;
}
function code(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z_]{1,60}$/u.test(value))
    throw new Error("Invalid LinkedIn delivery error code.");
  return value;
}
function hash(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value))
    throw new Error("Invalid LinkedIn delivery digest.");
  return value;
}
function response(value: unknown): unknown {
  if (!Array.isArray(value) || value.length !== 1)
    throw new Error("Invalid LinkedIn delivery rows.");
  return exact(value[0], ["result"]).result;
}
function bare<T extends string>(
  value: unknown,
  allowed: readonly T[],
): Readonly<{ outcome: T }> {
  return { outcome: enumeration(exact(value, ["outcome"]).outcome, allowed) };
}
const fencedFailures = ["stale", "not_found", "invalid_request"] as const;

function dispatchFence(value: LinkedInDeliveryDispatchFence) {
  exact(value, ["dispatchId", "claimToken", "claimGeneration"]);
  return {
    dispatchId: uuid(value.dispatchId),
    claimToken: uuid(value.claimToken),
    claimGeneration: positive(value.claimGeneration),
  };
}
function observationFence(value: LinkedInDeliveryObservationFence) {
  exact(value, ["observationId", "claimToken", "claimGeneration"]);
  return {
    observationId: uuid(value.observationId),
    claimToken: uuid(value.claimToken),
    claimGeneration: positive(value.claimGeneration),
  };
}
function claimCommand(
  value: Readonly<{ limit: number; claimToken: string; leaseSeconds: number }>,
  maxLimit: number,
) {
  exact(value, ["limit", "claimToken", "leaseSeconds"]);
  const limit = count(value.limit);
  const leaseSeconds = count(value.leaseSeconds);
  if (limit < 1 || limit > maxLimit || leaseSeconds < 30 || leaseSeconds > 300)
    throw new Error("Invalid LinkedIn delivery claim command.");
  return { limit, claimToken: uuid(value.claimToken), leaseSeconds };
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
    throw new Error("Invalid LinkedIn delivery specification scope.");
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

const dispatchClaimKeys = [
  "dispatchId",
  "claimToken",
  "claimGeneration",
  "operation",
  "stage",
  "stageId",
  "subjectId",
  "companyId",
  "roleId",
  "physicalSenderId",
  "workspaceId",
  "providerConnectionId",
  "providerAccountId",
  "providerCampaignId",
  "enrollmentId",
  "profileUrl",
  "firstName",
  "lastName",
  "participationIds",
  "specification",
];
/** The claim plus the ledger subject the worker passes to admit and mark. */
export type LinkedInDeliveryDispatchClaimRow = LinkedInDeliveryDispatchClaim &
  Readonly<{ subjectId: string }>;
function dispatchClaim(
  value: unknown,
  claimToken: string,
): LinkedInDeliveryDispatchClaimRow {
  const r = exact(value, dispatchClaimKeys);
  const operation = enumeration(r.operation, ["import", "start"] as const);
  if (!Array.isArray(r.participationIds))
    throw new Error("Invalid LinkedIn delivery participations.");
  const parsed: LinkedInDeliveryDispatchClaimRow = {
    dispatchId: rowUuid(r.dispatchId),
    claimToken: rowUuid(r.claimToken),
    claimGeneration: positive(r.claimGeneration),
    operation,
    stage: enumeration(r.stage, ["invite", "message"] as const),
    stageId: rowUuid(r.stageId),
    subjectId: rowUuid(r.subjectId),
    companyId: rowUuid(r.companyId),
    roleId: rowUuid(r.roleId),
    physicalSenderId: rowUuid(r.physicalSenderId),
    workspaceId: text(r.workspaceId, 200),
    providerConnectionId: rowUuid(r.providerConnectionId),
    providerAccountId: providerId(r.providerAccountId, 19),
    providerCampaignId: providerId(r.providerCampaignId),
    enrollmentId: nullable(r.enrollmentId, rowUuid),
    profileUrl: nullable(r.profileUrl, profileUrl),
    firstName: nullable(r.firstName, text),
    lastName: nullable(r.lastName, text),
    participationIds: r.participationIds.map(rowUuid),
    specification: specification(r.specification),
  };
  const isImport = operation === "import";
  if (
    parsed.claimToken !== claimToken ||
    isImport !== (parsed.enrollmentId !== null) ||
    isImport !== (parsed.profileUrl !== null) ||
    (!isImport && parsed.firstName !== null) ||
    (!isImport && parsed.lastName !== null) ||
    isImport !== (parsed.participationIds.length === 0) ||
    parsed.specification.stage !== parsed.stage ||
    parsed.specification.externalReference !== parsed.stageId
  )
    throw new Error("Invalid LinkedIn delivery claim scope.");
  return parsed;
}

const observationClaimKeys = [
  "observationId",
  "claimToken",
  "claimGeneration",
  "participationId",
  "stage",
  "stageId",
  "workspaceId",
  "providerAccountId",
  "providerCampaignId",
  "profileUrl",
  "memberId",
  "specification",
];
function observationClaim(
  value: unknown,
  claimToken: string,
): LinkedInDeliveryObservationClaim {
  const r = exact(value, observationClaimKeys);
  const parsed: LinkedInDeliveryObservationClaim = {
    observationId: rowUuid(r.observationId),
    claimToken: rowUuid(r.claimToken),
    claimGeneration: positive(r.claimGeneration),
    participationId: rowUuid(r.participationId),
    stage: enumeration(r.stage, ["invite", "message"] as const),
    stageId: rowUuid(r.stageId),
    workspaceId: text(r.workspaceId, 200),
    providerAccountId: providerId(r.providerAccountId, 19),
    providerCampaignId: providerId(r.providerCampaignId),
    profileUrl: profileUrl(r.profileUrl),
    memberId: nullable(r.memberId, memberId),
    specification: specification(r.specification),
  };
  if (
    parsed.claimToken !== claimToken ||
    parsed.specification.stage !== parsed.stage ||
    parsed.specification.externalReference !== parsed.stageId
  )
    throw new Error("Invalid LinkedIn delivery observation scope.");
  return parsed;
}

function lead(
  value: LinkedInDeliveryLeadReadback,
): LinkedInDeliveryLeadReadback {
  exact(value, [
    "campaignLeadId",
    "memberId",
    "campaignStatus",
    "connectionStatus",
    "messageStatus",
  ]);
  return {
    campaignLeadId: providerId(value.campaignLeadId),
    memberId: memberId(value.memberId),
    campaignStatus: enumeration(value.campaignStatus, leadCampaignStatuses),
    connectionStatus: enumeration(value.connectionStatus, connectionStatuses),
    messageStatus: enumeration(value.messageStatus, messageStatuses),
  };
}
function importCounts(value: unknown) {
  if (value === null) return null;
  const r = exact(value, ["added", "updated", "failed"]);
  return {
    added: count(r.added),
    updated: count(r.updated),
    failed: count(r.failed),
  };
}

function resultPayload(result: LinkedInDeliveryDispatchResult): string {
  switch (result.kind) {
    case "not_dispatched":
    case "retryable":
      exact(result, ["kind", "errorCode"]);
      return JSON.stringify({
        kind: result.kind,
        errorCode: code(result.errorCode),
      });
    case "acknowledged":
      exact(result, ["kind", "importCounts"]);
      return JSON.stringify({
        kind: "acknowledged",
        importCounts: importCounts(result.importCounts),
      });
    case "unknown":
      exact(result, ["kind", "reason"]);
      return JSON.stringify({
        kind: "unknown",
        reason: enumeration(result.reason, unknownReasons),
      });
    case "rate_limited":
      exact(result, ["kind"]);
      return JSON.stringify({ kind: "rate_limited" });
    case "operator_required":
      exact(result, ["kind", "reason"]);
      return JSON.stringify({
        kind: "operator_required",
        reason: enumeration(result.reason, operatorReasons),
      });
    case "membership":
      exact(result, ["kind", "lead"]);
      return JSON.stringify({ kind: "membership", lead: lead(result.lead) });
    case "list_membership":
      exact(result, ["kind"]);
      return JSON.stringify({ kind: "list_membership" });
    case "campaign_readback":
      exact(result, ["kind", "status"]);
      return JSON.stringify({
        kind: "campaign_readback",
        status: enumeration(result.status, campaignStatuses),
      });
    default:
      throw new Error("Invalid LinkedIn delivery result.");
  }
}
function observationPayload(result: LinkedInDeliveryObservationResult): string {
  switch (result.kind) {
    case "observed":
      exact(result, ["kind", "lead"]);
      return JSON.stringify({ kind: "observed", lead: lead(result.lead) });
    case "not_visible":
    case "scope_mismatch":
      exact(result, ["kind"]);
      return JSON.stringify({ kind: result.kind });
    case "read_unavailable":
      exact(result, ["kind", "errorCode"]);
      return JSON.stringify({
        kind: "read_unavailable",
        errorCode: code(result.errorCode),
      });
    default:
      throw new Error("Invalid LinkedIn delivery observation.");
  }
}

function refusedOrDeferred(row: Record<string, unknown>) {
  if (row.outcome === "refused") {
    const r = exact(row, ["outcome", "code"]);
    return {
      outcome: "refused" as const,
      code: enumeration(r.code, linkedInDeliveryRefusalCodes),
    };
  }
  if (row.outcome === "deferred") {
    const r = exact(row, ["outcome", "code", "retryAt"]);
    return {
      outcome: "deferred" as const,
      code: enumeration(r.code, linkedInDeliveryDeferralCodes),
      retryAt: timestamp(r.retryAt),
    };
  }
  return bare(row, fencedFailures);
}

export function createLinkedInDeliveryRepository(
  execute: Execute,
  createError: () => Error,
): LinkedInDeliveryRepository {
  async function run<T>(
    operation: () => Promise<unknown>,
    parse: (value: unknown) => T,
  ): Promise<T> {
    try {
      return parse(response(await operation()));
    } catch {
      throw createError();
    }
  }
  return {
    claimLinkedInDeliverySlots(command): Promise<LinkedInDeliveryClaimResult> {
      let token = "";
      return run(
        () => {
          const { credentialSha256, ...slots } = exact(command, [
            "limit",
            "claimToken",
            "leaseSeconds",
            "credentialSha256",
          ]);
          const parsed = claimCommand(
            {
              limit: count(slots.limit),
              claimToken: uuid(slots.claimToken),
              leaseSeconds: count(slots.leaseSeconds),
            },
            5,
          );
          token = parsed.claimToken;
          return execute`select private.claim_linkedin_delivery_slots(${parsed.limit}::integer,${parsed.claimToken}::uuid,${parsed.leaseSeconds}::integer,${hash(credentialSha256)}::text) as result`;
        },
        (value) => {
          const row = record(value);
          if (row.outcome !== "claimed")
            return bare(value, ["invalid_request", "incomplete"] as const);
          const r = exact(row, ["outcome", "claims"]);
          if (!Array.isArray(r.claims) || r.claims.length > 5)
            throw new Error("Invalid LinkedIn delivery claims.");
          const claims = r.claims.map((item) => dispatchClaim(item, token));
          if (
            new Set(claims.map((item) => item.dispatchId)).size !==
            claims.length
          )
            throw new Error("Duplicate LinkedIn delivery claims.");
          return { outcome: "claimed" as const, claims };
        },
      );
    },
    admitLinkedInDeliveryEffect(
      fence,
      command,
    ): Promise<LinkedInDeliveryAdmission> {
      return run(
        () => {
          const f = dispatchFence(fence);
          exact(command, ["subjectId"]);
          return execute`select private.admit_linkedin_delivery_effect(${f.dispatchId}::uuid,${f.claimToken}::uuid,${f.claimGeneration}::bigint,${uuid(command.subjectId)}::uuid) as result`;
        },
        (value) => {
          const row = record(value);
          if (row.outcome === "admitted") {
            const r = exact(row, ["outcome", "admissionId"]);
            return {
              outcome: "admitted" as const,
              admissionId: rowUuid(r.admissionId),
            };
          }
          return refusedOrDeferred(row);
        },
      );
    },
    markLinkedInDeliveryDispatching(
      fence,
      command,
    ): Promise<LinkedInDeliveryDispatchMark> {
      return run(
        () => {
          const f = dispatchFence(fence);
          exact(command, ["subjectId", "credentialSha256"]);
          return execute`select private.mark_linkedin_delivery_dispatching(${f.dispatchId}::uuid,${f.claimToken}::uuid,${f.claimGeneration}::bigint,${uuid(command.subjectId)}::uuid,${hash(command.credentialSha256)}::text) as result`;
        },
        (value) => {
          const row = record(value);
          if (row.outcome === "dispatching")
            return bare(value, ["dispatching"] as const);
          return refusedOrDeferred(row);
        },
      );
    },
    recordLinkedInDeliveryResult(
      fence,
      result,
    ): Promise<LinkedInDeliveryRecordOutcome> {
      return run(
        () => {
          const f = dispatchFence(fence);
          const payload = resultPayload(result);
          return execute`select private.record_linkedin_delivery_result(${f.dispatchId}::uuid,${f.claimToken}::uuid,${f.claimGeneration}::bigint,${payload}::jsonb) as result`;
        },
        (value) => {
          const row = record(value);
          if (row.outcome !== "recorded") return bare(value, fencedFailures);
          const r = exact(row, ["outcome", "state"]);
          return {
            outcome: "recorded" as const,
            state: enumeration(r.state, linkedInDeliveryDispatchStates),
          };
        },
      );
    },
    claimLinkedInDeliveryObservations(command) {
      let token = "";
      return run(
        () => {
          const parsed = claimCommand(command, 25);
          token = parsed.claimToken;
          return execute`select private.claim_linkedin_delivery_observations(${parsed.limit}::integer,${parsed.claimToken}::uuid,${parsed.leaseSeconds}::integer) as result`;
        },
        (value) => {
          const row = record(value);
          if (row.outcome !== "claimed")
            return bare(value, ["invalid_request", "incomplete"] as const);
          const r = exact(row, ["outcome", "claims"]);
          if (!Array.isArray(r.claims) || r.claims.length > 25)
            throw new Error("Invalid LinkedIn delivery observation claims.");
          return {
            outcome: "claimed" as const,
            claims: r.claims.map((item) => observationClaim(item, token)),
          };
        },
      );
    },
    settleLinkedInDeliveryObservation(
      fence,
      result,
    ): Promise<LinkedInDeliveryObservationSettlement> {
      return run(
        () => {
          const f = observationFence(fence);
          const payload = observationPayload(result);
          return execute`select private.settle_linkedin_delivery_observation(${f.observationId}::uuid,${f.claimToken}::uuid,${f.claimGeneration}::bigint,${payload}::jsonb) as result`;
        },
        (value) => bare(value, ["settled", ...fencedFailures] as const),
      );
    },
  };
}
