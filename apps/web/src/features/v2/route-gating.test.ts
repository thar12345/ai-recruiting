// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest, type NextResponse } from "next/server";

import type {
  ProxySessionState,
  RefreshedProxySession,
} from "@/lib/supabase/proxy-session";

const refreshProxySession = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase/proxy-session", () => ({ refreshProxySession }));

import { config, proxy } from "@/proxy";

function session(state: ProxySessionState): RefreshedProxySession {
  return {
    applyTo(response: NextResponse) {
      return response;
    },
    state,
  };
}

function request(pathname: string): NextRequest {
  return new NextRequest(`https://app.provena.test${pathname}`);
}

describe("the proxy session gate on /v2", () => {
  beforeEach(() => {
    refreshProxySession.mockReset();
  });

  it.each([
    "/v2",
    "/v2/settings",
    "/v2/clients",
    "/v2/clients/anything",
    "/v2/roles/anything",
  ])("matches %s so the proxy runs", (pathname) => {
    expect(unstable_doesMiddlewareMatch({ config, url: pathname })).toBe(true);
  });

  it.each(["/v2", "/v2/settings"])(
    "sends an anonymous visitor to %s to the login page",
    async (pathname) => {
      refreshProxySession.mockResolvedValue(session("anonymous"));

      const response = await proxy(request(pathname));

      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(
        "https://app.provena.test/login",
      );
    },
  );

  it.each(["/v2", "/v2/settings"])(
    "answers 503 for %s while the session check is unavailable",
    async (pathname) => {
      refreshProxySession.mockResolvedValue(session("unavailable"));

      const response = await proxy(request(pathname));

      expect(response.status).toBe(503);
    },
  );

  it.each(["/v2", "/v2/settings"])(
    "lets a signed-in Member through to %s",
    async (pathname) => {
      refreshProxySession.mockResolvedValue(session("authenticated"));

      const response = await proxy(request(pathname));

      expect(response.status).toBe(200);
      expect(response.headers.get("x-middleware-next")).toBe("1");
    },
  );
});
