import { createHash } from "node:crypto";

import type {
  InboundObservationStorePort,
  SendingHistoryCursorStore,
  SendingHistoryResourceClaim,
  SendingHistoryResourceKind,
  SendingMailHistoryStore,
} from "@provena/application";
import { deriveInstantlyDeliveryKey } from "@provena/domain";

export type SendingHistoryQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type SendingHistoryResourceCandidate = Readonly<{
  kind: SendingHistoryResourceKind;
  mailboxEmail: string;
  providerCampaignId: string;
  providerConnectionId: string;
  resourceInceptionAt: Date;
}>;

export type SendingHistoryCandidateSource = (
  /** Must return eligible resources in durable oldest-incomplete order. */
  request: Readonly<{
    kinds: readonly SendingHistoryResourceKind[];
    now: Date;
  }>,
) => Promise<readonly SendingHistoryResourceCandidate[]>;

export function createSendingHistoryCandidateSource(
  execute: SendingHistoryQueryExecutor,
  createError: ErrorFactory = defaultErrorFactory,
): SendingHistoryCandidateSource {
  return async (request) => {
    if (
      !validDate(request.now) ||
      request.kinds.length < 1 ||
      request.kinds.some((kind) => !resourceKinds.has(kind))
    ) {
      throw createError("invalid_input");
    }
    const rows = await query(
      execute,
      createError,
      () => execute`
      select resource.kind,
        resource.mailbox_email as "mailboxEmail",
        resource.provider_campaign_id as "providerCampaignId",
        resource.provider_connection_id::text as "providerConnectionId",
        resource.resource_inception_at as "resourceInceptionAt"
      from private.list_sending_history_resources(
        ${request.kinds}::pg_catalog.text[],
        ${150}::pg_catalog.int4,
        ${request.now}::pg_catalog.timestamptz
      ) as resource
    `,
    );
    if (!Array.isArray(rows)) throw createError("invalid_result");
    const candidates = rows.map((row) => {
      if (
        !record(row) ||
        !exactKeys(row, [
          "kind",
          "mailboxEmail",
          "providerCampaignId",
          "providerConnectionId",
          "resourceInceptionAt",
        ])
      ) {
        throw createError("invalid_result");
      }
      const candidate = {
        kind: row.kind,
        mailboxEmail: row.mailboxEmail,
        providerCampaignId: row.providerCampaignId,
        providerConnectionId: row.providerConnectionId,
        resourceInceptionAt: parseDate(row.resourceInceptionAt),
      } as SendingHistoryResourceCandidate;
      if (!validCandidate(candidate)) throw createError("invalid_result");
      return normalizedCandidate(candidate);
    });
    return Object.freeze(candidates);
  };
}

export type SendingHistoryRepositoryErrorCode =
  "invalid_input" | "invalid_result" | "query_failed";

export class SendingHistoryRepositoryError extends Error {
  readonly code: SendingHistoryRepositoryErrorCode;

  constructor(code: SendingHistoryRepositoryErrorCode) {
    super(`Sending history repository failure: ${code}.`);
    this.name = "SendingHistoryRepositoryError";
    this.code = code;
  }
}

type ErrorFactory = (code: SendingHistoryRepositoryErrorCode) => Error;

const defaultErrorFactory: ErrorFactory = (code) =>
  new SendingHistoryRepositoryError(code);
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const errorCodePattern = /^[a-z][a-z0-9_]{0,119}$/u;
const resourceKinds = new Set<SendingHistoryResourceKind>([
  "attribution",
  "inbound",
  "outbound",
]);

type CursorState = Readonly<{
  cursor: string | null;
  kind: SendingHistoryResourceKind;
  mailboxEmail: string;
  previousCursors: readonly string[];
  providerCampaignId: string;
  retryAt: Date | null;
  scanLowerBound: Date | null;
  scanUpperBound: Date | null;
  schemaVersion: 2;
}>;

