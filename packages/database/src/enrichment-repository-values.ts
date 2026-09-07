export type EnrichmentQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type EnrichmentRepositoryErrorCode =
  "invalid_input" | "invalid_result" | "query_failed";

/** Deliberately carries neither SQL/provider errors nor sensitive command fields. */
export class EnrichmentRepositoryError extends Error {
  readonly code: EnrichmentRepositoryErrorCode;
  constructor(code: EnrichmentRepositoryErrorCode) {
    super(`Enrichment repository failure: ${code}.`);
    this.name = "EnrichmentRepositoryError";
    this.code = code;
  }
}

export function enrichmentInput<T>(
  parse: (value: unknown) => T | null,
  value: unknown,
): T {
  const parsed = parse(value);
  if (parsed === null) throw new EnrichmentRepositoryError("invalid_input");
  return parsed;
}

/**
 * Exactly one checked command and one closed JSON result. No adapter retries:
 * connection loss may hide a committed admission/settlement. Durable recovery
 * reloads its owner; it must never repeat a possible paid call on an exception.
 */
export async function enrichmentResult<T>(
  query: () => Promise<unknown>,
  parse: (value: unknown) => T | null,
  matches: (value: T) => boolean = () => true,
): Promise<T> {
  let rows: unknown;
  try {
    rows = await query();
  } catch {
    throw new EnrichmentRepositoryError("query_failed");
  }
  if (!Array.isArray(rows) || rows.length !== 1)
    throw new EnrichmentRepositoryError("invalid_result");
  const row: unknown = rows[0];
  if (
    typeof row !== "object" ||
    row === null ||
    Array.isArray(row) ||
    Object.keys(row).length !== 1 ||
    !("result" in row)
  )
    throw new EnrichmentRepositoryError("invalid_result");
  const parsed = parse(row.result);
  if (parsed === null || !matches(parsed))
    throw new EnrichmentRepositoryError("invalid_result");
  return parsed;
}
