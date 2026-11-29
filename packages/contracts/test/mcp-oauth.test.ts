import { describe, expect, it } from "vitest";

import {
  mcpAuthorizationResponseUrl,
  mcpAuthorizationServerMetadata,
  mcpClientMetadataDocumentSchema,
  mcpClientRegistrationRequestSchema,
  mcpClientRegistrationResponseSchema,
  mcpIssuer,
  mcpOAuthErrorCodes,
  mcpProtectedResourceMetadata,
  mcpResourceUrl,
  mcpTokenResponseSchema,
} from "../src/index.ts";

const origin = "https://mcp.example.test";

describe("MCP OAuth discovery documents", () => {
  it("builds the issuer and the resource from the one origin", () => {
    expect(mcpIssuer(origin)).toBe(origin);
    expect(mcpResourceUrl(origin)).toBe("https://mcp.example.test/mcp");
    expect(mcpResourceUrl("http://127.0.0.1:3001")).toBe(
      "http://127.0.0.1:3001/mcp",
    );
  });

  it.each([
    "https://mcp.example.test/",
    "https://mcp.example.test/mcp",
    "mcp.example.test",
    "https://mcp.example.test?x=1",
    "https://user@mcp.example.test",
    "",
  ])("refuses %j as an origin", (value) => {
    expect(() => mcpIssuer(value)).toThrow(TypeError);
    expect(() => mcpResourceUrl(value)).toThrow(TypeError);
  });

  it("publishes the exact protected resource metadata", () => {
    expect(mcpProtectedResourceMetadata(origin)).toStrictEqual({
      resource: "https://mcp.example.test/mcp",
      authorization_servers: ["https://mcp.example.test"],
      scopes_supported: ["context:write"],
      bearer_methods_supported: ["header"],
      resource_name: "Provena",
    });
  });

  it("publishes the exact authorization server metadata", () => {
    expect(mcpAuthorizationServerMetadata(origin)).toStrictEqual({
      issuer: "https://mcp.example.test",
      authorization_endpoint: "https://mcp.example.test/oauth/authorize",
      token_endpoint: "https://mcp.example.test/oauth/token",
      registration_endpoint: "https://mcp.example.test/oauth/register",
      revocation_endpoint: "https://mcp.example.test/oauth/revoke",
      scopes_supported: ["context:write", "offline_access"],
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
  });

  it("lists the closed error vocabulary", () => {
    expect(mcpOAuthErrorCodes).toContain("invalid_target");
    expect(mcpOAuthErrorCodes).toContain("invalid_redirect_uri");
    expect(new Set(mcpOAuthErrorCodes).size).toBe(mcpOAuthErrorCodes.length);
  });
});

describe("MCP OAuth client metadata", () => {
  const callback = "https://claude.ai/api/mcp/auth_callback";

  it("accepts a minimal public client and drops unknown keys", () => {
    const parsed = mcpClientRegistrationRequestSchema.parse({
      redirect_uris: [callback],
      client_secret: "never stored",
      logo_uri: "https://example.test/logo.png",
    });
    expect(parsed).toStrictEqual({ redirect_uris: [callback] });
  });

  it("accepts the full public client declaration", () => {
    expect(
      mcpClientRegistrationRequestSchema.parse({
        redirect_uris: [callback],
        client_name: "  Claude  ",
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      }),
    ).toStrictEqual({
      redirect_uris: [callback],
      client_name: "Claude",
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    });
  });

  it.each([
    ["no redirect URIs", { redirect_uris: [] }],
    ["a missing redirect list", {}],
    [
      "eleven redirect URIs",
      {
        redirect_uris: Array.from(
          { length: 11 },
          (_, i) => `https://e.test/${i}`,
        ),
      },
    ],
    [
      "a redirect URI over 2048 characters",
      { redirect_uris: [`https://e.test/${"a".repeat(2048)}`] },
    ],
    ["an empty redirect URI", { redirect_uris: [""] }],
    ["a non-string redirect URI", { redirect_uris: [5] }],
    [
      "a confidential auth method",
      {
        redirect_uris: [callback],
        token_endpoint_auth_method: "client_secret_basic",
      },
    ],
    [
      "a basic auth method",
      {
        redirect_uris: [callback],
        token_endpoint_auth_method: "client_secret_post",
      },
    ],
    [
      "the implicit grant",
      { redirect_uris: [callback], grant_types: ["implicit"] },
    ],
    [
      "the client credentials grant",
      { redirect_uris: [callback], grant_types: ["client_credentials"] },
    ],
    [
      "an allowed and a forbidden grant",
      {
        redirect_uris: [callback],
        grant_types: ["authorization_code", "password"],
      },
    ],
    ["an empty grant list", { redirect_uris: [callback], grant_types: [] }],
    [
      "the token response type",
      { redirect_uris: [callback], response_types: ["token"] },
    ],
    [
      "a name over 100 characters",
      { redirect_uris: [callback], client_name: "n".repeat(101) },
    ],
    ["a blank name", { redirect_uris: [callback], client_name: "   " }],
    [
      "a name with a control character",
      { redirect_uris: [callback], client_name: "Cla\nude" },
    ],
  ])("refuses %s", (_label, body) => {
    expect(mcpClientRegistrationRequestSchema.safeParse(body).success).toBe(
      false,
    );
  });

  it("requires a client_id in a metadata document", () => {
    const document = {
      client_id: "https://claude.ai/oauth/claude-code-client-metadata",
      client_name: "Claude Code",
      redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"],
      token_endpoint_auth_method: "none",
    };
    expect(mcpClientMetadataDocumentSchema.parse(document)).toStrictEqual(
      document,
    );
    expect(
      mcpClientMetadataDocumentSchema.safeParse({ redirect_uris: [callback] })
        .success,
    ).toBe(false);
    expect(
      mcpClientMetadataDocumentSchema.safeParse({
        ...document,
        token_endpoint_auth_method: "private_key_jwt",
      }).success,
    ).toBe(false);
  });
});

describe("MCP OAuth responses", () => {
  it("pins the registration response", () => {
    const response = {
      client_id: "1b671a64-40d5-491e-99b0-da01ff1f3341",
      client_id_issued_at: 1_790_000_000,
      redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
    expect(mcpClientRegistrationResponseSchema.parse(response)).toStrictEqual(
      response,
    );
    expect(
      mcpClientRegistrationResponseSchema.safeParse({
        ...response,
        client_secret: "x",
      }).success,
    ).toBe(false);
  });

  it("pins the token response lifetime at one hour", () => {
    const response = {
      access_token: "a".repeat(43),
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: "r".repeat(43),
      scope: "context:write offline_access",
    };
    expect(mcpTokenResponseSchema.parse(response)).toStrictEqual(response);
    expect(
      mcpTokenResponseSchema.safeParse({ ...response, expires_in: 60 }).success,
    ).toBe(false);
    expect(
      mcpTokenResponseSchema.safeParse({ ...response, token_type: "bearer" })
        .success,
    ).toBe(false);
  });
});

describe("the authorization response URL", () => {
  const issuer = mcpIssuer(origin);

  it("returns a code with the state and the issuer", () => {
    expect(
      mcpAuthorizationResponseUrl("https://claude.ai/api/mcp/auth_callback", {
        code: "c0de_-AZ",
        state: "a b&c=d",
        issuer,
      }),
    ).toBe(
      "https://claude.ai/api/mcp/auth_callback?code=c0de_-AZ&state=a+b%26c%3Dd&iss=https%3A%2F%2Fmcp.example.test",
    );
  });

  it("returns a denial with the state and the issuer", () => {
    expect(
      mcpAuthorizationResponseUrl("http://localhost:53682/callback", {
        error: "access_denied",
        state: "s",
        issuer,
      }),
    ).toBe(
      "http://localhost:53682/callback?error=access_denied&state=s&iss=https%3A%2F%2Fmcp.example.test",
    );
  });

  it("keeps the client's own query and replaces a parameter it tries to pre-set", () => {
    expect(
      mcpAuthorizationResponseUrl(
        "https://app.example.test/cb?tenant=7&iss=evil&code=x",
        {
          code: "real",
          state: "s",
          issuer,
        },
      ),
    ).toBe(
      "https://app.example.test/cb?tenant=7&iss=https%3A%2F%2Fmcp.example.test&code=real&state=s",
    );
  });

  it("leaves the state out when the request had none", () => {
    expect(
      mcpAuthorizationResponseUrl("https://claude.ai/cb", {
        error: "invalid_request",
        state: null,
        issuer,
      }),
    ).toBe(
      "https://claude.ai/cb?error=invalid_request&iss=https%3A%2F%2Fmcp.example.test",
    );
  });

  it("refuses a redirect that is not a URL", () => {
    expect(() =>
      mcpAuthorizationResponseUrl("not a url", {
        code: "c",
        state: "s",
        issuer,
      }),
    ).toThrow();
  });
});
