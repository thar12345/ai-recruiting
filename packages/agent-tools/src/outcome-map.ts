import type { ToolRefusalCode, ToolResult } from "./contract.ts";

/** The error codes of a command result, so a table must cover every one. */
export type CommandErrorCode<R> = Extract<
  R,
  { ok: false; error: { code: string } }
>["error"]["code"];

export type ToolFailure =
  | Readonly<{ code: ToolRefusalCode; status: "refused" }>
  | Readonly<{ retryable: boolean; status: "unavailable" }>;

/**
 * Turn one command error code into a tool result. The command's own code
 * becomes `reason`, so the model sees a stable token and never free text.
 */
export function failureResult<Code extends string>(
  table: Readonly<Record<Code, ToolFailure>>,
  code: Code,
): ToolResult<never> {
  const failure = table[code];
  return failure.status === "refused"
    ? Object.freeze({
        code: failure.code,
        reason: code,
        status: "refused" as const,
      })
    : Object.freeze({
        reason: code,
        retryable: failure.retryable,
        status: "unavailable" as const,
      });
}
