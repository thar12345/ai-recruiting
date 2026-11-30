import type {
  LinkedInControlsPort,
  LinkedInControlTarget,
  LinkedInControlIntent,
  LinkedInControlCause,
  LinkedInLocalControlResult,
  LinkedInStageParticipation,
  OutreachActor,
} from "@provena/application";
import {
  normalizeSuppressionLinkedInUrl,
  type SendingEnrollmentStatus,
} from "@provena/domain";
import {
  publicationKeys as exact,
  publicationRecord as record,
  publicationUuid as uuid,
  publicationCount as count,
} from "./publication-values.ts";
import { isLinkedInControlInventoryIncomplete } from "./linkedin-control-errors.ts";
type Execute = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;
const participationKeys = [
  "participationId",
  "enrollmentId",
  "stageId",
  "companyId",
  "roleId",
  "versionId",
  "reviewId",
  "senderContextId",
  "senderAccountId",
  "physicalSenderId",
  "providerConnectionId",
  "workspaceId",
  "providerAccountId",
  "profileUrl",
  "renderingFingerprint",
  "providerListId",
  "providerCampaignId",
  "campaignLeadId",
  "memberId",
];
function text(value: unknown, max: number, min = 1): string {
  if (
    typeof value !== "string" ||
    value.length < min ||
    value.length > max ||
    /\u0000|[\uD800-\uDFFF]/u.test(value)
  )
    throw new Error("Invalid delivery ledger text.");
  return value;
}
function opaque(value: unknown): string {
  const s = text(value, 4096);
  if (s.trim() !== s || /[\p{C}]/u.test(s))
    throw new Error("Invalid delivery member identity.");
  return s;
}
function providerId(value: unknown, max = 16): string {
  const s = text(value, max);
  if (!/^[1-9][0-9]*$/u.test(s))
    throw new Error("Invalid delivery provider identity.");
  return s;
}
function hash(value: unknown): string {
  const s = text(value, 64, 64);
  if (!/^[a-f0-9]{64}$/u.test(s))
    throw new Error("Invalid delivery fingerprint.");
  return s;
}
function profile(value: unknown): string {
  const s = text(value, 2048);
  const normalized = normalizeSuppressionLinkedInUrl(s);
  if (
    !normalized.ok ||
    `https://www.${normalized.value.normalizedValue}/` !== s
  )
    throw new Error("Invalid delivery profile.");
  return s;
}
function timestamp(value: unknown): string {
  const s = text(value, 64);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u.test(
      s,
    ) ||
    !Number.isFinite(Date.parse(s))
  )
    throw new Error("Invalid delivery timestamp.");
  const y = Number(s.slice(0, 4)),
    m = Number(s.slice(5, 7)),
    d = Number(s.slice(8, 10));
  const days = [
    31,
    y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  if (m < 1 || m > 12 || d < 1 || d > (days[m - 1] ?? 0))
    throw new Error("Invalid delivery calendar date.");
  return s;
}
function nullable<T>(value: unknown, parse: (v: unknown) => T): T | null {
  return value === null ? null : parse(value);
}
function participation(value: unknown): LinkedInStageParticipation {
  const r = exact(value, participationKeys);
  const p = {
    participationId: uuid(r.participationId),
    enrollmentId: uuid(r.enrollmentId),
    stageId: uuid(r.stageId),
    companyId: uuid(r.companyId),
    roleId: uuid(r.roleId),
    versionId: uuid(r.versionId),
    reviewId: uuid(r.reviewId),
    senderContextId: uuid(r.senderContextId),
    senderAccountId: uuid(r.senderAccountId),
    physicalSenderId: uuid(r.physicalSenderId),
    providerConnectionId: uuid(r.providerConnectionId),
    workspaceId: providerId(r.workspaceId, 19),
    providerAccountId: providerId(r.providerAccountId, 19),
    profileUrl: profile(r.profileUrl),
    renderingFingerprint: hash(r.renderingFingerprint),
    providerListId: nullable(r.providerListId, providerId),
    providerCampaignId: nullable(r.providerCampaignId, providerId),
    campaignLeadId: nullable(r.campaignLeadId, providerId),
    memberId: nullable(r.memberId, opaque),
  };
  if (
    (p.campaignLeadId === null) !== (p.memberId === null) ||
    (p.memberId !== null && p.providerCampaignId === null)
  )
    throw new Error("Invalid observed delivery membership.");
  return p;
}

