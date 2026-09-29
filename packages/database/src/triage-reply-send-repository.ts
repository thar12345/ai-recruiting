import {
  sendingReplyAmbiguousCodes,
  sendingReplyRejectionCodes,
  triageReplySendClaimRefusals,
  triageReplySendLostCode,
  triageReplySendRequestRefusals,
  type AmbiguousTriageReplySendDue,
  type ClaimTriageReplySendPortResult,
  type ListAmbiguousTriageReplySendsDueQuery,
  type ListTriageReplySendsDueQuery,
  type TriageReplySendDue,
  type RecordAmbiguousTriageReplySentCommand,
  type RecordAmbiguousTriageReplySentPortResult,
  type RecordTriageReplySentCommand,
  type RecordTriageReplySentPortResult,
  type RequestTriageReplySendCommand,
  type RequestTriageReplySendPortResult,
  type SettleTriageReplySendCommand,
  type SettleTriageReplySendPortResult,
  type SettleUnmatchedAmbiguousTriageReplySendCommand,
  type SettleUnmatchedAmbiguousTriageReplySendPortResult,
  type SweepStaleAmbiguousTriageReplySendsCommand,
  type SweepStaleAmbiguousTriageReplySendsResult,
  type SweepStuckTriageReplySendsCommand,
  type SweepStuckTriageReplySendsResult,
  type TriageReplySendStorePort,
} from "@provena/application";

