import "server-only";

import { createHash } from "node:crypto";
import { loadWebServerConfig } from "@provena/config/web-server";
import type { BookingProvider } from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { calcomOAuthCallbackSchema } from "@provena/integrations/calcom/ingress";
import { calendlyOAuthCallbackSchema } from "@provena/integrations/calendly/ingress";
import { googleCalendarOAuthCallbackSchema } from "@provena/integrations/google-calendar/ingress";
import type { z } from "zod";

import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

import {
  bookingConnectionPath,
  bookingOAuthReturns,
  type BookingOAuthReturn,
} from "./booking-oauth-return";
import {
  loadBookingWebRuntimes,
  type BookingProviderWebRuntime,
} from "./booking-runtime.server";
import { bookingTokenSchema } from "./booking-token.server";
import {
  otherProviderRefusalQuery,
  signInRefusalFor,
  type SignInRefusal,
} from "./booking-sync-view";

const noStore = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
} as const;

/** Each provider's redirect query: a code and state, or a refusal. */
type CallbackQuerySchema = z.ZodType<
  | Readonly<{ code: string; state: string }>
  | Readonly<{ error: string; state?: string | undefined }>
>;

const callbackQuerySchemas: Readonly<
  Partial<Record<BookingProvider, CallbackQuerySchema>>
> = Object.freeze({
  calcom: calcomOAuthCallbackSchema,
  calendly: calendlyOAuthCallbackSchema,
  google_calendar: googleCalendarOAuthCallbackSchema,
});

type CallbackStore = Pick<
  Database,
  "completeBookingOAuth" | "closeBookingOAuth" | "close"
>;

export type BookingCallbackDependencies = Readonly<{
  createStore: () => CallbackStore;
  runtime: (provider: BookingProvider) => BookingProviderWebRuntime | null;
  wake: typeof scheduleCommittedOutboxWake;
}>;

const production: BookingCallbackDependencies = Object.freeze({
  createStore: () =>
    createDatabase(loadWebServerConfig().databaseUrl, { runtime: "web" }),
  runtime: (provider: BookingProvider) =>
    loadBookingWebRuntimes()[provider] ?? null,
  wake: scheduleCommittedOutboxWake,
});

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [cookieName, ...rest] = part.trim().split("=");
    if (cookieName === name) {
      const parsed = bookingTokenSchema.safeParse(rest.join("="));
      return parsed.success ? parsed.data : null;
    }
  }
  return null;
}

function back(
  request: Request,
  oauthReturn: BookingOAuthReturn,
  token: string | null,
  refusal: "other_provider" | SignInRefusal | null,
): Response {
  const headers = new Headers(noStore);
  for (const path of [
    oauthReturn.callbackPath,
    ...oauthReturn.legacyCookiePaths,
  ])
    headers.append(
      "Set-Cookie",
      `${oauthReturn.cookie}=; Path=${path}; Max-Age=0; HttpOnly; SameSite=Lax`,
    );
  if (token === null) return new Response(null, { status: 400, headers });
  const location = new URL(bookingConnectionPath(token), request.url);
  if (refusal !== null)
    location.searchParams.set(otherProviderRefusalQuery.name, refusal);
  headers.set("Location", location.toString());
  return new Response(null, { status: 303, headers });
}

/**
 * A booking provider's OAuth redirect. The one-time code is encrypted and
 * stored for the worker to exchange: web never calls the provider. The state
 * is consumed once in SQL, only for the provider it was minted for; a
 * refused, replayed or expired callback changes nothing and sends the hiring
 * manager back to their link, which shows the stored state and, for a
 * provider's refusal, what it means.
 */
export function createHandleBookingCallback(
  provider: BookingProvider,
  dependencies: BookingCallbackDependencies = production,
) {
  const oauthReturn = bookingOAuthReturns[provider];
  const querySchema = callbackQuerySchemas[provider];
  if (oauthReturn === undefined || querySchema === undefined)
    throw new Error("booking_callback_unsupported_provider");
  /** Best effort: an unclosed state only lapses, and may later read as an
   * admin block. */
  async function closeRefusedSignIn(
    chosen: BookingProvider,
    state: string,
  ): Promise<boolean> {
    let store: CallbackStore | undefined;
    try {
      store = dependencies.createStore();
      return (
        (await store.closeBookingOAuth(
          chosen,
          createHash("sha256").update(state).digest("hex"),
        )) === "closed"
      );
    } catch {
      /* The refusal is still shown. */
      return false;
    } finally {
      await store?.close().catch(() => undefined);
    }
  }
  return async function handle(request: Request): Promise<Response> {
    const token = readCookie(request, oauthReturn.cookie);
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const parsed = querySchema.safeParse(query);
    const runtime = dependencies.runtime(provider);
    if (parsed.success && "error" in parsed.data) {
      const { state } = parsed.data;
      if (state !== undefined) await closeRefusedSignIn(provider, state);
      return back(
        request,
        oauthReturn,
        token,
        signInRefusalFor(parsed.data.error),
      );
    }
    if (!parsed.success || !("code" in parsed.data) || runtime === null)
      return back(request, oauthReturn, token, null);
    let otherProvider = false;
    let completed = false;
    let store: CallbackStore | undefined;
    try {
      store = dependencies.createStore();
      const result = await store.completeBookingOAuth(provider, {
        stateHash: createHash("sha256").update(parsed.data.state).digest("hex"),
        codeEnvelope: runtime.cipher.encrypt(
          "authorization_code",
          parsed.data.code,
        ),
      });
      otherProvider = result.outcome === "already_connected_other_provider";
      completed = result.outcome !== "unavailable";
      if (
        result.outcome === "accepted" &&
        result.outboxEventId !== null &&
        result.correlationId !== null
      )
        dependencies.wake({
          correlationId: result.correlationId,
          outboxEventId: result.outboxEventId,
        });
    } catch {
      /* The link shows whatever was stored; nothing here is retried. */
    } finally {
      await store?.close().catch(() => undefined);
    }
    // A code that came back after its state expired, or that could not be
    // stored, leaves the state open; closing it shows a failed sign-in
    // rather than reading later as an admin block. A state already used (a
    // reloaded callback) closes nothing and shows the stored state.
    const failed =
      !completed &&
      !otherProvider &&
      (await closeRefusedSignIn(provider, parsed.data.state));
    return back(
      request,
      oauthReturn,
      token,
      otherProvider
        ? otherProviderRefusalQuery.value
        : failed
          ? "failed"
          : null,
    );
  };
}
