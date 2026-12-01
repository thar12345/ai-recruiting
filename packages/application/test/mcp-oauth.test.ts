import { createHash } from "node:crypto";

import { describe, expect, it, vi, type Mock } from "vitest";

import {
  authenticateMcpToken,
  beginMcpAuthorization,
  classifyMcpClientId,
  exchangeMcpToken,
  registerMcpClient,
  revokeMcpToken,
  type McpClientMetadataFetcher,
  type McpOAuthContext,
  type McpOAuthCrypto,
  type McpOAuthStoreScope,
  type McpOAuthStore,
} from "../src/mcp-oauth.ts";

const publicOrigin = "https://mcp.example.test";
const resource = "https://mcp.example.test/mcp";
const claudeCallback = "https://claude.ai/api/mcp/auth_callback";
const context: McpOAuthContext = {
  publicOrigin,
  appOrigin: "https://app.example.test",
  redirectAllowlist: [
    claudeCallback,
    "http://localhost/callback",
    "http://127.0.0.1/callback",
  ],
};
const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const correlationId = "00000000-0000-4000-8000-000000000001";
const dynamicClientId = "1b671a64-40d5-491e-99b0-da01ff1f3341";
const cimdClientId = "https://claude.ai/oauth/claude-code-client-metadata";
const now = new Date("2026-11-29T12:00:00.000Z");

function without(
  parameters: Readonly<Record<string, string>>,
  name: string,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(parameters).filter(([key]) => key !== name),
  );
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function fakeCrypto(): McpOAuthCrypto & { issued: string[] } {
  const issued: string[] = [];
  return {
    issued,
    newToken: () => {
      const token = `t${String(issued.length).padStart(42, "0")}`;
      issued.push(token);
      return token;
    },
    sha256Hex,
    s256: (value) => createHash("sha256").update(value).digest("base64url"),
  };
}

type FakeStore = { [K in keyof McpOAuthStore]: Mock<McpOAuthStore[K]> };