const statuses: readonly SendingEnrollmentStatus[] = [
  "pending",
  "active",
  "paused",
  "stopping",
  "stopped",
  "suppressed",
  "replied",
  "bounced",
  "failed",
  "completed_no_response",
];
const causes: readonly LinkedInControlCause[] = [
  "manual_pause",
  "manual_stop",
  "role_archived",
  "suppression",
  "reply",
];
function enumeration<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  const found = allowed.find((item) => item === value);
  if (found === undefined) throw new Error("Invalid LinkedIn control value.");
  return found;
}
function response(value: unknown): unknown {
  if (!Array.isArray(value) || value.length !== 1)
    throw new Error("Invalid LinkedIn control result rows.");
  return exact(value[0], ["result"]).result;
}
function actor(value: OutreachActor): OutreachActor {
  exact(value, ["actorMemberId", "actorAuthUserId"]);
  return {
    actorMemberId: uuid(value.actorMemberId),
    actorAuthUserId: uuid(value.actorAuthUserId),
  };
}
function refusal<T extends string>(
  value: unknown,
  allowed: readonly T[],
): Readonly<{ outcome: T }> {
  const row = exact(value, ["outcome"]);
  return { outcome: enumeration(row.outcome, allowed) };
}
function target(value: unknown): LinkedInControlTarget {
  const row = record(value);
  if (row.type === "stage") {
    exact(row, [
      "type",
      "stageId",
      "versionId",
      "reviewId",
      "senderContextId",
      "senderAccountId",
      "physicalSenderId",
      "providerConnectionId",
      "workspaceId",
      "providerAccountId",
      "providerCampaignId",
      "providerListId",
    ]);
    return {
      type: "stage",
      stageId: uuid(row.stageId),
      versionId: uuid(row.versionId),
      reviewId: uuid(row.reviewId),
      senderContextId: uuid(row.senderContextId),
      senderAccountId: uuid(row.senderAccountId),
      physicalSenderId: uuid(row.physicalSenderId),
      providerConnectionId: uuid(row.providerConnectionId),
      workspaceId: providerId(row.workspaceId, 19),
      providerAccountId: providerId(row.providerAccountId, 19),
      providerCampaignId: nullable(row.providerCampaignId, providerId),
      providerListId: nullable(row.providerListId, providerId),
    };
  }
  if (row.type === "participation") {
    exact(row, ["type", "participation"]);
    return {
      type: "participation",
      participation: participation(row.participation),
    };
  }
  if (row.type === "unresolved_enrollment") {
    exact(row, ["type", "enrollmentId"]);
    return {
      type: "unresolved_enrollment",
      enrollmentId: uuid(row.enrollmentId),
    };
  }
  if (row.type === "local_enrollment") {
    exact(row, ["type", "enrollmentId", "proof"]);
    if (row.proof !== "proven_no_dispatch")
      throw new Error("Invalid LinkedIn local stop proof.");
    return {
      type: "local_enrollment",
      enrollmentId: uuid(row.enrollmentId),
      proof: "proven_no_dispatch",
    };
  }
  throw new Error("Invalid LinkedIn control target.");
}
function positiveGeneration(value: unknown): number {
  const generation = count(value);
  if (generation < 1) throw new Error("Invalid LinkedIn generation.");
  return generation;
}
function localResult(value: unknown): LinkedInLocalControlResult {
  const row = record(value);
  if (
    row.outcome !== "paused" &&
    row.outcome !== "stopping" &&
    row.outcome !== "stopped"
  )
    return refusal(value, [
      "actor_forbidden",
      "not_found",
      "not_activated",
      "invalid_request",
      "conflict",
      "incomplete",
    ]);
  exact(row, ["outcome", "generation", "intentsCreated"]);
  const generation = nullable(row.generation, count);
  if (
    (generation !== null && generation < 1) ||
    (row.outcome === "paused" && generation === null)
  )
    throw new Error("Invalid LinkedIn pause generation.");
  return {
    outcome: row.outcome,
    generation,
    intentsCreated: count(row.intentsCreated),
  };
}
function intent(
  value: unknown,
  companyId: string,
  roleId: string,
  enrollmentId: string | null,
): LinkedInControlIntent {
  const row = exact(value, [
    "intentId",
    "companyId",
    "roleId",
    "kind",
    "cause",
    "sourceKey",
    "target",
    "requestedAt",
    "correlationId",
  ]);
  if (row.companyId !== companyId || row.roleId !== roleId)
    throw new Error("Invalid LinkedIn control scope.");
  const parsedTarget = target(row.target);
  const kind = enumeration(row.kind, ["pause", "stop", "local_stop"]);
  const cause = enumeration(row.cause, causes);
  if (
    (kind === "pause" &&
      (parsedTarget.type !== "stage" ||
        (cause !== "manual_pause" && cause !== "role_archived"))) ||
    (kind === "stop" &&
      parsedTarget.type !== "participation" &&
      parsedTarget.type !== "unresolved_enrollment") ||
    (kind === "local_stop" && parsedTarget.type !== "local_enrollment") ||
    (kind !== "pause" && cause === "manual_pause")
  )
    throw new Error("Invalid LinkedIn requested-control kind.");
  if (
    parsedTarget.type === "participation" &&
    (parsedTarget.participation.companyId !== companyId ||
      parsedTarget.participation.roleId !== roleId)
  )
    throw new Error("Invalid LinkedIn original participation scope.");
  if (enrollmentId !== null && parsedTarget.type !== "stage") {
    const original =
      parsedTarget.type === "participation"
        ? parsedTarget.participation.enrollmentId
        : parsedTarget.enrollmentId;
    if (original !== enrollmentId)
      throw new Error("Invalid LinkedIn enrollment inventory scope.");
  }
  return {
    intentId: uuid(row.intentId),
    companyId: uuid(row.companyId),
    roleId: uuid(row.roleId),
    kind,
    cause,
    sourceKey: text(row.sourceKey, 300),
    target: parsedTarget,
    requestedAt: timestamp(row.requestedAt),
    correlationId: uuid(row.correlationId),
  };
}
export function createLinkedInControlsRepository(
  execute: Execute,
  createError: () => Error,
): LinkedInControlsPort {
  async function run<T>(
    operation: () => Promise<unknown>,
    parse: (value: unknown) => T,
  ): Promise<T | Readonly<{ outcome: "incomplete" }>> {
    try {
      return parse(response(await operation()));
    } catch (error) {
      if (isLinkedInControlInventoryIncomplete(error))
        return { outcome: "incomplete" };
      throw createError();
    }
  }
  return {
    loadLinkedInControlState(requestActor, command) {
      return run(
        () => {
          exact(command, ["companyId", "roleId"]);
          const member = actor(requestActor);
          return execute`select private.load_linkedin_control_state(${member.actorMemberId}::uuid,${member.actorAuthUserId}::uuid,${uuid(command.companyId)}::uuid,${uuid(command.roleId)}::uuid) as result`;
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
            "generation",
            "enabled",
            "pauseKind",
            "pausedAt",
            "enrollments",
          ]);
          const generation = nullable(row.generation, count);
          if (
            typeof row.enabled !== "boolean" ||
            !Array.isArray(row.enrollments) ||
            row.enrollments.length > 1000
          )
            throw new Error("Invalid LinkedIn control state.");
          const pauseKind =
            row.pauseKind === null
              ? null
              : enumeration(row.pauseKind, ["manual_pause", "role_archived"]);
          const pausedAt = nullable(row.pausedAt, timestamp);
          if (
            (generation !== null && generation < 1) ||
            (generation === null && pauseKind !== null) ||
            (pauseKind === null) !== (pausedAt === null) ||
            (row.enabled && (generation === null || pauseKind !== null))
          )
            throw new Error("Invalid LinkedIn pause authority.");
          const enrollments = row.enrollments.map((value) => {
            const item = exact(value, ["enrollmentId", "status"]);
            return {
              enrollmentId: uuid(item.enrollmentId),
              status: enumeration(item.status, statuses),
            };
          });
          if (
            new Set(enrollments.map((item) => item.enrollmentId)).size !==
            enrollments.length
          )
            throw new Error("Duplicate LinkedIn state inventory.");
          return {
            outcome: "loaded",
            generation,
            enabled: row.enabled,
            pauseKind,
            pausedAt,
            enrollments,
          };
        },
      );
    },
    pauseLinkedInRole(requestActor, command) {
      return run(
        () => {
          exact(command, [
            "companyId",
            "roleId",
            "expectedGeneration",
            "idempotencyKey",
            "correlationId",
          ]);
          const member = actor(requestActor);
          const payload = JSON.stringify({
            companyId: uuid(command.companyId),
            roleId: uuid(command.roleId),
            expectedGeneration: positiveGeneration(command.expectedGeneration),
            idempotencyKey: uuid(command.idempotencyKey),
            correlationId: uuid(command.correlationId),
          });
          return execute`select private.pause_linkedin_role(${member.actorMemberId}::uuid,${member.actorAuthUserId}::uuid,${payload}::jsonb) as result`;
        },
        (value) => {
          const result = localResult(value);
          if (result.outcome === "stopped" || result.outcome === "stopping")
            throw new Error("Invalid LinkedIn pause outcome.");
          return result;
        },
      );
    },
    stopLinkedInEnrollment(requestActor, command) {
      return run(
        () => {
          exact(command, [
            "companyId",
            "roleId",
            "enrollmentId",
            "expectedStatus",
            "idempotencyKey",
            "correlationId",
          ]);
          const member = actor(requestActor);
          const payload = JSON.stringify({
            companyId: uuid(command.companyId),
            roleId: uuid(command.roleId),
            enrollmentId: uuid(command.enrollmentId),
            expectedStatus: enumeration(command.expectedStatus, statuses),
            idempotencyKey: uuid(command.idempotencyKey),
            correlationId: uuid(command.correlationId),
          });
          return execute`select private.stop_linkedin_enrollment(${member.actorMemberId}::uuid,${member.actorAuthUserId}::uuid,${payload}::jsonb) as result`;
        },
        (value) => {
          const result = localResult(value);
          if (result.outcome === "paused")
            throw new Error("Invalid LinkedIn stop outcome.");
          return result;
        },
      );
    },
    loadLinkedInControlIntents(command) {
      return run(
        () => {
          exact(command, ["companyId", "roleId", "enrollmentId"]);
          return execute`select private.load_linkedin_control_intents(${uuid(command.companyId)}::uuid,${uuid(command.roleId)}::uuid,${nullable(command.enrollmentId, uuid)}::uuid) as result`;
        },
        (value) => {
          const row = record(value);
          if (row.outcome !== "loaded")
            return refusal(value, [
              "not_found",
              "invalid_request",
              "incomplete",
            ]);
          exact(row, ["outcome", "intents"]);
          if (!Array.isArray(row.intents) || row.intents.length > 1000)
            throw new Error("Incomplete LinkedIn control inventory.");
          const intents = row.intents.map((value) =>
            intent(
              value,
              command.companyId,
              command.roleId,
              command.enrollmentId,
            ),
          );
          if (
            new Set(intents.map((item) => item.intentId)).size !==
            intents.length
          )
            throw new Error("Duplicate LinkedIn control intents.");
          return { outcome: "loaded", intents };
        },
      );
    },
  };
}