import {
  fail,
  isLockVersion,
  normalizeUuidInput,
  readActor,
  readBoolean,
  readDate,
  readInteger,
  readMember,
  readNonEmptyString,
  readNull,
  readNullableString,
  readRows,
  readSingleRow,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type TriageReplySendQueryExecutor = TriageQueryExecutor;

export type TriageReplySendRepository = TriageReplySendStorePort;

/**
 * The bounds the send functions raise `22023` on. A worker value outside them
 * is a defect in the caller, so it throws before any query rather than being
 * reported as an outcome the worker might act on.
 */
const maximumDeliveredTextLength = 8_000;
const maximumProviderIdentifierLength = 200;
const maximumDueSends = 50;
const maximumStuckSends = 100;

const requestRefusals = [
  ...triageReplySendRequestRefusals,
  "actor_forbidden",
  "idempotency_conflict",
  "invalid_body",
  "lock_conflict",
  "not_found",
] as const;

const requestKeys = ["outboxEventId", "outcome", "sendId", "wasReplayed"];

function mapRequest(value: unknown): RequestTriageReplySendPortResult {
  const row = readSingleRow(value, requestKeys);
  if (row.outcome === "queued" || row.outcome === "replayed") {
    if (readBoolean(row.wasReplayed) !== (row.outcome === "replayed")) fail();
    return Object.freeze({
      outboxEventId: readUuid(row.outboxEventId),
      outcome: row.outcome,
      sendId: readUuid(row.sendId),
    });
  }
  const outcome = readMember(row.outcome, requestRefusals);
  if (
    row.sendId !== null ||
    row.outboxEventId !== null ||
    row.wasReplayed !== false
  ) {
    fail();
  }
  return Object.freeze({ outcome });
}

const claimKeys = [
  "bodyText",
  "candidacyId",
  "claimToken",
  "companyId",
  "companyName",
  "conversationId",
  "isIntro",
  "leaseExpiresAt",
  "mailboxAddress",
  "outcome",
  "refusalCode",
  "replyToExternalEmailId",
  "roleId",
  "sendId",
  "senderFirstName",
  "senderLastName",
  "senderTitle",
  "sendingInboxId",
  "subject",
];

/** Every column a claim fills only when it hands over the frozen inputs. */
const claimInputKeys = claimKeys.filter(
  (key) =>
    key !== "outcome" &&
    key !== "sendId" &&
    key !== "refusalCode" &&
    key !== "leaseExpiresAt",
);

function mapClaim(
  value: unknown,
  sendId: string,
): ClaimTriageReplySendPortResult {
  const row = readSingleRow(value, claimKeys);
  if (row.outcome !== "claimed") {
    for (const key of claimInputKeys) readNull(row[key]);
  }
  if (row.outcome === "not_found") {
    readNull(row.sendId);
    readNull(row.refusalCode);
    readNull(row.leaseExpiresAt);
    return Object.freeze({ outcome: "not_found" });
  }
  if (readUuid(row.sendId) !== sendId) fail();
  if (row.outcome === "stale") {
    readNull(row.refusalCode);
    readNull(row.leaseExpiresAt);
    return Object.freeze({ outcome: "stale" });
  }
  if (row.outcome === "busy") {
    readNull(row.refusalCode);
    return Object.freeze({
      outcome: "busy",
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  if (row.outcome === "refused") {
    readNull(row.leaseExpiresAt);
    return Object.freeze({
      code: readMember(row.refusalCode, triageReplySendClaimRefusals),
      outcome: "refused",
    });
  }
  if (row.outcome !== "claimed") fail();
  readNull(row.refusalCode);
  return Object.freeze({
    claim: Object.freeze({
      bodyText: readNonEmptyString(row.bodyText),
      candidacyId: readUuid(row.candidacyId),
      claimToken: readUuid(row.claimToken),
      companyId: readUuid(row.companyId),
      companyName: readNonEmptyString(row.companyName),
      conversationId: readUuid(row.conversationId),
      isIntro: readBoolean(row.isIntro),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      mailboxAddress: readNonEmptyString(row.mailboxAddress),
      replyToExternalEmailId: readNonEmptyString(row.replyToExternalEmailId),
      roleId: readUuid(row.roleId),
      sendId,
      sender: Object.freeze({
        firstName: readNonEmptyString(row.senderFirstName),
        lastName: readNonEmptyString(row.senderLastName),
        title: readNonEmptyString(row.senderTitle),
      }),
      sendingInboxId: readUuid(row.sendingInboxId),
      subject: readNonEmptyString(row.subject),
    }),
    outcome: "claimed",
  });
}

const dueKeys = [
  "ambiguousAt",
  "bodyText",
  "isIntro",
  "companyName",
  "expectedProviderThreadId",
  "mailboxAddress",
  "reconcilePassCount",
  "sendId",
  "senderFirstName",
  "senderLastName",
  "senderTitle",
  "sendingInboxId",
  "subject",
  "windowStartedAt",
];

function mapDue(value: unknown): readonly AmbiguousTriageReplySendDue[] {
  return Object.freeze(
    readRows(value, dueKeys).map((row) =>
      Object.freeze({
        ambiguousAt: readDate(row.ambiguousAt).toISOString(),
        bodyText: readNonEmptyString(row.bodyText),
        isIntro: readBoolean(row.isIntro),
        companyName: readNonEmptyString(row.companyName),
        expectedProviderThreadId: readNullableString(
          row.expectedProviderThreadId,
        ),
        mailboxAddress: readNonEmptyString(row.mailboxAddress),
        // The second counted pass fails the send, so a due send has had at
        // most one.
        reconcilePassCount: readInteger(row.reconcilePassCount, 0, 1),
        sendId: readUuid(row.sendId),
        sender: Object.freeze({
          firstName: readNonEmptyString(row.senderFirstName),
          lastName: readNonEmptyString(row.senderLastName),
          title: readNonEmptyString(row.senderTitle),
        }),
        sendingInboxId: readUuid(row.sendingInboxId),
        subject: readNonEmptyString(row.subject),
        windowStartedAt: readDate(row.windowStartedAt).toISOString(),
      }),
    ),
  );
}

const stuckKeys = [
  "candidacyId",
  "companyId",
  "createdAt",
  "leaseExpiresAt",
  "outboxEventId",
  "roleId",
  "sendId",
  "status",
];

function mapStuck(value: unknown): readonly TriageReplySendDue[] {
  return Object.freeze(
    readRows(value, stuckKeys).map((row) => {
      const status = readMember(row.status, ["claimed", "queued"] as const);
      // A claimed send is listed for its lapsed lease; a queued one has none.
      const leaseExpiresAt =
        status === "claimed"
          ? readDate(row.leaseExpiresAt).toISOString()
          : readNull(row.leaseExpiresAt);
      return Object.freeze({
        candidacyId: readUuid(row.candidacyId),
        companyId: readUuid(row.companyId),
        createdAt: readDate(row.createdAt).toISOString(),
        leaseExpiresAt,
        outboxEventId: readUuid(row.outboxEventId),
        roleId: readUuid(row.roleId),
        sendId: readUuid(row.sendId),
        status,
      });
    }),
  );
}

function isValidDate(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function isDeliveredText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim() !== "" &&
    [...value].length <= maximumDeliveredTextLength
  );
}

function isProviderIdentifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim() !== "" &&
    [...value].length <= maximumProviderIdentifierLength
  );
}

/** The status and code pairs `settle_triage_reply_send` accepts. */
function isSettlement(command: SettleTriageReplySendCommand): boolean {
  const code: string = command.errorCode;
  switch (command.status) {
    case "refused":
      return (triageReplySendClaimRefusals as readonly string[]).includes(code);
    case "failed":
      return (sendingReplyRejectionCodes as readonly string[]).includes(code);
    case "ambiguous":
      return (sendingReplyAmbiguousCodes as readonly string[]).includes(code);
    default:
      return false;
  }
}

export function createTriageReplySendRepository(
  execute: TriageReplySendQueryExecutor,
  createError: TriageErrorFactory = () =>
    new Error("Triage reply send database unavailable."),
): TriageReplySendRepository {
  return Object.freeze({
    async admitTriageReplyHistoryRead(
      command: Parameters<
        TriageReplySendStorePort["admitTriageReplyHistoryRead"]
      >[0],
    ) {
      try {
        const sendId = normalizeUuidInput(command.sendId);
        if (
          sendId === null ||
          !isProviderIdentifier(command.threadId) ||
          typeof command.mailboxAddress !== "string" ||
          command.mailboxAddress.length > 320 ||
          !/^[^\s@]+@[^\s@]+$/u.test(command.mailboxAddress) ||
          !Number.isInteger(command.budgetMs) ||
          command.budgetMs < 1 ||
          command.budgetMs > 600_000
        )
          throw createError();
        const rows = await execute`
          select outcome, retry_at as "retryAt"
          from private.admit_triage_reply_history_read(
            ${sendId}::pg_catalog.uuid,
            ${command.mailboxAddress}::pg_catalog.text,
            ${command.threadId}::pg_catalog.text,
            ${command.budgetMs}::pg_catalog.int4
          )
        `;
        const row = readSingleRow(rows, ["outcome", "retryAt"]);
        const outcome = readMember(row.outcome, [
          "admitted",
          "deferred",
          "expired",
          "unavailable",
        ] as const);
        if (outcome === "deferred") {
          return Object.freeze({
            outcome,
            retryAt: new Date(readDate(row.retryAt)),
          });
        }
        readNull(row.retryAt);
        return Object.freeze({ outcome });
      } catch {
        throw createError();
      }
    },

    async recordTriageReplyHistoryCooldown(
      command: Parameters<
        TriageReplySendStorePort["recordTriageReplyHistoryCooldown"]
      >[0],
    ) {
      try {
        const sendId = normalizeUuidInput(command.sendId);
        if (sendId === null || !isValidDate(command.retryAt))
          throw createError();
        const rows = await execute`
          select true as recorded
          from private.record_triage_reply_history_cooldown(
            ${sendId}::pg_catalog.uuid,
            ${command.retryAt}::pg_catalog.timestamptz
          )
        `;
        const row = readSingleRow(rows, ["recorded"]);
        if (readBoolean(row.recorded) !== true) fail();
      } catch {
        throw createError();
      }
    },

    async requestTriageReplySend(command: RequestTriageReplySendCommand) {
      try {
        const actor = readActor(command.actor);
        if (actor === null) {
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        const conversationId = normalizeUuidInput(command.conversationId);
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        const draftId =
          command.draftId === null ? null : normalizeUuidInput(command.draftId);
        if (
          conversationId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          (command.draftId !== null && draftId === null) ||
          !isLockVersion(command.expectedLockVersion)
        ) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        if (typeof command.bodyText !== "string") {
          return Object.freeze({ outcome: "invalid_body" as const });
        }
        // Anything but an explicit true is the gate off.
        const replySendEnabled = command.replySendEnabled === true;
        const rows = await execute`
          select outcome, send_id as "sendId",
            outbox_event_id as "outboxEventId", was_replayed as "wasReplayed"
          from private.request_triage_reply_send(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${conversationId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid,
            ${command.bodyText}::pg_catalog.text,
            ${draftId}::pg_catalog.uuid,
            ${replySendEnabled}::pg_catalog.bool,
            ${command.intro === true}::pg_catalog.bool
          )
        `;
        return mapRequest(rows);
      } catch {
        throw createError();
      }
    },

    async claimTriageReplySend(
      command: Readonly<{ now: Date; sendId: string }>,
    ) {
      try {
        const sendId = normalizeUuidInput(command.sendId);
        if (sendId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, send_id as "sendId", company_id as "companyId",
            role_id as "roleId", candidacy_id as "candidacyId",
            conversation_id as "conversationId",
            sending_inbox_id as "sendingInboxId",
            mailbox_address as "mailboxAddress",
            reply_to_external_email_id as "replyToExternalEmailId",
            subject, body_text as "bodyText",
            sender_first_name as "senderFirstName",
            sender_last_name as "senderLastName",
            sender_title as "senderTitle", refusal_code as "refusalCode",
            claim_token as "claimToken", lease_expires_at as "leaseExpiresAt",
            company_name as "companyName",
            case when outcome = 'claimed' then
              private.triage_reply_send_is_intro(${sendId}::pg_catalog.uuid)
            end as "isIntro"
          from private.claim_triage_reply_send(${sendId}::pg_catalog.uuid)
        `;
        return mapClaim(rows, sendId);
      } catch {
        throw createError();
      }
    },

    async recordTriageReplySent(command: RecordTriageReplySentCommand) {
      try {
        const sendId = normalizeUuidInput(command.sendId);
        const claimToken = normalizeUuidInput(command.claimToken);
        if (sendId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        if (
          claimToken === null ||
          !isDeliveredText(command.deliveredBodyText) ||
          !isProviderIdentifier(command.providerEmailId) ||
          !isProviderIdentifier(command.providerThreadId) ||
          !isValidDate(command.sentAt)
        ) {
          // A sent email with an unreadable record is an error to surface,
          // never a stale claim to walk away from.
          throw createError();
        }
        const rows = await execute`
          select outcome, message_id as "messageId"
          from private.record_triage_reply_sent(
            ${sendId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.deliveredBodyText}::pg_catalog.text,
            ${command.providerEmailId}::pg_catalog.text,
            ${command.providerThreadId}::pg_catalog.text,
            ${command.sentAt}::pg_catalog.timestamptz
          )
        `;
        const row = readSingleRow(rows, ["messageId", "outcome"]);
        const outcome = readMember(row.outcome, [
          "not_found",
          "recorded",
          "replayed",
          "stale",
        ] as const);
        if (outcome === "recorded" || outcome === "replayed") {
          readUuid(row.messageId);
        } else {
          readNull(row.messageId);
        }
        return Object.freeze({
          outcome,
        } satisfies RecordTriageReplySentPortResult);
      } catch {
        throw createError();
      }
    },

    async settleTriageReplySend(command: SettleTriageReplySendCommand) {
      try {
        const sendId = normalizeUuidInput(command.sendId);
        const claimToken = normalizeUuidInput(command.claimToken);
        if (sendId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        if (claimToken === null || !isSettlement(command)) {
          throw createError();
        }
        const rows = await execute`
          select outcome from private.settle_triage_reply_send(
            ${sendId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.status}::pg_catalog.text,
            ${command.errorCode}::pg_catalog.text
          )
        `;
        const row = readSingleRow(rows, ["outcome"]);
        return Object.freeze({
          outcome: readMember(row.outcome, [
            "not_found",
            "replayed",
            "settled",
            "stale",
          ] as const),
        } satisfies SettleTriageReplySendPortResult);
      } catch {
        throw createError();
      }
    },

    async recordAmbiguousTriageReplySent(
      command: RecordAmbiguousTriageReplySentCommand,
    ) {
      try {
        const sendId = normalizeUuidInput(command.sendId);
        if (sendId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        if (
          !isDeliveredText(command.deliveredBodyText) ||
          !isProviderIdentifier(command.providerEmailId) ||
          !isProviderIdentifier(command.providerThreadId) ||
          !isValidDate(command.sentAt)
        ) {
          throw createError();
        }
        const rows = await execute`
          select outcome, message_id as "messageId"
          from private.record_ambiguous_triage_reply_sent(
            ${sendId}::pg_catalog.uuid,
            ${command.deliveredBodyText}::pg_catalog.text,
            ${command.providerEmailId}::pg_catalog.text,
            ${command.providerThreadId}::pg_catalog.text,
            ${command.sentAt}::pg_catalog.timestamptz
          )
        `;
        const row = readSingleRow(rows, ["messageId", "outcome"]);
        const outcome = readMember(row.outcome, [
          "not_ambiguous",
          "not_found",
          "recorded",
        ] as const);
        if (outcome === "recorded") {
          readUuid(row.messageId);
        } else {
          readNull(row.messageId);
        }
        return Object.freeze({
          outcome,
        } satisfies RecordAmbiguousTriageReplySentPortResult);
      } catch {
        throw createError();
      }
    },

    async settleUnmatchedAmbiguousTriageReplySend(
      command: SettleUnmatchedAmbiguousTriageReplySendCommand,
    ) {
      try {
        const sendId = normalizeUuidInput(command.sendId);
        const reconcileRunId = normalizeUuidInput(command.reconcileRunId);
        if (sendId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        if (reconcileRunId === null || !isValidDate(command.now)) {
          throw createError();
        }
        const rows = await execute`
          select outcome, error_code as "errorCode"
          from private.settle_unmatched_ambiguous_triage_reply_send(
            ${sendId}::pg_catalog.uuid,
            ${reconcileRunId}::pg_catalog.uuid,
            ${command.now}::pg_catalog.timestamptz
          )
        `;
        const row = readSingleRow(rows, ["errorCode", "outcome"]);
        if (row.outcome === "failed") {
          return Object.freeze({
            errorCode: readMember(row.errorCode, [triageReplySendLostCode]),
            outcome: "failed",
          } satisfies SettleUnmatchedAmbiguousTriageReplySendPortResult);
        }
        readNull(row.errorCode);
        return Object.freeze({
          outcome: readMember(row.outcome, [
            "not_ambiguous",
            "not_found",
            "pending_second_pass",
          ] as const),
        } satisfies SettleUnmatchedAmbiguousTriageReplySendPortResult);
      } catch {
        throw createError();
      }
    },

    async listTriageReplySendsDue(query: ListTriageReplySendsDueQuery) {
      try {
        if (
          !Number.isSafeInteger(query.limit) ||
          query.limit < 1 ||
          query.limit > maximumStuckSends ||
          !isValidDate(query.now)
        ) {
          throw createError();
        }
        const rows = await execute`
          select send_id as "sendId", company_id as "companyId",
            role_id as "roleId", candidacy_id as "candidacyId", status,
            created_at as "createdAt", lease_expires_at as "leaseExpiresAt",
            outbox_event_id as "outboxEventId"
          from private.list_triage_reply_sends_due(
            ${query.limit}::pg_catalog.int4,
            ${query.now}::pg_catalog.timestamptz
          )
        `;
        const due = mapStuck(rows);
        if (due.length > query.limit) fail();
        return due;
      } catch {
        throw createError();
      }
    },

    async sweepStuckTriageReplySends(
      command: SweepStuckTriageReplySendsCommand,
    ) {
      try {
        if (
          !Number.isSafeInteger(command.limit) ||
          command.limit < 1 ||
          command.limit > maximumStuckSends ||
          !isValidDate(command.now)
        ) {
          throw createError();
        }
        const rows = await execute`
          select scanned, expired, tasked
          from private.sweep_stuck_triage_reply_sends(
            ${command.limit}::pg_catalog.int4,
            ${command.now}::pg_catalog.timestamptz
          )
        `;
        const row = readSingleRow(rows, ["expired", "scanned", "tasked"]);
        const scanned = readInteger(row.scanned, 0, command.limit);
        return Object.freeze({
          expired: readInteger(row.expired, 0, scanned),
          scanned,
          tasked: readInteger(row.tasked, 0, scanned),
        } satisfies SweepStuckTriageReplySendsResult);
      } catch {
        throw createError();
      }
    },

    async sweepStaleAmbiguousTriageReplySends(
      command: SweepStaleAmbiguousTriageReplySendsCommand,
    ) {
      try {
        if (
          !Number.isSafeInteger(command.limit) ||
          command.limit < 1 ||
          command.limit > maximumStuckSends ||
          !isValidDate(command.now)
        ) {
          throw createError();
        }
        const rows = await execute`
          select scanned, resolved
          from private.sweep_stale_ambiguous_triage_reply_sends(
            ${command.limit}::pg_catalog.int4,
            ${command.now}::pg_catalog.timestamptz
          )
        `;
        const row = readSingleRow(rows, ["resolved", "scanned"]);
        const scanned = readInteger(row.scanned, 0, command.limit);
        return Object.freeze({
          resolved: readInteger(row.resolved, 0, scanned),
          scanned,
        } satisfies SweepStaleAmbiguousTriageReplySendsResult);
      } catch {
        throw createError();
      }
    },

    async listAmbiguousTriageReplySendsDue(
      query: ListAmbiguousTriageReplySendsDueQuery,
    ) {
      try {
        if (
          !Number.isSafeInteger(query.limit) ||
          query.limit < 1 ||
          query.limit > maximumDueSends ||
          !isValidDate(query.now)
        ) {
          throw createError();
        }
        const rows = await execute`
          select send_id as "sendId", sending_inbox_id as "sendingInboxId",
            mailbox_address as "mailboxAddress",
            expected_provider_thread_id as "expectedProviderThreadId",
            subject, body_text as "bodyText",
            private.triage_reply_send_is_intro(send_id) as "isIntro",
            sender_first_name as "senderFirstName",
            sender_last_name as "senderLastName",
            sender_title as "senderTitle", company_name as "companyName",
            window_started_at as "windowStartedAt",
            ambiguous_at as "ambiguousAt",
            reconcile_pass_count as "reconcilePassCount"
          from private.list_ambiguous_triage_reply_sends_due(
            ${query.now}::pg_catalog.timestamptz,
            ${query.limit}::pg_catalog.int4
          )
        `;
        const due = mapDue(rows);
        if (due.length > query.limit) fail();
        return due;
      } catch {
        throw createError();
      }
    },
  });
}
