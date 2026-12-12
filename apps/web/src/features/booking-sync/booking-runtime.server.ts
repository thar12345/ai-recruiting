import "server-only";

import { createHash } from "node:crypto";
import type { BookingSecretCipher } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { bookingProviders, type BookingProvider } from "@provena/contracts";
import { createBookingSecretCipher } from "@provena/integrations/booking-sync/ingress";
import { calcomAuthorizationUrl } from "@provena/integrations/calcom/ingress";
import {
  buildCalendlyAuthorizeUrl,
  calendlyCodeChallenge,
} from "@provena/integrations/calendly/ingress";
import { googleCalendarAuthorizeUrl } from "@provena/integrations/google-calendar/ingress";

import { bookingOAuthReturns } from "./booking-oauth-return";

type WebServerConfig = ReturnType<typeof loadWebServerConfig>;

export type BookingProviderWebRuntime = Readonly<{
  provider: BookingProvider;
  /** Encrypts under this provider's own key. */
  cipher: BookingSecretCipher;
  /** Whether the provider takes a pasted API key (cal.com only). */
  apiKey: boolean;
  oauth: Readonly<{
    redirectUri: string;
    /** The provider's consent URL for one attempt. A provider that sends a
     * PKCE challenge derives it from `verifier`; cal.com sends none. */
    authorizationUrl: (state: string, verifier: string) => `https://${string}`;
  }> | null;
}>;

export type BookingWebRuntimes = Readonly<
  Partial<Record<BookingProvider, BookingProviderWebRuntime>>
>;

/**
 * cal.com needs its encryption key: without it cal.com is not offered and
 * nothing is stored. OAuth is offered only when its client pair is set; web
 * never uses the client secret beyond its presence.
 */
function calcomRuntime(
  config: WebServerConfig,
): BookingProviderWebRuntime | null {
  if (config.calcomTokenEncryptionKey === undefined) return null;
  const callback = bookingOAuthReturns.calcom;
  const oauth = config.calcomOAuth;
  const redirectUri =
    callback === undefined
      ? null
      : new URL(callback.callbackPath, config.appOrigin).toString();
  return Object.freeze({
    provider: "calcom",
    cipher: createBookingSecretCipher("calcom", [
      { version: 1, key: config.calcomTokenEncryptionKey },
    ]),
    apiKey: true,
    oauth:
      oauth === undefined || redirectUri === null
        ? null
        : Object.freeze({
            redirectUri,
            authorizationUrl: (state: string) =>
              calcomAuthorizationUrl({
                clientId: oauth.clientId,
                redirectUri,
                state,
              }),
          }),
  });
}

/**
 * Calendly connects by OAuth alone, so it is offered only with its client
 * pair, which the config sets only beside a valid key. The consent URL
 * carries the S256 challenge of the attempt's verifier; the verifier itself
 * stays encrypted in the database until the worker exchanges the code.
 */
function calendlyRuntime(
  config: WebServerConfig,
): BookingProviderWebRuntime | null {
  const key = config.calendlyTokenEncryptionKey;
  const oauth = config.calendlyOAuth;
  const callback = bookingOAuthReturns.calendly;
  if (key === undefined || oauth === undefined || callback === undefined)
    return null;
  const redirectUri = new URL(
    callback.callbackPath,
    config.appOrigin,
  ).toString();
  return Object.freeze({
    provider: "calendly",
    cipher: createBookingSecretCipher("calendly", [{ version: 1, key }]),
    apiKey: false,
    oauth: Object.freeze({
      redirectUri,
      authorizationUrl: (state: string, verifier: string) =>
        buildCalendlyAuthorizeUrl({
          clientId: oauth.clientId,
          redirectUri,
          state,
          codeChallenge: calendlyCodeChallenge(verifier),
        }),
    }),
  });
}

/**
 * Google Calendar is offered only when its encryption key and its OAuth
 * client pair are both set: it has no pasted key, so without the pair there
 * is nothing to offer. The consent URL carries the S256 challenge of the
 * verifier stored with the attempt.
 */
function googleCalendarRuntime(
  config: WebServerConfig,
): BookingProviderWebRuntime | null {
  const key = config.googleCalendarTokenEncryptionKey;
  const oauth = config.googleCalendarOAuth;
  const callback = bookingOAuthReturns.google_calendar;
  if (key === undefined || oauth === undefined || callback === undefined)
    return null;
  const redirectUri = new URL(
    callback.callbackPath,
    config.appOrigin,
  ).toString();
  return Object.freeze({
    provider: "google_calendar",
    cipher: createBookingSecretCipher("google_calendar", [{ version: 1, key }]),
    apiKey: false,
    oauth: Object.freeze({
      redirectUri,
      authorizationUrl: (state: string, verifier: string) =>
        googleCalendarAuthorizeUrl({
          clientId: oauth.clientId,
          redirectUri,
          state,
          codeChallenge: createHash("sha256")
            .update(verifier)
            .digest("base64url"),
        }),
    }),
  });
}

const builders: Readonly<
  Partial<
    Record<
      BookingProvider,
      (config: WebServerConfig) => BookingProviderWebRuntime | null
    >
  >
> = Object.freeze({
  calcom: calcomRuntime,
  calendly: calendlyRuntime,
  google_calendar: googleCalendarRuntime,
});

/**
 * Every booking provider this deployment can offer, keyed by provider. A
 * provider whose configuration is missing or unreadable is left out, so it is
 * never offered.
 */
export function loadBookingWebRuntimes(): BookingWebRuntimes {
  let config: WebServerConfig;
  try {
    config = loadWebServerConfig();
  } catch {
    return Object.freeze({});
  }
  const runtimes: Partial<Record<BookingProvider, BookingProviderWebRuntime>> =
    {};
  for (const provider of bookingProviders) {
    try {
      const runtime = builders[provider]?.(config) ?? null;
      if (runtime !== null) runtimes[provider] = runtime;
    } catch {
      /* A provider with an unusable key is not offered. */
    }
  }
  return Object.freeze(runtimes);
}

/** The offered providers in a stable order. */
export function offeredBookingProviders(
  runtimes: BookingWebRuntimes,
): readonly BookingProviderWebRuntime[] {
  return bookingProviders.flatMap((provider) => {
    const runtime = runtimes[provider];
    return runtime === undefined ? [] : [runtime];
  });
}
