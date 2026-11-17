import { type NextRequest, NextResponse } from "next/server";

const operationalPaths = new Set(["/api/health", "/api/ready"]);
/**
 * Slack posts here with no Member session; the route authenticates every
 * request itself by signature over the raw body, and a session redirect or
 * JSON 401 would answer Slack's retry loop instead.
 */
const providerIngressPaths = new Set(["/api/slack/events"]);
const landingSessionPath = "/auth/landing-session";
const authTransitionPaths = new Set([
  "/auth/callback",
  landingSessionPath,
  "/not-authorized",
]);

function hasPathPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isStaticPath(pathname: string): boolean {
  return (
    hasPathPrefix(pathname, "/_next") ||
    hasPathPrefix(pathname, "/brand") ||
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
    (pathname === landingSessionPath && request.method === "HEAD")
  ) {
    return NextResponse.next();
  }

  // These exact leaves use distinct, expiring database capabilities rather
  // than a Provena Member session. Neither prefix opens other product routes.
  if (/^\/connect\/email\/(?:admin\/)?[A-Za-z0-9_-]{43}$/u.test(pathname)) {
    const response = NextResponse.next();
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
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
            "/",
            request.method === "GET" || request.method === "HEAD" ? 307 : 303,
          )
        : NextResponse.next({ request }),
    );
  }

  if (authTransitionPaths.has(pathname)) {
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
  matcher: ["/((?!_next/|brand/|api/health$|api/ready$|api/slack/events$).*)"],
};
