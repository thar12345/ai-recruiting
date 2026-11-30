import {
  heyReachReplyAmbiguousCodes,
  heyReachReplyRejectionCodes,
  linkedInTriageReplyClaimRefusalCodes,
  linkedInTriageReplyComposerRefusalCodes,
  linkedInTriageReplyRefusalCodes,
  linkedInTriageReplyStates,
  type LinkedInTriageReplyClaimResult,
  type LinkedInTriageReplyDispatchMark,
  type LinkedInTriageReplyDue,
  type LinkedInTriageReplyRecordOutcome,
  type LinkedInTriageReplySend,
  type LinkedInTriageReplyStorePort,
  type LinkedInTriageReplyUnknownCode,
  type LinkedInTriageReplyWebPort,
  type LoadLinkedInTriageReplyStateResult,
  type RequestLinkedInTriageReplyResult,
} from "@provena/application";

type Execute = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const unknownCodes: readonly LinkedInTriageReplyUnknownCode[] = [
  ...heyReachReplyAmbiguousCodes,
  "lease_lapsed",
];
/** Admission codes plus the fence-only refusal when the candidate wrote again. */
const dispatchRefusalCodes = [
  ...linkedInTriageReplyRefusalCodes,
  "thread_changed",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function exact(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("Invalid LinkedIn reply object.");
  if (Object.keys(value).sort().join("\n") !== [...keys].sort().join("\n"))
    throw new Error("Invalid LinkedIn reply fields.");
  return value;
}
function uuid(value: unknown): string {
  if (typeof value !== "string" || !uuidPattern.test(value))
    throw new Error("Invalid LinkedIn reply identifier.");
  return value;
}
function nullableUuid(value: unknown): string | null {
  return value === null ? null : uuid(value);
}
function text(value: unknown, maximum: number): string {
  if (typeof value !== "string" || value.length < 1 || value.length > maximum)
    throw new Error("Invalid LinkedIn reply text.");
  return value;
}
function timestamp(value: unknown): string {
  if (typeof value !== "string" || value.length > 40)
    throw new Error("Invalid LinkedIn reply timestamp.");
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed))
    throw new Error("Invalid LinkedIn reply timestamp.");
  return new Date(parsed).toISOString();
}
function nullableTimestamp(value: unknown): string | null {
  return value === null ? null : timestamp(value);
}
function count(value: unknown, maximum: number): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > maximum
  )
    throw new Error("Invalid LinkedIn reply count.");
  return value;
}
function member<T extends string>(values: readonly T[], value: unknown): T {
  const match = values.find((candidate) => candidate === value);
  if (match === undefined) throw new Error("Invalid LinkedIn reply code.");
  return match;
}
function nullableMember<T extends string>(
  values: readonly T[],
  value: unknown,
): T | null {
  return value === null ? null : member(values, value);
}
function result(rows: unknown): Record<string, unknown> {
  if (!Array.isArray(rows) || rows.length !== 1)
    throw new Error("Invalid LinkedIn reply response.");
  const row = exact(rows[0], ["result"]).result;
  if (!isRecord(row)) throw new Error("Invalid LinkedIn reply result.");
  return row;
}
function bare<T extends string>(
  row: Record<string, unknown>,
  outcomes: readonly T[],
): Readonly<{ outcome: T }> | null {
  const outcome = outcomes.find((candidate) => candidate === row.outcome);
  if (outcome === undefined) return null;
  exact(row, ["outcome"]);
  return { outcome };
}

