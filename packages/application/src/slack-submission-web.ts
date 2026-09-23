import {
  isSlackChannelHealthReason,
  type SlackChannelHealthReason,
} from "@provena/domain";

import type {
  SlackChannelWebActor,
  SlackConnectionStatus,
} from "./slack-channel-web.ts";

const submissionStatuses = [
  "draft",
  "posting",
  "pending",
  "approved",
  "passed",
  "bypassed",
  "post_failed",
  "awaiting_delivery",
  "withdrawn",
] as const;
export type SubmissionDeliveryStatus = (typeof submissionStatuses)[number];
export function parseSubmissionDeliveryStatus(
  value: unknown,
): SubmissionDeliveryStatus | null {
  return oneOf(value, submissionStatuses) ? value : null;
}
export type SubmissionDeliveryHoldReason =
  "no_channel" | "channel_unhealthy" | "gate_off";

/** The latest attempt on one email thread. All personal content stays in the Member read. */
export type SubmissionDeliveryView = Readonly<{
  submissionId: string;
  status: SubmissionDeliveryStatus;
  holdReason: SubmissionDeliveryHoldReason | null;
  errorCode: string | null;
  lockVersion: number;
  companyName: string;
  companySlug: string;
  channelStatus: SlackConnectionStatus | null;
  channelHealthReason: SlackChannelHealthReason | null;
  cardUrl: string | null;
  postRequestedAt: string;
  postedAt: string | null;
  transcriptPostedAt: string | null;
  withdrawnAt: string | null;
  withdrawnByName: string | null;
}>;

export type LoadSubmissionDeliveryStateInput = SlackChannelWebActor &
  Readonly<{ conversationId: string }>;
export type LoadSubmissionDeliveryStateOutcome =
  | Readonly<{ outcome: "loaded"; delivery: SubmissionDeliveryView | null }>
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>;
export interface SubmissionDeliveryReadPort {
  loadSubmissionDeliveryState(
    input: LoadSubmissionDeliveryStateInput,
  ): Promise<LoadSubmissionDeliveryStateOutcome>;
}

export type RetrySubmissionDeliveryInput = SlackChannelWebActor &
  Readonly<{
    submissionId: string;
    idempotencyKey: string;
    correlationId: string;
  }>;
export type WithdrawSubmissionInput = RetrySubmissionDeliveryInput &
  Readonly<{ expectedLockVersion: number }>;
export type WithdrawSubmissionOutcome =
  | Readonly<{
      outcome: "withdrawn";
      lockVersion: number;
      outboxEventId: string | null;
      wasReplayed: boolean;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "not_found"
        | "not_pending"
        | "conflict"
        | "idempotency_conflict";
      lockVersion: number | null;
    }>;
export type RetrySubmissionDeliveryOutcome =
  | Readonly<{
      outcome: "requested";
      outboxEventId: string;
      wasReplayed: boolean;
    }>
  | Readonly<{ outcome: "channel_unhealthy"; refusalReason: string }>
  | Readonly<{
      outcome:
        "actor_forbidden" | "not_found" | "not_failed" | "idempotency_conflict";
    }>;
export interface SubmissionDeliveryCommandPort {
  withdrawSubmission(
    input: WithdrawSubmissionInput,
  ): Promise<WithdrawSubmissionOutcome>;
  retrySubmissionDelivery(
    input: RetrySubmissionDeliveryInput,
  ): Promise<RetrySubmissionDeliveryOutcome>;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}
function exact(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
function uuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}
function natural(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function text(value: unknown, maximum = 400): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= maximum
  );
}
function timestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T/u.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}
function code(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9_]{0,63}$/u.test(value);
}
function oneOf<T extends string>(
  value: unknown,
  choices: readonly T[],
): value is T {
  return (
    typeof value === "string" && choices.some((choice) => choice === value)
  );
}
function cardUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.username === "" &&
      url.password === "" &&
      url.port === "" &&
      (url.hostname === "slack.com" || url.hostname.endsWith(".slack.com"))
    );
  } catch {
    return false;
  }
}

