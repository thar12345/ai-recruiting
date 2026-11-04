import {
  isValidSlackUuid,
  isValidSlackChannelId,
  isValidSlackTeamId,
  type SlackSubmissionDelivery,
  type SlackSubmissionWorkerStore,
} from "@provena/application";
import type { SlackChannelQueryExecutor } from "./slack-channel-repository.ts";

type ErrorFactory = () => Error;
const statuses = [
  "draft",
  "awaiting_delivery",
  "posting",
  "pending",
  "post_failed",
  "withdrawn",
  "approved",
  "passed",
  "bypassed",
];
const timestampPattern = /^[0-9]{1,20}\.[0-9]{1,9}$/u;
const labelPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const stateKeys = [
  "schemaVersion",
  "submissionId",
  "status",
  "channelId",
  "channelExternalId",
  "installationTeamId",
  "channelReady",
  "claimToken",
  "cardMessageTs",
  "cardUrl",
  "actionNonce",
  "candidateName",
  "headline",
  "noteText",
  "linkedinUrl",
  "roleTitle",
  "cplFirstName",
  "postRequestedAt",
  "transcript",
  "postedTranscriptChunks",
  "transcriptPostedAt",
  "withdrawnAt",
  "withdrawnByName",
  "cardUpdatedAt",
  "resumeAfter",
  "withdrawalNoticeTs",
];

