import type {
  LinkedInDeliveryLedgerPort,
  LinkedInDeliveryEffectSubject,
  LinkedInStageParticipation,
  LinkedInDeliveryEvidence,
  LinkedInDeliveryControlTarget,
} from "@provena/application";
import { normalizeSuppressionLinkedInUrl } from "@provena/domain";
import {
  publicationKeys as exact,
  publicationRecord as record,
  publicationUuid as uuid,
  publicationCount as count,
} from "./publication-values.ts";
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
function ids(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 1000)
    throw new Error("Invalid delivery scope.");
  const parsed = value.map(uuid);
  if (new Set(parsed).size !== parsed.length)
    throw new Error("Duplicate delivery scope.");
  return [...parsed].sort();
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
function subject(value: unknown): LinkedInDeliveryEffectSubject {
  const r = exact(value, [
    "subjectId",
    "stageId",
    "operation",
    "participationIds",
    "scopeFingerprint",
    "requestFingerprint",
    "revision",
    "possibleDispatchAt",
    "acknowledgedAt",
    "unknownAt",
  ]);
  if (r.operation !== "import" && r.operation !== "start")
    throw new Error("Invalid delivery operation.");
  const s: LinkedInDeliveryEffectSubject = {
    subjectId: uuid(r.subjectId),
    stageId: uuid(r.stageId),
    operation: r.operation,
    participationIds: ids(r.participationIds),
    scopeFingerprint: hash(r.scopeFingerprint),
    requestFingerprint: hash(r.requestFingerprint),
    revision: count(r.revision),
    possibleDispatchAt: nullable(r.possibleDispatchAt, timestamp),
    acknowledgedAt: nullable(r.acknowledgedAt, timestamp),
    unknownAt: nullable(r.unknownAt, timestamp),
  };
  if (
    (s.operation === "import" && s.participationIds.length !== 1) ||
    ((s.acknowledgedAt !== null || s.unknownAt !== null) &&
      s.possibleDispatchAt === null)
  )
    throw new Error("Invalid delivery risk history.");
  return s;
}
function evidence(value: unknown): LinkedInDeliveryEvidence {
  const r = record(value);
  if (r.kind === "dispatch_risk") {
    exact(r, ["kind", "observedAt"]);
    return { kind: r.kind, observedAt: timestamp(r.observedAt) };
  }
  if (r.kind === "acknowledgment") {
    exact(r, ["kind", "observedAt", "providerCampaignId"]);
    return {
      kind: r.kind,
      observedAt: timestamp(r.observedAt),
      providerCampaignId: providerId(r.providerCampaignId),
    };
  }
  if (r.kind === "membership") {
    exact(r, [
      "kind",
      "observedAt",
      "participationId",
      "providerCampaignId",
      "providerAccountId",
      "profileUrl",
      "campaignLeadId",
      "memberId",
    ]);
    return {
      kind: r.kind,
      observedAt: timestamp(r.observedAt),
      participationId: uuid(r.participationId),
      providerCampaignId: providerId(r.providerCampaignId),
      providerAccountId: providerId(r.providerAccountId, 19),
      profileUrl: profile(r.profileUrl),
      campaignLeadId: providerId(r.campaignLeadId),
      memberId: opaque(r.memberId),
    };
  }
  if (r.kind === "unknown") {
    exact(r, ["kind", "observedAt", "reasonCode"]);
    if (
      r.reasonCode !== "mutation_unresolved" &&
      r.reasonCode !== "read_unavailable" &&
      r.reasonCode !== "scope_mismatch" &&
      r.reasonCode !== "membership_conflict"
    )
      throw new Error("Invalid delivery unknown reason.");
    return {
      kind: r.kind,
      observedAt: timestamp(r.observedAt),
      reasonCode: r.reasonCode,
    };
  }
  throw new Error("Invalid delivery evidence kind.");
}
function response(value: unknown): unknown {
  if (!Array.isArray(value) || value.length !== 1)
    throw new Error("Invalid delivery result rows.");
  return exact(value[0], ["result"]).result;
}
function refusal<T extends string>(
  value: unknown,
  allowed: readonly T[],
): Readonly<{ outcome: T }> {
  const r = exact(value, ["outcome"]);
  const outcome = allowed.find((v) => v === r.outcome);
  if (outcome === undefined) throw new Error("Invalid delivery refusal.");
  return { outcome };
}
function target(
  value: unknown,
  roleId: string,
  enrollmentId: string | null,
): LinkedInDeliveryControlTarget {
  const r = exact(value, [...participationKeys, "state", "subjects"]);
  const p = participation(
    Object.fromEntries(participationKeys.map((key) => [key, r[key]])),
  );
  if (
    p.roleId !== roleId ||
    (enrollmentId !== null && p.enrollmentId !== enrollmentId) ||
    !Array.isArray(r.subjects) ||
    r.subjects.length > 2
  )
    throw new Error("Invalid delivery control scope.");
  const subjects = r.subjects.map(subject);
  if (
    new Set(subjects.map((s) => s.subjectId)).size !== subjects.length ||
    subjects.some(
      (s) =>
        s.stageId !== p.stageId ||
        !s.participationIds.includes(p.participationId),
    )
  )
    throw new Error("Invalid delivery control subjects.");
  const state =
    p.memberId !== null
      ? "membership_observed"
      : subjects.some((s) => s.operation === "import")
        ? "possible_import"
        : "not_attempted";
  if (r.state !== state) throw new Error("Invalid delivery control risk.");
  return { ...p, state, subjects };
}
export function createLinkedInDeliveryLedgerRepository(
  execute: Execute,
  createError: () => Error,
): LinkedInDeliveryLedgerPort {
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
    ensureLinkedInStageParticipation(command) {
      return run(
        () => {
          exact(command, ["enrollmentId", "stageId", "correlationId"]);
          return execute`select private.ensure_linkedin_stage_participation(${uuid(command.enrollmentId)}::uuid,${uuid(command.stageId)}::uuid,${uuid(command.correlationId)}::uuid) as result`;
        },
        (value) => {
          const r = record(value);
          if (r.outcome !== "created" && r.outcome !== "replayed")
            return refusal(value, ["not_found", "conflict", "invalid_request"]);
          exact(r, ["outcome", "participation"]);
          const p = participation(r.participation);
          if (
            p.enrollmentId !== command.enrollmentId ||
            p.stageId !== command.stageId
          )
            throw new Error("Invalid delivery participation scope.");
          return { outcome: r.outcome, participation: p };
        },
      );
    },
    ensureLinkedInDeliveryEffectSubject(command) {
      return run(
        () => {
          exact(command, [
            "operation",
            "stageId",
            "participationIds",
            "correlationId",
          ]);
          if (command.operation !== "import" && command.operation !== "start")
            throw new Error("Invalid delivery operation.");
          const scope = ids(command.participationIds);
          if (command.operation === "import" && scope.length !== 1)
            throw new Error("Invalid import scope.");
          return execute`select private.ensure_linkedin_delivery_effect_subject(${command.operation}::text,${uuid(command.stageId)}::uuid,${scope}::uuid[],${uuid(command.correlationId)}::uuid) as result`;
        },
        (value) => {
          const r = record(value);
          if (r.outcome !== "created" && r.outcome !== "replayed")
            return refusal(value, ["not_ready", "conflict", "invalid_request"]);
          exact(r, ["outcome", "subject"]);
          const s = subject(r.subject);
          if (
            s.stageId !== command.stageId ||
            s.operation !== command.operation ||
            s.participationIds.join("|") !==
              ids(command.participationIds).join("|")
          )
            throw new Error("Invalid retained delivery scope.");
          return { outcome: r.outcome, subject: s };
        },
      );
    },
    recordLinkedInDeliveryEffectEvidence(command) {
      return run(
        () => {
          exact(command, ["subjectId", "expectedRevision", "evidence"]);
          return execute`select private.record_linkedin_delivery_effect_evidence(${uuid(command.subjectId)}::uuid,${count(command.expectedRevision)}::bigint,${JSON.stringify(evidence(command.evidence))}::jsonb) as result`;
        },
        (value) => {
          const r = exact(value, ["outcome", "revision"]);
          if (
            r.outcome !== "recorded" &&
            r.outcome !== "replayed" &&
            r.outcome !== "stale" &&
            r.outcome !== "conflict" &&
            r.outcome !== "invalid_request"
          )
            throw new Error("Invalid delivery CAS outcome.");
          const revision = nullable(r.revision, count);
          if (
            ((r.outcome === "recorded" || r.outcome === "replayed") &&
              revision === null) ||
            (r.outcome === "recorded" && revision === 0) ||
            (r.outcome === "invalid_request" && revision !== null)
          )
            throw new Error("Invalid delivery CAS revision.");
          return { outcome: r.outcome, revision };
        },
      );
    },
    loadLinkedInDeliveryControlTargets(command) {
      return run(
        () => {
          exact(command, ["roleId", "enrollmentId"]);
          return execute`select private.load_linkedin_delivery_control_targets(${uuid(command.roleId)}::uuid,${nullable(command.enrollmentId, uuid)}::uuid) as result`;
        },
        (value) => {
          const r = record(value);
          if (r.outcome !== "loaded")
            return refusal(value, [
              "not_found",
              "invalid_request",
              "incomplete",
            ]);
          exact(r, ["outcome", "targets"]);
          if (!Array.isArray(r.targets) || r.targets.length > 1000)
            throw new Error("Incomplete delivery control inventory.");
          const targets = r.targets.map((v) =>
            target(v, command.roleId, command.enrollmentId),
          );
          if (
            new Set(targets.map((v) => v.participationId)).size !==
            targets.length
          )
            throw new Error("Duplicate delivery control targets.");
          return { outcome: "loaded", targets };
        },
      );
    },
  };
}
