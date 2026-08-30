import { type NextRequest, NextResponse } from "next/server";

import { refreshProxySession } from "@/lib/supabase/proxy-session";

const operationalPaths = new Set(["/api/health", "/api/ready"]);
const authTransitionPaths = new Set(["/auth/callback", "/not-authorized"]);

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

  if (isStaticPath(pathname) || operationalPaths.has(pathname)) {
    return NextResponse.next();
  }

  if (isDesignSystem(pathname) && process.env.NODE_ENV !== "development") {
    return new NextResponse(null, {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const session = await refreshProxySession(request);
  const isApi = isHumanApi(pathname);

  if (pathname === "/login") {
    return session.applyTo(
      session.state === "authenticated"
        ? fixedRedirect(
            request,
            "/roles",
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
  matcher: ["/((?!_next/|brand/).*)"],
};