/** SQL and driver failures never expose their sensitive query values. */
export function createSlackSubmissionRepository(
  execute: SlackChannelQueryExecutor,
  createError: ErrorFactory,
): SlackSubmissionWorkerStore {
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
  function text(value: unknown, max = 1_000_000): string {
    if (typeof value !== "string" || value.length > max) return fail();
    return value;
  }
  function uuid(value: unknown): string {
    if (!isValidSlackUuid(value)) return fail();
    return value;
  }
  function count(value: unknown, maximum: number): number {
    if (
      typeof value !== "number" ||
      !Number.isSafeInteger(value) ||
      value < 0 ||
      value > maximum
    )
      return fail();
    return value;
  }
  function bool(value: unknown): boolean {
    return typeof value === "boolean" ? value : fail();
  }
  function date(value: unknown): string {
    const valueText = text(value, 64);
    const parsed = new Date(valueText);
    if (!Number.isFinite(parsed.getTime())) return fail();
    return parsed.toISOString();
  }
  function ts(value: unknown): string {
    const valueText = text(value, 30);
    return timestampPattern.test(valueText) ? valueText : fail();
  }
  function permalink(value: unknown): string {
    const input = text(value, 2048);
    return /^https:\/\/([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)*slack\.com(\/[^\s]*)?$/u.test(
      input,
    )
      ? input
      : fail();
  }
  function nullable<T>(value: unknown, parse: (input: unknown) => T): T | null {
    return value === null ? null : parse(value);
  }
  function outcome<T extends string>(value: unknown, allowed: readonly T[]): T {
    const valueText = text(value, 64);
    return allowed.some((item) => item === valueText)
      ? (valueText as T)
      : fail();
  }
  async function query(run: () => Promise<unknown>, keys: readonly string[]) {
    let rows: unknown;
    try {
      rows = await run();
    } catch {
      return fail();
    }
    if (!Array.isArray(rows) || rows.length !== 1) return fail();
    return record(rows[0], keys);
  }
  function inputDate(value: Date): void {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) fail();
  }
  return {
    async loadSubmissionDelivery(submissionId) {
      uuid(submissionId);
      const row = await query(
        () =>
          execute`select private.load_submission_delivery(${submissionId}::uuid) as loaded`,
        ["loaded"],
      );
      if (row.loaded === null) return null;
      const hasPresentation =
        typeof row.loaded === "object" &&
        row.loaded !== null &&
        "presentation" in row.loaded;
      const doc = record(
        row.loaded,
        hasPresentation ? [...stateKeys, "presentation"] : stateKeys,
      );
      let presentation: SlackSubmissionDelivery["presentation"];
      if (hasPresentation) {
        const visual = record(doc.presentation, [
          "version",
          "photoUrl",
          "employerName",
          "employerLogoUrl",
        ]);
        if (
          visual.version !== 2 &&
          visual.version !== 3 &&
          visual.version !== 4
        )
          return fail();
        const image = (value: unknown): string => {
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
            /* Refuse malformed image addresses at the database boundary. */
          }
          return fail();
        };
        presentation = Object.freeze({
          version: visual.version,
          photoUrl: nullable(visual.photoUrl, image),
          employerName: nullable(visual.employerName, text),
          employerLogoUrl: nullable(visual.employerLogoUrl, image),
        });
      }
      if (
        doc.schemaVersion !== 1 ||
        !Array.isArray(doc.transcript) ||
        !Array.isArray(doc.postedTranscriptChunks)
      )
        return fail();
      const channelExternalId = nullable(doc.channelExternalId, (value) =>
        isValidSlackChannelId(value) ? value : fail(),
      );
      const installationTeamId = nullable(doc.installationTeamId, (value) =>
        isValidSlackTeamId(value) ? value : fail(),
      );
      const state: SlackSubmissionDelivery = Object.freeze({
        schemaVersion: 1,
        submissionId: uuid(doc.submissionId),
        status: outcome(doc.status, statuses),
        channelId: nullable(doc.channelId, uuid),
        channelExternalId,
        installationTeamId,
        channelReady: bool(doc.channelReady),
        claimToken: nullable(doc.claimToken, uuid),
        cardMessageTs: nullable(doc.cardMessageTs, ts),
        cardUrl: nullable(doc.cardUrl, permalink),
        actionNonce: uuid(doc.actionNonce),
        candidateName: text(doc.candidateName),
        ...(presentation === undefined ? {} : { presentation }),
        headline: nullable(doc.headline, text),
        noteText: text(doc.noteText, 4000),
        linkedinUrl: nullable(doc.linkedinUrl, (value) => text(value, 2048)),
        roleTitle: text(doc.roleTitle),
        cplFirstName: text(doc.cplFirstName),
        postRequestedAt: date(doc.postRequestedAt),
        transcript: Object.freeze(
          doc.transcript.map((item: unknown) => {
            const message = record(item, ["author", "at", "body", "direction"]);
            return Object.freeze({
              author: text(message.author),
              at: date(message.at),
              body: text(message.body),
              direction: outcome(message.direction, ["inbound", "outbound"]),
            });
          }),
        ),
        postedTranscriptChunks: Object.freeze(
          doc.postedTranscriptChunks.map((item: unknown, ordinal: number) => {
            const chunk = record(item, ["ordinal", "ts", "text"]);
            const position = count(chunk.ordinal, 199);
            if (position !== ordinal) return fail();
            return Object.freeze({
              ordinal: position,
              ts: ts(chunk.ts),
              text: text(chunk.text, 4000),
            });
          }),
        ),
        transcriptPostedAt: nullable(doc.transcriptPostedAt, date),
        withdrawnAt: nullable(doc.withdrawnAt, date),
        withdrawnByName: nullable(doc.withdrawnByName, text),
        cardUpdatedAt: nullable(doc.cardUpdatedAt, date),
        resumeAfter: nullable(doc.resumeAfter, date),
        withdrawalNoticeTs: nullable(doc.withdrawalNoticeTs, ts),
      });
      if (
        state.submissionId !== submissionId ||
        (state.channelReady &&
          (state.channelId === null ||
            state.channelExternalId === null ||
            state.installationTeamId === null))
      )
        return fail();
      return state;
    },
    async claimSubmissionDelivery(input) {
      uuid(input.submissionId);
      uuid(input.claimToken);
      inputDate(input.now);
      bool(input.gateEnabled);
      if (
        !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u.test(input.workerId) ||
        count(input.leaseSeconds, 900) < 30
      )
        return fail();
      const row = await query(
        () => execute`select claimed.outcome, claimed.hold_reason as "holdReason"
        from private.claim_submission_delivery(${input.submissionId}::uuid, ${input.workerId}::text,
          ${input.claimToken}::uuid, ${input.leaseSeconds}::integer, ${input.now}::timestamptz, ${input.gateEnabled}::boolean) claimed`,
        ["outcome", "holdReason"],
      );
      const holdReason = nullable(row.holdReason, (value) =>
        outcome(value, ["no_channel", "channel_unhealthy", "gate_off"]),
      );
      const claimOutcome = outcome(row.outcome, [
        "claimed",
        "held",
        "already_claimed",
        "not_awaiting",
        "not_found",
      ]);
      if ((claimOutcome === "held") !== (holdReason !== null)) return fail();
      return {
        outcome: claimOutcome as
          "claimed" | "held" | "already_claimed" | "not_awaiting" | "not_found",
        holdReason,
      };
    },
    async settleSubmissionDelivery(input) {
      uuid(input.submissionId);
      uuid(input.claimToken);
      uuid(input.correlationId);
      inputDate(input.now);
      outcome(input.outcome, ["posted", "retry", "failed"]);
      if (input.retryAfterSeconds != null)
        count(input.retryAfterSeconds, 86400);
      if (input.outcome === "posted") {
        ts(input.messageTs);
        if (
          !isValidSlackChannelId(input.channelExternalId) ||
          input.errorCode !== null
        )
          return fail();
      } else if (
        input.messageTs !== null ||
        input.errorCode === null ||
        !labelPattern.test(input.errorCode)
      )
        return fail();
      const row = await query(
        () => execute`select settled.outcome, settled.candidacy_transitioned as "candidacyTransitioned"
        from private.settle_submission_delivery(${input.submissionId}::uuid, ${input.claimToken}::uuid,
          ${input.outcome}::text, ${input.messageTs}::text, ${input.channelExternalId}::text,
          ${input.errorCode}::text, ${input.now}::timestamptz, ${input.correlationId}::uuid,
          ${input.retryAfterSeconds ?? null}::integer) settled`,
        ["outcome", "candidacyTransitioned"],
      );
      return {
        outcome: outcome(row.outcome, [
          "posted",
          "replayed",
          "withdrawn",
          "retry_requested",
          "failed",
          "claim_lost",
          "not_found",
        ]),
        candidacyTransitioned: bool(row.candidacyTransitioned),
      };
    },
    async recordSubmissionTranscriptChunk(input) {
      uuid(input.submissionId);
      uuid(input.claimToken);
      count(input.ordinal, 199);
      ts(input.ts);
      if (text(input.text, 4000).length === 0) return fail();
      const row = await query(
        () => execute`select recorded.outcome from private.record_submission_transcript_chunk(
        ${input.submissionId}::uuid, ${input.claimToken}::uuid, ${input.ordinal}::integer,
        ${input.ts}::text, ${input.text}::text) recorded`,
        ["outcome"],
      );
      return {
        outcome: outcome(row.outcome, [
          "recorded",
          "replayed",
          "conflict",
          "claim_lost",
          "not_found",
          "already_completed",
          "out_of_order",
        ]),
      };
    },
    async recordSubmissionTranscriptPosted(input) {
      uuid(input.submissionId);
      uuid(input.claimToken);
      inputDate(input.now);
      if (input.chunks.length > 200) return fail();
      for (const chunk of input.chunks) {
        ts(chunk.ts);
        text(chunk.text, 4000);
      }
      const row = await query(
        () => execute`select recorded.outcome from private.record_submission_transcript_posted(
        ${input.submissionId}::uuid, ${input.claimToken}::uuid, ${JSON.stringify(input.chunks)}::jsonb,
        ${input.now}::timestamptz) recorded`,
        ["outcome"],
      );
      return {
        outcome: outcome(row.outcome, [
          "recorded",
          "replayed",
          "claim_lost",
          "not_found",
          "chunk_mismatch",
        ]),
      };
    },
    async markSubmissionCardUpdated(input) {
      uuid(input.submissionId);
      ts(input.cardMessageTs);
      ts(input.noticeTs);
      inputDate(input.now);
      const row = await query(
        () => execute`select recorded.outcome from private.mark_submission_card_updated(
        ${input.submissionId}::uuid, ${input.cardMessageTs}::text, ${input.noticeTs}::text,
        ${input.now}::timestamptz) recorded`,
        ["outcome"],
      );
      return {
        outcome: outcome(row.outcome, [
          "recorded",
          "replayed",
          "not_found",
          "stale",
          "conflict",
        ]),
      };
    },
    async recordSubmissionCardPermalink(input) {
      uuid(input.submissionId);
      ts(input.cardMessageTs);
      permalink(input.permalink);
      const row = await query(
        () => execute`select recorded.outcome from private.record_submission_card_permalink(
        ${input.submissionId}::uuid, ${input.cardMessageTs}::text, ${input.permalink}::text) recorded`,
        ["outcome"],
      );
      return {
        outcome: outcome(row.outcome, [
          "recorded",
          "replayed",
          "conflict",
          "stale",
          "not_found",
        ]),
      };
    },
    async deferSubmissionDelivery(input) {
      uuid(input.submissionId);
      inputDate(input.now);
      count(input.retryAfterSeconds, 86400);
      const row = await query(
        () => execute`select deferred.outcome from private.defer_submission_delivery(
        ${input.submissionId}::uuid, ${input.retryAfterSeconds}::integer, ${input.now}::timestamptz) deferred`,
        ["outcome"],
      );
      return { outcome: outcome(row.outcome, ["deferred", "not_found"]) };
    },
    async listSubmissionDeliveriesToResume(limit) {
      if (count(limit, 100) < 1) return fail();
      const row = await query(
        () =>
          execute`select private.list_submission_deliveries_to_resume(${limit}::integer) as loaded`,
        ["loaded"],
      );
      if (!Array.isArray(row.loaded) || row.loaded.length > limit)
        return fail();
      const ids = row.loaded.map((value: unknown) => uuid(value));
      if (new Set(ids).size !== ids.length) return fail();
      return Object.freeze(ids);
    },
  };
}
