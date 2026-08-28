interface SentryRequest {
  cookies?: unknown;
  data?: unknown;
  headers?: Record<string, string>;
  query_string?: unknown;
  url?: string;
}

interface SentryUser {
  email?: string;
  ip_address?: string;
  username?: string;
}

interface SentryEventShape {
  request?: SentryRequest;
  user?: SentryUser;
}

const sensitiveHeaders = new Set([
  "authorization",
  "cookie",
  "proxy-authorization",
  "set-cookie",
  "x-api-key",
]);

function safeHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (headers === undefined) return undefined;

  return Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => !sensitiveHeaders.has(name.toLowerCase()),
    ),
  );
}

/** Remove transport bodies, credentials, and direct user identifiers before export. */
export function scrubSentryEvent<T extends object>(event: T): T {
  const source = event as T & SentryEventShape;
  const request =
    source.request === undefined
      ? undefined
      : {
          ...source.request,
          cookies: undefined,
          data: undefined,
          headers: safeHeaders(source.request.headers),
          query_string: undefined,
          url: source.request.url?.split(/[?#]/u, 1)[0],
        };
  const user =
    source.user === undefined
      ? undefined
      : {
          ...source.user,
          email: undefined,
          ip_address: undefined,
          username: undefined,
        };

  return {
    ...source,
    ...(request === undefined ? {} : { request }),
    ...(user === undefined ? {} : { user }),
  } as T;
}