function fakeStore(): FakeStore {
  const dynamic = new Map<string, string>();
  return {
    registerMcpOAuthClient: vi
      .fn<McpOAuthStore["registerMcpOAuthClient"]>()
      .mockImplementation(async (command) => {
        const clientId =
          command.kind === "cimd"
            ? command.clientId!
            : (dynamic.get(command.metadataChecksum) ??
              `${dynamicClientId.slice(0, -4)}${String(dynamic.size).padStart(4, "0")}`);
        if (command.kind === "dynamic")
          dynamic.set(command.metadataChecksum, clientId);
        return {
          outcome: "registered",
          clientId,
          kind: command.kind,
          clientName: command.clientName,
          redirectUris: command.redirectUris,
          issuedAt: "2026-11-29T12:00:00.000Z",
        };
      }),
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

function setup() {
  const store = fakeStore();
  const crypto = fakeCrypto();
  const fetcher: { fetch: Mock<McpClientMetadataFetcher["fetch"]> } = {
    fetch: vi.fn<McpClientMetadataFetcher["fetch"]>().mockResolvedValue({
      ok: true,
      document: {
        client_id: cimdClientId,
        client_name: "Claude Code",
        redirect_uris: [
          "http://localhost/callback",
          "http://127.0.0.1/callback",
        ],
        token_endpoint_auth_method: "none",
      },
    }),
  };
  // Counts the stores open at each moment, so a test can prove none is open
  // while the command waits on a client's metadata host.
  const scope = { open: 0, opened: 0, openDuringFetch: [] as number[] };
  const withStore: McpOAuthStoreScope = async (operation) => {
    scope.open += 1;
    scope.opened += 1;
    try {
      return await operation(store);
    } finally {
      scope.open -= 1;
    }
  };
  const trackedFetcher: McpClientMetadataFetcher = {
    fetch: (url) => {
      scope.openDuringFetch.push(scope.open);
      return fetcher.fetch(url);
    },
  };
  return {
    store,
    crypto,
    fetcher,
    scope,
    dependencies: {
      store,
      withStore,
      crypto,
      fetcher: trackedFetcher,
      now: () => now,
    },
  };
}

describe("PKCE", () => {
  it("derives the RFC 7636 appendix B challenge from its verifier", () => {
    expect(fakeCrypto().s256(verifier)).toBe(challenge);
  });
});

describe("registerMcpClient", () => {
  const body = { redirect_uris: [claudeCallback], client_name: "Claude" };

  it("stores a canonical, allow-listed client and returns the public client", async () => {
    const { dependencies, store } = setup();
    const result = await registerMcpClient(dependencies, context, {
      ...body,
      redirect_uris: [
        claudeCallback,
        "http://localhost:5555/callback",
        claudeCallback,
      ],
      client_secret: "ignored",
    });
    expect(result).toMatchObject({
      outcome: "registered",
      response: {
        client_name: "Claude",
        redirect_uris: ["http://localhost:5555/callback", claudeCallback],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        client_id_issued_at: 1_795_953_600,
      },
    });
    expect(store.registerMcpOAuthClient).toHaveBeenCalledWith({
      kind: "dynamic",
      clientId: null,
      clientName: "Claude",
      redirectUris: ["http://localhost:5555/callback", claudeCallback],
      metadataChecksum: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    expect(
      JSON.stringify(store.registerMcpOAuthClient.mock.calls),
    ).not.toContain("ignored");
  });

  it("returns the same client for an identical repeat in any order", async () => {
    const { dependencies } = setup();
    const first = await registerMcpClient(dependencies, context, {
      redirect_uris: [claudeCallback, "http://localhost/callback"],
    });
    const second = await registerMcpClient(dependencies, context, {
      redirect_uris: ["http://localhost/callback", claudeCallback],
    });
    const other = await registerMcpClient(dependencies, context, {
      redirect_uris: [claudeCallback],
    });
    expect(
      first.outcome === "registered" && second.outcome === "registered",
    ).toBe(true);
    if (
      first.outcome === "registered" &&
      second.outcome === "registered" &&
      other.outcome === "registered"
    ) {
      expect(second.response.client_id).toBe(first.response.client_id);
      expect(other.response.client_id).not.toBe(first.response.client_id);
    }
  });

  it.each([
    [
      "a redirect URI off the allow-list",
      { redirect_uris: ["https://evil.example/cb"] },
    ],
    [
      "one bad URI among good ones",
      { redirect_uris: [claudeCallback, "https://evil.example/cb"] },
    ],
    [
      "plain http off loopback",
      { redirect_uris: ["http://claude.ai/api/mcp/auth_callback"] },
    ],
    [
      "a loopback path off the allow-list",
      { redirect_uris: ["http://localhost:5555/other"] },
    ],
    [
      "a different loopback host",
      { redirect_uris: ["http://[::1]:5555/callback"] },
    ],
    [
      "a redirect URI with a fragment",
      { redirect_uris: [`${claudeCallback}#x`] },
    ],
  ])("refuses %s and stores nothing", async (_label, request) => {
    const { dependencies, store } = setup();
    await expect(
      registerMcpClient(dependencies, context, request),
    ).resolves.toStrictEqual({
      outcome: "invalid_redirect_uri",
    });
    expect(store.registerMcpOAuthClient).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a confidential auth method",
      { ...body, token_endpoint_auth_method: "client_secret_basic" },
    ],
    [
      "a forbidden grant type",
      { ...body, grant_types: ["authorization_code", "password"] },
    ],
    ["the implicit response type", { ...body, response_types: ["token"] }],
    ["no redirect URIs", { client_name: "x" }],
    ["a non-object body", "redirect_uris"],
    ["a null body", null],
  ])("refuses %s and stores nothing", async (_label, request) => {
    const { dependencies, store } = setup();
    await expect(
      registerMcpClient(dependencies, context, request),
    ).resolves.toStrictEqual({
      outcome: "invalid_client_metadata",
    });
    expect(store.registerMcpOAuthClient).not.toHaveBeenCalled();
  });

  it("fails closed when the store refuses or fails", async () => {
    const { dependencies, store } = setup();
    store.registerMcpOAuthClient.mockResolvedValueOnce({
      outcome: "invalid_request",
    });
    await expect(
      registerMcpClient(dependencies, context, body),
    ).resolves.toStrictEqual({
      outcome: "invalid_client_metadata",
    });
    store.registerMcpOAuthClient.mockRejectedValueOnce(new Error("down"));
    await expect(
      registerMcpClient(dependencies, context, body),
    ).resolves.toStrictEqual({
      outcome: "unavailable",
    });
  });
});

describe("beginMcpAuthorization", () => {
  const registered = {
    outcome: "loaded" as const,
    clientId: dynamicClientId,
    kind: "dynamic" as const,
    clientName: "Claude",
    redirectUris: [claudeCallback],
    metadataFetchedAt: null,
  };

  function query(
    overrides: Record<string, string | null> = {},
  ): URLSearchParams {
    const values: Record<string, string | null> = {
      client_id: dynamicClientId,
      redirect_uri: claudeCallback,
      response_type: "code",
      state: "state-123",
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource,
      scope: "context:write offline_access",
      ...overrides,
    };
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(values)) {
      if (value !== null) params.set(name, value);
    }
    return params;
  }

  it("stores only the handle hash and redirects to the consent page", async () => {
    const { dependencies, store, crypto } = setup();
    store.loadMcpOAuthClient.mockResolvedValue(registered);
    const result = await beginMcpAuthorization(dependencies, context, query());
    expect(result).toStrictEqual({
      outcome: "redirect",
      location: `https://app.example.test/connect/mcp/authorize/${crypto.issued[0]}`,
      clientKind: "dynamic",
    });
    expect(crypto.issued[0]).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(store.beginMcpAuthorization).toHaveBeenCalledWith({
      clientId: dynamicClientId,
      redirectUri: claudeCallback,
      codeChallenge: challenge,
      resource,
      scopes: ["context:write", "offline_access"],
      state: "state-123",
      handleHash: sha256Hex(crypto.issued[0]!),
    });
    expect(
      JSON.stringify(store.beginMcpAuthorization.mock.calls),
    ).not.toContain(crypto.issued[0]);
  });

  it("treats an absent scope as context:write", async () => {
    const { dependencies, store } = setup();
    store.loadMcpOAuthClient.mockResolvedValue(registered);
    await beginMcpAuthorization(dependencies, context, query({ scope: null }));
    expect(store.beginMcpAuthorization.mock.calls[0]?.[0].scopes).toStrictEqual(
      ["context:write"],
    );
  });

  it.each([
    ["no client_id", { client_id: null }],
    ["a malformed client_id", { client_id: "not a client" }],
    [
      "an http metadata document client",
      { client_id: "http://claude.ai/oauth/meta" },
    ],
    [
      "an unknown client",
      { client_id: "9b671a64-40d5-491e-99b0-da01ff1f3341" },
    ],
  ])(
    "shows an error page, never a redirect, for %s",
    async (_label, overrides) => {
      const { dependencies, store } = setup();
      store.loadMcpOAuthClient.mockResolvedValue({ outcome: "not_found" });
      const result = await beginMcpAuthorization(
        dependencies,
        context,
        query(overrides),
      );
      expect(result).toMatchObject({
        outcome: "error_page",
        reason: "invalid_client",
      });
      expect(store.beginMcpAuthorization).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["no redirect_uri", { redirect_uri: null }],
    [
      "a redirect URI off the allow-list",
      { redirect_uri: "https://evil.example/cb" },
    ],
    [
      "a redirect URI the client did not register",
      { redirect_uri: "http://localhost:5555/callback" },
    ],
    [
      "an http redirect URI",
      { redirect_uri: "http://claude.ai/api/mcp/auth_callback" },
    ],
  ])(
    "shows an error page, never a redirect, for %s",
    async (_label, overrides) => {
      const { dependencies, store } = setup();
      store.loadMcpOAuthClient.mockResolvedValue(registered);
      const result = await beginMcpAuthorization(
        dependencies,
        context,
        query(overrides),
      );
      expect(result).toMatchObject({
        outcome: "error_page",
        reason: "invalid_redirect_uri",
      });
      expect(store.beginMcpAuthorization).not.toHaveBeenCalled();
    },
  );

  it("refuses a duplicated client_id or redirect_uri on the page", async () => {
    const { dependencies, store } = setup();
    store.loadMcpOAuthClient.mockResolvedValue(registered);
    for (const name of ["client_id", "redirect_uri"]) {
      const params = query();
      params.append(name, params.get(name)!);
      await expect(
        beginMcpAuthorization(dependencies, context, params),
      ).resolves.toMatchObject({
        outcome: "error_page",
      });
    }
  });

  it.each([
    [
      "a wrong resource",
      { resource: "https://mcp.example.test/other" },
      "invalid_target",
    ],
    [
      "a resource with a trailing slash",
      { resource: `${resource}/` },
      "invalid_target",
    ],
    ["an unknown scope", { scope: "context:write admin" }, "invalid_scope"],
    ["no context:write scope", { scope: "offline_access" }, "invalid_scope"],
    [
      "the plain challenge method",
      { code_challenge_method: "plain" },
      "invalid_request",
    ],
    ["no challenge method", { code_challenge_method: null }, "invalid_request"],
    ["no challenge", { code_challenge: null }, "invalid_request"],
    ["a malformed challenge", { code_challenge: "short" }, "invalid_request"],
    ["no resource", { resource: null }, "invalid_request"],
    ["no response_type", { response_type: null }, "invalid_request"],
    [
      "the token response type",
      { response_type: "token" },
      "unsupported_response_type",
    ],
  ])(
    "redirects with %s as the standard error and the state",
    async (_label, overrides, error) => {
      const { dependencies, store } = setup();
      store.loadMcpOAuthClient.mockResolvedValue(registered);
      const result = await beginMcpAuthorization(
        dependencies,
        context,
        query(overrides),
      );
      expect(result).toStrictEqual({
        outcome: "redirect_error",
        redirectUri: claudeCallback,
        error,
        state: "state-123",
        issuer: publicOrigin,
        clientKind: "dynamic",
      });
      expect(store.beginMcpAuthorization).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["no state", { state: null }],
    ["an empty state", { state: "" }],
    ["an over-long state", { state: "s".repeat(1025) }],
  ])(
    "redirects invalid_request without a state for %s",
    async (_label, overrides) => {
      const { dependencies, store } = setup();
      store.loadMcpOAuthClient.mockResolvedValue(registered);
      const result = await beginMcpAuthorization(
        dependencies,
        context,
        query(overrides),
      );
      expect(result).toMatchObject({
        outcome: "redirect_error",
        error: "invalid_request",
        state: null,
      });
      expect(store.beginMcpAuthorization).not.toHaveBeenCalled();
    },
  );

  it("refuses any other duplicated parameter after the redirect is trusted", async () => {
    const { dependencies, store } = setup();
    store.loadMcpOAuthClient.mockResolvedValue(registered);
    const params = query();
    params.append("state", "other");
    await expect(
      beginMcpAuthorization(dependencies, context, params),
    ).resolves.toMatchObject({
      outcome: "redirect_error",
      error: "invalid_request",
      state: "state-123",
    });
  });

  it("fails closed when the store is unavailable", async () => {
    const { dependencies, store } = setup();
    store.loadMcpOAuthClient.mockRejectedValueOnce(new Error("down"));
    await expect(
      beginMcpAuthorization(dependencies, context, query()),
    ).resolves.toMatchObject({
      outcome: "error_page",
      reason: "temporarily_unavailable",
    });
    store.loadMcpOAuthClient.mockResolvedValue(registered);
    store.beginMcpAuthorization.mockRejectedValueOnce(new Error("down"));
    await expect(
      beginMcpAuthorization(dependencies, context, query()),
    ).resolves.toMatchObject({
      outcome: "redirect_error",
      error: "temporarily_unavailable",
      state: "state-123",
    });
    store.beginMcpAuthorization.mockResolvedValueOnce({
      outcome: "invalid_request",
    });
    await expect(
      beginMcpAuthorization(dependencies, context, query()),
    ).resolves.toMatchObject({
      outcome: "redirect_error",
      error: "server_error",
    });
    store.beginMcpAuthorization.mockResolvedValueOnce({
      outcome: "unknown_client",
    });
    await expect(
      beginMcpAuthorization(dependencies, context, query()),
    ).resolves.toMatchObject({
      outcome: "error_page",
      reason: "invalid_client",
    });
  });

  describe("metadata document clients", () => {
    const cimdQuery = (overrides: Record<string, string | null> = {}) =>
      query({
        client_id: cimdClientId,
        redirect_uri: "http://localhost:53682/callback",
        ...overrides,
      });
    const storedCimd = (fetchedAt: string) => ({
      outcome: "loaded" as const,
      clientId: cimdClientId,
      kind: "cimd" as const,
      clientName: "Claude Code",
      redirectUris: ["http://127.0.0.1/callback", "http://localhost/callback"],
      metadataFetchedAt: fetchedAt,
    });

    it("fetches a missing document, registers it and accepts loopback on any port", async () => {
      const { dependencies, store, fetcher } = setup();
      const result = await beginMcpAuthorization(
        dependencies,
        context,
        cimdQuery(),
      );
      expect(fetcher.fetch).toHaveBeenCalledExactlyOnceWith(cimdClientId);
      expect(store.registerMcpOAuthClient).toHaveBeenCalledWith({
        kind: "cimd",
        clientId: cimdClientId,
        clientName: "Claude Code",
        redirectUris: [
          "http://127.0.0.1/callback",
          "http://localhost/callback",
        ],
        metadataChecksum: expect.stringMatching(/^[a-f0-9]{64}$/u),
      });
      expect(result).toMatchObject({ outcome: "redirect", clientKind: "cimd" });
    });

    it("holds no store open while it waits on the metadata host", async () => {
      const { dependencies, scope, store } = setup();
      await beginMcpAuthorization(dependencies, context, cimdQuery());
      expect(scope.openDuringFetch).toStrictEqual([0]);
      // Load, register and begin each open and close their own store.
      expect(scope.opened).toBe(3);
      expect(scope.open).toBe(0);
      expect(store.registerMcpOAuthClient).toHaveBeenCalledTimes(1);
    });

    it("closes the store before a failed fetch ends the request", async () => {
      const { dependencies, scope, fetcher } = setup();
      fetcher.fetch.mockResolvedValueOnce({ ok: false, reason: "timeout" });
      await beginMcpAuthorization(dependencies, context, cimdQuery());
      expect(scope.openDuringFetch).toStrictEqual([0]);
      expect(scope.open).toBe(0);
    });

    it("does not fetch while the stored document is under a day old", async () => {
      const { dependencies, store, fetcher } = setup();
      store.loadMcpOAuthClient.mockResolvedValue(
        storedCimd("2026-11-28T12:00:01.000Z"),
      );
      const result = await beginMcpAuthorization(
        dependencies,
        context,
        cimdQuery(),
      );
      expect(fetcher.fetch).not.toHaveBeenCalled();
      expect(store.registerMcpOAuthClient).not.toHaveBeenCalled();
      expect(result).toMatchObject({ outcome: "redirect" });
    });

    it("fetches again at a day old and never falls back to the stale copy", async () => {
      const { dependencies, store, fetcher } = setup();
      store.loadMcpOAuthClient.mockResolvedValue(
        storedCimd("2026-11-28T12:00:00.000Z"),
      );
      await beginMcpAuthorization(dependencies, context, cimdQuery());
      expect(fetcher.fetch).toHaveBeenCalledTimes(1);
      fetcher.fetch.mockResolvedValueOnce({ ok: false, reason: "timeout" });
      await expect(
        beginMcpAuthorization(dependencies, context, cimdQuery()),
      ).resolves.toMatchObject({
        outcome: "error_page",
        reason: "client_metadata_unavailable",
        clientKind: "cimd",
      });
      expect(store.beginMcpAuthorization).toHaveBeenCalledTimes(1);
    });

    it("treats a stored time in the future as stale", async () => {
      const { dependencies, store, fetcher } = setup();
      store.loadMcpOAuthClient.mockResolvedValue(
        storedCimd("2026-11-30T12:00:00.000Z"),
      );
      await beginMcpAuthorization(dependencies, context, cimdQuery());
      expect(fetcher.fetch).toHaveBeenCalledTimes(1);
    });

    it.each([
      [
        "a different client_id echo",
        {
          client_id: "https://claude.ai/oauth/other",
          redirect_uris: ["http://localhost/callback"],
        },
        "invalid_client",
      ],
      [
        "no client_id echo",
        { redirect_uris: ["http://localhost/callback"] },
        "invalid_client",
      ],
      [
        "a redirect URI off the allow-list",
        { client_id: cimdClientId, redirect_uris: ["https://evil.example/cb"] },
        "invalid_redirect_uri",
      ],
      [
        "a confidential auth method",
        {
          client_id: cimdClientId,
          redirect_uris: ["http://localhost/callback"],
          token_endpoint_auth_method: "client_secret_post",
        },
        "invalid_client",
      ],
      ["a non-object document", "nope", "invalid_client"],
    ])(
      "shows an error page for a document with %s",
      async (_label, document, reason) => {
        const { dependencies, store, fetcher } = setup();
        fetcher.fetch.mockResolvedValueOnce({ ok: true, document });
        await expect(
          beginMcpAuthorization(dependencies, context, cimdQuery()),
        ).resolves.toMatchObject({
          outcome: "error_page",
          reason,
        });
        expect(store.registerMcpOAuthClient).not.toHaveBeenCalled();
        expect(store.beginMcpAuthorization).not.toHaveBeenCalled();
      },
    );

    it("shows an error page for every fetch failure", async () => {
      for (const reason of [
        "blocked_destination",
        "timeout",
        "http_status",
        "unsupported_type",
        "too_large",
        "invalid_json",
        "fetch_failed",
      ] as const) {
        const { dependencies, fetcher } = setup();
        fetcher.fetch.mockResolvedValueOnce({ ok: false, reason });
        await expect(
          beginMcpAuthorization(dependencies, context, cimdQuery()),
        ).resolves.toMatchObject({
          outcome: "error_page",
          reason: "client_metadata_unavailable",
        });
      }
    });

    it("refuses a redirect URI the document did not declare", async () => {
      const { dependencies } = setup();
      await expect(
        beginMcpAuthorization(
          dependencies,
          context,
          cimdQuery({ redirect_uri: claudeCallback }),
        ),
      ).resolves.toMatchObject({
        outcome: "error_page",
        reason: "invalid_redirect_uri",
      });
    });

    it("uses the stored redirect list even when the allow-list shrank since", async () => {
      const { dependencies, store } = setup();
      store.loadMcpOAuthClient.mockResolvedValue(
        storedCimd("2026-11-29T11:00:00.000Z"),
      );
      await expect(
        beginMcpAuthorization(
          dependencies,
          { ...context, redirectAllowlist: [claudeCallback] },
          cimdQuery(),
        ),
      ).resolves.toMatchObject({
        outcome: "error_page",
        reason: "invalid_redirect_uri",
      });
    });
  });
});

describe("exchangeMcpToken", () => {
  const code = "c".repeat(43);
  const authorizationCode = {
    grant_type: "authorization_code",
    client_id: dynamicClientId,
    code,
    redirect_uri: claudeCallback,
    code_verifier: verifier,
    resource,
  };

  it("exchanges a code and hands the store only hashes and the S256 challenge", async () => {
    const { dependencies, store, crypto } = setup();
    const result = await exchangeMcpToken(
      dependencies,
      authorizationCode,
      correlationId,
    );
    expect(result).toStrictEqual({
      outcome: "issued",
      clientKind: "dynamic",
      response: {
        access_token: crypto.issued[0],
        token_type: "Bearer",
        expires_in: 3600,
        refresh_token: crypto.issued[1],
        scope: "context:write offline_access",
      },
    });
    const command = store.exchangeMcpAuthorizationCode.mock.calls[0]![0];
    expect(command).toStrictEqual({
      codeHash: sha256Hex(code),
      clientId: dynamicClientId,
      redirectUri: claudeCallback,
      codeChallenge: challenge,
      resource,
      accessHash: sha256Hex(crypto.issued[0]!),
      refreshHash: sha256Hex(crypto.issued[1]!),
      correlationId,
    });
    const serialized = JSON.stringify(command);
    for (const secret of [
      code,
      verifier,
      crypto.issued[0]!,
      crypto.issued[1]!,
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it.each(["invalid_request", "invalid_client", "invalid_grant"] as const)(
    "maps the store outcome %s",
    async (outcome) => {
      const { dependencies, store } = setup();
      store.exchangeMcpAuthorizationCode.mockResolvedValueOnce({ outcome });
      await expect(
        exchangeMcpToken(dependencies, authorizationCode, correlationId),
      ).resolves.toStrictEqual({
        outcome: "error",
        error: outcome,
        clientKind: "dynamic",
      });
    },
  );

  it.each(["code", "redirect_uri", "code_verifier", "resource"])(
    "requires %s",
    async (name) => {
      const { dependencies, store } = setup();
      const rest = without(authorizationCode, name);
      await expect(
        exchangeMcpToken(dependencies, rest, correlationId),
      ).resolves.toMatchObject({
        outcome: "error",
        error: "invalid_request",
      });
      expect(store.exchangeMcpAuthorizationCode).not.toHaveBeenCalled();
    },
  );

  it("answers invalid_grant for a malformed code or verifier without touching the store", async () => {
    const { dependencies, store } = setup();
    for (const override of [
      { code: "short" },
      { code_verifier: "short" },
      { code_verifier: `${verifier}+` },
    ]) {
      await expect(
        exchangeMcpToken(
          dependencies,
          { ...authorizationCode, ...override },
          correlationId,
        ),
      ).resolves.toMatchObject({ outcome: "error", error: "invalid_grant" });
    }
    expect(store.exchangeMcpAuthorizationCode).not.toHaveBeenCalled();
  });

  it.each(["redirect_uri", "resource"])(
    "refuses an empty %s as invalid_request before the store",
    async (name) => {
      const { dependencies, store } = setup();
      await expect(
        exchangeMcpToken(
          dependencies,
          { ...authorizationCode, [name]: "" },
          correlationId,
        ),
      ).resolves.toStrictEqual({
        outcome: "error",
        error: "invalid_request",
        clientKind: "dynamic",
      });
      expect(store.exchangeMcpAuthorizationCode).not.toHaveBeenCalled();
    },
  );

  it.each(["redirect_uri", "resource"])(
    "answers an over-long %s as invalid_grant before the store, and accepts one at the limit",
    async (name) => {
      const { dependencies, store } = setup();
      await expect(
        exchangeMcpToken(
          dependencies,
          {
            ...authorizationCode,
            [name]: `https://x.test/${"a".repeat(2048)}`,
          },
          correlationId,
        ),
      ).resolves.toMatchObject({ outcome: "error", error: "invalid_grant" });
      expect(store.exchangeMcpAuthorizationCode).not.toHaveBeenCalled();
      await exchangeMcpToken(
        dependencies,
        { ...authorizationCode, [name]: "h".repeat(2048) },
        correlationId,
      );
      expect(store.exchangeMcpAuthorizationCode).toHaveBeenCalledTimes(1);
    },
  );

  it("refuses a missing or unknown grant type and a malformed client", async () => {
    const { dependencies, store } = setup();
    await expect(
      exchangeMcpToken(
        dependencies,
        { ...authorizationCode, grant_type: "password" },
        correlationId,
      ),
    ).resolves.toMatchObject({ error: "unsupported_grant_type" });
    await expect(
      exchangeMcpToken(
        dependencies,
        { ...authorizationCode, grant_type: "client_credentials" },
        correlationId,
      ),
    ).resolves.toMatchObject({ error: "unsupported_grant_type" });
    const noGrant = without(authorizationCode, "grant_type");
    await expect(
      exchangeMcpToken(dependencies, noGrant, correlationId),
    ).resolves.toMatchObject({
      error: "invalid_request",
      clientKind: null,
    });
    await expect(
      exchangeMcpToken(
        dependencies,
        { ...authorizationCode, client_id: "nope" },
        correlationId,
      ),
    ).resolves.toMatchObject({ error: "invalid_request", clientKind: null });
    expect(store.exchangeMcpAuthorizationCode).not.toHaveBeenCalled();
  });

  it("fails closed when the store fails", async () => {
    const { dependencies, store } = setup();
    store.exchangeMcpAuthorizationCode.mockRejectedValueOnce(new Error("down"));
    await expect(
      exchangeMcpToken(dependencies, authorizationCode, correlationId),
    ).resolves.toMatchObject({
      outcome: "error",
      error: "server_error",
    });
  });

  describe("refresh", () => {
    const refresh = "r".repeat(43);
    const refreshRequest = {
      grant_type: "refresh_token",
      client_id: cimdClientId,
      refresh_token: refresh,
    };

    it("rotates the refresh token and sends only hashes", async () => {
      const { dependencies, store, crypto } = setup();
      const result = await exchangeMcpToken(
        dependencies,
        refreshRequest,
        correlationId,
      );
      expect(result).toMatchObject({
        outcome: "issued",
        clientKind: "cimd",
        response: {
          access_token: crypto.issued[0],
          refresh_token: crypto.issued[1],
          expires_in: 3600,
        },
      });
      expect(
        result.outcome === "issued" && result.response.refresh_token,
      ).not.toBe(refresh);
      const command = store.refreshMcpToken.mock.calls[0]![0];
      expect(command).toStrictEqual({
        refreshHash: sha256Hex(refresh),
        clientId: cimdClientId,
        resource: null,
        scopes: null,
        accessHash: sha256Hex(crypto.issued[0]!),
        newRefreshHash: sha256Hex(crypto.issued[1]!),
        correlationId,
      });
      expect(JSON.stringify(command)).not.toContain(refresh);
    });

    it("refuses an empty refresh resource as invalid_request and an over-long one as invalid_grant", async () => {
      const { dependencies, store } = setup();
      await expect(
        exchangeMcpToken(
          dependencies,
          { ...refreshRequest, resource: "" },
          correlationId,
        ),
      ).resolves.toMatchObject({ outcome: "error", error: "invalid_request" });
      await expect(
        exchangeMcpToken(
          dependencies,
          { ...refreshRequest, resource: "r".repeat(2049) },
          correlationId,
        ),
      ).resolves.toMatchObject({ outcome: "error", error: "invalid_grant" });
      expect(store.refreshMcpToken).not.toHaveBeenCalled();
      await exchangeMcpToken(
        dependencies,
        { ...refreshRequest, resource: "r".repeat(2048) },
        correlationId,
      );
      expect(store.refreshMcpToken).toHaveBeenCalledTimes(1);
    });

    it("passes an optional resource and a requested scope through", async () => {
      const { dependencies, store } = setup();
      await exchangeMcpToken(
        dependencies,
        { ...refreshRequest, resource, scope: "context:write context:write" },
        correlationId,
      );
      expect(store.refreshMcpToken.mock.calls[0]![0]).toMatchObject({
        resource,
        scopes: ["context:write"],
      });
    });

    it("refuses an unknown scope before the store and maps a wider one from the store", async () => {
      const { dependencies, store } = setup();
      await expect(
        exchangeMcpToken(
          dependencies,
          { ...refreshRequest, scope: "context:write admin" },
          correlationId,
        ),
      ).resolves.toMatchObject({ error: "invalid_scope" });
      await expect(
        exchangeMcpToken(
          dependencies,
          { ...refreshRequest, scope: "" },
          correlationId,
        ),
      ).resolves.toMatchObject({ error: "invalid_scope" });
      expect(store.refreshMcpToken).not.toHaveBeenCalled();
      store.refreshMcpToken.mockResolvedValueOnce({ outcome: "invalid_scope" });
      await expect(
        exchangeMcpToken(
          dependencies,
          { ...refreshRequest, scope: "context:write offline_access" },
          correlationId,
        ),
      ).resolves.toMatchObject({ error: "invalid_scope" });
    });

    it("maps a reused or dead refresh token to invalid_grant", async () => {
      const { dependencies, store } = setup();
      store.refreshMcpToken.mockResolvedValueOnce({ outcome: "invalid_grant" });
      await expect(
        exchangeMcpToken(dependencies, refreshRequest, correlationId),
      ).resolves.toStrictEqual({
        outcome: "error",
        error: "invalid_grant",
        clientKind: "cimd",
      });
      await expect(
        exchangeMcpToken(
          dependencies,
          { ...refreshRequest, refresh_token: "short" },
          correlationId,
        ),
      ).resolves.toMatchObject({ error: "invalid_grant" });
      expect(store.refreshMcpToken).toHaveBeenCalledTimes(1);
    });

    it("requires the refresh token and maps the remaining outcomes", async () => {
      const { dependencies, store } = setup();
      const noToken = without(refreshRequest, "refresh_token");
      await expect(
        exchangeMcpToken(dependencies, noToken, correlationId),
      ).resolves.toMatchObject({
        error: "invalid_request",
      });
      store.refreshMcpToken.mockResolvedValueOnce({
        outcome: "invalid_client",
      });
      await expect(
        exchangeMcpToken(dependencies, refreshRequest, correlationId),
      ).resolves.toMatchObject({
        error: "invalid_client",
      });
      store.refreshMcpToken.mockRejectedValueOnce(new Error("down"));
      await expect(
        exchangeMcpToken(dependencies, refreshRequest, correlationId),
      ).resolves.toMatchObject({
        error: "server_error",
      });
    });
  });
});

describe("revokeMcpToken", () => {
  const token = "a".repeat(43);

  it("revokes by token hash, with the client when given", async () => {
    const { dependencies, store } = setup();
    await expect(
      revokeMcpToken(
        dependencies,
        { token, client_id: dynamicClientId, token_type_hint: "refresh_token" },
        correlationId,
      ),
    ).resolves.toStrictEqual({ outcome: "ok", clientKind: "dynamic" });
    expect(store.revokeMcpGrant).toHaveBeenCalledWith({
      tokenHash: sha256Hex(token),
      clientId: dynamicClientId,
      correlationId,
    });
    await revokeMcpToken(dependencies, { token }, correlationId);
    expect(store.revokeMcpGrant.mock.calls[1]![0].clientId).toBeNull();
  });

  it("answers ok whether the token was revoked, ignored or malformed", async () => {
    const { dependencies, store } = setup();
    store.revokeMcpGrant.mockResolvedValueOnce({ outcome: "ignored" });
    await expect(
      revokeMcpToken(dependencies, { token }, correlationId),
    ).resolves.toMatchObject({ outcome: "ok" });
    await expect(
      revokeMcpToken(dependencies, { token: "short" }, correlationId),
    ).resolves.toMatchObject({ outcome: "ok" });
    expect(store.revokeMcpGrant).toHaveBeenCalledTimes(1);
  });

  it("requires a token and fails closed on a store failure", async () => {
    const { dependencies, store } = setup();
    await expect(
      revokeMcpToken(dependencies, {}, correlationId),
    ).resolves.toMatchObject({ outcome: "invalid_request" });
    await expect(
      revokeMcpToken(dependencies, { token: "" }, correlationId),
    ).resolves.toMatchObject({ outcome: "invalid_request" });
    store.revokeMcpGrant.mockResolvedValueOnce({ outcome: "invalid_request" });
    await expect(
      revokeMcpToken(dependencies, { token }, correlationId),
    ).resolves.toMatchObject({ outcome: "invalid_request" });
    store.revokeMcpGrant.mockRejectedValueOnce(new Error("down"));
    await expect(
      revokeMcpToken(dependencies, { token }, correlationId),
    ).resolves.toMatchObject({ outcome: "server_error" });
  });
});

describe("authenticateMcpToken", () => {
  it("resolves the hash against the configured resource", async () => {
    const { dependencies, store } = setup();
    const token = "z".repeat(43);
    const grant = {
      outcome: "authenticated" as const,
      grantId: correlationId,
      connectionId: correlationId,
      companyId: correlationId,
      scopes: ["context:write" as const],
      accessExpiresAt: "2026-11-29T13:00:00.000Z",
    };
    store.authenticateMcpToken.mockResolvedValueOnce(grant);
    await expect(
      authenticateMcpToken(dependencies, context, token),
    ).resolves.toStrictEqual(grant);
    expect(store.authenticateMcpToken).toHaveBeenCalledWith({
      accessHash: sha256Hex(token),
      resource,
    });
  });

  it("never asks the store about a malformed token", async () => {
    const { dependencies, store } = setup();
    for (const token of ["short", undefined, 5, "z".repeat(44)]) {
      await expect(
        authenticateMcpToken(dependencies, context, token),
      ).resolves.toStrictEqual({
        outcome: "unauthenticated",
      });
    }
    expect(store.authenticateMcpToken).not.toHaveBeenCalled();
  });
});

describe("classifyMcpClientId", () => {
  it("tells a metadata document client from a registered one by shape", () => {
    expect(classifyMcpClientId(cimdClientId)).toBe("cimd");
    expect(classifyMcpClientId(dynamicClientId)).toBe("dynamic");
    expect(classifyMcpClientId("http://x.test/a")).toBe("dynamic");
  });
});
