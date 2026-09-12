import {
  parseSourcingRunRoutesRead,
  type LoadSourcingRunRoutesCommand,
  type SourcingRunRoutesReadStore,
} from "@provena/application";

export type SourcingRunRoutesQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

function singleResult(rows: unknown): unknown {
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    rows[0] === null ||
    typeof rows[0] !== "object" ||
    Object.keys(rows[0]).length !== 1 ||
    !("result" in rows[0])
  ) {
    throw new Error("Invalid sourcing Run routes result.");
  }
  return rows[0].result;
}

/** Active-Member protected per-route progress of one exact Run. */
export function createSourcingRunRoutesRepository(
  execute: SourcingRunRoutesQueryExecutor,
  createError: () => Error = () =>
    new Error("Sourcing Run routes database unavailable."),
): SourcingRunRoutesReadStore {
  return Object.freeze({
    async loadSourcingRunRoutes(command: LoadSourcingRunRoutesCommand) {
      try {
        const rows = await execute`
          select private.load_sourcing_run_routes(
            ${command.actorMemberId}::pg_catalog.uuid,
            ${command.actorAuthUserId}::pg_catalog.uuid,
            ${command.roleId}::pg_catalog.uuid,
            ${command.sourcingRunId}::pg_catalog.uuid
          ) as result
        `;
        return parseSourcingRunRoutesRead(singleResult(rows));
      } catch {
        throw createError();
      }
    },
  });
}
