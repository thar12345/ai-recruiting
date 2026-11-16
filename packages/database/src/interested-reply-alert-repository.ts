import {
  isValidSlackChannelId,
  isValidSlackUuid,
  type InterestedReplyAlertClaim,
  type InterestedReplyAlertContent,
  type InterestedReplyAlertStorePort,
} from "@provena/application";

import type { SlackChannelQueryExecutor } from "./slack-channel-repository.ts";

type ErrorFactory = () => Error;

const codePattern = /^[a-z][a-z0-9_]{0,63}$/u;
const timestampPattern = /^[0-9]{1,12}\.[0-9]{1,9}$/u;
const contentKeys = [
  "conversationId",
  "candidateName",
  "linkedinUrl",
  "companyName",
  "roleTitle",
  "stepPosition",
  "stepCount",
  "replyBody",
];

/**
 * The worker's `private.*_interested_reply_notification` doors. Every answer
 * is read against its exact keys, and a query or driver failure is replaced
 * by `createError()`, so neither a reply body nor a name reaches an error.
 */
export function createInterestedReplyAlertRepository(
  execute: SlackChannelQueryExecutor,
  createError: ErrorFactory,
): InterestedReplyAlertStorePort {
  const fail = (): never => {
    throw createError();
  };
  function record(
    value: unknown,
    keys: readonly string[],
  ): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      return fail();
    const actual = Object.keys(value);
    if (
      actual.length !== keys.length ||
      actual.some((key) => !keys.includes(key))
    )
      return fail();
    return value as Record<string, unknown>;
  }
  function text(value: unknown, max: number): string {
    return typeof value === "string" && value.length <= max ? value : fail();
  }
  function nullableText(value: unknown, max: number): string | null {
    return value === null ? null : text(value, max);
  }
  function uuid(value: unknown): string {
    return isValidSlackUuid(value) ? value : fail();
  }
  function code(value: unknown): string {
    const parsed = text(value, 64);
    return codePattern.test(parsed) ? parsed : fail();
  }
  function date(value: unknown): string {
    const parsed = new Date(text(value, 64));
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : fail();
  }
  function positive(value: unknown): number {
    return typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= 1 &&
      value <= 10_000
      ? value
      : fail();
  }
  function linkedin(value: unknown): string | null {
    if (value === null) return null;
    const parsed = text(value, 2048);
    try {
      const url = new URL(parsed);
      if (
        url.protocol === "https:" &&
        url.username === "" &&
        url.password === ""
      )
        return parsed;
    } catch {
      /* A stored address that is not a URL is refused at this boundary. */
    }
    return fail();
  }
  async function loaded(run: () => Promise<unknown>): Promise<unknown> {
    let rows: unknown;
    try {
      rows = await run();
    } catch {
      return fail();
    }
    if (!Array.isArray(rows) || rows.length !== 1) return fail();
    return record(rows[0], ["loaded"]).loaded;
  }
  function content(value: unknown): InterestedReplyAlertContent {
    const doc = record(value, contentKeys);
    const position =
      doc.stepPosition === null ? null : positive(doc.stepPosition);
    const count = doc.stepCount === null ? null : positive(doc.stepCount);
    // A step is shown only when both halves agree; anything else is
    // unattributed rather than a guess.
    const step =
      position !== null && count !== null && position <= count
        ? Object.freeze({ position, count })
        : null;
    return Object.freeze({
      conversationId: uuid(doc.conversationId),
      candidateName: nullableText(doc.candidateName, 10_000),
      linkedinUrl: linkedin(doc.linkedinUrl),
      companyName: nullableText(doc.companyName, 10_000),
      roleTitle: nullableText(doc.roleTitle, 10_000),
      step,
      replyBody: nullableText(doc.replyBody, 1_000_000),
    });
  }

  return {
    async claimInterestedReplyAlert(input) {
      uuid(input.notificationId);
      uuid(input.claimToken);
      if (input.channelId !== null && !isValidSlackChannelId(input.channelId))
        return fail();
      if (
        !Number.isSafeInteger(input.leaseSeconds) ||
        input.leaseSeconds < 30 ||
        input.leaseSeconds > 600
      )
        return fail();
      const doc = await loaded(
        () =>
          execute`select private.claim_interested_reply_notification(${input.notificationId}::uuid, ${input.channelId}::text, ${input.claimToken}::uuid, ${input.leaseSeconds}::integer) as loaded`,
      );
      const outcome =
        typeof doc === "object" && doc !== null && "outcome" in doc
          ? doc.outcome
          : fail();
      let claim: InterestedReplyAlertClaim;
      switch (outcome) {
        case "claimed": {
          const claimed = record(doc, [
            "schemaVersion",
            "outcome",
            "attemptNumber",
            "leaseExpiresAt",
            "notification",
          ]);
          claim = {
            outcome: "claimed",
            attemptNumber: positive(claimed.attemptNumber),
            content: content(claimed.notification),
          };
          break;
        }
        case "busy":
          claim = {
            outcome: "busy",
            retryAt: date(
              record(doc, ["schemaVersion", "outcome", "retryAt"]).retryAt,
            ),
          };
          break;
        case "skipped":
        case "refused":
        case "dead_lettered":
          claim = {
            outcome,
            reasonCode: code(
              record(doc, ["schemaVersion", "outcome", "reasonCode"])
                .reasonCode,
            ),
          };
          break;
        case "settled":
          record(doc, ["schemaVersion", "outcome", "status"]);
          claim = { outcome: "settled" };
          break;
        case "not_found":
          record(doc, ["schemaVersion", "outcome"]);
          claim = { outcome: "not_found" };
          break;
        default:
          return fail();
      }
      return Object.freeze(claim);
    },

    async settleInterestedReplyAlert(input) {
      uuid(input.notificationId);
      uuid(input.claimToken);
      if (input.errorCode !== null) code(input.errorCode);
      if (
        input.slackMessageTs !== null &&
        !timestampPattern.test(input.slackMessageTs)
      )
        return fail();
      const doc = record(
        await loaded(
          () =>
            execute`select private.settle_interested_reply_notification(${input.notificationId}::uuid, ${input.claimToken}::uuid, ${input.outcome}::text, ${input.errorCode}::text, ${input.slackMessageTs}::text, ${input.retryAfterSeconds}::integer) as loaded`,
        ),
        ["schemaVersion", "outcome"],
      );
      const outcome = doc.outcome;
      return outcome === "settled" ||
        outcome === "stale" ||
        outcome === "not_found"
        ? Object.freeze({ outcome })
        : fail();
    },

    async deadLetterInterestedReplyAlert(notificationId) {
      uuid(notificationId);
      const doc = await loaded(
        () =>
          execute`select private.dead_letter_interested_reply_notification(${notificationId}::uuid) as loaded`,
      );
      const outcome =
        typeof doc === "object" && doc !== null && "outcome" in doc
          ? doc.outcome
          : fail();
      switch (outcome) {
        case "busy":
          return Object.freeze({
            outcome,
            retryAt: date(
              record(doc, ["schemaVersion", "outcome", "retryAt"]).retryAt,
            ),
          });
        case "already_settled":
          record(doc, ["schemaVersion", "outcome", "status"]);
          return Object.freeze({ outcome });
        case "dead_lettered":
        case "not_found":
          record(doc, ["schemaVersion", "outcome"]);
          return Object.freeze({ outcome });
        default:
          return fail();
      }
    },

    async listInterestedReplyAlertsToResume(limit) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
        return fail();
      const ids = await loaded(
        () =>
          execute`select private.list_interested_reply_notifications_to_resume(${limit}::integer) as loaded`,
      );
      if (!Array.isArray(ids) || ids.length > limit) return fail();
      const parsed = ids.map((value: unknown) => uuid(value));
      if (new Set(parsed).size !== parsed.length) return fail();
      return Object.freeze(parsed);
    },
  };
}
