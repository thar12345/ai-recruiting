import { describe, expect, it } from "vitest";

import {
  isAcceptableRedirectUri,
  isClientMetadataDocumentUrl,
  isOAuthState,
  isOpaqueToken,
  isPkceVerifier,
  isS256Challenge,
  mcpGrantRevokeReasons,
  mcpOAuthLifetimeSeconds,
  mcpOAuthScopes,
  normalizeRequestedScopes,
  redirectUriAllowed,
  redirectUriMatches,
} from "../src/index.js";

describe("MCP OAuth scopes and lifetimes", () => {
  it("pins the scope set, the lifetimes and the revoke reasons", () => {
    expect(mcpOAuthScopes).toStrictEqual(["context:write", "offline_access"]);
    expect(mcpOAuthLifetimeSeconds).toStrictEqual({
      authorizationHandle: 600,
      authorizationCode: 300,
      accessToken: 3600,
      refreshToken: 5_184_000,
      clientMetadataMaxAge: 86_400,
    });
    expect(mcpGrantRevokeReasons).toStrictEqual([
      "client_revocation",
      "authorization_code_reuse",
      "refresh_token_reuse",
      "member_disconnect",
    ]);
  });

  it("treats an absent scope as context:write and canonicalizes the rest", () => {
    expect(normalizeRequestedScopes(undefined)).toStrictEqual({
      ok: true,
      scopes: ["context:write"],
    });
    expect(normalizeRequestedScopes(null)).toStrictEqual({
      ok: true,
      scopes: ["context:write"],
    });
    expect(normalizeRequestedScopes("context:write")).toStrictEqual({
      ok: true,
      scopes: ["context:write"],
    });
    expect(
      normalizeRequestedScopes("offline_access context:write offline_access"),
    ).toStrictEqual({ ok: true, scopes: ["context:write", "offline_access"] });
  });

  it.each([
    "",
    "offline_access",
    "context:read",
    "context:write admin",
    "context:write  offline_access",
    " context:write",
    "context:write\toffline_access",
  ])("refuses the scope %j", (raw) => {
    expect(normalizeRequestedScopes(raw)).toStrictEqual({
      ok: false,
      reason: "invalid_scope",
    });
  });
});

