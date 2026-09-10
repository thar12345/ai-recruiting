import {
  parseMailboxSendingBlock,
  type MailboxSendingHealthPort,
  type MailboxHealthEvaluationPort,
  type MailboxHealthEvaluationOutcome,
} from "@provena/application";

export type MailboxHealthQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export function createMailboxSendingHealthRepository(
  execute: MailboxHealthQueryExecutor,
  createError: () => Error,
): MailboxSendingHealthPort {
  return {
    async loadMailboxSendingBlock(actor, roleId) {
      try {
        if (
          !uuid.test(actor.actorMemberId) ||
          !uuid.test(actor.actorAuthUserId) ||
          !uuid.test(roleId)
        )
          throw createError();
        const rows = await execute`
          select private.load_mailbox_sending_block(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid
          ) as value
        `;
        if (
          !Array.isArray(rows) ||
          rows.length !== 1 ||
          typeof rows[0] !== "object" ||
          rows[0] === null ||
          Array.isArray(rows[0]) ||
          Object.keys(rows[0] as object).join("|") !== "value"
        )
          throw createError();
        return parseMailboxSendingBlock((rows[0] as { value: unknown }).value);
      } catch {
        throw createError();
      }
    },
  };
}

const evaluationOutcomes = new Set([
  "already_halted",
  "evidence_unavailable",
  "halted",
  "healthy",
  "not_found",
  "provider_campaign_unavailable",
]);

export function createMailboxHealthEvaluationRepository(
  execute: MailboxHealthQueryExecutor,
  createError: () => Error,
): MailboxHealthEvaluationPort {
  return {
    async listMailboxHealthEvaluationCandidates(limit) {
      try {
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200)
          throw createError();
        const rows = await execute`select sending_inbox_id as "sendingInboxId"
          from private.list_mailboxes_for_health_evaluation(${limit}::integer)`;
        if (!Array.isArray(rows)) throw createError();
        return Object.freeze(
          rows.map((row) => {
            if (
              typeof row !== "object" ||
              row === null ||
              Array.isArray(row) ||
              Object.keys(row).join("|") !== "sendingInboxId" ||
              !("sendingInboxId" in row) ||
              !uuid.test(String(row.sendingInboxId))
            )
              throw createError();
            return String(row.sendingInboxId);
          }),
        );
      } catch {
        throw createError();
      }
    },
    async evaluateMailboxHealth(sendingInboxId, now) {
      try {
        if (!uuid.test(sendingInboxId) || Number.isNaN(now.getTime()))
          throw createError();
        const rows = await execute`select private.evaluate_mailbox_health(
          ${sendingInboxId}::uuid,${now}::timestamptz) as value`;
        if (
          !Array.isArray(rows) ||
          rows.length !== 1 ||
          typeof rows[0] !== "object" ||
          rows[0] === null ||
          Array.isArray(rows[0]) ||
          !("value" in rows[0])
        )
          throw createError();
        const value = rows[0].value;
        if (
          typeof value !== "object" ||
          value === null ||
          Array.isArray(value) ||
          !("outcome" in value) ||
          !("sendingInboxId" in value) ||
          !evaluationOutcomes.has(String(value.outcome)) ||
          value.sendingInboxId !== sendingInboxId
        )
          throw createError();
        return Object.freeze({
          outcome: String(value.outcome),
          sendingInboxId,
        }) as MailboxHealthEvaluationOutcome;
      } catch {
        throw createError();
      }
    },
  };
}
