import { bookingConnectionPath } from "./booking-oauth-return";

const tokenPattern = /^[A-Za-z0-9_-]{43}$/u;

/**
 * Links sent before the page moved name `/connect/calcom/<token>`. They keep
 * working by sending the browser to the same link on `/connect/calendar`. The
 * Location is relative, so no request header chooses where a bearer link
 * points.
 */
export function redirectLegacyCalcomLink(token: string): Response {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
  });
  if (!tokenPattern.test(token))
    return new Response(null, { status: 404, headers });
  headers.set("Location", bookingConnectionPath(token));
  return new Response(null, { status: 307, headers });
}