describe("MCP OAuth value shapes", () => {
  it("accepts the RFC 7636 appendix B verifier and challenge", () => {
    expect(isPkceVerifier("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      true,
    );
    expect(isS256Challenge("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")).toBe(
      true,
    );
  });

  it("bounds the verifier at 43 and 128 unreserved characters", () => {
    expect(isPkceVerifier("a".repeat(43))).toBe(true);
    expect(isPkceVerifier("a".repeat(128))).toBe(true);
    expect(isPkceVerifier("a".repeat(42))).toBe(false);
    expect(isPkceVerifier("a".repeat(129))).toBe(false);
    expect(isPkceVerifier(`${"a".repeat(42)}+`)).toBe(false);
    expect(isPkceVerifier(`${"a".repeat(42)} `)).toBe(false);
    expect(isPkceVerifier(`${"a".repeat(42)}.~-_`)).toBe(true);
    expect(isPkceVerifier(undefined)).toBe(false);
  });

  it("requires a challenge of exactly 43 base64url characters", () => {
    expect(isS256Challenge("a".repeat(43))).toBe(true);
    expect(isS256Challenge("a".repeat(44))).toBe(false);
    expect(isS256Challenge("a".repeat(42))).toBe(false);
    expect(isS256Challenge(`${"a".repeat(42)}=`)).toBe(false);
    expect(isS256Challenge(`${"a".repeat(42)}.`)).toBe(false);
  });

  it("limits state to one to 1024 visible ASCII characters", () => {
    expect(isOAuthState("x")).toBe(true);
    expect(isOAuthState("a b~")).toBe(true);
    expect(isOAuthState("x".repeat(1024))).toBe(true);
    expect(isOAuthState("")).toBe(false);
    expect(isOAuthState("x".repeat(1025))).toBe(false);
    expect(isOAuthState("tab\there")).toBe(false);
    expect(isOAuthState("café")).toBe(false);
    expect(isOAuthState(5)).toBe(false);
  });

  it("limits an opaque token to 43 base64url characters", () => {
    expect(isOpaqueToken("A".repeat(43))).toBe(true);
    expect(isOpaqueToken("A".repeat(42))).toBe(false);
    expect(isOpaqueToken(`${"A".repeat(42)}/`)).toBe(false);
  });
});

describe("redirect URI matching", () => {
  const claude = "https://claude.ai/api/mcp/auth_callback";

  it("matches an https URI only exactly", () => {
    expect(redirectUriMatches(claude, claude)).toBe(true);
    expect(redirectUriMatches(`${claude}/`, claude)).toBe(false);
    expect(redirectUriMatches(`${claude}?x=1`, claude)).toBe(false);
    expect(
      redirectUriMatches(
        "https://claude.ai:8443/api/mcp/auth_callback",
        claude,
      ),
    ).toBe(false);
    expect(
      redirectUriMatches("https://CLAUDE.ai/api/mcp/auth_callback", claude),
    ).toBe(false);
    expect(
      redirectUriMatches("http://claude.ai/api/mcp/auth_callback", claude),
    ).toBe(false);
  });

  it("matches a loopback URI on any port with the same host and path", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      const registered = `http://${host}/callback`;
      expect(redirectUriMatches(registered, registered)).toBe(true);
      expect(
        redirectUriMatches(`http://${host}:53682/callback`, registered),
      ).toBe(true);
      expect(redirectUriMatches(`http://${host}:1/callback`, registered)).toBe(
        true,
      );
      expect(
        redirectUriMatches(`http://${host}:65535/callback`, registered),
      ).toBe(true);
    }
    expect(
      redirectUriMatches(
        "http://localhost:9/callback",
        "http://localhost:8080/callback",
      ),
    ).toBe(true);
  });

  it.each([
    ["a different path", "http://localhost:53682/other"],
    ["a longer path", "http://localhost:53682/callback/x"],
    ["a query", "http://localhost:53682/callback?code=1"],
    ["an empty query", "http://localhost:53682/callback?"],
    ["a fragment", "http://localhost:53682/callback#x"],
    ["userinfo", "http://user@localhost:53682/callback"],
    ["a look-alike host", "http://localhost.evil.com:53682/callback"],
    ["a suffix host", "http://evil.localhost/callback"],
    ["a prefix host", "http://notlocalhost:53682/callback"],
    ["another loopback host", "http://127.0.0.1:53682/callback"],
    ["https on loopback", "https://localhost:53682/callback"],
    ["port zero", "http://localhost:0/callback"],
    ["a port above 65535", "http://localhost:70000/callback"],
    ["a dot segment", "http://localhost:53682/x/../callback"],
    ["a space", "http://localhost:53682/call back"],
    ["no path", "http://localhost:53682"],
    ["an explicit default port", "http://localhost:80/callback"],
    ["an uppercase host", "http://LOCALHOST:53682/callback"],
  ])("refuses loopback with %s", (_label, candidate) => {
    expect(redirectUriMatches(candidate, "http://localhost/callback")).toBe(
      false,
    );
  });

  it("never lets a loopback URI match an https one, or the reverse", () => {
    expect(redirectUriMatches("http://localhost:1/callback", claude)).toBe(
      false,
    );
    expect(redirectUriMatches(claude, "http://localhost/callback")).toBe(false);
  });

  it("applies the allow-list entry by entry", () => {
    const allowlist = [
      claude,
      "http://localhost/callback",
      "http://127.0.0.1/callback",
    ];
    expect(redirectUriAllowed(claude, allowlist)).toBe(true);
    expect(
      redirectUriAllowed("http://127.0.0.1:4000/callback", allowlist),
    ).toBe(true);
    expect(redirectUriAllowed("https://evil.example/cb", allowlist)).toBe(
      false,
    );
    expect(redirectUriAllowed("http://[::1]:4000/callback", allowlist)).toBe(
      false,
    );
    expect(redirectUriAllowed(claude, [])).toBe(false);
  });

  it("accepts as a stored redirect only https and loopback http", () => {
    expect(isAcceptableRedirectUri(claude)).toBe(true);
    expect(isAcceptableRedirectUri("http://localhost:8080/cb")).toBe(true);
    expect(isAcceptableRedirectUri("http://[::1]/cb")).toBe(true);
    expect(isAcceptableRedirectUri("https://example.com")).toBe(true);
    expect(isAcceptableRedirectUri("http://example.com/cb")).toBe(false);
    expect(isAcceptableRedirectUri("https://u:p@example.com/cb")).toBe(false);
    expect(isAcceptableRedirectUri("https://example.com/cb#x")).toBe(false);
    expect(isAcceptableRedirectUri("https://example.com/c b")).toBe(false);
    expect(isAcceptableRedirectUri("javascript:alert(1)")).toBe(false);
    expect(isAcceptableRedirectUri("myapp://callback")).toBe(false);
    expect(
      isAcceptableRedirectUri(`https://example.com/${"a".repeat(2048)}`),
    ).toBe(false);
    expect(isAcceptableRedirectUri(7)).toBe(false);
  });
});

describe("client metadata document URLs", () => {
  it("accepts a canonical https URL with a path", () => {
    expect(
      isClientMetadataDocumentUrl(
        "https://claude.ai/oauth/claude-code-client-metadata",
      ),
    ).toBe(true);
    expect(isClientMetadataDocumentUrl("https://example.com/a/b.json")).toBe(
      true,
    );
  });

  it.each([
    "http://example.com/client.json",
    "https://example.com",
    "https://example.com/",
    "https://example.com:8443/client.json",
    "https://example.com/client.json?x=1",
    "https://example.com/client.json#x",
    "https://user@example.com/client.json",
    "https://example.com/a/../client.json",
    "https://EXAMPLE.com/client.json",
    "https://example.com/client json",
    "not a url",
    "",
  ])("refuses %j", (value) => {
    expect(isClientMetadataDocumentUrl(value)).toBe(false);
  });

  it("refuses a URL over 2048 characters and a non-string", () => {
    expect(
      isClientMetadataDocumentUrl(`https://example.com/${"a".repeat(2048)}`),
    ).toBe(false);
    expect(isClientMetadataDocumentUrl(undefined)).toBe(false);
  });
});
