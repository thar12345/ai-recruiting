import { mcpOAuthScopes, type McpOAuthScope } from "@provena/domain";
import type {
  McpAuthenticateTokenResult,
  McpBeginAuthorizationResult,
  McpExchangeCodeResult,
  McpLoadClientResult,
  McpOAuthClientRecord,
  McpOAuthStore,
  McpRefreshTokenResult,
  McpRegisterClientResult,
  McpRevokeGrantResult,
} from "@provena/application";

import {
  fail,
  normalizeUuidInput,
  readMember,
  readNonEmptyString,
  readNullableString,
  readNullableTimestampText,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

const hashPattern = /^[a-f0-9]{64}$/u;
const maximumTextLength = 2048;

function document(rows: unknown): unknown {
  return readSingleRow(rows, ["value"]).value;
}
function hash(value: string): string {
  if (!hashPattern.test(value)) fail();
  return value;
}
function text(value: string): string {
  if (value === "" || value.length > maximumTextLength) fail();
  return value;
}
function identifier(value: string): string {
  const id = normalizeUuidInput(value);
  if (id === null) fail();
  return id;
}
function outcomeOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("outcome" in value))
    fail();
  return value.outcome;
}

function readStringArray(value: unknown): readonly string[] {
  if (!Array.isArray(value)) fail();
  return value.map(readNonEmptyString);
}

function readScopes(value: unknown): readonly McpOAuthScope[] {
  return readStringArray(value).map((scope) =>
    readMember(scope, mcpOAuthScopes),
  );
}

function clientRecord(
  row: Readonly<Record<string, unknown>>,
): McpOAuthClientRecord {
  return {
    clientId: readNonEmptyString(row.clientId),
    kind: readMember(row.kind, ["cimd", "dynamic"] as const),
    clientName: readNullableString(row.clientName),
    redirectUris: readStringArray(row.redirectUris),
  };
}

function registerResult(value: unknown): McpRegisterClientResult {
  if (outcomeOf(value) === "registered") {
    const row = readRecord(value, [
      "outcome",
      "clientId",
      "kind",
      "clientName",
      "redirectUris",
      "issuedAt",
    ]);
    return {
      outcome: "registered",
      ...clientRecord(row),
      issuedAt: readTimestampText(row.issuedAt),
    };
  }
  readMember(readRecord(value, ["outcome"]).outcome, ["invalid_request"]);
  return { outcome: "invalid_request" };
}

function loadResult(value: unknown): McpLoadClientResult {
  if (outcomeOf(value) === "loaded") {
    const row = readRecord(value, [
      "outcome",
      "clientId",
      "kind",
      "clientName",
      "redirectUris",
      "metadataFetchedAt",
    ]);
    return {
      outcome: "loaded",
      ...clientRecord(row),
      metadataFetchedAt: readNullableTimestampText(row.metadataFetchedAt),
    };
  }
  readMember(readRecord(value, ["outcome"]).outcome, ["not_found"]);
  return { outcome: "not_found" };
}

function beginResult(value: unknown): McpBeginAuthorizationResult {
  if (outcomeOf(value) === "accepted") {
    const row = readRecord(value, ["outcome", "expiresAt"]);
    return { outcome: "accepted", expiresAt: readTimestampText(row.expiresAt) };
  }
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "unknown_client",
      "invalid_request",
    ] as const),
  };
}

function issued(value: unknown) {
  const row = readRecord(value, [
    "outcome",
    "scope",
    "accessExpiresAt",
    "refreshExpiresAt",
  ]);
  return {
    outcome: "issued" as const,
    scope: readNonEmptyString(row.scope),
    accessExpiresAt: readTimestampText(row.accessExpiresAt),
    refreshExpiresAt: readTimestampText(row.refreshExpiresAt),
  };
}

function exchangeResult(value: unknown): McpExchangeCodeResult {
  if (outcomeOf(value) === "issued") return issued(value);
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "invalid_request",
      "invalid_client",
      "invalid_grant",
    ] as const),
  };
}

