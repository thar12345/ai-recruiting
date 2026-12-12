"use server";

import "server-only";

import { createHash } from "node:crypto";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  bookingProviderSchema,
  type BookingProvider,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { createBookingOAuthAttempt } from "@provena/integrations/booking-sync/ingress";
import { calcomApiKeySchema } from "@provena/integrations/calcom/ingress";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

import {
  bookingConnectionPath,
  bookingOAuthReturns,
} from "./booking-oauth-return";
import { loadBookingWebRuntimes } from "./booking-runtime.server";
import { bookingTokenSchema, hashBookingToken } from "./booking-token.server";
import type { PublicBookingState } from "./booking-sync-view";

type LinkStore = Pick<Database, "loadBookingInvitation">;

function exactFields(form: FormData, expected: readonly string[]): unknown {
  const keys = Array.from(form.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== expected.length ||
    keys.some((key) => !expected.includes(key) || form.getAll(key).length !== 1)
  )
    return null;
  return Object.fromEntries(keys.map((key) => [key, form.get(key)]));
}

function refreshLink(token: string): void {
  try {
    revalidatePath(bookingConnectionPath(token));
  } catch {
    /* The stored command stays successful. */
  }
}

/** Names the provider that holds the hiring manager, for the refusal. */
async function otherProviderRefusal(
  database: LinkStore,
  tokenHash: string,
  chosen: BookingProvider,
): Promise<PublicBookingState | null> {
  const invitation = await database.loadBookingInvitation(tokenHash);
  if (invitation.outcome !== "loaded") return null;
  const live = invitation.liveProvider;
  return live === null || live === chosen
    ? null
    : {
        status: "error",
        code: "already_connected_other_provider",
        liveProvider: live,
      };
}

/** The link token is the capability: these entry points never accept a
 * Member, Company or connection id as a substitute. */
export async function submitCalcomApiKeyAction(
  _previous: PublicBookingState,
  form: FormData,
): Promise<PublicBookingState> {
  const raw = exactFields(form, ["token", "apiKey"]);
  const token = bookingTokenSchema.safeParse(
    (raw as { token?: unknown } | null)?.token,
  );
  if (!token.success) return { status: "error", code: "unavailable" };
  const key = calcomApiKeySchema.safeParse(
    (raw as { apiKey?: unknown } | null)?.apiKey,
  );
  if (!key.success) return { status: "error", code: "invalid_key" };
  const runtime = loadBookingWebRuntimes().calcom;
  if (runtime === undefined || !runtime.apiKey)
    return { status: "error", code: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const tokenHash = hashBookingToken(token.data);
    const result = await database.submitCalcomApiKey(
      tokenHash,
      runtime.cipher.encrypt("api_key", key.data),
    );
    // The key door answers `unavailable` while another provider is live.
    if (result.outcome === "unavailable")
      return (
        (await otherProviderRefusal(database, tokenHash, "calcom")) ?? {
          status: "error",
          code: "unavailable",
        }
      );
    if (
      result.outcome === "accepted" &&
      result.outboxEventId !== null &&
      result.correlationId !== null
    )
      scheduleCommittedOutboxWake({
        correlationId: result.correlationId,
        outboxEventId: result.outboxEventId,
      });
    refreshLink(token.data);
    return { status: "pending" };
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export async function startBookingOAuthAction(
  _previous: PublicBookingState,
  form: FormData,
): Promise<PublicBookingState> {
  const raw = exactFields(form, ["token", "provider"]) as {
    token?: unknown;
    provider?: unknown;
  } | null;
  const token = bookingTokenSchema.safeParse(raw?.token);
  const provider = bookingProviderSchema.safeParse(raw?.provider);
  if (!token.success || !provider.success)
    return { status: "error", code: "unavailable" };
  const runtime = loadBookingWebRuntimes()[provider.data];
  const oauthReturn = bookingOAuthReturns[provider.data];
  if (runtime?.oauth == null || oauthReturn === undefined)
    return { status: "error", code: "unavailable" };
  const attempt = createBookingOAuthAttempt();
  let database: Database | undefined;
  let outcome: PublicBookingState | "accepted" = {
    status: "error",
    code: "unavailable",
  };
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const tokenHash = hashBookingToken(token.data);
    const result = await database.beginBookingOAuth(provider.data, {
      tokenHash,
      stateHash: createHash("sha256").update(attempt.state).digest("hex"),
      verifierEnvelope: runtime.cipher.encrypt(
        "pkce_verifier",
        attempt.verifier,
      ),
    });
    if (result.outcome === "accepted") outcome = "accepted";
    else if (result.outcome === "already_connected_other_provider")
      outcome = (await otherProviderRefusal(
        database,
        tokenHash,
        provider.data,
      )) ?? {
        status: "error",
        code: "already_connected_other_provider",
        liveProvider: null,
      };
  } catch {
    /* Reported as unavailable below. */
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (outcome !== "accepted") return outcome;
  // The callback is a fixed URL, so the link token travels in a short-lived
  // cookie that only that callback receives.
  (await cookies()).set(oauthReturn.cookie, token.data, {
    httpOnly: true,
    maxAge: 600,
    path: oauthReturn.callbackPath,
    sameSite: "lax",
    secure: runtime.oauth.redirectUri.startsWith("https://"),
  });
  redirect(runtime.oauth.authorizationUrl(attempt.state, attempt.verifier));
}

export async function disconnectBookingPublicAction(
  _previous: PublicBookingState,
  form: FormData,
): Promise<PublicBookingState> {
  const token = bookingTokenSchema.safeParse(
    (exactFields(form, ["token"]) as { token?: unknown } | null)?.token,
  );
  if (!token.success) return { status: "error", code: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const tokenHash = hashBookingToken(token.data);
    // Disconnecting revokes the link, after which it no longer reads, so the
    // provider the confirmation names is read first. That read only names the
    // provider; it never stands in the way of the disconnect.
    const invitation = await database
      .loadBookingInvitation(tokenHash)
      .catch(() => null);
    const result = await database.disconnectBookingByInvitation(tokenHash);
    if (result.outcome !== "accepted")
      return { status: "error", code: "unavailable" };
    if (result.outboxEventId !== null && result.correlationId !== null)
      scheduleCommittedOutboxWake({
        correlationId: result.correlationId,
        outboxEventId: result.outboxEventId,
      });
    refreshLink(token.data);
    return {
      status: "disconnected",
      provider: invitation?.outcome === "loaded" ? invitation.provider : null,
    };
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