type ActiveClaim = Readonly<{
  claim: SendingHistoryResourceClaim;
  claimToken: string;
  state: CursorState;
}>;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
) {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

function validDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.valueOf());
}

function parseDate(value: unknown): Date | null | undefined {
  if (value === null) return null;
  const parsed = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(parsed.valueOf()) ? parsed : undefined;
}

function validCandidate(value: SendingHistoryResourceCandidate): boolean {
  return (
    resourceKinds.has(value.kind) &&
    uuidPattern.test(value.providerConnectionId) &&
    uuidPattern.test(value.providerCampaignId) &&
    emailPattern.test(value.mailboxEmail) &&
    value.mailboxEmail.length <= 320 &&
    validDate(value.resourceInceptionAt)
  );
}

function normalizedCandidate(
  value: SendingHistoryResourceCandidate,
): SendingHistoryResourceCandidate {
  return Object.freeze({
    ...value,
    mailboxEmail: value.mailboxEmail.trim().toLowerCase(),
    providerCampaignId: value.providerCampaignId.toLowerCase(),
    providerConnectionId: value.providerConnectionId.toLowerCase(),
  });
}

function resourceKey(candidate: SendingHistoryResourceCandidate): string {
  const digest = createHash("sha256")
    .update(
      [
        candidate.providerConnectionId,
        candidate.kind,
        candidate.providerCampaignId,
        candidate.mailboxEmail,
      ].join("\u0000"),
      "utf8",
    )
    .digest("hex");
  return `sending_history_v1:${candidate.kind}:${digest}`;
}

function stateJson(state: CursorState): string {
  return JSON.stringify({
    cursor: state.cursor,
    kind: state.kind,
    mailboxEmail: state.mailboxEmail,
    previousCursors: state.previousCursors,
    providerCampaignId: state.providerCampaignId,
    retryAt: state.retryAt?.toISOString() ?? null,
    scanLowerBound: state.scanLowerBound?.toISOString() ?? null,
    scanUpperBound: state.scanUpperBound?.toISOString() ?? null,
    schemaVersion: 2,
  });
}

function parseCursorState(value: unknown): CursorState | null | undefined {
  if (value === null) return null;
  const schemaVersion = record(value) ? value.schemaVersion : null;
  const expectedKeys = [
    "cursor",
    "kind",
    "mailboxEmail",
    "previousCursors",
    "providerCampaignId",
    ...(schemaVersion === 2 ? ["retryAt"] : []),
    "scanLowerBound",
    "scanUpperBound",
    "schemaVersion",
  ];
  if (
    !record(value) ||
    !exactKeys(value, expectedKeys) ||
    (schemaVersion !== 1 && schemaVersion !== 2) ||
    typeof value.kind !== "string" ||
    !resourceKinds.has(value.kind as SendingHistoryResourceKind) ||
    typeof value.mailboxEmail !== "string" ||
    !emailPattern.test(value.mailboxEmail) ||
    typeof value.providerCampaignId !== "string" ||
    !uuidPattern.test(value.providerCampaignId) ||
    (value.cursor !== null && typeof value.cursor !== "string") ||
    !Array.isArray(value.previousCursors) ||
    value.previousCursors.length > 10_000 ||
    value.previousCursors.some(
      (cursor) =>
        typeof cursor !== "string" || cursor.length < 1 || cursor.length > 2048,
    )
  ) {
    return undefined;
  }
  const lower = parseDate(value.scanLowerBound);
  const upper = parseDate(value.scanUpperBound);
  const retryAt = schemaVersion === 2 ? parseDate(value.retryAt) : null;
  if (
    lower === undefined ||
    upper === undefined ||
    retryAt === undefined ||
    (lower === null) !== (upper === null) ||
    (lower !== null && upper !== null && lower.valueOf() > upper.valueOf()) ||
    (value.cursor !== null && value.previousCursors.includes(value.cursor))
  ) {
    return undefined;
  }
  return Object.freeze({
    cursor: value.cursor as string | null,
    kind: value.kind as SendingHistoryResourceKind,
    mailboxEmail: value.mailboxEmail.toLowerCase(),
    previousCursors: Object.freeze([...(value.previousCursors as string[])]),
    providerCampaignId: value.providerCampaignId.toLowerCase(),
    retryAt,
    scanLowerBound: lower,
    scanUpperBound: upper,
    schemaVersion: 2,
  });
}

