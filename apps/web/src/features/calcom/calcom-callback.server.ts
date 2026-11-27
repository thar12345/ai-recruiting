import "server-only";

import { createHash } from "node:crypto";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { calcomOAuthCallbackSchema } from "@provena/integrations/calcom/ingress";

import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

import { calcomConnectCookie } from "./calcom-cookie";
import { loadCalcomWebRuntime } from "./calcom-runtime.server";
import { calcomTokenSchema } from "./calcom-token.server";

const noStore = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
} as const;

type CallbackStore = Pick<Database, "completeCalcomOAuth" | "close">;

export type CalcomCallbackDependencies = Readonly<{
  createStore: () => CallbackStore;
  runtime: typeof loadCalcomWebRuntime;
  wake: typeof scheduleCommittedOutboxWake;
}>;

const production: CalcomCallbackDependencies = Object.freeze({
  createStore: () =>
    createDatabase(loadWebServerConfig().databaseUrl, { runtime: "web" }),
  runtime: loadCalcomWebRuntime,
  wake: scheduleCommittedOutboxWake,
});

function readCookie(request: Request): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === calcomConnectCookie) {
      const parsed = calcomTokenSchema.safeParse(rest.join("="));
      return parsed.success ? parsed.data : null;
    }
  }
  return null;
}

function back(request: Request, token: string | null): Response {
  const headers = new Headers(noStore);
  headers.append(
    "Set-Cookie",
    `${calcomConnectCookie}=; Path=/connect/calcom; Max-Age=0; HttpOnly; SameSite=Lax`,
  );
  if (token === null) return new Response(null, { status: 400, headers });
  headers.set(
    "Location",
    new URL(`/connect/calcom/${token}`, request.url).toString(),
  );
  return new Response(null, { status: 303, headers });
}

/**
 * cal.com's OAuth redirect. The one-time code is encrypted and stored for the
 * worker to exchange: web never calls cal.com. The state is consumed once in
 * SQL; a refused, replayed or expired callback changes nothing and sends the
 * hiring manager back to their link, which shows the stored state.
 */
export function createHandleCalcomCallback(
  dependencies: CalcomCallbackDependencies = production,
) {
  return async function handle(request: Request): Promise<Response> {
    const token = readCookie(request);
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const parsed = calcomOAuthCallbackSchema.safeParse(query);
    const runtime = dependencies.runtime();
    if (!parsed.success || !("code" in parsed.data) || runtime === null)
      return back(request, token);
    let store: CallbackStore | undefined;
    try {
      store = dependencies.createStore();
      const result = await store.completeCalcomOAuth(
        createHash("sha256").update(parsed.data.state).digest("hex"),
        runtime.cipher.encrypt("authorization_code", parsed.data.code),
      );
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
    return back(request, token);
  };
}
