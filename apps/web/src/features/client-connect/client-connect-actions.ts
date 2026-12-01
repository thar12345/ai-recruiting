"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import {
  createClientConnectInvitation,
  revokeClientConnectInvitation,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  ClientConnectInviteState,
  ClientConnectRevokeState,
} from "./client-connect-action-state";
import { loadClientConnectWebRuntime } from "./client-connect-runtime.server";
import { createClientConnectToken } from "./client-connect-token.server";

const contact = {
  contactEmail: z.email().max(254),
  contactName: z.string().max(200).optional(),
  idempotencyKey: z.uuid(),
};
const inviteSchema = z.union([
  z.object({ ...contact, companyId: z.uuid() }).strict(),
  z
    .object({
      ...contact,
      proposedCompanyName: z.string().min(1).max(200),
      trainingUse: z.enum(["allowed", "denied"]),
    })
    .strict(),
]);
const revokeSchema = z.object({ invitationId: z.uuid() }).strict();

function fields(form: FormData): unknown {
  const keys = Array.from(form.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (keys.some((key) => form.getAll(key).length !== 1)) return null;
  return Object.fromEntries(keys.map((key) => [key, form.get(key)]));
}

/** No Member screen calls this yet. The actor always comes from the session. */
export async function createClientConnectInvitationAction(
  _previous: ClientConnectInviteState,
  form: FormData,
): Promise<ClientConnectInviteState> {
  const actor = await requireActiveMember();
  const parsed = inviteSchema.safeParse(fields(form));
  if (!parsed.success) return { status: "error", code: "invalid" };
  // A link is useless if the page cannot say where to connect.
  if (loadClientConnectWebRuntime() === null)
    return { status: "error", code: "unavailable" };
  const input = parsed.data;
  let database: Database | undefined;
  try {
    const link = createClientConnectToken();
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await createClientConnectInvitation(database, {
      actor: { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      company:
        "companyId" in input
          ? { kind: "existing", companyId: input.companyId }
          : {
              kind: "new",
              name: input.proposedCompanyName,
              trainingUse: input.trainingUse,
            },
      contactEmail: input.contactEmail,
      contactName: input.contactName ?? null,
      tokenHash: link.hash,
      idempotencyKey: input.idempotencyKey,
      correlationId: randomUUID(),
    });
    switch (result.outcome) {
      case "accepted":
        return {
          status: "success",
          connectionPath: `/connect/mcp/${link.token}`,
        };
      case "actor_forbidden":
        return { status: "error", code: "forbidden" };
      case "not_found":
        return { status: "error", code: "not_found" };
      case "company_exists":
        return { status: "error", code: "company_exists" };
      case "idempotency_conflict":
        return { status: "error", code: "conflict" };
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

export async function revokeClientConnectInvitationAction(
  _previous: ClientConnectRevokeState,
  form: FormData,
): Promise<ClientConnectRevokeState> {
  const actor = await requireActiveMember();
  const parsed = revokeSchema.safeParse(fields(form));
  if (!parsed.success) return { status: "error", code: "invalid" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await revokeClientConnectInvitation(database, {
      actor: { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      invitationId: parsed.data.invitationId,
      correlationId: randomUUID(),
    });
    switch (result.outcome) {
      case "accepted":
        return { status: "success" };
      case "already_closed":
        return { status: "error", code: "conflict" };
      case "actor_forbidden":
        return { status: "error", code: "forbidden" };
      case "not_found":
        return { status: "error", code: "not_found" };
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
