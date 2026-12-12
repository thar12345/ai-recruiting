import { type NextRequest, NextResponse } from "next/server";

import {
  clientConnectCookie,
  clientConnectCookieMaxAgeSeconds,
  clientConnectCookiePath,
} from "@/features/client-connect/client-connect-cookie";

const operationalPaths = new Set(["/api/health", "/api/ready"]);
/**
 * Slack posts here with no Member session; the route authenticates every
 * request itself by signature over the raw body, and a session redirect or
 * JSON 401 would answer Slack's retry loop instead.
 */
const providerIngressPaths = new Set(["/api/slack/events"]);
const publicIntakePaths = new Set(["/api/search-requests"]);
const publicSessionPaths = new Set([
  "/",
  "/auth/callback",
  "/intelligence",
  "/not-authorized",
  "/privacy",
]);

function hasPathPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isStaticPath(pathname: string): boolean {
  return (
    hasPathPrefix(pathname, "/_next") ||
    hasPathPrefix(pathname, "/brand") ||
    hasPathPrefix(pathname, "/landing-assets") ||
    pathname === "/favicon.ico" ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml"
  );
}

function isHumanApi(pathname: string): boolean {
  return hasPathPrefix(pathname, "/api");
}

function isDesignSystem(pathname: string): boolean {
  return hasPathPrefix(pathname, "/dev/design-system");
}

function fixedRedirect(
  request: NextRequest,
  pathname: string,
  status: 303 | 307 = 307,
): NextResponse {
  const destination = request.nextUrl.clone();
  destination.pathname = pathname;
  destination.search = "";
  destination.hash = "";
  return NextResponse.redirect(destination, status);
}

function unavailableResponse(isApi: boolean): NextResponse {
  return isApi
    ? NextResponse.json({ status: "unavailable" }, { status: 503 })
    : new NextResponse(null, { status: 503 });
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const pathname = request.nextUrl.pathname;

  if (
    isStaticPath(pathname) ||
    operationalPaths.has(pathname) ||
    providerIngressPaths.has(pathname) ||
    publicIntakePaths.has(pathname)
  ) {
    return NextResponse.next();
  }

  // These exact leaves use distinct, expiring database capabilities rather
  // than a Provena Member session. No prefix opens other product routes.
  if (
    /^\/connect\/(?:email\/(?:admin\/)?|linkedin\/)[A-Za-z0-9_-]{43}$/u.test(
      pathname,
    ) ||
    /^\/connect\/calcom\/(?:[A-Za-z0-9_-]{43}|callback)$/u.test(pathname) ||
    pathname === "/connect/calendly/callback" ||
    /^\/connect\/calendar\/[A-Za-z0-9_-]{43}$/u.test(pathname) ||
    pathname === "/connect/google-calendar/callback" ||
    // The consent page for an assistant sign-in. Its two capabilities are the
    // handle in the path and the cookie the client connect leaf set, so this
    // leaf sets no cookie of its own.
    /^\/connect\/mcp\/authorize\/[A-Za-z0-9_-]{43}$/u.test(pathname)
  ) {
    const response = NextResponse.next();
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  }

  // The client connect leaf also binds the browser to the link it opened.
  // Server Components cannot set cookies, so the proxy does. Lax, not Strict:
  // the consent page is reached through a cross-site redirect from Claude, and
  // a Strict cookie is not sent on that navigation.
  const clientConnect = /^\/connect\/mcp\/([A-Za-z0-9_-]{43})$/u.exec(pathname);
  if (clientConnect !== null) {
    const response = NextResponse.next();
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    if (request.method === "GET" || request.method === "HEAD") {
      response.cookies.set(clientConnectCookie, clientConnect[1]!, {
        httpOnly: true,
        maxAge: clientConnectCookieMaxAgeSeconds,
        path: clientConnectCookiePath,
        sameSite: "lax",
        secure: request.nextUrl.protocol === "https:",
      });
    }
    return response;
  }

  if (request.nextUrl.hostname === "provena-web-production.vercel.app") {
    const appUrl = new URL("https://useprovena.ai");
    if (pathname === "/login") {
      appUrl.pathname = "/login";
      return NextResponse.redirect(appUrl, 303);
    }
    // Keep the OAuth exchange on the host that received the verifier cookie.
    if (
      (request.method === "GET" || request.method === "HEAD") &&
      !isHumanApi(pathname) &&
      pathname !== "/auth/callback"
    ) {
      appUrl.pathname = pathname;
      appUrl.search = request.nextUrl.search;
      return NextResponse.redirect(appUrl, 307);
    }
  }

  if (isDesignSystem(pathname) && process.env.NODE_ENV !== "development") {
    return new NextResponse(null, {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const { refreshProxySession } = await import("@/lib/supabase/proxy-session");
  const session = await refreshProxySession(request);
  const isApi = isHumanApi(pathname);

  if (pathname === "/login") {
    return session.applyTo(
      session.state === "authenticated"
        ? fixedRedirect(
            request,
            "/dashboard",
            request.method === "GET" || request.method === "HEAD" ? 307 : 303,
          )
        : NextResponse.next({ request }),
    );
  }

  if (publicSessionPaths.has(pathname)) {
    return session.applyTo(NextResponse.next({ request }));
  }

  if (session.state === "unavailable") {
    return session.applyTo(unavailableResponse(isApi));
  }

  if (session.state === "anonymous") {
    return session.applyTo(
      isApi
        ? NextResponse.json({ status: "unauthenticated" }, { status: 401 })
        : fixedRedirect(
            request,
            "/login",
            request.method === "GET" || request.method === "HEAD" ? 307 : 303,
          ),
    );
  }

  return session.applyTo(NextResponse.next({ request }));
}

export const config = {
  matcher: [
    "/((?!_next/|brand/|landing-assets/|api/health$|api/ready$|api/slack/events$|api/search-requests$).*)",
  ],
};
