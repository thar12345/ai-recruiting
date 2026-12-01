import { describe, expect, it } from "vitest";

import { createMcpOAuthCrypto } from "./mcp-oauth-crypto";

describe("MCP OAuth crypto", () => {
  const crypto = createMcpOAuthCrypto();

  it("derives the RFC 7636 appendix B challenge from its verifier", () => {
    expect(crypto.s256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("hashes to lowercase SHA-256 hex", () => {
    expect(crypto.sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(crypto.sha256Hex("")).toMatch(/^[a-f0-9]{64}$/u);
  });

  it("issues 43-character base64url tokens that never repeat", () => {
    const tokens = Array.from({ length: 200 }, () => crypto.newToken());
    expect(new Set(tokens).size).toBe(200);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    }
  });
});
