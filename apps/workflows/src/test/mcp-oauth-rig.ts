import { createHash } from "node:crypto";

import { vi, type Mock } from "vitest";

import type {
  McpClientMetadataFetcher,
  McpOAuthContext,
  McpOAuthCrypto,
  McpOAuthStore,
} from "@provena/application";

import type {
  McpOAuthDatabase,
  McpOAuthRouteDependencies,
  McpOAuthRuntime,
} from "../lib/mcp-oauth-runtime";

export const mcpRigOrigin = "https://mcp.example.test";
export const mcpRigAppOrigin = "https://app.example.test";
export const mcpRigResource = "https://mcp.example.test/mcp";
export const mcpRigCorrelationId = "6f0c9d3e-2b7a-4c1d-9e8f-5a4b3c2d1e0f";
export const mcpRigClaudeCallback = "https://claude.ai/api/mcp/auth_callback";
export const mcpRigDynamicClientId = "1b671a64-40d5-491e-99b0-da01ff1f3341";
export const mcpRigCimdClientId =
  "https://claude.ai/oauth/claude-code-client-metadata";
export const mcpRigVerifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
export const mcpRigChallenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

export const mcpRigContext: McpOAuthContext = Object.freeze({
  publicOrigin: mcpRigOrigin,
  appOrigin: mcpRigAppOrigin,
  redirectAllowlist: Object.freeze([
    mcpRigClaudeCallback,
    "http://localhost/callback",
    "http://127.0.0.1/callback",
  ]),
});

export type McpRigStore = {
  [K in keyof McpOAuthStore]: Mock<McpOAuthStore[K]>;
};

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Deterministic tokens, so a test can prove a secret never reaches a store or a log. */
export function rigCrypto(): McpOAuthCrypto & Readonly<{ issued: string[] }> {
  const issued: string[] = [];
  return {
    issued,
    newToken: () => {
      const token = `t${String(issued.length).padStart(42, "0")}`;
      issued.push(token);
      return token;
    },
    sha256Hex,
    s256: (verifier) =>
      createHash("sha256").update(verifier).digest("base64url"),
  };
}

export function rigStore(): McpRigStore {
  return {
    registerMcpOAuthClient: vi
      .fn<McpOAuthStore["registerMcpOAuthClient"]>()
      .mockImplementation(async (command) => ({
        outcome: "registered",
        clientId:
          command.kind === "cimd" ? command.clientId! : mcpRigDynamicClientId,
        kind: command.kind,
        clientName: command.clientName,
        redirectUris: command.redirectUris,
        issuedAt: "2026-11-29T12:00:00.000Z",
      })),
    loadMcpOAuthClient: vi
      .fn<McpOAuthStore["loadMcpOAuthClient"]>()
      .mockResolvedValue({ outcome: "not_found" }),
    beginMcpAuthorization: vi
      .fn<McpOAuthStore["beginMcpAuthorization"]>()
      .mockResolvedValue({
        outcome: "accepted",
        expiresAt: "2026-11-29T12:10:00.000Z",
      }),
    exchangeMcpAuthorizationCode: vi
      .fn<McpOAuthStore["exchangeMcpAuthorizationCode"]>()
      .mockResolvedValue({
        outcome: "issued",
        scope: "context:write offline_access",
        accessExpiresAt: "2026-11-29T13:00:00.000Z",
        refreshExpiresAt: "2027-01-28T12:00:00.000Z",
      }),
    refreshMcpToken: vi
      .fn<McpOAuthStore["refreshMcpToken"]>()
      .mockResolvedValue({
        outcome: "issued",
        scope: "context:write offline_access",
        accessExpiresAt: "2026-11-29T13:00:00.000Z",
        refreshExpiresAt: "2027-01-28T12:00:00.000Z",
      }),
    revokeMcpGrant: vi
      .fn<McpOAuthStore["revokeMcpGrant"]>()
      .mockResolvedValue({ outcome: "revoked" }),
    authenticateMcpToken: vi
      .fn<McpOAuthStore["authenticateMcpToken"]>()
      .mockResolvedValue({ outcome: "unauthenticated" }),
  };
}

export type McpRig = Readonly<{
  dependencies: McpOAuthRouteDependencies;
  store: McpRigStore;
  crypto: ReturnType<typeof rigCrypto>;
  fetcher: { fetch: Mock<McpClientMetadataFetcher["fetch"]> };
  close: Mock<() => Promise<void>>;
  openStore: Mock<McpOAuthRouteDependencies["openStore"]>;
}>;

export function mcpRig(
  options: Readonly<{ runtime?: McpOAuthRuntime | null }> = {},
): McpRig {
  const store = rigStore();
  const crypto = rigCrypto();
  const close = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const database: McpOAuthDatabase = { ...store, close };
  const openStore = vi
    .fn<McpOAuthRouteDependencies["openStore"]>()
    .mockReturnValue(database);
  const fetcher = {
    fetch: vi.fn<McpClientMetadataFetcher["fetch"]>().mockResolvedValue({
      ok: true,
      document: {
        client_id: mcpRigCimdClientId,
        client_name: "Claude Code",
        redirect_uris: [
          "http://localhost/callback",
          "http://127.0.0.1/callback",
        ],
        token_endpoint_auth_method: "none",
      },
    }),
  };
  const runtime =
    options.runtime === undefined
      ? Object.freeze({
          context: mcpRigContext,
          databaseUrl: "postgresql://synthetic",
        })
      : options.runtime;
  return {
    dependencies: {
      loadRuntime: () => runtime,
      openStore,
      fetcher,
      crypto,
      now: () => new Date("2026-11-29T12:00:00.000Z"),
      newCorrelationId: () => mcpRigCorrelationId,
    },
    store,
    crypto,
    fetcher,
    close,
    openStore,
  };
}

export function formRequest(
  url: string,
  fields: Readonly<Record<string, string>>,
  headers: Readonly<Record<string, string>> = {},
): Request {
  return new Request(url, {
    method: "POST",
    body: new URLSearchParams(fields).toString(),
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...headers,
    },
  });
}
