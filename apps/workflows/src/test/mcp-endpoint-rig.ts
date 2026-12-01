import { createHash } from "node:crypto";

import type { McpOAuthStore } from "@provena/application";
import type { ClientContextSourceGroup, McpOAuthScope } from "@provena/domain";
import { vi, type Mock } from "vitest";

import type {
  McpEndpointDatabase,
  McpEndpointDependencies,
  McpRequestLogEntry,
} from "../app/mcp/handler";
import type { McpOAuthRuntime } from "../lib/mcp-oauth-runtime";
import type { McpToolPorts } from "../mcp/contract";

export const mcpEndpointOrigin = "https://mcp.example.test";
export const mcpEndpointUrl = "https://mcp.example.test/mcp";
export const mcpEndpointCorrelationId = "6f0c9d3e-2b7a-4c1d-9e8f-5a4b3c2d1e0f";

export type McpFixtureConnection = Readonly<{
  connectionId: string;
  companyId: string;
  companyName: string;
  contactName: string;
  sourceGroups: readonly ClientContextSourceGroup[];
}>;

export const acmeConnection: McpFixtureConnection = {
  connectionId: "10000000-0000-4000-8000-000000000001",
  companyId: "10000000-0000-4000-8000-0000000000a1",
  companyName: "Acme Robotics",
  contactName: "Ada Lovelace",
  sourceGroups: ["slack", "gmail"],
};
export const betaConnection: McpFixtureConnection = {
  connectionId: "20000000-0000-4000-8000-000000000002",
  companyId: "20000000-0000-4000-8000-0000000000b2",
  companyName: "Beta Foods",
  contactName: "Bo Peep",
  sourceGroups: ["notion"],
};

export const acmeToken = `acme${"A".repeat(39)}`;
export const betaToken = `beta${"B".repeat(39)}`;
export const unknownToken = `none${"C".repeat(39)}`;

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export const mcpEndpointRuntime: McpOAuthRuntime = Object.freeze({
  context: Object.freeze({
    publicOrigin: mcpEndpointOrigin,
    appOrigin: "https://app.example.test",
    redirectAllowlist: Object.freeze([]),
  }),
  databaseUrl: "postgresql://synthetic",
});

/** What the endpoint needs from the worker database; a test brings the fake. */
export type McpEndpointStore = McpToolPorts &
  Pick<McpOAuthStore, "authenticateMcpToken">;

/** The two fixture tokens, each acting as its own connection. */
export function grantFixtureTokens<
  S extends {
    grant: (
      accessHash: string,
      connection: McpFixtureConnection,
      scopes?: readonly McpOAuthScope[],
    ) => unknown;
  },
>(store: S): S {
  store.grant(sha256Hex(acmeToken), acmeConnection);
  store.grant(sha256Hex(betaToken), betaConnection);
  return store;
}

export type McpEndpointRig<S extends McpEndpointStore> = Readonly<{
  dependencies: McpEndpointDependencies;
  store: S;
  close: Mock<() => Promise<void>>;
  openDatabase: Mock<McpEndpointDependencies["openDatabase"]>;
  logs: McpRequestLogEntry[];
}>;

/** An endpoint over `store`, with a recording log and a clock that moves five milliseconds a read. */
export function mcpEndpointRig<S extends McpEndpointStore>(
  store: S,
  options: Readonly<{
    runtime?: McpOAuthRuntime | null;
    log?: McpEndpointDependencies["log"];
  }> = {},
): McpEndpointRig<S> {
  const close = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const database: McpEndpointDatabase = {
    authenticateMcpToken: (command) => store.authenticateMcpToken(command),
    admitClientConnectionCall: (command) =>
      store.admitClientConnectionCall(command),
    recordClientConnectionCall: (command) =>
      store.recordClientConnectionCall(command),
    loadClientConnectionStatus: (command) =>
      store.loadClientConnectionStatus(command),
    recordReportedContextSources: (command) =>
      store.recordReportedContextSources(command),
    acceptContextItemPart: (command) => store.acceptContextItemPart(command),
    loadOpenContextAsks: (scope) => store.loadOpenContextAsks(scope),
    recordContextAskResults: (scope, command) =>
      store.recordContextAskResults(scope, command),
    close,
  };
  const openDatabase = vi
    .fn<McpEndpointDependencies["openDatabase"]>()
    .mockReturnValue(database);
  const logs: McpRequestLogEntry[] = [];
  const runtime =
    options.runtime === undefined ? mcpEndpointRuntime : options.runtime;
  let clock = Date.parse("2026-11-29T12:00:00.000Z");
  return {
    dependencies: {
      loadRuntime: () => runtime,
      openDatabase,
      crypto: { sha256Hex },
      now: () => new Date((clock += 5)),
      newCorrelationId: () => mcpEndpointCorrelationId,
      log: options.log ?? ((entry) => logs.push(entry)),
    },
    store,
    close,
    openDatabase,
    logs,
  };
}

/** The headers a real client sends on a POST. */
export function mcpPostHeaders(
  token: string | null,
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  return {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    ...extra,
  };
}

export function mcpPost(
  token: string | null,
  body: unknown,
  extra: Readonly<Record<string, string>> = {},
): Request {
  return new Request(mcpEndpointUrl, {
    method: "POST",
    headers: mcpPostHeaders(token, extra),
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

export const legacyInitialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "synthetic-client", version: "0.0.0" },
  },
} as const;

export function legacyToolCall(
  name: string,
  args: unknown,
  id = 2,
): Record<string, unknown> {
  return {
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: args },
  };
}
