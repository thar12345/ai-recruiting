// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  emptyResponse,
  errorPageResponse,
  jsonResponse,
  notFound,
  oauthErrorResponse,
  readFormBody,
  readJsonBody,
  redirectErrorLocation,
  redirectResponse,
  tokenJsonResponse,
} from "./mcp-oauth-http";

const post = (body: string, contentType: string | null) =>
  new Request("https://mcp.example.test/oauth/token", {
    method: "POST",
    body,
    headers: contentType === null ? {} : { "content-type": contentType },
  });

describe("MCP OAuth responses", () => {
  it("answers 404 with no body", async () => {
    const response = notFound();
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("never caches JSON, and a token response also asks for no-cache", () => {
    expect(jsonResponse({ a: 1 }, 200).headers.get("cache-control")).toBe(
      "no-store",
    );
    const token = tokenJsonResponse({ access_token: "x" });
    expect(token.headers.get("cache-control")).toBe("no-store");
    expect(token.headers.get("pragma")).toBe("no-cache");
    expect(token.headers.get("content-type")).toContain("application/json");
  });

  it("builds an error body with the code only", async () => {
    const response = oauthErrorResponse("invalid_grant", 400);
    expect(response.status).toBe(400);
    expect(await response.json()).toStrictEqual({ error: "invalid_grant" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(oauthErrorResponse("invalid_client", 401).status).toBe(401);
  });

  it("answers an empty 200 or 500", async () => {
    expect(emptyResponse(200).status).toBe(200);
    expect(await emptyResponse(200).text()).toBe("");
    expect(emptyResponse(500).status).toBe(500);
  });

  it("redirects with no-store and no referrer", () => {
    const response = redirectResponse("https://app.example.test/connect");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://app.example.test/connect",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("returns an authorize error with the error, the state and the issuer", () => {
    expect(
      redirectErrorLocation(
        "http://localhost:53682/callback",
        "invalid_target",
        "a b&c=d",
        "https://mcp.example.test",
      ),
    ).toBe(
      "http://localhost:53682/callback?error=invalid_target&state=a+b%26c%3Dd&iss=https%3A%2F%2Fmcp.example.test",
    );
    expect(
      redirectErrorLocation(
        "https://claude.ai/api/mcp/auth_callback",
        "invalid_request",
        null,
        "https://mcp.example.test",
      ),
    ).toBe(
      "https://claude.ai/api/mcp/auth_callback?error=invalid_request&iss=https%3A%2F%2Fmcp.example.test",
    );
  });

  it.each([400, 503] as const)(
    "shows one fixed error page for %i and echoes nothing",
    async (status) => {
      const response = errorPageResponse(status);
      const text = await response.text();
      expect(response.status).toBe(status);
      expect(response.headers.get("content-type")).toBe(
        "text/html; charset=utf-8",
      );
      expect(response.headers.get("content-security-policy")).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("location")).toBeNull();
      expect(text).toContain("<h1>This sign-in cannot continue</h1>");
      expect(text).not.toContain("<script");
    },
  );
});

describe("reading a form body", () => {
  it("parses a form with a charset and keeps empty values", async () => {
    await expect(
      readFormBody(
        post(
          "grant_type=refresh_token&scope=&client_id=a%20b",
          "application/x-www-form-urlencoded; charset=UTF-8",
        ),
        1024,
      ),
    ).resolves.toMatchObject({
      ok: true,
      parameters: { grant_type: "refresh_token", scope: "", client_id: "a b" },
    });
  });

  it.each([
    ["a JSON content type", "a=1", "application/json"],
    ["a multipart content type", "a=1", "multipart/form-data"],
    ["no content type", "a=1", null],
    ["a repeated parameter", "a=1&a=2", "application/x-www-form-urlencoded"],
    [
      "a repeated parameter with equal values",
      "a=1&a=1",
      "application/x-www-form-urlencoded",
    ],
  ])("refuses %s", async (_label, body, contentType) => {
    await expect(
      readFormBody(post(body, contentType), 1024),
    ).resolves.toStrictEqual({ ok: false });
  });

  it("refuses a body over the limit, declared or streamed", async () => {
    const large = `a=${"x".repeat(2000)}`;
    await expect(
      readFormBody(post(large, "application/x-www-form-urlencoded"), 1024),
    ).resolves.toStrictEqual({ ok: false });
    const streamed = new Request("https://mcp.example.test/oauth/token", {
      method: "POST",
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(large));
          controller.close();
        },
      }),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      duplex: "half",
    } as RequestInit);
    await expect(readFormBody(streamed, 1024)).resolves.toStrictEqual({
      ok: false,
    });
  });

  it("does not let a __proto__ parameter change the result", async () => {
    const result = await readFormBody(
      post("__proto__=x&a=1", "application/x-www-form-urlencoded"),
      1024,
    );
    expect(result).toMatchObject({ ok: true });
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});

describe("reading a JSON body", () => {
  it("parses JSON of any shape and leaves its meaning to the caller", async () => {
    await expect(
      readJsonBody(post('{"a":1}', "application/json; charset=utf-8"), 1024),
    ).resolves.toStrictEqual({
      ok: true,
      value: { a: 1 },
    });
    await expect(
      readJsonBody(post("[1]", "application/json"), 1024),
    ).resolves.toStrictEqual({ ok: true, value: [1] });
  });

  it.each([
    ["a form content type", "{}", "application/x-www-form-urlencoded"],
    ["no content type", "{}", null],
    ["malformed JSON", "{", "application/json"],
    ["an empty body", "", "application/json"],
  ])("refuses %s", async (_label, body, contentType) => {
    await expect(
      readJsonBody(post(body, contentType), 1024),
    ).resolves.toStrictEqual({ ok: false });
  });

  it("refuses a body over the limit", async () => {
    await expect(
      readJsonBody(
        post(JSON.stringify({ a: "x".repeat(2000) }), "application/json"),
        1024,
      ),
    ).resolves.toStrictEqual({ ok: false });
  });
});
