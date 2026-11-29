import type { McpClientKind } from "@provena/application";
import type { McpOAuthErrorCode } from "@provena/contracts";

import { readBoundedBody } from "./bounded-body";

const noStore = { "Cache-Control": "no-store" } as const;

export type McpOAuthEndpoint =
  | "protected_resource"
  | "authorization_server"
  | "register"
  | "authorize"
  | "token"
  | "revoke";

/** With the gate off, or the configuration unusable, nothing answers. */
export function notFound(): Response {
  return new Response(null, { status: 404, headers: noStore });
}

export function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  return Response.json(body, {
    status,
    headers: { ...noStore, ...extraHeaders },
  });
}

/** A token response is never cached anywhere (RFC 6749 section 5.1). */
export function tokenJsonResponse(body: unknown): Response {
  return jsonResponse(body, 200, { Pragma: "no-cache" });
}

/** The standard error body. It never carries free text, so it cannot echo input. */
export function oauthErrorResponse(
  error: McpOAuthErrorCode,
  status: 400 | 401 | 503,
): Response {
  return jsonResponse({ error }, status, { Pragma: "no-cache" });
}

export function emptyResponse(status: 200 | 500): Response {
  return new Response(null, { status, headers: noStore });
}

export function redirectResponse(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      ...noStore,
      Location: location,
      "Referrer-Policy": "no-referrer",
    },
  });
}

/** The redirect that returns an authorize error to the client, with `state` and `iss`. */
export function redirectErrorLocation(
  redirectUri: string,
  error: McpOAuthErrorCode,
  state: string | null,
  issuer: string,
): string {
  const url = new URL(redirectUri);
  url.searchParams.set("error", error);
  if (state !== null) url.searchParams.set("state", state);
  url.searchParams.set("iss", issuer);
  return url.toString();
}

const errorPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign-in unavailable</title>
</head>
<body>
<main>
<h1>This sign-in cannot continue</h1>
<p>Go back to the assistant you were connecting and start again. If it keeps failing, ask the person who invited you for a new link.</p>
</main>
</body>
</html>
`;

/**
 * The page a person sees when the client or its redirect cannot be trusted.
 * It is one fixed string: nothing the request said is shown, and the browser
 * is never sent anywhere from it.
 */
export function errorPageResponse(status: 400 | 503): Response {
  return new Response(errorPage, {
    status,
    headers: {
      ...noStore,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export type McpOAuthFormResult =
  | Readonly<{ ok: true; parameters: Readonly<Record<string, string>> }>
  | Readonly<{ ok: false }>;

function mediaType(request: Request): string {
  return (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ??
    ""
  );
}

/**
 * An `application/x-www-form-urlencoded` body of at most `maximumBytes`. A
 * parameter sent twice is refused, because which value wins would be a choice
 * an attacker could make.
 */
export async function readFormBody(
  request: Request,
  maximumBytes: number,
): Promise<McpOAuthFormResult> {
  if (mediaType(request) !== "application/x-www-form-urlencoded") {
    return { ok: false };
  }
  const body = await readBoundedBody(request, maximumBytes);
  if (!body.ok) return { ok: false };
  const parameters: Record<string, string> = Object.create(null) as Record<
    string,
    string
  >;
  for (const [name, value] of new URLSearchParams(body.text)) {
    if (name in parameters) return { ok: false };
    parameters[name] = value;
  }
  return { ok: true, parameters };
}

export type McpOAuthJsonResult =
  Readonly<{ ok: true; value: unknown }> | Readonly<{ ok: false }>;

/** A JSON body of at most `maximumBytes`. */
export async function readJsonBody(
  request: Request,
  maximumBytes: number,
): Promise<McpOAuthJsonResult> {
  if (mediaType(request) !== "application/json") return { ok: false };
  const body = await readBoundedBody(request, maximumBytes);
  if (!body.ok) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(body.text) as unknown };
  } catch {
    return { ok: false };
  }
}

export type McpOAuthLogEntry = Readonly<{
  endpoint: McpOAuthEndpoint;
  /** A closed code: an OAuth error, a page reason or `ok`. Never a value from the request. */
  outcome: string;
  status: number;
  clientKind: McpClientKind | null;
  correlationId: string;
}>;
