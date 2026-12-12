// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest, type NextResponse } from "next/server";

import type {
  ProxySessionState,
  RefreshedProxySession,
} from "@/lib/supabase/proxy-session";

const refreshProxySession = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase/proxy-session", () => ({ refreshProxySession }));

import { config, proxy } from "./proxy";

function request(pathname: string): NextRequest {
  return new NextRequest(`https://app.provena.test${pathname}`);
}

function session(state: ProxySessionState): RefreshedProxySession {
  return {
    applyTo(response: NextResponse) {
      response.headers.set("X-Test-Session-Applied", "true");
      return response;
    },
    state,
  };
}

async function expectNext(response: NextResponse): Promise<void> {
  expect(response.status).toBe(200);
  expect(response.headers.get("x-middleware-next")).toBe("1");
}

describe("root Auth proxy", () => {
  beforeEach(() => {
    refreshProxySession.mockReset();
    refreshProxySession.mockResolvedValue(session("anonymous"));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["GET", "POST"])(
    "starts %s login on the production callback host",
    async (method) => {
      const response = await proxy(
        new NextRequest(
          "https://provena-web-production.vercel.app/login?next=elsewhere",
          {
            method,
          },
        ),
      );
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(
        "https://useprovena.ai/login",
      );
      expect(refreshProxySession).not.toHaveBeenCalled();
    },
  );

  it("opens a legacy workspace bookmark at the same path on the app domain", async () => {
    const response = await proxy(
      new NextRequest(
        "https://provena-web-production.vercel.app/triage?view=open",
      ),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://useprovena.ai/triage?view=open",
    );
    expect(refreshProxySession).not.toHaveBeenCalled();
  });

  it.each([
    "https://useprovena.ai/login",
    "https://provena-web-production.vercel.app/auth/callback?code=example",
    "https://provena-web-production.vercel.app/api/health",
  ])("keeps %s on its requested host", async (url) => {
    await expectNext(await proxy(new NextRequest(url)));
  });

  it.each([
    `/connect/email/${"x".repeat(43)}`,
    `/connect/email/admin/${"x".repeat(43)}`,
    `/connect/calcom/${"x".repeat(43)}`,
    "/connect/calcom/callback",
    "/connect/calendly/callback",
    `/connect/calendar/${"x".repeat(43)}`,
    `/connect/calendar/${"Ab-".repeat(14)}A`,
    "/connect/google-calendar/callback",
  ])(
    "passes exact public capability leaf %s without a Member session",
    async (pathname) => {
      const response = await proxy(request(pathname));
      await expectNext(response);
      expect(refreshProxySession).not.toHaveBeenCalled();
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    },
  );

  it.each([
    "/connect/email",
    "/connect/email/guess",
    `/connect/email/${"x".repeat(43)}/other`,
    `/connect/email/admin/${"x".repeat(43)}/connect`,
    "/connect/calcom",
    "/connect/calcom/guess",
    `/connect/calcom/${"x".repeat(43)}/other`,
    "/connect/calcom/callback/extra",
    "/connect/calendly",
    "/connect/calendly/",
    `/connect/calendly/${"x".repeat(43)}`,
    "/connect/calendly/callback/",
    "/connect/calendly/callback/extra",
    "/connect/calendly/callbacks",
    "/connect/calendar",
    "/connect/calendar/",
    "/connect/calendar/guess",
    "/connect/calendar/callback",
    `/connect/calendar/${"x".repeat(42)}`,
    `/connect/calendar/${"x".repeat(44)}`,
    `/connect/calendar/${"x".repeat(42)}!`,
    `/connect/calendar/${"x".repeat(43)}/`,
    `/connect/calendar/${"x".repeat(43)}/other`,
    `/connect/calendar/${"x".repeat(43)}/${"x".repeat(43)}`,
    "/connect/google-calendar",
    "/connect/google-calendar/",
    `/connect/google-calendar/${"x".repeat(43)}`,
    "/connect/google-calendar/callback/",
    "/connect/google-calendar/callback/extra",
  ])(
    "does not bypass auth for malformed or adjacent route %s",
    async (pathname) => {
      expect((await proxy(request(pathname))).status).toBe(307);
      expect(refreshProxySession).toHaveBeenCalledOnce();
    },
  );

  describe("client connect leaf", () => {
    const token = "x".repeat(43);
    const leaf = `/connect/mcp/${token}`;

    it("passes the exact leaf without a Member session and sets the capability headers", async () => {
      const response = await proxy(request(leaf));
      await expectNext(response);
      expect(refreshProxySession).not.toHaveBeenCalled();
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    });

    it("binds the browser with an httpOnly, Lax cookie scoped to the connect pages", async () => {
      const cookie = (await proxy(request(leaf))).cookies.get(
        "provena_client_connect",
      );
      expect(cookie).toMatchObject({
        httpOnly: true,
        maxAge: 7 * 24 * 60 * 60,
        path: "/connect/mcp",
        sameSite: "lax",
        secure: true,
        value: token,
      });
    });

    it("sets the cookie header with HttpOnly, SameSite=Lax and Path", async () => {
      const header = (await proxy(request(leaf))).headers.get("set-cookie");
      expect(header).toContain(`provena_client_connect=${token}`);
      expect(header).toContain("HttpOnly");
      expect(header).toContain("SameSite=lax");
      expect(header).toContain("Path=/connect/mcp");
      expect(header).toContain("Secure");
    });

    it("sets Secure only over https", async () => {
      const response = await proxy(
        new NextRequest(`http://127.0.0.1:3000${leaf}`),
      );
      expect(response.cookies.get("provena_client_connect")?.secure).toBe(
        false,
      );
      expect(response.headers.get("set-cookie")).not.toContain("Secure");
    });

    it("sets the cookie on HEAD and not on a write method", async () => {
      expect(
        (
          await proxy(
            new NextRequest(`https://app.provena.test${leaf}`, {
              method: "HEAD",
            }),
          )
        ).cookies.get("provena_client_connect"),
      ).toBeDefined();
      const post = await proxy(
        new NextRequest(`https://app.provena.test${leaf}`, { method: "POST" }),
      );
      await expectNext(post);
      expect(post.cookies.get("provena_client_connect")).toBeUndefined();
      expect(post.headers.get("cache-control")).toBe("private, no-store");
    });

    it.each([
      "/connect/mcp",
      "/connect/mcp/",
      "/connect/mcp/guess",
      `/connect/mcp/${"x".repeat(42)}`,
      `/connect/mcp/${"x".repeat(44)}`,
      `/connect/mcp/${token}/other`,
      `/connect/mcp/${token}/`,
      `/connect/mcp/${"x".repeat(42)}!`,
    ])("does not bypass auth or set a cookie for %s", async (pathname) => {
      const response = await proxy(request(pathname));
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toMatch(
        /^https:\/\/app\.provena\.test\/login\/?$/u,
      );
      expect(response.cookies.get("provena_client_connect")).toBeUndefined();
      expect(refreshProxySession).toHaveBeenCalledOnce();
    });
  });

  describe("client connect consent leaf", () => {
    const handle = "h".repeat(43);
    const leaf = `/connect/mcp/authorize/${handle}`;

    it.each(["GET", "HEAD", "POST"])(
      "passes the exact leaf on %s without a Member session, with the capability headers and no cookie",
      async (method) => {
        const response = await proxy(
          new NextRequest(`https://app.provena.test${leaf}`, { method }),
        );
        await expectNext(response);
        expect(refreshProxySession).not.toHaveBeenCalled();
        expect(response.headers.get("cache-control")).toBe("private, no-store");
        expect(response.headers.get("referrer-policy")).toBe("no-referrer");
        expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
        expect(response.headers.get("set-cookie")).toBeNull();
        expect(response.cookies.getAll()).toStrictEqual([]);
      },
    );

    it("leaves the invite link leaf's cookie to that leaf", async () => {
      const response = await proxy(request(`/connect/mcp/${handle}`));
      expect(response.cookies.get("provena_client_connect")?.value).toBe(
        handle,
      );
      expect(refreshProxySession).not.toHaveBeenCalled();
    });

    it.each([
      "/connect/mcp/authorize",
      "/connect/mcp/authorize/",
      `/connect/mcp/authorize/${"h".repeat(42)}`,
      `/connect/mcp/authorize/${"h".repeat(44)}`,
      `/connect/mcp/authorize/${handle}/x`,
      `/connect/mcp/authorize/${handle}/`,
      `/connect/mcp/authorize/${"h".repeat(42)}!`,
      `/connect/mcp/authorize/${handle}/${handle}`,
      `/connect/mcp/authorize//${handle}`,
    ])("does not bypass auth for %s", async (pathname) => {
      const response = await proxy(request(pathname));
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toMatch(
        /^https:\/\/app\.provena\.test\/login\/?$/u,
      );
      expect(response.cookies.get("provena_client_connect")).toBeUndefined();
      expect(refreshProxySession).toHaveBeenCalledOnce();
    });
  });

  it.each([
    "/api/health",
    "/api/ready",
    "/api/slack/events",
    "/api/search-requests",
  ])(
    "preserves the %s operational contract without touching Auth",
    async (pathname) => {
      const response = await proxy(request(pathname));

      await expectNext(response);
      expect(refreshProxySession).not.toHaveBeenCalled();
      expect(response.headers.get("cache-control")).toBeNull();
    },
  );

  it.each([
    "/_next/static/app.js",
    "/brand/google-g.png",
    "/brand/provena-logo.svg",
    "/landing-assets/site.js",
    "/landing-assets/assets/heading.woff2",
    "/favicon.ico",
    "/robots.txt",
    "/sitemap.xml",
  ])("bypasses Auth for the static path %s", async (pathname) => {
    const response = await proxy(request(pathname));

    await expectNext(response);
    expect(refreshProxySession).not.toHaveBeenCalled();
  });

  it("keeps the production design system a bare no-store 404", async () => {
    vi.stubEnv("NODE_ENV", "production");

    const response = await proxy(request("/dev/design-system/internal"));

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("");
    expect(refreshProxySession).not.toHaveBeenCalled();
  });

  it("protects the development design system like a human page", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const response = await proxy(request("/dev/design-system"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://app.provena.test/login",
    );
    expect(response.headers.get("x-test-session-applied")).toBe("true");
  });

  it.each([
    "/",
    "/intelligence",
    "/login",
    "/not-authorized",
    "/auth/callback",
    "/privacy",
  ])("allows the public route %s after session handling", async (pathname) => {
    refreshProxySession.mockResolvedValue(session("unavailable"));

    const response = await proxy(request(pathname));

    await expectNext(response);
    expect(response.headers.get("x-test-session-applied")).toBe("true");
  });

  it("serves the public landing to anonymous visitors", async () => {
    const response = await proxy(request("/"));
    await expectNext(response);
    expect(response.headers.get("x-test-session-applied")).toBe("true");
  });

  it.each([
    "/privacy/",
    "/privacy/draft",
    "/privacy-policy",
    "/privacyX",
    "/intelligence/",
    "/intelligence/private",
  ])("keeps %s behind the login redirect", async (pathname) => {
    const response = await proxy(request(pathname));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toMatch(
      /^https:\/\/app\.provena\.test\/login\/?$/u,
    );
  });

  it("redirects an optimistic authenticated login request to the dashboard", async () => {
    refreshProxySession.mockResolvedValue(session("authenticated"));

    const response = await proxy(
      request("/login?next=https://attacker.invalid/steal"),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://app.provena.test/dashboard",
    );
    expect(response.headers.get("x-test-session-applied")).toBe("true");
  });

  it("does not replay an authenticated login mutation against the dashboard", async () => {
    refreshProxySession.mockResolvedValue(session("authenticated"));

    const response = await proxy(
      new NextRequest("https://app.provena.test/login", {
        method: "POST",
        body: "server-action-body",
      }),
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "https://app.provena.test/dashboard",
    );
  });

  it("redirects an anonymous human request to one fixed login path", async () => {
    const response = await proxy(
      request("/roles?next=https://attacker.invalid/steal#fragment"),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://app.provena.test/login",
    );
    expect(response.headers.get("x-test-session-applied")).toBe("true");
  });

  it("converts an anonymous protected mutation to a safe GET redirect", async () => {
    const response = await proxy(
      new NextRequest("https://app.provena.test/settings", {
        method: "POST",
        body: "sensitive-form-body",
      }),
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "https://app.provena.test/login",
    );
  });

  it.each([
    "/api",
    "/api/candidates",
    "/api/health/internal",
    "/api/slack",
    "/api/slack/events/other",
    "/api/search-requests/other",
    "/api/slack/events-private",
    "/api/slack/eventsX",
    "/api/slackish/events",
  ])("maps anonymous human API %s to JSON 401", async (pathname) => {
    const response = await proxy(request(pathname));

    expect(response.status).toBe(401);
    expect(response.headers.get("content-type")).toContain("application/json");
    await expect(response.json()).resolves.toEqual({
      status: "unauthenticated",
    });
  });

  it.each([
    ["/roles", 503, ""],
    ["/api/candidates", 503, '{"status":"unavailable"}'],
  ] as const)(
    "fails closed when Auth is unavailable for %s",
    async (pathname, status, body) => {
      refreshProxySession.mockResolvedValue(session("unavailable"));

      const response = await proxy(request(pathname));

      expect(response.status).toBe(status);
      expect(await response.text()).toBe(body);
      expect(response.headers.get("x-test-session-applied")).toBe("true");
    },
  );

  it.each(["/dashboard", "/roles", "/api/candidates"])(
    "passes an authenticated optimistic request for %s to the final guard",
    async (pathname) => {
      refreshProxySession.mockResolvedValue(session("authenticated"));

      const response = await proxy(request(pathname));

      await expectNext(response);
      expect(response.headers.get("x-test-session-applied")).toBe("true");
    },
  );
});

describe("proxy matcher", () => {
  it.each([
    "/",
    "/roles",
    "/api/new-route",
    "/api/health/internal",
    "/api/ready/internal",
    "/api/slack/events/other",
    "/api/search-requests/other",
    "/favicon.ico",
    "/robots.txt",
    "/sitemap.xml",
    "/faviconXico-private",
    "/robots.txt/private",
    "/sitemap.xml-secret",
    "/brand",
    "/brandish/private",
    "/landing-assets-extra/private",
    "/_next",
  ])("matches the guarded or explicitly classified path %s", (url) => {
    expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(
      true,
    );
  });

  it.each([
    "/api/health",
    "/api/ready",
    "/api/slack/events",
    "/api/search-requests",
    "/_next/static/chunks/app.js",
    "/_next/image",
    "/brand/google-g.png",
    "/brand/provena-logo.svg",
    "/landing-assets/styles.css",
  ])("excludes the static/framework path %s", (url) => {
    expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(
      false,
    );
  });
});
