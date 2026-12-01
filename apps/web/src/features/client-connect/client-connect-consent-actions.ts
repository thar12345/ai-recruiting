"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import {
  acceptClientConnection,
  declineClientConnectConsent,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { mcpAuthorizationResponseUrl } from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";
import { z } from "zod";

import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

import type {
  ClientConnectConsentErrorCode,
  ClientConnectConsentState,
} from "./client-connect-consent-action-state";
import {
  clearClientConnectInviteToken,
  createMcpAuthorizationCode,
  hashMcpAuthorizationHandle,
  mcpAuthorizationHandleSchema,
  readClientConnectInviteToken,
} from "./client-connect-consent.server";
import { loadClientConnectWebRuntime } from "./client-connect-runtime.server";
import { hashClientConnectToken } from "./client-connect-token.server";

const allowFields = z
  .object({
    handle: z.string(),
    contactName: z.string().max(400),
    contactTitle: z.string().max(400),
    companyName: z.string().max(400).optional(),
    companyDomain: z.string().max(512).optional(),
  })
  .strict();
const declineFields = z.object({ handle: z.string() }).strict();

function failed(
  code: ClientConnectConsentErrorCode,
): ClientConnectConsentState {
  return Object.freeze({ status: "error", code });
}

type AbsoluteLocation = `${string}:${string}`;

/** A redirect target with a scheme, which is all `redirect` accepts off site. */
function hasScheme(value: string): value is AbsoluteLocation {
  return value.includes(":");
}

/**
 * The posted keys, exactly: each scalar once, and `source` once per ticked
 * group. Anything else, or a value that is not text, is refused.
 */
function postedFields(
  form: FormData,
  scalars: readonly string[],
  repeated: readonly string[],
): Readonly<{ values: Record<string, string>; repeated: string[] }> | null {
  const keys = Array.from(new Set(form.keys())).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  const values: Record<string, string> = {};
  for (const key of keys) {
    if (repeated.includes(key)) continue;
    const posted = form.getAll(key);
    const [value] = posted;
    if (
      !scalars.includes(key) ||
      posted.length !== 1 ||
      typeof value !== "string"
    )
      return null;
    values[key] = value;
  }
  const many: string[] = [];
  for (const key of repeated) {
    for (const value of form.getAll(key)) {
      if (typeof value !== "string") return null;
      many.push(value);
    }
  }
  return { values, repeated: many };
}

/**
 * The client's Allow. The two capabilities are the handle in the form and the
 * invite cookie; no Member session exists here and none is read. Never logs,
 * and never returns, the handle, the cookie or the code.
 */
export async function acceptClientConnectConsentAction(
  _previous: ClientConnectConsentState,
  form: FormData,
): Promise<ClientConnectConsentState> {
  const posted = postedFields(
    form,
    ["handle", "contactName", "contactTitle", "companyName", "companyDomain"],
    ["source"],
  );
  const fields = allowFields.safeParse(posted?.values);
  if (posted === null || !fields.success) return failed("invalid");
  const handle = mcpAuthorizationHandleSchema.safeParse(fields.data.handle);
  const runtime = loadClientConnectWebRuntime();
  if (!handle.success || runtime === null) return failed("unavailable");
  if (posted.repeated.length === 0) return failed("no_source");

  let destination: AbsoluteLocation | null = null;
  let outcome: ClientConnectConsentState = failed("unavailable");
  let database: Database | undefined;
  try {
    const inviteToken = await readClientConnectInviteToken();
    if (inviteToken === null) return failed("invite_required");
    const code = createMcpAuthorizationCode();
    const correlationId = randomUUID();
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await acceptClientConnection(database, {
      handleHash: hashMcpAuthorizationHandle(handle.data),
      inviteTokenHash: hashClientConnectToken(inviteToken),
      contactName: fields.data.contactName,
      contactTitle: fields.data.contactTitle,
      companyName: fields.data.companyName,
      companyDomain: fields.data.companyDomain,
      sourceGroups: posted.repeated,
      codeHash: code.hash,
      correlationId,
    });
    switch (result.outcome) {
      case "connected":
        {
          const location = mcpAuthorizationResponseUrl(result.redirectUri, {
            code: code.code,
            state: result.state,
            issuer: runtime.issuer,
          });
          destination = hasScheme(location) ? location : null;
        }
        try {
          if (result.outboxEventId !== null)
            scheduleCommittedOutboxWake({
              correlationId,
              outboxEventId: result.outboxEventId,
            });
        } catch {
          /* The durable dispatcher also discovers this event. */
        }
        // The invite cookie stays: if the assistant never redeems this code, a
        // retry from the same client resumes the connection with it.
        break;
      case "needs_review":
        await clearClientConnectInviteToken().catch(() => undefined);
        outcome = Object.freeze({ status: "needs_review" });
        break;
      case "invalid_request":
        outcome = failed("invalid");
        break;
      case "invite_required":
        outcome = failed("invite_required");
        break;
      default:
        outcome = failed("unavailable");
    }
  } catch {
    outcome = failed("unavailable");
  } finally {
    await database?.close().catch(() => undefined);
  }
  // redirect throws, so it stays outside the try. Once the connection is
  // committed, a later failure must not turn it into an error page.
  if (destination !== null) redirect(destination);
  return outcome;
}

/** The client's Deny: consume the handle and send the assistant `access_denied`. */
export async function declineClientConnectConsentAction(
  _previous: ClientConnectConsentState,
  form: FormData,
): Promise<ClientConnectConsentState> {
  const posted = postedFields(form, ["handle"], []);
  const fields = declineFields.safeParse(posted?.values);
  if (posted === null || !fields.success) return failed("invalid");
  const handle = mcpAuthorizationHandleSchema.safeParse(fields.data.handle);
  const runtime = loadClientConnectWebRuntime();
  if (!handle.success || runtime === null) return failed("unavailable");

  let destination: AbsoluteLocation | null = null;
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await declineClientConnectConsent(
      database,
      hashMcpAuthorizationHandle(handle.data),
    );
    if (result.outcome === "declined") {
      const location = mcpAuthorizationResponseUrl(result.redirectUri, {
        error: "access_denied",
        state: result.state,
        issuer: runtime.issuer,
      });
      destination = hasScheme(location) ? location : null;
    }
  } catch {
    destination = null;
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (destination !== null) redirect(destination);
  return failed("unavailable");
}