export function parseSubmissionDeliveryView(
  value: unknown,
): SubmissionDeliveryView | null {
  const row = record(value);
  if (
    row === null ||
    !exact(row, [
      "submissionId",
      "status",
      "holdReason",
      "errorCode",
      "lockVersion",
      "companyName",
      "companySlug",
      "channelStatus",
      "channelHealthReason",
      "cardUrl",
      "postRequestedAt",
      "postedAt",
      "transcriptPostedAt",
      "withdrawnAt",
      "withdrawnByName",
    ]) ||
    !uuid(row.submissionId) ||
    !oneOf(row.status, submissionStatuses) ||
    (row.holdReason !== null &&
      !oneOf(row.holdReason, [
        "no_channel",
        "channel_unhealthy",
        "gate_off",
      ] as const)) ||
    (row.errorCode !== null && !code(row.errorCode)) ||
    !natural(row.lockVersion) ||
    !text(row.companyName) ||
    !text(row.companySlug, 200) ||
    (row.channelStatus !== null &&
      !oneOf(row.channelStatus, [
        "pending",
        "connected",
        "disconnected",
        "revoked",
        "degraded",
      ] as const)) ||
    (row.channelHealthReason !== null &&
      (typeof row.channelHealthReason !== "string" ||
        !isSlackChannelHealthReason(row.channelHealthReason))) ||
    (row.cardUrl !== null && !cardUrl(row.cardUrl)) ||
    !timestamp(row.postRequestedAt) ||
    (row.postedAt !== null && !timestamp(row.postedAt)) ||
    (row.transcriptPostedAt !== null && !timestamp(row.transcriptPostedAt)) ||
    (row.withdrawnAt !== null && !timestamp(row.withdrawnAt)) ||
    (row.withdrawnByName !== null && !text(row.withdrawnByName))
  )
    return null;
  return Object.freeze({
    submissionId: row.submissionId,
    status: row.status,
    holdReason: row.holdReason,
    errorCode: row.errorCode,
    lockVersion: row.lockVersion,
    companyName: row.companyName,
    companySlug: row.companySlug,
    channelStatus: row.channelStatus,
    channelHealthReason: row.channelHealthReason,
    cardUrl: row.cardUrl,
    postRequestedAt: row.postRequestedAt,
    postedAt: row.postedAt,
    transcriptPostedAt: row.transcriptPostedAt,
    withdrawnAt: row.withdrawnAt,
    withdrawnByName: row.withdrawnByName,
  });
}

