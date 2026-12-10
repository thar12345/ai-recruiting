import { classifyReadFailure, DiagnosedReadError } from "@provena/application";

const timeoutCategories = new Set([
  "statement_timeout",
  "query_cancellation",
  "read_timeout",
]);

/**
 * True when the database cancelled the statement (SQLSTATE 57014) or the
 * driver gave up waiting for it. Only that verdict leaves this file; the
 * driver error, its message and its query text never do.
 */
export function isDatabaseTimeout(error: unknown): boolean {
  const category =
    error instanceof DiagnosedReadError
      ? error.diagnostic.category
      : classifyReadFailure(error).category;
  return category !== undefined && timeoutCategories.has(category);
}
