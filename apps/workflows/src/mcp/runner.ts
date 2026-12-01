import {
  admitClientConnectionCall,
  recordClientConnectionCall,
} from "@provena/application";
import {
  maximumClientConnectionCallDurationMilliseconds,
  type ClientConnectionCallOutcome,
} from "@provena/domain";

import {
  type McpRequestTrace,
  type McpTool,
  type McpToolCallResult,
  type McpToolContext,
  type McpToolDefinition,
  type McpToolErrorCode,
} from "./contract";

/** Well under what an assistant accepts, and bounded so one tool cannot flood a model. */
export const maximumMcpToolResultBytes = 64 * 1024;

const encoder = new TextEncoder();

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorResult(
  code: McpToolErrorCode,
  retryAfterSeconds?: number,
): McpToolCallResult {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({
          error:
            retryAfterSeconds === undefined
              ? { code }
              : { code, retryAfterSeconds },
        }),
      },
    ],
  };
}

type Settled = Readonly<{
  outcome: ClientConnectionCallOutcome;
  result: McpToolCallResult;
  /** False for a call that admission refused: it is not a call, so it leaves no row. */
  record: boolean;
}>;

function settled(
  outcome: ClientConnectionCallOutcome,
  result: McpToolCallResult,
  record = true,
): Settled {
  return { outcome, result, record };
}

/**
 * Run one tool call in a fixed order and never throw. Admission comes first,
 * so a call over the limit or from a connection that has just ended costs
 * nothing beyond the admission door itself: it writes no call-log row and does
 * not move the connection's last seen time, and its outcome reaches the
 * request's log line only. A malformed call is admitted, so it still counts
 * toward the limit. Then the arguments are parsed, the tool runs, its output
 * is checked and bounded, and exactly one call-log row is written. Every
 * refusal is a closed code: no zod message, error text, stack or argument ever
 * reaches the assistant.
 */
export async function runMcpTool<I, O>(
  definition: McpToolDefinition<I, O>,
  ctx: McpToolContext,
  rawArguments: unknown,
  trace: McpRequestTrace,
): Promise<McpToolCallResult> {
  const started = ctx.now().getTime();
  trace.tool = definition.name;
  trace.toolCallCount += 1;

  const outcome = await attempt(definition, ctx, rawArguments);

  trace.toolOutcome = outcome.outcome;
  if (!outcome.record) return outcome.result;
  const elapsed = ctx.now().getTime() - started;
  try {
    const recorded = await recordClientConnectionCall(ctx.ports, {
      ...ctx.scope,
      tool: definition.name,
      outcome: outcome.outcome,
      durationMs: Math.min(
        Math.max(Number.isFinite(elapsed) ? Math.round(elapsed) : 0, 0),
        maximumClientConnectionCallDurationMilliseconds,
      ),
      correlationId: ctx.correlationId,
    });
    if (recorded.outcome !== "recorded") trace.recordFailureCount += 1;
  } catch {
    trace.recordFailureCount += 1;
  }
  return outcome.result;
}

async function attempt<I, O>(
  definition: McpToolDefinition<I, O>,
  ctx: McpToolContext,
  rawArguments: unknown,
): Promise<Settled> {
  let admitted = false;
  try {
    const admission = await admitClientConnectionCall(ctx.ports, ctx.scope);
    if (admission.outcome === "rate_limited") {
      return settled(
        "rate_limited",
        errorResult("rate_limited", admission.retryAfterSeconds),
        false,
      );
    }
    if (admission.outcome === "not_found") {
      return settled("not_found", errorResult("not_found"), false);
    }
    if (admission.outcome !== "admitted") {
      return settled("tool_failed", errorResult("tool_failed"), false);
    }
    admitted = true;

    const parsed = definition.input.safeParse(rawArguments);
    if (!parsed.success) {
      return settled("invalid_input", errorResult("invalid_input"));
    }

    const run = await definition.run(ctx, parsed.data);
    if (!run.ok) return settled("not_found", errorResult("not_found"));

    const output = definition.output.safeParse(run.data);
    if (!output.success || !isRecord(output.data)) {
      return settled("output_invalid", errorResult("output_invalid"));
    }
    const text = JSON.stringify(output.data);
    if (encoder.encode(text).length > maximumMcpToolResultBytes) {
      return settled("output_invalid", errorResult("output_invalid"));
    }
    return settled("ok", {
      content: [{ type: "text", text }],
      structuredContent: output.data,
    });
  } catch {
    // A failure before admission completed is not a call that ran, so it leaves no row either.
    return settled("tool_failed", errorResult("tool_failed"), admitted);
  }
}

/** Bind a typed definition to the shared run order and erase its generics. */
export function defineMcpTool<I, O>(
  definition: McpToolDefinition<I, O>,
): McpTool {
  return Object.freeze({
    name: definition.name,
    title: definition.title,
    description: definition.description,
    annotations: definition.annotations,
    inputSchema: definition.input,
    outputSchema: definition.output,
    execute: (ctx, rawArguments, trace) =>
      runMcpTool(definition, ctx, rawArguments, trace),
  });
}
