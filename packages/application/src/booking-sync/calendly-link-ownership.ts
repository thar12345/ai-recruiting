export type CalendlyLinkOwnership = "owned" | "not_owned" | "unknown";

/**
 * Whether a Role's Calendly link is the connected user's own. Calendly's user
 * webhooks report only that user's events, so a team, round-robin, one-off
 * (`/d/...`) or another user's link books meetings Provena never hears about.
 * Owned means the link's path starts, segment by segment, with the path of the
 * user's scheduling URL. Calendly paths are case-insensitive, so are the
 * comparisons; the query and fragment are ignored. A link that is not on
 * calendly.com, or no known scheduling URL, is `unknown`.
 */
export function calendlyLinkOwnership(
  roleLink: string,
  connectedSchedulingUrl: string | null,
): CalendlyLinkOwnership {
  if (connectedSchedulingUrl === null) return "unknown";
  const link = calendlyPathSegments(roleLink);
  const owner = calendlyPathSegments(connectedSchedulingUrl);
  if (link === null || owner === null || owner.length === 0) return "unknown";
  if (link.length < owner.length) return "not_owned";
  return owner.every((segment, index) => link[index] === segment)
    ? "owned"
    : "not_owned";
}

/** The lowercased, non-empty path segments of a calendly.com URL, or null. */
function calendlyPathSegments(value: string): readonly string[] | null {
  const url = parseUrl(value.trim());
  if (url === null) return null;
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase().replace(/^www\./u, "");
  if (host !== "calendly.com" || url.port !== "") return null;
  if (url.username !== "" || url.password !== "") return null;
  return url.pathname
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => segment.toLowerCase());
}

function parseUrl(value: string): URL | null {
  if (value.length === 0) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//iu.test(value)
    ? value
    : `https://${value}`;
  try {
    return new URL(withScheme);
  } catch {
    return null;
  }
}