export function parseLoadSubmissionDeliveryStateInput(
  value: unknown,
): LoadSubmissionDeliveryStateInput | null {
  const row = record(value);
  return row !== null &&
    exact(row, ["actorMemberId", "actorAuthUserId", "conversationId"]) &&
    uuid(row.actorMemberId) &&
    uuid(row.actorAuthUserId) &&
    uuid(row.conversationId)
    ? Object.freeze({
        actorMemberId: row.actorMemberId,
        actorAuthUserId: row.actorAuthUserId,
        conversationId: row.conversationId,
      })
    : null;
}
export function parseLoadSubmissionDeliveryStateOutcome(
  value: unknown,
): LoadSubmissionDeliveryStateOutcome | null {
  const row = record(value);
  if (row === null) return null;
  if (
    oneOf(row.outcome, ["actor_forbidden", "not_found"] as const) &&
    exact(row, ["outcome"])
  )
    return Object.freeze({ outcome: row.outcome });
  if (row.outcome !== "loaded" || !exact(row, ["outcome", "delivery"]))
    return null;
  const delivery =
    row.delivery === null ? null : parseSubmissionDeliveryView(row.delivery);
  return row.delivery !== null && delivery === null
    ? null
    : Object.freeze({ outcome: "loaded", delivery });
}
export function parseRetrySubmissionDeliveryInput(
  value: unknown,
): RetrySubmissionDeliveryInput | null {
  const row = record(value);
  if (
    row === null ||
    !exact(row, [
      "actorMemberId",
      "actorAuthUserId",
      "submissionId",
      "idempotencyKey",
      "correlationId",
    ]) ||
    !uuid(row.actorMemberId) ||
    !uuid(row.actorAuthUserId) ||
    !uuid(row.submissionId) ||
    !uuid(row.idempotencyKey) ||
    !uuid(row.correlationId)
  )
    return null;
  return Object.freeze({
    actorMemberId: row.actorMemberId,
    actorAuthUserId: row.actorAuthUserId,
    submissionId: row.submissionId,
    idempotencyKey: row.idempotencyKey,
    correlationId: row.correlationId,
  });
}
export function parseWithdrawSubmissionInput(
  value: unknown,
): WithdrawSubmissionInput | null {
  const row = record(value);
  if (
    row === null ||
    !exact(row, [
      "actorMemberId",
      "actorAuthUserId",
      "submissionId",
      "idempotencyKey",
      "correlationId",
      "expectedLockVersion",
    ]) ||
    !natural(row.expectedLockVersion)
  )
    return null;
  const parsed = parseRetrySubmissionDeliveryInput({
    actorMemberId: row.actorMemberId,
    actorAuthUserId: row.actorAuthUserId,
    submissionId: row.submissionId,
    idempotencyKey: row.idempotencyKey,
    correlationId: row.correlationId,
  });
  return parsed === null
    ? null
    : Object.freeze({
        ...parsed,
        expectedLockVersion: row.expectedLockVersion,
      });
}
export function parseWithdrawSubmissionOutcome(
  value: unknown,
): WithdrawSubmissionOutcome | null {
  const row = record(value);
  if (row === null) return null;
  if (
    row.outcome === "withdrawn" &&
    exact(row, ["outcome", "lockVersion", "outboxEventId", "wasReplayed"]) &&
    natural(row.lockVersion) &&
    (row.outboxEventId === null || uuid(row.outboxEventId)) &&
    typeof row.wasReplayed === "boolean"
  )
    return Object.freeze({
      outcome: "withdrawn",
      lockVersion: row.lockVersion,
      outboxEventId: row.outboxEventId,
      wasReplayed: row.wasReplayed,
    });
  return oneOf(row.outcome, [
    "actor_forbidden",
    "not_found",
    "not_pending",
    "conflict",
    "idempotency_conflict",
  ] as const) &&
    exact(row, ["outcome", "lockVersion"]) &&
    (row.lockVersion === null || natural(row.lockVersion))
    ? Object.freeze({ outcome: row.outcome, lockVersion: row.lockVersion })
    : null;
}
export function parseRetrySubmissionDeliveryOutcome(
  value: unknown,
): RetrySubmissionDeliveryOutcome | null {
  const row = record(value);
  if (row === null) return null;
  if (
    row.outcome === "requested" &&
    exact(row, ["outcome", "outboxEventId", "wasReplayed"]) &&
    uuid(row.outboxEventId) &&
    typeof row.wasReplayed === "boolean"
  )
    return Object.freeze({
      outcome: "requested",
      outboxEventId: row.outboxEventId,
      wasReplayed: row.wasReplayed,
    });
  if (
    row.outcome === "channel_unhealthy" &&
    exact(row, ["outcome", "refusalReason"]) &&
    code(row.refusalReason)
  )
    return Object.freeze({
      outcome: "channel_unhealthy",
      refusalReason: row.refusalReason,
    });
  return oneOf(row.outcome, [
    "actor_forbidden",
    "not_found",
    "not_failed",
    "idempotency_conflict",
  ] as const) && exact(row, ["outcome"])
    ? Object.freeze({ outcome: row.outcome })
    : null;
}
