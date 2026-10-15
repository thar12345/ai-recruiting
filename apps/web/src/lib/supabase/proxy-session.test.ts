// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import type { CookieMethodsServer } from "@supabase/ssr";
import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
  AuthUnknownError,
} from "@supabase/supabase-js";

const getClaims = vi.hoisted(() => vi.fn());
const getUser = vi.hoisted(() => vi.fn());
const createServerClient = vi.hoisted(() =>
  vi.fn(
    (url: string, key: string, options: { cookies: CookieMethodsServer }) => {
      void url;
      void key;
      void options;
      return { auth: { getClaims, getUser } };
    },
  ),
);

vi.mock("@provena/config/web-public", () => ({
  webPublicConfig: {
    appEnv: "test",
    supabasePublishableKey: "sb_publishable_test-only",
    supabaseUrl: "http://127.0.0.1:54321",
  },
}));

vi.mock("@supabase/ssr", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@supabase/ssr")>();
  return { ...actual, createServerClient };
});

import { createProxyCookieBridge, refreshProxySession } from "./proxy-session";

function request(cookie?: string): NextRequest {
  return new NextRequest("https://app.provena.test/roles", {
    ...(cookie === undefined ? {} : { headers: { Cookie: cookie } }),
  });
}

describe("proxy Supabase cookie bridge", () => {
  it("replays every cookie option and Supabase response header", async () => {
    const incoming = request("stale=before");
    const bridge = createProxyCookieBridge(incoming);
    const expires = new Date("2027-01-02T03:04:05.000Z");

    await bridge.cookies.setAll?.(
      [
        {
          name: "sb-session.0",
          value: "new value",
          options: {
            domain: "app.provena.test",
            expires,
            httpOnly: true,
            maxAge: 3_600,
            partitioned: true,
            path: "/",
            priority: "high",
            sameSite: "lax",
            secure: true,
          },
        },
        {
          name: "stale",
          value: "",
          options: { maxAge: 0, path: "/" },
        },
      ],
      {
        "Cache-Control":
          "private, no-cache, no-store, must-revalidate, max-age=0",
        Expires: "0",
        Pragma: "no-cache",
        "X-Auth-Refresh": "applied",
      },
    );

    expect(await bridge.cookies.getAll()).toEqual(
      expect.arrayContaining([
        { name: "sb-session.0", value: "new value" },
        { name: "stale", value: "" },
      ]),
    );

    const response = bridge.applyTo(NextResponse.next({ request: incoming }));
    const setCookies = response.headers.getSetCookie();

    expect(setCookies).toHaveLength(2);
    expect(setCookies[0]).toContain("sb-session.0=new%20value");
    expect(setCookies[0]).toContain("Max-Age=3600");
    expect(setCookies[0]).toContain("Expires=Sat, 02 Jan 2027 03:04:05 GMT");
    expect(setCookies[0]).toContain("Domain=app.provena.test");
    expect(setCookies[0]).toContain("Path=/");
    expect(setCookies[0]).toContain("HttpOnly");
    expect(setCookies[0]).toContain("Secure");
    expect(setCookies[0]).toContain("Partitioned");
    expect(setCookies[0]).toContain("Priority=High");
    expect(setCookies[0]).toContain("SameSite=Lax");
    expect(setCookies[1]).toContain("stale=");
    expect(setCookies[1]).toContain("Max-Age=0");
    expect(response.headers.get("cache-control")).toBe(
      "private, no-cache, no-store, must-revalidate, max-age=0",
    );
    expect(response.headers.get("expires")).toBe("0");
    expect(response.headers.get("pragma")).toBe("no-cache");
    expect(response.headers.get("x-auth-refresh")).toBe("applied");
    expect(response.headers.get("x-middleware-request-cookie")).toContain(
      "sb-session.0=new%20value",
    );
  });

  it("preserves duplicate-name cookie deletion commands", async () => {
    const bridge = createProxyCookieBridge(request());

    await bridge.cookies.setAll?.(
      [
        {
          name: "sb-session",
          value: "",
          options: { maxAge: 0, path: "/" },
        },
        {
          name: "sb-session",
          value: "",
          options: {
            domain: ".provena.test",
            maxAge: 0,
            path: "/",
          },
        },
      ],
      {},
    );

    const setCookies = bridge
      .applyTo(NextResponse.next())
      .headers.getSetCookie();

    expect(setCookies).toHaveLength(2);
    expect(setCookies[0]).not.toContain("Domain=");
    expect(setCookies[1]).toContain("Domain=.provena.test");
  });

  it("makes every handled session response private and non-cacheable", () => {
    const bridge = createProxyCookieBridge(request());
    const response = NextResponse.next({
      headers: { "Cache-Control": "max-age=60" },
    });

    bridge.applyTo(response);

    expect(response.headers.get("cache-control")).toBe(
      "max-age=60, private, no-store",
    );
  });
});

