"use server";

import "server-only";

import { createHash } from "node:crypto";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import {
  calcomApiKeySchema,
  calcomAuthorizationUrl,
  createCalcomOAuthAttempt,
} from "@provena/integrations/calcom/ingress";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

import { calcomConnectCookie } from "./calcom-cookie";
import { loadCalcomWebRuntime } from "./calcom-runtime.server";
import { calcomTokenSchema, hashCalcomToken } from "./calcom-token.server";
import type { PublicCalcomState } from "./calcom-view";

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
    revalidatePath(`/connect/calcom/${token}`);
  } catch {
    /* The stored command stays successful. */
  }
}

/** The link token is the capability: these entry points never accept a
 * Member, Company or connection id as a substitute. */
export async function submitCalcomApiKeyAction(
  _previous: PublicCalcomState,
  form: FormData,
): Promise<PublicCalcomState> {
  const raw = exactFields(form, ["token", "apiKey"]);
  const token = calcomTokenSchema.safeParse(
    (raw as { token?: unknown } | null)?.token,
  );
  if (!token.success) return { status: "error", code: "unavailable" };
  const key = calcomApiKeySchema.safeParse(
    (raw as { apiKey?: unknown } | null)?.apiKey,
  );
  if (!key.success) return { status: "error", code: "invalid_key" };
  const runtime = loadCalcomWebRuntime();
  if (runtime === null) return { status: "error", code: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.submitCalcomApiKey(
      hashCalcomToken(token.data),
      runtime.cipher.encrypt("api_key", key.data),
    );
    if (result.outcome === "unavailable")
      return { status: "error", code: "unavailable" };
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

export async function startCalcomOAuthAction(
  _previous: PublicCalcomState,
  form: FormData,
): Promise<PublicCalcomState> {
  const token = calcomTokenSchema.safeParse(
    (exactFields(form, ["token"]) as { token?: unknown } | null)?.token,
  );
  const runtime = loadCalcomWebRuntime();
  if (!token.success || runtime?.oauth == null)
    return { status: "error", code: "unavailable" };
  const attempt = createCalcomOAuthAttempt();
  let database: Database | undefined;
  let accepted = false;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.beginCalcomOAuth(
      hashCalcomToken(token.data),
      createHash("sha256").update(attempt.state).digest("hex"),
      runtime.cipher.encrypt("pkce_verifier", attempt.verifier),
    );
    accepted = result.outcome === "accepted";
  } catch {
    accepted = false;
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (!accepted) return { status: "error", code: "unavailable" };
  // The callback is a fixed URL, so the link token travels in a short-lived,
  // path-scoped cookie to bring the hiring manager back to their own page.
  (await cookies()).set(calcomConnectCookie, token.data, {
    httpOnly: true,
    maxAge: 600,
    path: "/connect/calcom",
    sameSite: "lax",
    secure: runtime.oauth.redirectUri.startsWith("https://"),
  });
  redirect(
    calcomAuthorizationUrl({
      clientId: runtime.oauth.clientId,
      redirectUri: runtime.oauth.redirectUri,
      state: attempt.state,
      challenge: attempt.challenge,
    }),
  );
}

export async function disconnectCalcomPublicAction(
  _previous: PublicCalcomState,
  form: FormData,
): Promise<PublicCalcomState> {
  const token = calcomTokenSchema.safeParse(
    (exactFields(form, ["token"]) as { token?: unknown } | null)?.token,
  );
  if (!token.success) return { status: "error", code: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.disconnectCalcomByInvitation(
      hashCalcomToken(token.data),
    );
    if (result.outcome !== "accepted")
      return { status: "error", code: "unavailable" };
    if (result.outboxEventId !== null && result.correlationId !== null)
      scheduleCommittedOutboxWake({
        correlationId: result.correlationId,
        outboxEventId: result.outboxEventId,
      });
    refreshLink(token.data);
    return { status: "disconnected" };
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