function send(value: unknown): LinkedInTriageReplySend {
  const row = exact(value, [
    "sendId",
    "state",
    "bodyText",
    "authorMemberId",
    "authorName",
    "createdAt",
    "possibleDispatchAt",
    "acceptedAt",
    "confirmedAt",
    "completedAt",
    "refusalCode",
    "failureCode",
    "unknownCode",
    "sentMessageId",
  ]);
  const state = member(linkedInTriageReplyStates, row.state);
  const refusalCode = nullableMember(
    linkedInTriageReplyClaimRefusalCodes,
    row.refusalCode,
  );
  const failureCode = nullableMember(
    heyReachReplyRejectionCodes,
    row.failureCode,
  );
  const unknownCode = nullableMember(unknownCodes, row.unknownCode);
  if (
    (state === "refused") !== (refusalCode !== null) ||
    (state === "failed") !== (failureCode !== null) ||
    ((state === "unknown" || state === "unresolved") && unknownCode === null)
  )
    throw new Error("Invalid LinkedIn reply send codes.");
  return {
    sendId: uuid(row.sendId),
    state,
    bodyText: text(row.bodyText, 4000),
    authorMemberId: uuid(row.authorMemberId),
    authorName: row.authorName === null ? null : text(row.authorName, 400),
    createdAt: timestamp(row.createdAt),
    possibleDispatchAt: nullableTimestamp(row.possibleDispatchAt),
    acceptedAt: nullableTimestamp(row.acceptedAt),
    confirmedAt: nullableTimestamp(row.confirmedAt),
    completedAt: nullableTimestamp(row.completedAt),
    refusalCode,
    failureCode,
    unknownCode,
    sentMessageId: nullableUuid(row.sentMessageId),
  };
}

function stateResult(rows: unknown): LoadLinkedInTriageReplyStateResult {
  const row = result(rows);
  const refused = bare(row, [
    "actor_forbidden",
    "invalid_request",
    "not_found",
    "channel_unsupported",
  ] as const);
  if (refused !== null) return refused;
  const loaded = exact(row, [
    "outcome",
    "conversationId",
    "lockVersion",
    "latestMessageId",
    "composer",
    "originalSenderName",
    "sends",
  ]);
  if (loaded.outcome !== "loaded")
    throw new Error("Invalid LinkedIn reply state outcome.");
  const composer = exact(loaded.composer, ["available", "refusalCode"]);
  if (typeof composer.available !== "boolean")
    throw new Error("Invalid LinkedIn reply composer.");
  if (!Array.isArray(loaded.sends) || loaded.sends.length > 20)
    throw new Error("Invalid LinkedIn reply sends.");
  return {
    outcome: "loaded",
    conversationId: uuid(loaded.conversationId),
    lockVersion: count(loaded.lockVersion, Number.MAX_SAFE_INTEGER),
    latestMessageId: nullableUuid(loaded.latestMessageId),
    composer: composer.available
      ? composer.refusalCode === null
        ? { available: true, refusalCode: null }
        : (() => {
            throw new Error("Invalid LinkedIn reply composer pairing.");
          })()
      : {
          available: false,
          refusalCode: member(
            linkedInTriageReplyComposerRefusalCodes,
            composer.refusalCode,
          ),
        },
    originalSenderName:
      loaded.originalSenderName === null
        ? null
        : text(loaded.originalSenderName, 200),
    sends: loaded.sends.map(send),
  };
}

function requestResult(rows: unknown): RequestLinkedInTriageReplyResult {
  const row = result(rows);
  const refused = bare(row, [
    "actor_forbidden",
    "invalid_request",
    "invalid_body",
    "not_found",
    "channel_unsupported",
    "idempotency_conflict",
    "thread_unmatched",
    "thread_closed",
    "reply_disabled",
  ] as const);
  if (refused !== null) return refused;
  switch (row.outcome) {
    case "queued": {
      const queued = exact(row, [
        "outcome",
        "sendId",
        "outboxEventId",
        "lockVersion",
        "replayed",
      ]);
      if (typeof queued.replayed !== "boolean")
        throw new Error("Invalid LinkedIn reply replay flag.");
      return {
        outcome: "queued",
        sendId: uuid(queued.sendId),
        outboxEventId: uuid(queued.outboxEventId),
        lockVersion: count(queued.lockVersion, Number.MAX_SAFE_INTEGER),
        replayed: queued.replayed,
      };
    }
    case "lock_conflict":
      exact(row, ["outcome", "lockVersion"]);
      return {
        outcome: "lock_conflict",
        lockVersion: count(row.lockVersion, Number.MAX_SAFE_INTEGER),
      };
    case "thread_changed":
      exact(row, ["outcome", "latestMessageId"]);
      return {
        outcome: "thread_changed",
        latestMessageId: nullableUuid(row.latestMessageId),
      };
    case "send_in_flight":
      exact(row, ["outcome", "sendId"]);
      return { outcome: "send_in_flight", sendId: uuid(row.sendId) };
    case "refused":
      exact(row, ["outcome", "refusalCode"]);
      return {
        outcome: "refused",
        refusalCode: member(linkedInTriageReplyRefusalCodes, row.refusalCode),
      };
    default:
      throw new Error("Invalid LinkedIn reply request outcome.");
  }
}