describe("proxy Supabase session refresh", () => {
  beforeEach(() => {
    getClaims.mockReset();
    getUser.mockReset();
    createServerClient.mockClear();
  });

  it("accepts only a verified Auth user subject for the optimistic check", async () => {
    getClaims.mockResolvedValue({
      data: { claims: { sub: "28a02714-1a2d-4ec8-95d3-49c6419f7b08" } },
      error: null,
    });

    const session = await refreshProxySession(request());

    expect(session.state).toBe("authenticated");
    expect(createServerClient).toHaveBeenCalledWith(
      "http://127.0.0.1:54321",
      "sb_publishable_test-only",
      {
        cookieOptions: {
          httpOnly: true,
          path: "/",
          sameSite: "lax",
          secure: false,
        },
        cookies: expect.objectContaining({
          getAll: expect.anything(),
          setAll: expect.anything(),
        }),
      },
    );
    const cookieMethods = createServerClient.mock.calls[0]?.[2]?.cookies;
    expect(typeof cookieMethods?.getAll).toBe("function");
    expect(typeof cookieMethods?.setAll).toBe("function");
    expect(getClaims).toHaveBeenCalledOnce();
  });

  it.each([
    {
      data: null,
      error: new AuthSessionMissingError(),
    },
    {
      data: { claims: { sub: "not-a-uuid" } },
      error: null,
    },
  ])(
    "treats missing or malformed verified claims as anonymous",
    async (result) => {
      getClaims.mockResolvedValue(result);

      await expect(refreshProxySession(request())).resolves.toMatchObject({
        state: "anonymous",
      });
    },
  );

  it("fails closed when session refresh is unavailable", async () => {
    getClaims.mockRejectedValue(new Error("provider detail must not escape"));

    await expect(refreshProxySession(request())).resolves.toMatchObject({
      state: "unavailable",
    });
  });

  it("fails closed when Auth returns a retryable provider error", async () => {
    getClaims.mockResolvedValue({
      data: null,
      error: new AuthRetryableFetchError("provider unavailable", 503),
    });

    await expect(refreshProxySession(request())).resolves.toMatchObject({
      state: "unavailable",
    });
  });

  it.each([
    new AuthApiError("rate limited", 429, "over_request_rate_limit"),
    new AuthUnknownError("malformed Auth response", new Error("invalid")),
    new Error("unexpected resolved error"),
  ])("fails closed for every non-session Auth error", async (error) => {
    getClaims.mockResolvedValue({ data: null, error });

    await expect(refreshProxySession(request())).resolves.toMatchObject({
      state: "unavailable",
    });
  });

  it.each([400, 401, 403])(
    "treats an Auth API %s as an invalid local session",
    async (status) => {
      getClaims.mockResolvedValue({
        data: null,
        error: new AuthApiError("invalid session", status, "bad_jwt"),
      });

      await expect(refreshProxySession(request())).resolves.toMatchObject({
        state: "anonymous",
      });
    },
  );

  it("never asks Auth for the full user, which costs a network round trip", async () => {
    getClaims.mockResolvedValueOnce({
      data: { claims: { sub: "28a02714-1a2d-4ec8-95d3-49c6419f7b08" } },
      error: null,
    });
    await refreshProxySession(request());
    getClaims.mockResolvedValueOnce({
      data: null,
      error: new AuthSessionMissingError(),
    });
    await refreshProxySession(request());
    getClaims.mockRejectedValueOnce(new Error("provider detail"));
    await refreshProxySession(request());

    expect(getClaims).toHaveBeenCalledTimes(3);
    expect(getUser).not.toHaveBeenCalled();
  });
});
