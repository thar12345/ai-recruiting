"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import {
  disconnectClientConnection,
  narrowClientConnectionSources,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import {
  clientConnectionDisconnectReasons,
  clientContextSourceGroups,
} from "@provena/domain";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  DisconnectClientConnectionState,
  NarrowClientConnectionSourcesState,
} from "./client-connection-action-state";

const lockVersion = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,15})$/u)
  .transform(Number);
const disconnectFields = z
  .object({
    companyId: z.uuid(),
    connectionId: z.uuid(),
    reason: z.enum(clientConnectionDisconnectReasons),
    expectedLockVersion: lockVersion,
  })
  .strict();
const narrowFields = z
  .object({
    companyId: z.uuid(),
    connectionId: z.uuid(),
    expectedLockVersion: lockVersion,
  })
  .strict();
const keptSources = z
  .array(z.enum(clientContextSourceGroups))
  .min(1)
  .refine((groups) => new Set(groups).size === groups.length);

/**
 * The posted keys, exactly: each scalar once, and each repeated key as many
 * times as it was ticked. Any other key, or a value that is not text, is
 * refused.
 */
function postedFields(
  form: FormData,
  scalars: readonly string[],
  repeated: string | null,
): Readonly<{ values: Record<string, string>; repeated: string[] }> | null {
  const values: Record<string, string> = {};
  for (const key of new Set(form.keys())) {
    if (key.startsWith("$ACTION_") || key === repeated) continue;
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
  if (repeated !== null) {
    for (const value of form.getAll(repeated)) {
      if (typeof value !== "string") return null;
      many.push(value);
    }
  }
  return { values, repeated: many };
}

/**
 * No Member screen calls this yet; MC-24 and MC-26 move it into a `/v2`
 * `-actions.ts`. The actor always comes from the session, never the form.
 */
export async function disconnectClientConnectionAction(
  _previous: DisconnectClientConnectionState,
  form: FormData,
): Promise<DisconnectClientConnectionState> {
  const actor = await requireActiveMember();
  const posted = postedFields(
    form,
    ["companyId", "connectionId", "reason", "expectedLockVersion"],
    null,
  );
  const parsed = disconnectFields.safeParse(posted?.values);
  if (!parsed.success) return { status: "error", code: "invalid" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await disconnectClientConnection(database, {
      actor: { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      companyId: parsed.data.companyId,
      connectionId: parsed.data.connectionId,
      reason: parsed.data.reason,
      expectedLockVersion: parsed.data.expectedLockVersion,
      correlationId: randomUUID(),
    });
    switch (result.outcome) {
      case "disconnected":
        return { status: "success" };
      case "actor_forbidden":
        return { status: "error", code: "forbidden" };
      case "not_found":
        return { status: "error", code: "not_found" };
      case "stale":
        return { status: "error", code: "stale" };
      case "already_inactive":
        return { status: "error", code: "already_inactive" };
      case "invalid_request":
        return { status: "error", code: "invalid" };
      default:
        return { status: "error", code: "unavailable" };
    }
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/** Posts the full set of source groups to keep, as one `source` field each. */
export async function narrowClientConnectionSourcesAction(
  _previous: NarrowClientConnectionSourcesState,
  form: FormData,
): Promise<NarrowClientConnectionSourcesState> {
  const actor = await requireActiveMember();
  const posted = postedFields(
    form,
    ["companyId", "connectionId", "expectedLockVersion"],
    "source",
  );
  const parsed = narrowFields.safeParse(posted?.values);
  const sources = keptSources.safeParse(posted?.repeated);
  if (!parsed.success || !sources.success)
    return { status: "error", code: "invalid" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await narrowClientConnectionSources(database, {
      actor: { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      companyId: parsed.data.companyId,
      connectionId: parsed.data.connectionId,
      sourceGroups: sources.data,
      expectedLockVersion: parsed.data.expectedLockVersion,
      correlationId: randomUUID(),
    });
    switch (result.outcome) {
      case "narrowed":
        return { status: "success", changed: true };
      case "unchanged":
        return { status: "success", changed: false };
      case "actor_forbidden":
        return { status: "error", code: "forbidden" };
      case "not_found":
        return { status: "error", code: "not_found" };
      case "stale":
        return { status: "error", code: "stale" };
      case "inactive":
        return { status: "error", code: "inactive" };
      case "cannot_widen":
        return { status: "error", code: "cannot_widen" };
      case "invalid_request":
        return { status: "error", code: "invalid" };
      default:
        return { status: "error", code: "unavailable" };
    }
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