function refreshResult(value: unknown): McpRefreshTokenResult {
  if (outcomeOf(value) === "issued") return issued(value);
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "invalid_request",
      "invalid_client",
      "invalid_grant",
      "invalid_scope",
    ] as const),
  };
}

function revokeResult(value: unknown): McpRevokeGrantResult {
  return {
    outcome: readMember(readRecord(value, ["outcome"]).outcome, [
      "revoked",
      "ignored",
      "invalid_request",
    ] as const),
  };
}

function authenticateResult(value: unknown): McpAuthenticateTokenResult {
  if (outcomeOf(value) === "authenticated") {
    const row = readRecord(value, [
      "outcome",
      "grantId",
      "connectionId",
      "companyId",
      "scopes",
      "accessExpiresAt",
    ]);
    return {
      outcome: "authenticated",
      grantId: readUuid(row.grantId),
      connectionId: readUuid(row.connectionId),
      companyId: readUuid(row.companyId),
      scopes: readScopes(row.scopes),
      accessExpiresAt: readTimestampText(row.accessExpiresAt),
    };
  }
  readMember(readRecord(value, ["outcome"]).outcome, ["unauthenticated"]);
  return { outcome: "unauthenticated" };
}

/**
 * The worker doors behind the connector's OAuth endpoints. A raw code, handle
 * or token never reaches here: every secret argument is a SHA-256 hex digest,
 * checked again before it is sent.
 */
export function createMcpOAuthRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): McpOAuthStore {
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  }
  return {
    registerMcpOAuthClient: (command) =>
      run(async () =>
        registerResult(
          document(
            await execute`select private.register_mcp_oauth_client(${command.kind}::text, ${command.clientId === null ? null : text(command.clientId)}::text, ${command.clientName}::text, ${JSON.stringify(command.redirectUris)}::jsonb, ${hash(command.metadataChecksum)}::text) as value`,
          ),
        ),
      ),
    loadMcpOAuthClient: (clientId) =>
      run(async () =>
        loadResult(
          document(
            await execute`select private.load_mcp_oauth_client(${text(clientId)}::text) as value`,
          ),
        ),
      ),
    beginMcpAuthorization: (command) =>
      run(async () =>
        beginResult(
          document(
            await execute`select private.begin_mcp_authorization(${text(command.clientId)}::text, ${text(command.redirectUri)}::text, ${command.codeChallenge}::text, ${text(command.resource)}::text, ${[...command.scopes]}::text[], ${command.state}::text, ${hash(command.handleHash)}::text) as value`,
          ),
        ),
      ),
    exchangeMcpAuthorizationCode: (command) =>
      run(async () =>
        exchangeResult(
          document(
            await execute`select private.exchange_mcp_authorization_code(${hash(command.codeHash)}::text, ${text(command.clientId)}::text, ${text(command.redirectUri)}::text, ${command.codeChallenge}::text, ${text(command.resource)}::text, ${hash(command.accessHash)}::text, ${hash(command.refreshHash)}::text, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        ),
      ),
    refreshMcpToken: (command) =>
      run(async () =>
        refreshResult(
          document(
            await execute`select private.refresh_mcp_token(${hash(command.refreshHash)}::text, ${text(command.clientId)}::text, ${command.resource === null ? null : text(command.resource)}::text, ${command.scopes === null ? null : [...command.scopes]}::text[], ${hash(command.accessHash)}::text, ${hash(command.newRefreshHash)}::text, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        ),
      ),
    revokeMcpGrant: (command) =>
      run(async () =>
        revokeResult(
          document(
            await execute`select private.revoke_mcp_grant(${hash(command.tokenHash)}::text, ${command.clientId === null ? null : text(command.clientId)}::text, ${identifier(command.correlationId)}::uuid) as value`,
          ),
        ),
      ),
    authenticateMcpToken: (command) =>
      run(async () =>
        authenticateResult(
          document(
            await execute`select private.authenticate_mcp_token(${hash(command.accessHash)}::text, ${text(command.resource)}::text) as value`,
          ),
        ),
      ),
  };
}
