import { describe, expect, it, vi } from "vitest";

import { createMcpOAuthRepository } from "../src/mcp-oauth-repository.ts";

const id = "10000000-0000-4000-8000-000000000001";
const otherId = "10000000-0000-4000-8000-000000000002";
const hash = "a".repeat(64);
const otherHash = "b".repeat(64);
const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const cimdClientId = "https://claude.ai/oauth/claude-code-client-metadata";
const resource = "https://mcp.example.test/mcp";
const error = () => new Error("database_unavailable");
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);
const callValues = (execute: ReturnType<typeof vi.fn>, call = 0) =>
  execute.mock.calls[call]!.slice(1) as unknown[];

const issued = {
  outcome: "issued",
  scope: "context:write offline_access",
  accessExpiresAt: "2026-11-29T13:00:00+00:00",
  refreshExpiresAt: "2027-01-28T12:00:00+00:00",
};
const client = {
  clientId: cimdClientId,
  kind: "cimd",
  clientName: "Claude Code",
  redirectUris: ["http://localhost/callback"],
};

describe("MCP OAuth database boundary", () => {
  it("registers a client and sends the redirect list as one JSON document", async () => {
    const execute = rows({
      outcome: "registered",
      ...client,
      issuedAt: "2026-11-29T12:00:00+00:00",
    });
    await expect(
      createMcpOAuthRepository(execute, error).registerMcpOAuthClient({
        kind: "cimd",
        clientId: cimdClientId,
        clientName: "Claude Code",
        redirectUris: ["http://localhost/callback"],
        metadataChecksum: hash,
      }),
    ).resolves.toStrictEqual({
      outcome: "registered",
      ...client,
      issuedAt: "2026-11-29T12:00:00+00:00",
    });
    expect(callValues(execute)).toStrictEqual([
      "cimd",
      cimdClientId,
      "Claude Code",
      '["http://localhost/callback"]',
      hash,
    ]);
    await createMcpOAuthRepository(execute, error).registerMcpOAuthClient({
      kind: "dynamic",
      clientId: null,
      clientName: null,
      redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
      metadataChecksum: hash,
    });
    expect(callValues(execute, 1).slice(0, 3)).toStrictEqual([
      "dynamic",
      null,
      null,
    ]);
  });

  it("reads a refused registration and a loaded or missing client", async () => {
    await expect(
      createMcpOAuthRepository(
        rows({ outcome: "invalid_request" }),
        error,
      ).registerMcpOAuthClient({
        kind: "dynamic",
        clientId: null,
        clientName: null,
        redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
        metadataChecksum: hash,
      }),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    await expect(
      createMcpOAuthRepository(
        rows({
          outcome: "loaded",
          ...client,
          metadataFetchedAt: "2026-11-29T12:00:00+00:00",
        }),
        error,
      ).loadMcpOAuthClient(cimdClientId),
    ).resolves.toStrictEqual({
      outcome: "loaded",
      ...client,
      metadataFetchedAt: "2026-11-29T12:00:00+00:00",
    });
    await expect(
      createMcpOAuthRepository(
        rows({
          outcome: "loaded",
          ...client,
          kind: "dynamic",
          metadataFetchedAt: null,
        }),
        error,
      ).loadMcpOAuthClient(id),
    ).resolves.toMatchObject({ kind: "dynamic", metadataFetchedAt: null });
    await expect(
      createMcpOAuthRepository(
        rows({ outcome: "not_found" }),
        error,
      ).loadMcpOAuthClient(id),
    ).resolves.toStrictEqual({ outcome: "not_found" });
  });

  it("begins an authorization with the scopes as an array and only the handle hash", async () => {
    const execute = rows({
      outcome: "accepted",
      expiresAt: "2026-11-29T12:10:00+00:00",
    });
    await expect(
      createMcpOAuthRepository(execute, error).beginMcpAuthorization({
        clientId: id,
        redirectUri: "http://localhost:53682/callback",
        codeChallenge: challenge,
        resource,
        scopes: ["context:write", "offline_access"],
        state: "state",
        handleHash: hash,
      }),
    ).resolves.toStrictEqual({
      outcome: "accepted",
      expiresAt: "2026-11-29T12:10:00+00:00",
    });
    expect(callValues(execute)).toStrictEqual([
      id,
      "http://localhost:53682/callback",
      challenge,
      resource,
      ["context:write", "offline_access"],
      "state",
      hash,
    ]);
    for (const outcome of ["unknown_client", "invalid_request"]) {
      await expect(
        createMcpOAuthRepository(
          rows({ outcome }),
          error,
        ).beginMcpAuthorization({
          clientId: id,
          redirectUri: "http://localhost:53682/callback",
          codeChallenge: challenge,
          resource,
          scopes: ["context:write"],
          state: "state",
          handleHash: hash,
        }),
      ).resolves.toStrictEqual({ outcome });
    }
  });

  const exchangeCommand = {
    codeHash: hash,
    clientId: id,
    redirectUri: "https://claude.ai/api/mcp/auth_callback",
    codeChallenge: challenge,
    resource,
    accessHash: otherHash,
    refreshHash: "c".repeat(64),
    correlationId: otherId,
  };

  it("reads an exchange result and every refusal", async () => {
    const execute = rows(issued);
    await expect(
      createMcpOAuthRepository(execute, error).exchangeMcpAuthorizationCode(
        exchangeCommand,
      ),
    ).resolves.toStrictEqual(issued);
    expect(callValues(execute)).toStrictEqual([
      hash,
      id,
      "https://claude.ai/api/mcp/auth_callback",
      challenge,
      resource,
      otherHash,
      "c".repeat(64),
      otherId,
    ]);
    for (const outcome of [
      "invalid_request",
      "invalid_client",
      "invalid_grant",
    ]) {
      await expect(
        createMcpOAuthRepository(
          rows({ outcome }),
          error,
        ).exchangeMcpAuthorizationCode(exchangeCommand),
      ).resolves.toStrictEqual({ outcome });
    }
  });

  it("reads a refresh result, sends nulls for the optional arguments and maps invalid_scope", async () => {
    const execute = rows(issued);
    const command = {
      refreshHash: hash,
      clientId: id,
      resource: null,
      scopes: null,
      accessHash: otherHash,
      newRefreshHash: "c".repeat(64),
      correlationId: otherId,
    };
    await expect(
      createMcpOAuthRepository(execute, error).refreshMcpToken(command),
    ).resolves.toStrictEqual(issued);
    expect(callValues(execute)).toStrictEqual([
      hash,
      id,
      null,
      null,
      otherHash,
      "c".repeat(64),
      otherId,
    ]);
    await createMcpOAuthRepository(execute, error).refreshMcpToken({
      ...command,
      resource,
      scopes: ["context:write"],
    });
    expect(callValues(execute, 1).slice(2, 4)).toStrictEqual([
      resource,
      ["context:write"],
    ]);
    for (const outcome of [
      "invalid_request",
      "invalid_client",
      "invalid_grant",
      "invalid_scope",
    ]) {
      await expect(
        createMcpOAuthRepository(rows({ outcome }), error).refreshMcpToken(
          command,
        ),
      ).resolves.toStrictEqual({ outcome });
    }
  });

  it("reads revocation and authentication results", async () => {
    for (const outcome of ["revoked", "ignored", "invalid_request"]) {
      await expect(
        createMcpOAuthRepository(rows({ outcome }), error).revokeMcpGrant({
          tokenHash: hash,
          clientId: null,
          correlationId: otherId,
        }),
      ).resolves.toStrictEqual({ outcome });
    }
    const authenticated = {
      outcome: "authenticated",
      grantId: id,
      connectionId: otherId,
      companyId: "10000000-0000-4000-8000-000000000003",
      scopes: ["context:write"],
      accessExpiresAt: "2026-11-29T13:00:00+00:00",
    };
    await expect(
      createMcpOAuthRepository(rows(authenticated), error).authenticateMcpToken(
        {
          accessHash: hash,
          resource,
        },
      ),
    ).resolves.toStrictEqual(authenticated);
    await expect(
      createMcpOAuthRepository(
        rows({ outcome: "unauthenticated" }),
        error,
      ).authenticateMcpToken({
        accessHash: hash,
        resource,
      }),
    ).resolves.toStrictEqual({ outcome: "unauthenticated" });
  });

  it.each([
    ["an unknown outcome", { outcome: "pending" }],
    ["an issued result with an extra key", { ...issued, grantId: id }],
    ["an issued result missing a key", { ...issued, scope: undefined }],
    ["an issued result with an empty scope", { ...issued, scope: "" }],
    [
      "a refusal that carries detail",
      { outcome: "invalid_grant", reason: "reuse" },
    ],
    ["a non-object", "issued"],
    ["null", null],
  ])("fails closed on %s from the exchange", async (_label, value) => {
    await expect(
      createMcpOAuthRepository(rows(value), error).exchangeMcpAuthorizationCode(
        exchangeCommand,
      ),
    ).rejects.toThrow("database_unavailable");
  });

  it.each([
    ["an unknown scope", { scopes: ["context:admin"] }],
    ["an extra key", { extra: true }],
    ["a malformed grant id", { grantId: "nope" }],
    ["a missing expiry", { accessExpiresAt: undefined }],
  ])(
    "fails closed on an authenticated result with %s",
    async (_label, change) => {
      await expect(
        createMcpOAuthRepository(
          rows({
            outcome: "authenticated",
            grantId: id,
            connectionId: otherId,
            companyId: otherId,
            scopes: ["context:write"],
            accessExpiresAt: "2026-11-29T13:00:00+00:00",
            ...change,
          }),
          error,
        ).authenticateMcpToken({ accessHash: hash, resource }),
      ).rejects.toThrow("database_unavailable");
    },
  );

  it("fails closed on malformed rows from the database", async () => {
    const repository = (
      execute: Parameters<typeof createMcpOAuthRepository>[0],
    ) => createMcpOAuthRepository(execute, error);
    for (const execute of [
      vi.fn().mockResolvedValue([]),
      vi.fn().mockResolvedValue([{ value: {} }, { value: {} }]),
      vi.fn().mockResolvedValue([{ other: 1 }]),
    ]) {
      await expect(repository(execute).loadMcpOAuthClient(id)).rejects.toThrow(
        "database_unavailable",
      );
    }
  });

  it("refuses malformed hashes, identifiers and text before touching the database", async () => {
    const execute = vi.fn();
    const repository = createMcpOAuthRepository(execute, error);
    await expect(
      repository.exchangeMcpAuthorizationCode({
        ...exchangeCommand,
        codeHash: "nope",
      }),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.exchangeMcpAuthorizationCode({
        ...exchangeCommand,
        correlationId: "nope",
      }),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.exchangeMcpAuthorizationCode({
        ...exchangeCommand,
        clientId: "",
      }),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.loadMcpOAuthClient("x".repeat(2049)),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.authenticateMcpToken({ accessHash: "A".repeat(64), resource }),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.revokeMcpGrant({
        tokenHash: "short",
        clientId: null,
        correlationId: otherId,
      }),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.registerMcpOAuthClient({
        kind: "dynamic",
        clientId: null,
        clientName: null,
        redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
        metadataChecksum: "nope",
      }),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("hides a driver failure behind the supplied error", async () => {
    await expect(
      createMcpOAuthRepository(
        vi.fn().mockRejectedValue(new Error("connection string leaked")),
        error,
      ).authenticateMcpToken({ accessHash: hash, resource }),
    ).rejects.toThrow("database_unavailable");
  });
});