function claimResult(rows: unknown): LinkedInTriageReplyClaimResult {
  const row = result(rows);
  const settled = bare(row, ["stale", "not_found", "invalid_request"] as const);
  if (settled !== null) return settled;
  switch (row.outcome) {
    case "claimed": {
      const claimed = exact(row, [
        "outcome",
        "sendId",
        "claimToken",
        "claimGeneration",
        "providerConnectionId",
        "workspaceId",
        "senderAccountId",
        "conversationId",
        "bodyText",
        "correlationId",
      ]);
      const generation = count(
        claimed.claimGeneration,
        Number.MAX_SAFE_INTEGER,
      );
      if (generation < 1) throw new Error("Invalid LinkedIn reply generation.");
      const workspaceId = text(claimed.workspaceId, 19);
      const senderAccountId = text(claimed.senderAccountId, 19);
      if (
        !/^[1-9][0-9]{0,18}$/u.test(workspaceId) ||
        !/^[1-9][0-9]{0,18}$/u.test(senderAccountId)
      )
        throw new Error("Invalid LinkedIn reply provider identifier.");
      return {
        outcome: "claimed",
        claim: {
          sendId: uuid(claimed.sendId),
          claimToken: uuid(claimed.claimToken),
          claimGeneration: generation,
          providerConnectionId: uuid(claimed.providerConnectionId),
          workspaceId,
          senderAccountId,
          conversationId: text(claimed.conversationId, 4096),
          bodyText: text(claimed.bodyText, 4000),
          correlationId: uuid(claimed.correlationId),
        },
      };
    }
    case "busy":
      exact(row, ["outcome", "retryAt"]);
      return { outcome: "busy", retryAt: timestamp(row.retryAt) };
    case "refused":
      exact(row, ["outcome", "code"]);
      return {
        outcome: "refused",
        code: member(linkedInTriageReplyClaimRefusalCodes, row.code),
      };
    default:
      throw new Error("Invalid LinkedIn reply claim outcome.");
  }
}

function markResult(rows: unknown): LinkedInTriageReplyDispatchMark {
  const row = result(rows);
  const settled = bare(row, [
    "dispatching",
    "stale",
    "not_found",
    "invalid_request",
  ] as const);
  if (settled !== null) return settled;
  if (row.outcome === "deferred_budget") {
    exact(row, ["outcome", "retryAt"]);
    if (
      typeof row.retryAt !== "string" ||
      row.retryAt.length > 64 ||
      !/^\d{4,}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}(?::\d{2}){0,2})$/u.test(
        row.retryAt,
      )
    )
      throw new Error("Invalid LinkedIn reply deferral time.");
    return { outcome: "deferred_budget", retryAt: row.retryAt };
  }
  if (row.outcome !== "refused")
    throw new Error("Invalid LinkedIn reply dispatch outcome.");
  exact(row, ["outcome", "code"]);
  return {
    outcome: "refused",
    code: member(dispatchRefusalCodes, row.code),
  };
}

function recordResult(rows: unknown): LinkedInTriageReplyRecordOutcome {
  const row = result(rows);
  const settled = bare(row, ["stale", "not_found", "invalid_request"] as const);
  if (settled !== null) return settled;
  if (row.outcome !== "recorded")
    throw new Error("Invalid LinkedIn reply record outcome.");
  exact(row, ["outcome", "state"]);
  return {
    outcome: "recorded",
    state: member(
      ["accepted", "confirmed", "failed", "unknown"] as const,
      row.state,
    ),
  };
}

