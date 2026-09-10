import {
  parseSettingsSendingHealth,
  type SettingsSendingHealthPort,
} from "@provena/application";

export type SettingsSendingHealthQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export function createSettingsSendingHealthRepository(
  execute: SettingsSendingHealthQueryExecutor,
  createError: () => Error,
): SettingsSendingHealthPort {
  return {
    async loadSettingsSendingHealth(actor) {
      try {
        if (
          !uuid.test(actor.actorMemberId) ||
          !uuid.test(actor.actorAuthUserId)
        )
          throw createError();
        const rows = await execute`
          select private.load_settings_sending_health(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid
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
        return parseSettingsSendingHealth(
          (rows[0] as { value: unknown }).value,
        );
      } catch {
        throw createError();
      }
    },
  };
}