async function query(
  execute: SendingHistoryQueryExecutor,
  createError: ErrorFactory,
  operation: () => Promise<unknown>,
) {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof SendingHistoryRepositoryError) throw error;
    throw createError("query_failed");
  }
}

function oneRow(
  rows: unknown,
  createError: ErrorFactory,
): Record<string, unknown> {
  if (!Array.isArray(rows) || rows.length !== 1 || !record(rows[0])) {
    throw createError("invalid_result");
  }
  return rows[0];
}

function cursorRow(
  rows: unknown,
  createError: ErrorFactory,
): Readonly<{
  cursorId: string | null;
  cursorJson: unknown;
  outcome: "claimed" | "unavailable";
  watermarkAt: Date | null;
}> {
  const row = oneRow(rows, createError);
  if (
    !exactKeys(row, ["cursorId", "cursorJson", "outcome", "watermarkAt"]) ||
    (row.outcome !== "claimed" && row.outcome !== "unavailable")
  ) {
    throw createError("invalid_result");
  }
  const watermarkAt = parseDate(row.watermarkAt);
  if (watermarkAt === undefined) throw createError("invalid_result");
  if (row.outcome === "unavailable") {
    if (
      row.cursorId !== null ||
      row.cursorJson !== null ||
      watermarkAt !== null
    ) {
      throw createError("invalid_result");
    }
    return {
      cursorId: null,
      cursorJson: null,
      outcome: row.outcome,
      watermarkAt,
    };
  }
  if (typeof row.cursorId !== "string" || !uuidPattern.test(row.cursorId)) {
    throw createError("invalid_result");
  }
  return {
    cursorId: row.cursorId,
    cursorJson: row.cursorJson,
    outcome: row.outcome,
    watermarkAt,
  };
}

function initialState(
  candidate: SendingHistoryResourceCandidate,
  watermarkAt: Date | null,
  now: Date,
  overlapMs: number,
): CursorState {
  const overlapStart =
    watermarkAt === null
      ? candidate.resourceInceptionAt
      : new Date(watermarkAt.valueOf() - overlapMs);
  return Object.freeze({
    cursor: null,
    kind: candidate.kind,
    mailboxEmail: candidate.mailboxEmail,
    previousCursors: Object.freeze([]),
    providerCampaignId: candidate.providerCampaignId,
    retryAt: null,
    scanLowerBound: new Date(
      Math.max(candidate.resourceInceptionAt.valueOf(), overlapStart.valueOf()),
    ),
    scanUpperBound: now,
    schemaVersion: 2,
  });
}

function stateMatchesCandidate(
  state: CursorState,
  candidate: SendingHistoryResourceCandidate,
) {
  return (
    state.kind === candidate.kind &&
    state.mailboxEmail === candidate.mailboxEmail &&
    state.providerCampaignId === candidate.providerCampaignId
  );
}

function validMailObservation(
  observation: Parameters<
    SendingMailHistoryStore["commitPage"]
  >[0]["observations"][number],
): boolean {
  const createdAt = Date.parse(observation.createdAt);
  const occurredAt = Date.parse(observation.occurredAt);
  return (
    observation.id.length >= 1 &&
    observation.id.length <= 255 &&
    (observation.campaignId === null ||
      uuidPattern.test(observation.campaignId)) &&
    (observation.leadEmail === null ||
      (observation.leadEmail.length <= 320 &&
        emailPattern.test(observation.leadEmail))) &&
    Number.isFinite(createdAt) &&
    Number.isFinite(occurredAt)
  );
}

