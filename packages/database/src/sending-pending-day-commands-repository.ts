import {
  parsePendingSendingDayCommand,
  type PendingSendingDayCommand,
  type PendingSendingDayCommandsStore,
} from "@provena/application";
export type {
  PendingSendingDayCommand,
  PendingSendingDayCommandsStore,
} from "@provena/application";

export function createPendingSendingDayCommandsRepository(
  execute: (
    query: TemplateStringsArray,
    ...values: readonly unknown[]
  ) => Promise<unknown>,
): PendingSendingDayCommandsStore {
  return Object.freeze({
    async listPendingSendingDayCommands(limit: number) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100)
        throw new Error("pending_day_commands_invalid_limit");
      const rows =
        await execute`select transition_kind as "transitionKind",envelope
        from private.list_pending_sending_day_commands(${limit}::integer)`;
      if (!Array.isArray(rows) || rows.length > limit)
        throw new Error("pending_day_commands_invalid_result");
      return Object.freeze(
        rows.map((row: unknown): PendingSendingDayCommand => {
          const parsed = parsePendingSendingDayCommand(row);
          if (parsed === null)
            throw new Error("pending_day_commands_invalid_result");
          return parsed;
        }),
      );
    },
  });
}
