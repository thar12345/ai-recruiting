import {
  parseCompanyEventImportResult,
  parseLoadCompanyEventsResult,
  type CompanyEventsCommandStore,
  type CompanyEventsIngestStore,
  type CompanyEventsReadStore,
} from "@provena/application";

export type CompanyEventsQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

function result(rows: unknown): unknown {
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    rows[0] === null ||
    typeof rows[0] !== "object" ||
    Object.keys(rows[0]).length !== 1 ||
    !("result" in rows[0])
  )
    throw new Error("Invalid company events response.");
  return rows[0].result;
}

/** Web-only Member import and read. */
export function createCompanyEventsRepository(
  execute: CompanyEventsQueryExecutor,
): CompanyEventsCommandStore & CompanyEventsReadStore {
  return {
    async importCompanyEvents(input) {
      return parseCompanyEventImportResult(
        result(
          await execute`select private.import_company_events(
            ${input.actorMemberId}::uuid,${input.actorAuthUserId}::uuid,
            ${input.source}::text,${JSON.stringify(input.rows)}::jsonb,
            ${input.correlationId}::uuid) as result`,
        ),
      );
    },
    async loadCompanyEvents(input) {
      return parseLoadCompanyEventsResult(
        result(
          await execute`select private.load_company_events(
            ${input.actorMemberId}::uuid,${input.actorAuthUserId}::uuid,
            ${input.limit}::integer) as result`,
        ),
      );
    },
  };
}

/** Worker-only unattended feed insert; its source is fixed by the database. */
export function createCompanyEventsIngestRepository(
  execute: CompanyEventsQueryExecutor,
): CompanyEventsIngestStore {
  return {
    async ingestCompanyEvents(input) {
      return parseCompanyEventImportResult(
        result(
          await execute`select private.ingest_company_events(
            ${input.source}::text,${JSON.stringify(input.rows)}::jsonb,
            ${input.correlationId}::uuid) as result`,
        ),
      );
    },
  };
}
