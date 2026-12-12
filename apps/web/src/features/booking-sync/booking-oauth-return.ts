import type { BookingProvider } from "@provena/contracts";

export type BookingOAuthReturn = Readonly<{
  /** The provider's registered redirect path. */
  callbackPath: string;
  /** Holds the private link token across the sign-in round trip only. */
  cookie: string;
  /** Paths an earlier build scoped the same cookie to; the callback clears them. */
  legacyCookiePaths: readonly string[];
}>;

/**
 * Where each provider's sign-in returns. The cookie is scoped to that one
 * callback: a `/connect` path would also send the link token to every other
 * connect page.
 */
export const bookingOAuthReturns: Readonly<
  Partial<Record<BookingProvider, BookingOAuthReturn>>
> = Object.freeze({
  calcom: Object.freeze({
    callbackPath: "/connect/calcom/callback",
    cookie: "provena_calcom_connect",
    legacyCookiePaths: Object.freeze(["/connect/calcom"]),
  }),
  calendly: Object.freeze({
    callbackPath: "/connect/calendly/callback",
    cookie: "provena_calendly_connect",
    legacyCookiePaths: Object.freeze([]),
  }),
  google_calendar: Object.freeze({
    callbackPath: "/connect/google-calendar/callback",
    cookie: "provena_google_calendar_connect",
    legacyCookiePaths: Object.freeze([]),
  }),
});

/** The hiring manager's page for a private link. */
export function bookingConnectionPath(token: string): string {
  return `/connect/calendar/${token}`;
}

/**
 * The address a Member sends. It stays on the cal.com path, which this build
 * redirects to the page above and an earlier build serves directly, so a link
 * sent now still opens if web is rolled back. Links move to
 * `bookingConnectionPath` once no rollback target lacks that page.
 */
export function sharedBookingLinkPath(token: string): string {
  return `/connect/calcom/${token}`;
}