function due(value: unknown): LinkedInTriageReplyDue {
  const row = exact(value, [
    "sendId",
    "outboxEventId",
    "companyId",
    "roleId",
    "candidacyId",
    "correlationId",
  ]);
  return {
    sendId: uuid(row.sendId),
    outboxEventId: uuid(row.outboxEventId),
    companyId: uuid(row.companyId),
    roleId: uuid(row.roleId),
    candidacyId: uuid(row.candidacyId),
    correlationId: uuid(row.correlationId),
  };
}

function boundedLimit(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > 100
  )
    throw new Error("Invalid LinkedIn reply limit.");
  return value;
}

function fenceArguments(value: unknown): Readonly<{
  sendId: string;
  claimToken: string;
  claimGeneration: number;
}> {
  const fence = exact(value, ["sendId", "claimToken", "claimGeneration"]);
  const claimGeneration = count(fence.claimGeneration, Number.MAX_SAFE_INTEGER);
  if (claimGeneration < 1) throw new Error("Invalid LinkedIn reply fence.");
  return {
    sendId: uuid(fence.sendId),
    claimToken: uuid(fence.claimToken),
    claimGeneration,
  };
}

function providerResult(value: unknown): string {
  if (!isRecord(value)) throw new Error("Invalid LinkedIn reply result.");
  switch (value.kind) {
    case "accepted":
      exact(value, ["kind"]);
      return JSON.stringify({ kind: "accepted" });
    case "rejected":
      exact(value, ["kind", "failureCode"]);
      return JSON.stringify({
        kind: "rejected",
        failureCode: member(heyReachReplyRejectionCodes, value.failureCode),
      });
    case "ambiguous":
      exact(value, ["kind", "unknownCode"]);
      return JSON.stringify({
        kind: "ambiguous",
        unknownCode: member(heyReachReplyAmbiguousCodes, value.unknownCode),
      });
    default:
      throw new Error("Invalid LinkedIn reply result kind.");
  }
}

/** Member doors of schema 449. Web runtime only. */
export function createLinkedInTriageReplyWebRepository(
  execute: Execute,
  createError: () => Error,
): LinkedInTriageReplyWebPort {
  return {
    async loadLinkedInTriageReplyState(query) {
      try {
        exact(query, ["actor", "conversationId"]);
        const actor = exact(query.actor, ["actorAuthUserId", "actorMemberId"]);
        return stateResult(
          await execute`select private.load_linkedin_triage_reply_state(${uuid(actor.actorMemberId)}::uuid,${uuid(actor.actorAuthUserId)}::uuid,${uuid(query.conversationId)}::uuid) as result`,
        );
      } catch {
        throw createError();
      }
    },
    async requestLinkedInTriageReply(command) {
      try {
        exact(command, [
          "actor",
          "bodyText",
          "conversationId",
          "correlationId",
          "expectedLatestMessageId",
          "expectedLockVersion",
          "idempotencyKey",
          "replyEnabled",
        ]);
        const actor = exact(command.actor, [
          "actorAuthUserId",
          "actorMemberId",
        ]);
        // The door owns normalisation; this only bounds what crosses the wire.
        if (
          typeof command.bodyText !== "string" ||
          command.bodyText.length > 20_000
        )
          throw new Error("Invalid LinkedIn reply body.");
        if (typeof command.replyEnabled !== "boolean")
          throw new Error("Invalid LinkedIn reply gate.");
        const expectedLockVersion = count(
          command.expectedLockVersion,
          Number.MAX_SAFE_INTEGER,
        );
        return requestResult(
          await execute`select private.request_linkedin_triage_reply(${uuid(actor.actorMemberId)}::uuid,${uuid(actor.actorAuthUserId)}::uuid,${uuid(command.conversationId)}::uuid,${expectedLockVersion}::bigint,${nullableUuid(command.expectedLatestMessageId)}::uuid,${command.bodyText}::text,${uuid(command.idempotencyKey)}::uuid,${uuid(command.correlationId)}::uuid,${command.replyEnabled}::boolean) as result`,
        );
      } catch {
        throw createError();
      }
    },
  };
}

