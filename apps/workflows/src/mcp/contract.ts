import type {
  ClientConnectionCallPort,
  ClientContextIntakePort,
  ClientContextRequestPort,
  McpConnectionScope,
} from "@provena/application";
import type { z } from "zod";

/** What the assistant is told about a tool beyond its schema. */
export type McpToolAnnotations = Readonly<{
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}>;

/**
 * The worker doors a tool call can use: admission, the call log and the status read, the intake of
 * context items, and the two doors of context requests a sync needs. Nothing else of the
 * database is reachable from a tool.
 */
export type McpToolPorts = ClientConnectionCallPort &
  ClientContextIntakePort &
  Pick<
    ClientContextRequestPort,
    "loadOpenContextAsks" | "recordContextAskResults"
  >;

/**
 * Everything a tool can reach. The scope is the connection and Company of the
 * access token's grant and nothing the assistant sent, and the ports are the
 * application doors for that scope. A tool has no repository, no request and
 * no way to name another Company.
 */
export type McpToolContext = Readonly<{
  scope: McpConnectionScope;
  ports: McpToolPorts;
  correlationId: string;
  now: () => Date;
}>;

export type McpToolResult<O> =
  Readonly<{ ok: true; data: O }> | Readonly<{ ok: false; code: "not_found" }>;

/**
 * One connector tool. `input` is strict and must not contain a Company or
 * connection identifier: a tool is always about the caller's own connection.
 */
export type McpToolDefinition<I, O> = Readonly<{
  name: string;
  title: string;
  description: string;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  annotations: McpToolAnnotations;
  run: (ctx: McpToolContext, input: I) => Promise<McpToolResult<O>>;
}>;

/** The codes a tool call can answer with instead of a result. */
export const mcpToolErrorCodes = Object.freeze([
  "rate_limited",
  "invalid_input",
  "not_found",
  "output_invalid",
  "tool_failed",
] as const);
export type McpToolErrorCode = (typeof mcpToolErrorCodes)[number];

/** A tool call's answer, in the shape the protocol's `tools/call` result takes. */
export type McpToolCallResult =
  | Readonly<{
      content: Array<{ type: "text"; text: string }>;
      structuredContent: Readonly<Record<string, unknown>>;
    }>
  | Readonly<{
      isError: true;
      content: Array<{ type: "text"; text: string }>;
    }>;

/**
 * What one request notes for its single log line: closed codes and counts,
 * never an argument or a result. The runner and the server write it; the
 * handler reads it once the response is built.
 */
export type McpRequestTrace = {
  era: "legacy" | "modern" | null;
  tool: string | null;
  toolOutcome: string | null;
  toolCallCount: number;
  recordFailureCount: number;
  sdkError: boolean;
};

export function newMcpRequestTrace(): McpRequestTrace {
  return {
    era: null,
    tool: null,
    toolOutcome: null,
    toolCallCount: 0,
    recordFailureCount: 0,
    sdkError: false,
  };
}

/** A definition with its generics erased, so the catalogue is a plain list. */
export type McpTool = Readonly<{
  name: string;
  title: string;
  description: string;
  annotations: McpToolAnnotations;
  inputSchema: z.ZodType<unknown>;
  outputSchema: z.ZodType<unknown>;
  execute: (
    ctx: McpToolContext,
    rawArguments: unknown,
    trace: McpRequestTrace,
  ) => Promise<McpToolCallResult>;
}>;
