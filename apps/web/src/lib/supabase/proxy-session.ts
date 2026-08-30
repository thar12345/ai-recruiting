import {
  createServerClient,
  serializeCookieHeader,
  type CookieMethodsServer,
  type CookieOptions,
} from "@supabase/ssr";
import {
  isAuthApiError,
  isAuthError,
  isAuthSessionMissingError,
} from "@supabase/supabase-js";
import { webPublicConfig } from "@provena/config/web-public";
import type { NextRequest, NextResponse } from "next/server";

import { authCookieOptions } from "@/lib/supabase/auth-cookie-options";

type CookieMutation = Readonly<{
  name: string;
  options: CookieOptions;
  value: string;
}>;

export type ProxySessionState = "authenticated" | "anonymous" | "unavailable";

export type RefreshedProxySession = Readonly<{
  applyTo: (response: NextResponse) => NextResponse;
  state: ProxySessionState;
}>;

type ProxyCookieBridge = Readonly<{
  applyTo: (response: NextResponse) => NextResponse;
  cookies: CookieMethodsServer;
}>;

const authenticatedUserIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function appendCacheDirective(current: string, directive: string): string {
  const directives = current
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  if (!directives.some((value) => value.toLowerCase() === directive)) {
    directives.push(directive);
  }

  return directives.join(", ");
}

function privateNoStore(current: string | null): string {
  const withPrivate = appendCacheDirective(current ?? "", "private");
  return appendCacheDirective(withPrivate, "no-store");
}

/**
 * Collect every Supabase cookie command and response header so a later
 * redirect or JSON response can replace NextResponse.next without losing the
 * refreshed session.
 */
export function createProxyCookieBridge(
  request: NextRequest,
): ProxyCookieBridge {
  const cookieMutations: CookieMutation[] = [];
  const responseHeaders = new Map<string, string>();

  const cookies: CookieMethodsServer = {
    getAll() {
      return request.cookies.getAll();
    },
    setAll(cookiesToSet, headers) {
      for (const cookie of cookiesToSet) {
        request.cookies.set(cookie.name, cookie.value);
        cookieMutations.push(
          Object.freeze({
            ...cookie,
            options: Object.freeze({ ...cookie.options }),
          }),
        );
      }

      for (const [name, value] of Object.entries(headers)) {
        responseHeaders.set(name, value);
      }
    },
  };

  return Object.freeze({
    applyTo(response: NextResponse): NextResponse {
      for (const [name, value] of responseHeaders) {
        response.headers.set(name, value);
      }

      for (const { name, options, value } of cookieMutations) {
        response.headers.append(
          "Set-Cookie",
          serializeCookieHeader(name, value, options),
        );
      }

      response.headers.set(
        "Cache-Control",
        privateNoStore(response.headers.get("Cache-Control")),
      );
      return response;
    },
    cookies,
  });
}

function isAuthenticatedSubject(subject: unknown): subject is string {
  return (
    typeof subject === "string" && authenticatedUserIdPattern.test(subject)
  );
}

function isInvalidLocalSession(error: unknown): boolean {
  return (
    isAuthSessionMissingError(error) ||
    (isAuthError(error) && error.name === "AuthInvalidJwtError") ||
    (isAuthApiError(error) && [400, 401, 403].includes(error.status))
  );
}

/** Refresh and cryptographically verify only the optimistic Auth session. */
export async function refreshProxySession(
  request: NextRequest,
): Promise<RefreshedProxySession> {
  const bridge = createProxyCookieBridge(request);

  try {
    const supabase = createServerClient(
      webPublicConfig.supabaseUrl,
      webPublicConfig.supabasePublishableKey,
      {
        cookieOptions: authCookieOptions(
          webPublicConfig.appEnv === "staging" ||
            webPublicConfig.appEnv === "production",
        ),
        cookies: bridge.cookies,
      },
    );
    const { data, error } = await supabase.auth.getClaims();
    const state: ProxySessionState =
      error === null
        ? isAuthenticatedSubject(data?.claims.sub)
          ? "authenticated"
          : "anonymous"
        : isInvalidLocalSession(error)
          ? "anonymous"
          : "unavailable";

    return Object.freeze({ applyTo: bridge.applyTo, state });
  } catch {
    return Object.freeze({
      applyTo: bridge.applyTo,
      state: "unavailable" as const,
    });
  }
}
