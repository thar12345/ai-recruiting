// A long path segment with a digit, mixed case or no hyphen is an API key or
// token (Inngest ingests events at `/e/<event key>`), a UUID or number is a
// record identifier, and a segment with `%`, `@` or `=` is an encoded or plain
// email address or a padded token (Instantly addresses an account by its
// percent-encoded email). Readable hyphenated route words and short file names
// stay.
const opaquePathSegment =
  /^(?:(?=.*\d)[A-Za-z0-9_~-]{16,}|(?=.*[A-Z])[A-Za-z0-9_]{16,}|[A-Za-z0-9_~]{32,}|\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[^/]*[%@=][^/]*|[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})$/u;
const absoluteUrl = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)([\s\S]*)$/iu;
const uuid =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu;

export function collapseUuids(value: string): string {
  return value.replace(uuid, "[id]");
}

function withoutQueryAndFragment(value: string): string {
  const queryStart = value.indexOf("?");
  const fragmentStart = value.indexOf("#");
  const candidates = [queryStart, fragmentStart].filter((index) => index >= 0);
  return candidates.length === 0
    ? value
    : value.slice(0, Math.min(...candidates));
}

function templatePath(path: string): string {
  // Capability routes must not depend on token entropy heuristics: every valid
  // base64url token, including one containing only letters and hyphens, is secret.
  const withoutConnectionCapabilities = path
    .replace(
      /(^|\/)connect\/(email(?:\/admin)?|linkedin)\/[^/]+/gu,
      "$1connect/$2/[id]",
    )
    .replace(
      /(^|\/)connect\/calcom\/(?!callback(?:$|[/?#]))[^/]+/gu,
      "$1connect/calcom/[id]",
    )
    // Calendly has only its callback; any other leaf is treated as a token.
    .replace(
      /(^|\/)connect\/calendly\/(?!callback(?:$|[/?#]))[^/]+/gu,
      "$1connect/calendly/[id]",
    )
    .replace(/(^|\/)connect\/calendar\/[^/]+/gu, "$1connect/calendar/[id]")
    .replace(
      /(^|\/)connect\/mcp\/authorize\/[^/]+/gu,
      "$1connect/mcp/authorize/[id]",
    )
    .replace(
      /(^|\/)connect\/mcp\/(?!authorize(?:$|[/?#]))[^/]+/gu,
      "$1connect/mcp/[id]",
    )
    .replace(
      /(^|\/)api\/v2\/oauth\/session\/status\/[^/]+/gu,
      "$1api/v2/oauth/session/status/[id]",
    );
  return collapseUuids(withoutConnectionCapabilities)
    .split("/")
    .map((segment) => (opaquePathSegment.test(segment) ? "[id]" : segment))
    .join("/");
}

/** `scheme://host` of an absolute URL without credentials or port. */
export function urlOrigin(value: string): string | undefined {
  const match = absoluteUrl.exec(value);
  if (match === null) return undefined;
  const [, scheme = "", authority = ""] = match;
  return `${scheme}${authority.slice(authority.lastIndexOf("@") + 1)}`;
}

/** `host` of an absolute URL without credentials or port. */
export function urlHost(value: string): string | undefined {
  const origin = urlOrigin(value);
  return origin?.slice(origin.indexOf("//") + 2).split(":")[0];
}

/**
 * Drop credentials, the query and the fragment, and template identifier and
 * credential path segments.
 */
export function scrubUrl(value: string): string {
  const url = withoutQueryAndFragment(value);
  const match = absoluteUrl.exec(url);
  if (match === null) return templatePath(url);
  const [, , , path = ""] = match;
  return `${urlOrigin(url)}${templatePath(path)}`;
}

/** Absolute URLs reduce to their origin, relative ones to a templated path. */
export function scrubUrlToOrigin(value: string): string {
  return urlOrigin(value) ?? scrubUrl(value);
}

/**
 * Scrub a name that is a URL or path, optionally after an HTTP method
 * (`GET https://host/path?query`). Returns undefined for any other text.
 */
export function scrubUrlLabel(value: string): string | undefined {
  const match = /^((?:[A-Z]+ )?)((?:[a-z][a-z0-9+.-]*:\/\/|\/)\S*)/u.exec(
    value,
  );
  if (match === null) return undefined;
  const [, method = "", url = ""] = match;
  return `${method}${scrubUrl(url)}`;
}
