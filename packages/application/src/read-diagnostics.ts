/** Content-free read evidence. Reporting is optional and cannot alter admission. */
export type ReadFailureCategory =
  | "connection_acquisition"
  | "read_timeout"
  | "statement_timeout"
  | "query_cancellation"
  | "permission"
  | "schema_validation"
  | "unexpected";
export type ReadStage =
  | "acquisition"
  | "sql"
  | "mapping"
  | "validation"
  | "auth"
  | "projection"
  | "loader"
  | "handle";
export type ReadDiagnostic = Readonly<{
  operation: string;
  stage: ReadStage;
  elapsedMs: number;
  outcome:
    | "success"
    | "failure"
    | "forbidden"
    | "not_found"
    | "unavailable"
    | "cancelled";
  category?: ReadFailureCategory;
  code?: string;
  schemaPaths?: readonly string[];
}>;
export type ReadDiagnosticReporter = (diagnostic: ReadDiagnostic) => void;

export function reportReadDiagnostic(
  reporter: ReadDiagnosticReporter | undefined,
  diagnostic: ReadDiagnostic,
): void {
  try {
    reporter?.(Object.freeze(diagnostic));
  } catch {
    /* Diagnostics never change a read outcome. */
  }
}

export class DiagnosedReadError extends Error {
  readonly diagnostic: ReadDiagnostic;
  constructor(diagnostic: ReadDiagnostic) {
    super("The protected read is unavailable.");
    this.name = "DiagnosedReadError";
    this.diagnostic = Object.freeze(diagnostic);
  }
}

const codes = new Set([
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
  "08007",
  "08P01",
  "53300",
  "57P01",
  "57P02",
  "57P03",
  "57014",
  "42501",
  "28P01",
  "28000",
  "55P03",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENOTFOUND",
  "P1001",
  "P1002",
  "P1008",
  "P1017",
  "P2024",
]);
function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

/** Only closed codes and exact driver timeout evidence survive this boundary. */
export function classifyReadFailure(
  error: unknown,
): Pick<ReadDiagnostic, "category" | "code" | "schemaPaths"> {
  let value = record(error);
  if (value?.name === "ConfigValidationError") {
    const paths = new Set([
      "APP_ENV",
      "NEXT_PUBLIC_APP_ENV",
      "DATABASE_URL",
      "APP_ORIGIN",
      "OTEL_SERVICE_NAME",
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      "WORKFLOWS_INTERNAL_BASE_URL",
      "INTERNAL_SERVICE_TOKEN",
      "INNGEST_BASE_URL",
      "LOG_LEVEL",
      "WORKFLOWS_ORIGIN",
      "APP_VERSION",
    ]);
    const schemaPaths = Array.isArray(value.issues)
      ? value.issues.slice(0, 8).flatMap((issue) => {
          const path = record(issue)?.path;
          return typeof path === "string" && paths.has(path) ? [path] : [];
        })
      : [];
    return {
      category: "unexpected",
      code: "CONFIGURATION_INVALID",
      schemaPaths,
    };
  }
  if (value?.message === "Query read timeout")
    return { category: "read_timeout", code: "QUERY_READ_TIMEOUT" };
  let code: string | undefined;
  let statementTimeout = false;
  for (let depth = 0; value !== null && depth < 6; depth += 1) {
    if (typeof value.code === "string" && codes.has(value.code))
      code = value.code;
    if (typeof value.originalCode === "string" && codes.has(value.originalCode))
      code = value.originalCode;
    statementTimeout ||=
      value.message === "canceling statement due to statement timeout" ||
      value.originalMessage === "canceling statement due to statement timeout";
    value =
      record(value.cause) ??
      record(value.meta) ??
      record(value.driverAdapterError);
  }
  const category: ReadFailureCategory = statementTimeout
    ? "statement_timeout"
    : code === "57014"
      ? "query_cancellation"
      : code === "42501" || code === "28P01" || code === "28000"
        ? "permission"
        : code !== undefined &&
            (code.startsWith("08") ||
              code.startsWith("E") ||
              [
                "53300",
                "57P01",
                "57P02",
                "57P03",
                "P1001",
                "P1002",
                "P1008",
                "P1017",
                "P2024",
              ].includes(code))
          ? "connection_acquisition"
          : "unexpected";
  return { category, ...(code === undefined ? {} : { code }) };
}

export function diagnoseReadFailure(
  error: unknown,
  reporter: ReadDiagnosticReporter | undefined,
  operation: string,
  stage: ReadStage,
  startedAt: number,
): DiagnosedReadError {
  if (error instanceof DiagnosedReadError) return error;
  const classified = classifyReadFailure(error);
  const diagnostic: ReadDiagnostic = {
    ...classified,
    operation,
    stage,
    elapsedMs: Math.max(0, performance.now() - startedAt),
    outcome: record(error)?.name === "AbortError" ? "cancelled" : "failure",
  };
  reportReadDiagnostic(reporter, diagnostic);
  return new DiagnosedReadError(diagnostic);
}

export async function observeRead<T>(
  reporter: ReadDiagnosticReporter | undefined,
  operation: string,
  stage: ReadStage,
  read: () => Promise<T>,
): Promise<T> {
  const startedAt = performance.now();
  try {
    const result = await read();
    reportReadDiagnostic(reporter, {
      operation,
      stage,
      elapsedMs: performance.now() - startedAt,
      outcome: "success",
    });
    return result;
  } catch (error) {
    throw diagnoseReadFailure(error, reporter, operation, stage, startedAt);
  }
}
