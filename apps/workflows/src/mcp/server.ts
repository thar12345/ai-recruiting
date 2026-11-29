import {
  ProtocolError,
  ProtocolErrorCode,
  Server,
  type Tool,
} from "@modelcontextprotocol/server";
import type { McpConnectionScope } from "@provena/application";
import { z } from "zod";

import { mcpToolCatalogue } from "./catalogue";
import type { McpRequestTrace, McpTool, McpToolPorts } from "./contract";
import { mcpServerInstructions, provenaMcpServerVersion } from "./instructions";
import { getMcpPrompt, mcpPromptCatalogue } from "./prompts";

export type ProvenaMcpServerOptions = Readonly<{
  scope: McpConnectionScope;
  ports: McpToolPorts;
  trace: McpRequestTrace;
  correlationId: string;
  now: () => Date;
  era: "legacy" | "modern";
}>;

type WireSchema = Tool["inputSchema"];

/**
 * A tool's schema as the protocol carries it: an object schema, without the
 * dialect marker. The converter's output is plain JSON, so a round trip gives
 * the protocol's own JSON types without widening anything else.
 */
function objectSchema(
  schema: z.ZodType<unknown>,
  io: "input" | "output",
): WireSchema {
  const converted = z.toJSONSchema(schema, { io });
  if (converted.type !== "object") {
    throw new TypeError("A tool schema must be an object schema.");
  }
  const document = JSON.parse(JSON.stringify(converted)) as Record<
    string,
    unknown
  >;
  delete document.$schema;
  return { ...document, type: "object" };
}

function wireTool(tool: McpTool): Tool {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: objectSchema(tool.inputSchema, "input"),
    outputSchema: objectSchema(tool.outputSchema, "output"),
    annotations: { title: tool.title, ...tool.annotations },
  };
}

/**
 * One server for one request. It holds the caller's scope in its closure and
 * nothing else, so a request served by any instance sees only its own
 * connection. Our `tools/call` hands the raw arguments to the runner, which
 * owns parsing: the SDK's own validation and error text never reach the
 * assistant. A name the server does not register is a protocol error and
 * writes no call-log row, so the log never keeps a name the caller chose.
 */
export function createProvenaMcpServer(
  options: ProvenaMcpServerOptions,
): Server {
  options.trace.era = options.era;
  const server = new Server(
    { name: "provena", title: "Provena", version: provenaMcpServerVersion },
    {
      capabilities: {
        tools: { listChanged: false },
        prompts: { listChanged: false },
      },
      instructions: mcpServerInstructions,
    },
  );
  server.setRequestHandler("tools/list", () => ({
    tools: mcpToolCatalogue.map(wireTool),
  }));
  server.setRequestHandler("prompts/list", () => ({
    prompts: mcpPromptCatalogue.map((prompt) => ({ ...prompt })),
  }));
  server.setRequestHandler("prompts/get", (request) =>
    getMcpPrompt(request.params.name),
  );
  server.setRequestHandler("tools/call", (request) => {
    const tool = mcpToolCatalogue.find(
      (candidate) => candidate.name === request.params.name,
    );
    if (tool === undefined) {
      throw new ProtocolError(ProtocolErrorCode.InvalidParams, "Unknown tool.");
    }
    return tool.execute(
      {
        scope: options.scope,
        ports: options.ports,
        correlationId: options.correlationId,
        now: options.now,
      },
      request.params.arguments ?? {},
      options.trace,
    );
  });
  return server;
}