async function evidenceFor(
  direction: "inbound" | "outbound",
  observation: Parameters<
    SendingMailHistoryStore["commitPage"]
  >[0]["observations"][number],
) {
  const parsedStep =
    observation.providerStep !== null &&
    /^\d{1,5}$/u.test(observation.providerStep)
      ? Number(observation.providerStep)
      : null;
  const stepOrdinal =
    parsedStep !== null && parsedStep <= 10_000 ? parsedStep : null;
  return {
    bodyText: observation.bodyText ?? observation.bodyHtml ?? "",
    contentUnavailable:
      observation.bodyText === null && observation.bodyHtml === null,
    evidenceSha256: await deriveInstantlyDeliveryKey({
      eventType: direction === "inbound" ? "reply_received" : "email_sent",
      leadEmail: observation.leadEmail,
      occurredAt: new Date(observation.occurredAt),
      providerCampaignId: observation.campaignId,
      providerEmailId: observation.id,
      stepOrdinal,
    }),
    stepOrdinal,
  };
}

export function createSendingHistoryRepository(
  execute: SendingHistoryQueryExecutor,
  listCandidates: SendingHistoryCandidateSource,
  createError: ErrorFactory = defaultErrorFactory,
): SendingHistoryCursorStore &
  SendingMailHistoryStore &
  Pick<InboundObservationStorePort, "recordInboundObservation"> {
  const activeClaims = new Map<string, ActiveClaim>();

  const claimExact = async (
    candidate: SendingHistoryResourceCandidate,
    claimToken: string,
    leaseSeconds: number,
    now: Date,
  ) =>
    cursorRow(
      await query(
        execute,
        createError,
        () => execute`
        select claimed.outcome,
          claimed.cursor_id::text as "cursorId",
          claimed.cursor_json as "cursorJson",
          claimed.watermark_at as "watermarkAt"
        from private.claim_sending_resource_cursor(
          ${candidate.providerConnectionId}::pg_catalog.uuid,
          ${resourceKey(candidate)}::pg_catalog.text,
          ${claimToken}::pg_catalog.text,
          ${leaseSeconds}::pg_catalog.int4,
          ${now}::pg_catalog.timestamptz
        ) as claimed
      `,
      ),
      createError,
    );

  const settleExact = async (
    cursorId: string,
    claimToken: string,
    cursorJson: string | null,
    watermarkAt: Date | null,
    errorCode: string | null,
    now: Date,
  ) => {
    const row = oneRow(
      await query(
        execute,
        createError,
        () => execute`
        select settled.outcome
        from private.settle_sending_resource_cursor(
          ${cursorId}::pg_catalog.uuid,
          ${claimToken}::pg_catalog.text,
          ${cursorJson}::jsonb,
          ${watermarkAt}::pg_catalog.timestamptz,
          ${errorCode}::pg_catalog.text,
          ${now}::pg_catalog.timestamptz
        ) as settled
      `,
      ),
      createError,
    );
    if (
      !exactKeys(row, ["outcome"]) ||
      (row.outcome !== "settled" && row.outcome !== "lease_lost")
    ) {
      throw createError("invalid_result");
    }
    return row.outcome;
  };

  return Object.freeze({
    async admitEmailRead(
      request: Parameters<SendingHistoryCursorStore["admitEmailRead"]>[0],
    ) {
      const active = activeClaims.get(request.cursorId);
      if (
        !uuidPattern.test(request.cursorId) ||
        !uuidPattern.test(request.claimToken) ||
        active === undefined ||
        active.claimToken !== request.claimToken
      )
        throw createError("invalid_input");
      const row = oneRow(
        await query(
          execute,
          createError,
          () => execute`
        select admission.outcome, admission.retry_at as "retryAt"
        from private.admit_sending_history_email_read(
          ${request.cursorId}::pg_catalog.uuid, ${request.claimToken}::pg_catalog.text
        ) as admission
      `,
        ),
        createError,
      );
      if (!exactKeys(row, ["outcome", "retryAt"]))
        throw createError("invalid_result");
      if (
        (row.outcome === "admitted" || row.outcome === "lease_lost") &&
        row.retryAt === null
      ) {
        if (row.outcome === "lease_lost") activeClaims.delete(request.cursorId);
        return Object.freeze({ outcome: row.outcome });
      }
      const retryAt = parseDate(row.retryAt);
      if (row.outcome === "deferred" && retryAt instanceof Date) {
        return Object.freeze({ outcome: "deferred" as const, retryAt });
      }
      throw createError("invalid_result");
    },
    async claimNext(
      request: Parameters<SendingHistoryCursorStore["claimNext"]>[0],
    ) {
      if (
        !uuidPattern.test(request.claimToken) ||
        request.workerId.trim().length < 1 ||
        !Number.isInteger(request.leaseSeconds) ||
        request.leaseSeconds < 1 ||
        !Number.isInteger(request.overlapMs) ||
        request.overlapMs < 1 ||
        !validDate(request.now) ||
        request.kinds.length < 1 ||
        request.kinds.some((kind) => !resourceKinds.has(kind))
      ) {
        throw createError("invalid_input");
      }
      const candidates = await listCandidates({
        kinds: request.kinds,
        now: request.now,
      });
      if (
        !Array.isArray(candidates) ||
        candidates.some((candidate) => !validCandidate(candidate))
      ) {
        throw createError("invalid_result");
      }
      for (const rawCandidate of candidates) {
        const candidate = normalizedCandidate(rawCandidate);
        let row = await claimExact(
          candidate,
          request.claimToken,
          request.leaseSeconds,
          request.now,
        );
        if (row.outcome === "unavailable") continue;
        let state = parseCursorState(row.cursorJson);
        if (
          state === undefined ||
          (state !== null && !stateMatchesCandidate(state, candidate))
        ) {
          throw createError("invalid_result");
        }
        if (state === null || state.scanUpperBound === null) {
          state = initialState(
            candidate,
            row.watermarkAt,
            request.now,
            request.overlapMs,
          );
          const initialized = await settleExact(
            row.cursorId!,
            request.claimToken,
            stateJson(state),
            null,
            "history_scan_initialized",
            request.now,
          );
          if (initialized === "lease_lost") continue;
          row = await claimExact(
            candidate,
            request.claimToken,
            request.leaseSeconds,
            request.now,
          );
          if (row.outcome === "unavailable") continue;
          const durableState = parseCursorState(row.cursorJson);
          if (
            durableState === null ||
            durableState === undefined ||
            durableState.scanLowerBound === null ||
            durableState.scanUpperBound === null ||
            !stateMatchesCandidate(durableState, candidate)
          ) {
            throw createError("invalid_result");
          }
          state = durableState;
        }
        if (
          state.retryAt !== null &&
          state.retryAt.valueOf() > request.now.valueOf()
        ) {
          const released = await settleExact(
            row.cursorId!,
            request.claimToken,
            stateJson(state),
            null,
            "history_retry_pending",
            request.now,
          );
          if (released === "lease_lost") continue;
          continue;
        }
        const claim = Object.freeze({
          cursor: state.cursor,
          cursorId: row.cursorId!,
          kind: state.kind,
          mailboxEmail: state.mailboxEmail,
          previousCursors: state.previousCursors,
          providerCampaignId: state.providerCampaignId,
          providerConnectionId: candidate.providerConnectionId,
          scanLowerBound: state.scanLowerBound!,
          scanUpperBound: state.scanUpperBound!,
          watermarkAt: row.watermarkAt,
        });
        activeClaims.set(row.cursorId!, {
          claim,
          claimToken: request.claimToken,
          state,
        });
        return claim;
      }
      return null;
    },

    async settle(request: Parameters<SendingHistoryCursorStore["settle"]>[0]) {
      if (
        !uuidPattern.test(request.claimToken) ||
        !uuidPattern.test(request.cursorId) ||
        !validDate(request.now) ||
        (request.errorCode !== null &&
          !errorCodePattern.test(request.errorCode)) ||
        (request.progress === null) !== (request.errorCode !== null) ||
        (request.progress !== null && request.retryAt !== null) ||
        (request.retryAt !== null &&
          (!validDate(request.retryAt) ||
            request.retryAt.valueOf() <= request.now.valueOf()))
      ) {
        throw createError("invalid_input");
      }
      const active = activeClaims.get(request.cursorId);
      if (active === undefined || active.claimToken !== request.claimToken) {
        throw createError("invalid_input");
      }
      let nextState: CursorState = Object.freeze({
        ...active.state,
        retryAt: request.retryAt,
        schemaVersion: 2,
      });
      if (request.progress !== null) {
        const progress = request.progress;
        const continuing = progress.scanUpperBound !== null;
        if (
          (progress.scanLowerBound === null) !==
            (progress.scanUpperBound === null) ||
          (continuing && progress.cursor === null) ||
          (continuing && progress.watermarkAt !== null) ||
          (!continuing && progress.cursor !== null) ||
          (progress.watermarkAt !== null && !validDate(progress.watermarkAt))
        ) {
          throw createError("invalid_input");
        }
        nextState = Object.freeze({
          cursor: progress.cursor,
          kind: active.claim.kind,
          mailboxEmail: active.claim.mailboxEmail,
          previousCursors: continuing
            ? Object.freeze([
                ...active.claim.previousCursors,
                ...(active.claim.cursor === null ? [] : [active.claim.cursor]),
              ])
            : Object.freeze([]),
          providerCampaignId: active.claim.providerCampaignId,
          retryAt: null,
          scanLowerBound: progress.scanLowerBound,
          scanUpperBound: progress.scanUpperBound,
          schemaVersion: 2,
        });
      }
      const outcome = await settleExact(
        request.cursorId,
        request.claimToken,
        stateJson(nextState),
        request.progress?.watermarkAt ?? null,
        request.errorCode,
        request.now,
      );
      activeClaims.delete(request.cursorId);
      return outcome;
    },

    async recordInboundObservation(
      input: Parameters<
        InboundObservationStorePort["recordInboundObservation"]
      >[0],
    ) {
      if (
        !uuidPattern.test(input.providerConnectionId) ||
        !uuidPattern.test(input.correlationId) ||
        (input.deliveryId !== null && !uuidPattern.test(input.deliveryId)) ||
        !["reply", "unattributed_inbound"].includes(input.kind) ||
        !/^[0-9a-f]{64}$/u.test(input.evidenceSha256) ||
        !validDate(input.occurredAt) ||
        !validDate(input.resourceCreatedAt) ||
        input.source !== "reconcile" ||
        input.replyContent === null
      ) {
        throw createError("invalid_input");
      }
      const row = oneRow(
        await query(
          execute,
          createError,
          () => execute`
          select recorded.outcome,
            recorded.observation_id::text as "observationId",
            recorded.application_state as "applicationState",
            route.kind,
            route.sequence_enrollment_id::text as "sequenceEnrollmentId"
          from private.record_sending_observation(
            ${input.providerConnectionId}::pg_catalog.uuid,
            ${input.kind}::pg_catalog.text,
            'reconcile'::pg_catalog.text,
            ${null}::pg_catalog.uuid,
            ${input.providerResourceType}::pg_catalog.text,
            ${input.providerResourceId}::pg_catalog.text,
            ${input.occurredAt}::pg_catalog.timestamptz,
            ${input.resourceCreatedAt}::pg_catalog.timestamptz,
            ${input.evidenceSha256}::pg_catalog.text,
            ${input.sequenceEnrollmentId}::pg_catalog.uuid,
            ${input.conflictReason}::pg_catalog.text,
            ${input.correlationId}::pg_catalog.uuid,
            ${input.stepOrdinal}::pg_catalog.int4,
            ${input.observedProviderCampaignId}::pg_catalog.text,
            ${input.observedMailboxAddress}::pg_catalog.text,
            ${input.observedLeadEmail}::pg_catalog.text,
            ${input.observedProvenaEnrollmentId}::pg_catalog.uuid,
            ${input.replyContent.externalMessageId}::pg_catalog.text,
            ${input.replyContent.externalThreadId}::pg_catalog.text,
            ${input.replyContent.bodyText}::pg_catalog.text,
            ${input.replyContent.contentUnavailable}::pg_catalog.bool,
            ${input.replyContent.subject}::pg_catalog.text,
            ${input.replyContent.replySenderAddress}::pg_catalog.text,
            ${input.replyContent.addressDiffers}::pg_catalog.bool
          ) as recorded
          left join lateral private.load_sending_observation_route(
            recorded.observation_id
          ) as route on true
        `,
        ),
        createError,
      );
      if (row.outcome === "ignored") {
        if (
          !exactKeys(row, [
            "applicationState",
            "kind",
            "observationId",
            "outcome",
            "sequenceEnrollmentId",
          ]) ||
          row.observationId !== null ||
          row.applicationState !== null ||
          row.kind !== null ||
          row.sequenceEnrollmentId !== null
        )
          throw createError("invalid_result");
        return Object.freeze({ outcome: "ignored" as const });
      }
      if (
        !exactKeys(row, [
          "applicationState",
          "kind",
          "observationId",
          "outcome",
          "sequenceEnrollmentId",
        ]) ||
        typeof row.observationId !== "string" ||
        !uuidPattern.test(row.observationId) ||
        !["applied", "not_applicable", "pending"].includes(
          String(row.applicationState),
        ) ||
        !["attribution_pending", "conflict", "duplicate", "recorded"].includes(
          String(row.outcome),
        ) ||
        typeof row.kind !== "string" ||
        !["reply", "unattributed_inbound"].includes(row.kind) ||
        (row.sequenceEnrollmentId !== null &&
          (typeof row.sequenceEnrollmentId !== "string" ||
            !uuidPattern.test(row.sequenceEnrollmentId)))
      ) {
        throw createError("invalid_result");
      }
      return Object.freeze({
        applicationState: row.applicationState as
          "applied" | "not_applicable" | "pending",
        kind: row.kind as Parameters<
          InboundObservationStorePort["recordInboundObservation"]
        >[0]["kind"],
        observationId: row.observationId.toLowerCase(),
        outcome: row.outcome as
          "attribution_pending" | "conflict" | "duplicate" | "recorded",
        sequenceEnrollmentId:
          row.sequenceEnrollmentId === null
            ? null
            : row.sequenceEnrollmentId.toLowerCase(),
      });
    },

    async commitPage(
      input: Parameters<SendingMailHistoryStore["commitPage"]>[0],
    ) {
      if (
        input.claim.kind !== input.direction ||
        !validDate(input.observedAt) ||
        input.observations.some(
          (observation) =>
            !validMailObservation(observation) ||
            observation.direction !== input.direction ||
            observation.mailboxEmail.trim().toLowerCase() !==
              input.claim.mailboxEmail ||
            (observation.campaignId !== null &&
              observation.campaignId !== input.claim.providerCampaignId),
        )
      ) {
        throw createError("invalid_input");
      }
      const payload = await Promise.all(
        input.observations.map(async (observation) => ({
          ...observation,
          ...(await evidenceFor(input.direction, observation)),
        })),
      );
      if (input.direction === "outbound") {
        const row = oneRow(
          await query(
            execute,
            createError,
            () => execute`
            with input as (
              select entry.value as item
              from pg_catalog.jsonb_array_elements(${JSON.stringify(payload)}::jsonb) as entry(value)
            ), reduced as materialized (
              select result.outcome from input
              cross join lateral private.recover_outbound_history_send(
                ${input.claim.providerConnectionId}::pg_catalog.uuid,
                input.item->>'id', input.item->>'externalMessageId', input.item->>'campaignId',
                input.item->>'mailboxEmail', input.item->>'leadEmail',
                (input.item->>'occurredAt')::pg_catalog.timestamptz,
                (input.item->>'createdAt')::pg_catalog.timestamptz,
                input.item->>'evidenceSha256',
                ${input.claim.cursorId}::pg_catalog.uuid
              ) as result
            )
            select (pg_catalog.count(*) filter (
              where outcome in ('recorded','attribution_pending','conflict')
            ))::int4 as "observationsPersisted",
            1 / case when pg_catalog.count(*) filter (
              where outcome in ('recorded','attribution_pending','conflict','duplicate','ignored')
            ) = pg_catalog.count(*) then 1 else 0 end as "outcomeGuard"
            from reduced
          `,
          ),
          createError,
        );
        if (
          !exactKeys(row, ["observationsPersisted", "outcomeGuard"]) ||
          row.outcomeGuard !== 1 ||
          !Number.isInteger(row.observationsPersisted) ||
          (row.observationsPersisted as number) < 0 ||
          (row.observationsPersisted as number) > input.observations.length
        ) {
          throw createError("invalid_result");
        }
        return Object.freeze({
          observationsPersisted: row.observationsPersisted as number,
        });
      }
      const row = oneRow(
        await query(
          execute,
          createError,
          () => execute`
          with input as (
            select entry.value as item
            from pg_catalog.jsonb_array_elements(
              ${JSON.stringify(payload)}::jsonb
            ) as entry(value)
          ), recorded as materialized (
            select result.outcome
            from input as item
            cross join lateral private.record_sending_observation(
              ${input.claim.providerConnectionId}::pg_catalog.uuid,
              ${input.direction === "inbound" ? "reply" : "send"}::pg_catalog.text,
              'reconcile'::pg_catalog.text,
              ${null}::pg_catalog.uuid,
              'email'::pg_catalog.text,
              item.item->>'id',
              (item.item->>'occurredAt')::pg_catalog.timestamptz,
              (item.item->>'createdAt')::pg_catalog.timestamptz,
              item.item->>'evidenceSha256',
              ${null}::pg_catalog.uuid,
              ${null}::pg_catalog.text,
              ${input.claim.cursorId}::pg_catalog.uuid,
              (item.item->>'stepOrdinal')::pg_catalog.int4,
              item.item->>'campaignId',
              item.item->>'mailboxEmail',
              item.item->>'leadEmail',
              ${null}::pg_catalog.uuid,
              case when ${input.direction}::text = 'inbound' then item.item->>'id' end,
              case when ${input.direction}::text = 'inbound' then item.item->>'externalConversationId' end,
              case when ${input.direction}::text = 'inbound' then item.item->>'bodyText' end,
              case when ${input.direction}::text = 'inbound' then (item.item->>'contentUnavailable')::pg_catalog.bool end,
              case when ${input.direction}::text = 'inbound' then item.item->>'subject' end,
              case when ${input.direction}::text = 'inbound' then item.item->>'fromEmail' end,
              case when ${input.direction}::text = 'inbound' then false end
            ) as result
          )
          select
            (pg_catalog.count(*) filter (
              where outcome in ('recorded', 'attribution_pending', 'conflict')
            ))::int4 as "observationsPersisted",
            1 / case when pg_catalog.count(*) filter (
              where outcome in (
                'recorded', 'attribution_pending', 'conflict', 'duplicate', 'ignored'
              )
            ) = pg_catalog.count(*) then 1 else 0 end as "outcomeGuard"
          from recorded
        `,
        ),
        createError,
      );
      if (
        !exactKeys(row, ["observationsPersisted", "outcomeGuard"]) ||
        row.outcomeGuard !== 1 ||
        !Number.isInteger(row.observationsPersisted) ||
        (row.observationsPersisted as number) < 0 ||
        (row.observationsPersisted as number) > input.observations.length
      ) {
        throw createError("invalid_result");
      }
      return Object.freeze({
        observationsPersisted: row.observationsPersisted as number,
      });
    },
  });
}