/** Worker doors of schema 449. Worker runtime only. */
export function createLinkedInTriageReplyStoreRepository(
  execute: Execute,
  createError: () => Error,
): LinkedInTriageReplyStorePort {
  return {
    async claimLinkedInTriageReply(command) {
      try {
        exact(command, ["sendId", "claimToken", "leaseSeconds"]);
        const leaseSeconds = count(command.leaseSeconds, 300);
        if (leaseSeconds < 30) throw new Error("Invalid LinkedIn reply lease.");
        return claimResult(
          await execute`select private.claim_linkedin_triage_reply(${uuid(command.sendId)}::uuid,${uuid(command.claimToken)}::uuid,${leaseSeconds}::integer) as result`,
        );
      } catch {
        throw createError();
      }
    },
    async markLinkedInTriageReplyDispatching(fence, credentialSha256) {
      try {
        const parsed = fenceArguments(fence);
        if (
          typeof credentialSha256 !== "string" ||
          !/^[a-f0-9]{64}$/u.test(credentialSha256)
        )
          throw new Error("Invalid HeyReach credential digest.");
        return markResult(
          await execute`select private.mark_linkedin_triage_reply_dispatching(${parsed.sendId}::uuid,${parsed.claimToken}::uuid,${parsed.claimGeneration}::bigint,${credentialSha256}::text) as result`,
        );
      } catch {
        throw createError();
      }
    },
    async recordLinkedInTriageReplyResult(fence, providerOutcome) {
      try {
        const parsed = fenceArguments(fence);
        const payload = providerResult(providerOutcome);
        return recordResult(
          await execute`select private.record_linkedin_triage_reply_result(${parsed.sendId}::uuid,${parsed.claimToken}::uuid,${parsed.claimGeneration}::bigint,${payload}::jsonb) as result`,
        );
      } catch {
        throw createError();
      }
    },
    async expediteLinkedInReplyPoll(command) {
      try {
        exact(command, ["sendId"]);
        const row = result(
          await execute`select private.expedite_linkedin_reply_poll(${uuid(command.sendId)}::uuid) as result`,
        );
        const outcome = bare(row, [
          "expedited",
          "not_found",
          "invalid_request",
        ] as const);
        if (outcome === null)
          throw new Error("Invalid LinkedIn reply expedite outcome.");
        return outcome;
      } catch {
        throw createError();
      }
    },
    async sweepLinkedInTriageReplies(command) {
      try {
        exact(command, ["limit"]);
        const row = result(
          await execute`select private.sweep_linkedin_triage_replies(${boundedLimit(command.limit)}::integer) as result`,
        );
        const invalid = bare(row, ["invalid_request"] as const);
        if (invalid !== null) return invalid;
        exact(row, ["outcome", "counts"]);
        if (row.outcome !== "swept")
          throw new Error("Invalid LinkedIn reply sweep outcome.");
        const counts = exact(row.counts, [
          "requeued",
          "lapsedUnknown",
          "unresolved",
          "echoOverdue",
        ]);
        return {
          outcome: "swept",
          counts: {
            requeued: count(counts.requeued, 100),
            lapsedUnknown: count(counts.lapsedUnknown, 100),
            unresolved: count(counts.unresolved, 100),
            echoOverdue: count(counts.echoOverdue, 100),
          },
        };
      } catch {
        throw createError();
      }
    },
    async listLinkedInTriageRepliesDue(command) {
      try {
        exact(command, ["limit"]);
        const limit = boundedLimit(command.limit);
        const row = result(
          await execute`select private.list_linkedin_triage_replies_due(${limit}::integer) as result`,
        );
        const invalid = bare(row, ["invalid_request"] as const);
        if (invalid !== null) return invalid;
        exact(row, ["outcome", "sends"]);
        if (
          row.outcome !== "listed" ||
          !Array.isArray(row.sends) ||
          row.sends.length > limit
        )
          throw new Error("Invalid LinkedIn reply due list.");
        return { outcome: "listed", sends: row.sends.map(due) };
      } catch {
        throw createError();
      }
    },
  };
}
