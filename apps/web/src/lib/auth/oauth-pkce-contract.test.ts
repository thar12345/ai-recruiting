// @vitest-environment node

import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { describe, expect, it, vi } from "vitest";

import { exchangeCodeForProviderlessSession } from "@/lib/auth/providerless-session";

describe("pinned Supabase Google PKCE contract", () => {
  it("generates the exact scopes without forwarding skip_http_redirect", async () => {
    let cookieJar: { name: string; value: string }[] = [];
    const cookieWrites: {
      name: string;
      options: CookieOptions;
      value: string;
    }[] = [];
    const fetch = vi.fn(() => {
      throw new Error("OAuth initiation must not make a network request.");
    });
    const supabase = createServerClient(
      "http://127.0.0.1:54321",
      "fake-local-only",
      {
        auth: {
          experimental: { appendPkceFlowIdToRedirects: true },
        },
        cookieOptions: {
          httpOnly: true,
          path: "/",
          sameSite: "lax",
          secure: false,
        },
        cookies: {
          getAll: () => cookieJar,
          setAll: (writes) => {
            for (const write of writes) {
              cookieJar = cookieJar.filter(
                (cookie) => cookie.name !== write.name,
              );
              cookieJar.push({ name: write.name, value: write.value });
              cookieWrites.push(write);
            }
          },
        },
        global: { fetch },
      },
    );

    const result = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: "http://127.0.0.1:3000/auth/callback",
        scopes: "openid email profile",
        skipBrowserRedirect: true,
      },
    });

    expect(result.error).toBeNull();
    expect(result.data.url).not.toBeNull();
    expect(result.data.flowId).toMatch(/^[A-Za-z0-9_-]{8,64}$/u);
    const authorize = new URL(result.data.url ?? "invalid:");
    expect(Array.from(authorize.searchParams.keys()).sort()).toEqual([
      "code_challenge",
      "code_challenge_method",
      "provider",
      "redirect_to",
      "scopes",
    ]);
    expect(authorize.searchParams.get("scopes")).toBe("openid email profile");
    expect(authorize.searchParams.has("skip_http_redirect")).toBe(false);

    const callback = new URL(
      authorize.searchParams.get("redirect_to") ?? "invalid:",
    );
    expect(callback.origin).toBe("http://127.0.0.1:3000");
    expect(callback.pathname).toBe("/auth/callback");
    expect(callback.searchParams.get("sb_flow_id")).toBe(result.data.flowId);
    expect(cookieWrites.length).toBeGreaterThan(0);
    expect(cookieWrites.every((write) => write.options.httpOnly === true)).toBe(
      true,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("replaces provider tokens with a Supabase-only session before the final cookie write", async () => {
    const storageKey = "sb-127-auth-token";
    const providerToken = "synthetic-provider-access-secret";
    const providerRefreshToken = "synthetic-provider-refresh-secret";
    const supabaseRefreshToken = "synthetic-supabase-refresh-token";
    const user = {
      app_metadata: {
        provider: "google",
        providers: ["google"],
      },
      aud: "authenticated",
      confirmed_at: "2026-01-01T00:00:00.000Z",
      created_at: "2026-01-01T00:00:00.000Z",
      email: "member@example.invalid",
      email_confirmed_at: "2026-01-01T00:00:00.000Z",
      id: "00000000-0000-4000-8000-000000000001",
      is_anonymous: false,
      role: "authenticated",
      updated_at: "2026-01-01T00:00:00.000Z",
      user_metadata: {
        email: "member@example.invalid",
        email_verified: true,
        name: "Synthetic Member",
        padding: "x".repeat(4_000),
      },
    };
    const jwtPart = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const supabaseAccessToken = [
      jwtPart({ alg: "none", typ: "JWT" }),
      jwtPart({
        aud: "authenticated",
        exp: Math.floor(Date.now() / 1_000) + 3_600,
        role: "authenticated",
        sub: user.id,
      }),
      Buffer.from("synthetic-signature").toString("base64url"),
    ].join(".");
    const cookieJar = new Map<string, string>();
    const fetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(
          input instanceof Request ? input.url : input.toString(),
        );

        if (url.pathname === "/auth/v1/token") {
          expect(url.searchParams.get("grant_type")).toBe("pkce");
          expect(init?.method).toBe("POST");
          expect(JSON.parse(String(init?.body))).toMatchObject({
            auth_code: "00000000-0000-4000-8000-000000000002",
            code_verifier: expect.any(String),
          });
          return Response.json({
            access_token: supabaseAccessToken,
            expires_in: 3_600,
            provider_refresh_token: providerRefreshToken,
            provider_token: providerToken,
            refresh_token: supabaseRefreshToken,
            token_type: "bearer",
            user,
          });
        }

        if (url.pathname === "/auth/v1/user") {
          expect(init?.method).toBe("GET");
          expect(new Headers(init?.headers).get("authorization")).toBe(
            `Bearer ${supabaseAccessToken}`,
          );
          return Response.json(user);
        }

        throw new Error(`Unexpected synthetic Auth request: ${url.pathname}`);
      },
    );
    const supabase = createServerClient(
      "http://127.0.0.1:54321",
      "fake-local-only",
      {
        auth: {
          experimental: { appendPkceFlowIdToRedirects: true },
        },
        cookieOptions: {
          httpOnly: true,
          path: "/",
          sameSite: "lax",
          secure: false,
        },
        cookies: {
          getAll: () =>
            Array.from(cookieJar, ([name, value]) => ({ name, value })),
          setAll: (writes) => {
            for (const write of writes) {
              if (write.options.maxAge === 0 || write.value === "") {
                cookieJar.delete(write.name);
              } else {
                cookieJar.set(write.name, write.value);
              }
            }
          },
        },
        global: { fetch },
      },
    );
    const authorization = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: "http://127.0.0.1:3000/auth/callback",
        scopes: "openid email profile",
        skipBrowserRedirect: true,
      },
    });

    expect(authorization.error).toBeNull();
    expect(authorization.data.flowId).not.toBeNull();
    await expect(
      exchangeCodeForProviderlessSession(
        supabase.auth,
        "00000000-0000-4000-8000-000000000002",
        authorization.data.flowId ?? "",
      ),
    ).resolves.toMatchObject({ id: user.id });

    const baseCookie = cookieJar.get(storageKey);
    const cookieChunks =
      baseCookie === undefined
        ? Array.from(cookieJar)
            .filter(([name]) => name.startsWith(`${storageKey}.`))
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([, value]) => value)
        : [baseCookie];
    expect(cookieChunks.length).toBeGreaterThan(1);
    const encodedSession = cookieChunks.join("");
    expect(encodedSession).toMatch(/^base64-/u);
    const decodedSession = Buffer.from(
      encodedSession.slice("base64-".length),
      "base64url",
    ).toString("utf8");
    const persistedSession = JSON.parse(decodedSession) as Record<
      string,
      unknown
    >;

    expect(persistedSession.access_token).toBe(supabaseAccessToken);
    expect(persistedSession.refresh_token).toBe(supabaseRefreshToken);
    expect(persistedSession).not.toHaveProperty("provider_token");
    expect(persistedSession).not.toHaveProperty("provider_refresh_token");
    expect(decodedSession).not.toContain(providerToken);
    expect(decodedSession).not.toContain(providerRefreshToken);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("rejects a provider-bearing refresh when the exchanged access token is expired", async () => {
    const providerToken = "synthetic-refreshed-provider-access-secret";
    const providerRefreshToken = "synthetic-refreshed-provider-refresh-secret";
    const supabaseRefreshToken = "synthetic-supabase-refresh-token";
    const rotatedRefreshToken = "synthetic-rotated-supabase-refresh-token";
    const user = {
      app_metadata: {
        provider: "google",
        providers: ["google"],
      },
      aud: "authenticated",
      confirmed_at: "2026-01-01T00:00:00.000Z",
      created_at: "2026-01-01T00:00:00.000Z",
      email: "member@example.invalid",
      email_confirmed_at: "2026-01-01T00:00:00.000Z",
      id: "00000000-0000-4000-8000-000000000001",
      is_anonymous: false,
      role: "authenticated",
      updated_at: "2026-01-01T00:00:00.000Z",
      user_metadata: {
        email: "member@example.invalid",
        email_verified: true,
        name: "Synthetic Member",
      },
    };
    const jwtPart = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const makeAccessToken = (expiresAt: number) =>
      [
        jwtPart({ alg: "none", typ: "JWT" }),
        jwtPart({
          aud: "authenticated",
          exp: expiresAt,
          role: "authenticated",
          sub: user.id,
        }),
        Buffer.from("synthetic-signature").toString("base64url"),
      ].join(".");
    const expiredAccessToken = makeAccessToken(
      Math.floor(Date.now() / 1_000) - 60,
    );
    const refreshedAccessToken = makeAccessToken(
      Math.floor(Date.now() / 1_000) + 3_600,
    );
    const cookieJar = new Map<string, string>();
    const fetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(
          input instanceof Request ? input.url : input.toString(),
        );
        const grantType = url.searchParams.get("grant_type");

        if (url.pathname === "/auth/v1/token" && grantType === "pkce") {
          expect(JSON.parse(String(init?.body))).toMatchObject({
            auth_code: "00000000-0000-4000-8000-000000000003",
            code_verifier: expect.any(String),
          });
          return Response.json({
            access_token: expiredAccessToken,
            expires_in: 3_600,
            refresh_token: supabaseRefreshToken,
            token_type: "bearer",
            user,
          });
        }

        if (
          url.pathname === "/auth/v1/token" &&
          grantType === "refresh_token"
        ) {
          expect(JSON.parse(String(init?.body))).toEqual({
            refresh_token: supabaseRefreshToken,
          });
          return Response.json({
            access_token: refreshedAccessToken,
            expires_in: 3_600,
            provider_refresh_token: providerRefreshToken,
            provider_token: providerToken,
            refresh_token: rotatedRefreshToken,
            token_type: "bearer",
            user,
          });
        }

        throw new Error(
          `Unexpected synthetic Auth request: ${url.pathname}?${url.searchParams.toString()}`,
        );
      },
    );
    const supabase = createServerClient(
      "http://127.0.0.1:54321",
      "fake-local-only",
      {
        auth: {
          experimental: { appendPkceFlowIdToRedirects: true },
        },
        cookieOptions: {
          httpOnly: true,
          path: "/",
          sameSite: "lax",
          secure: false,
        },
        cookies: {
          getAll: () =>
            Array.from(cookieJar, ([name, value]) => ({ name, value })),
          setAll: (writes) => {
            for (const write of writes) {
              if (write.options.maxAge === 0 || write.value === "") {
                cookieJar.delete(write.name);
              } else {
                cookieJar.set(write.name, write.value);
              }
            }
          },
        },
        global: { fetch },
      },
    );
    const authorization = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: "http://127.0.0.1:3000/auth/callback",
        scopes: "openid email profile",
        skipBrowserRedirect: true,
      },
    });

    expect(authorization.error).toBeNull();
    await expect(
      exchangeCodeForProviderlessSession(
        supabase.auth,
        "00000000-0000-4000-8000-000000000003",
        authorization.data.flowId ?? "",
      ),
    ).rejects.toThrow("Auth user verification failed.");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
