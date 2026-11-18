"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActiveMember } from "@/lib/auth/require-member";
import type {
  ClientMailboxMutationState,
  ClientMailboxRemediationState,
} from "./client-mailbox-view";
import { createClientMailboxToken } from "./client-mailbox-token.server";

const identity = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((value) => !/\p{C}/u.test(value));
const scope = {
  companyId: z.uuid(),
  roleId: z.union([z.uuid(), z.literal("").transform(() => null)]),
  idempotencyKey: z.uuid(),
};
const inviteSchema = z
  .object({
    ...scope,
    email: z
      .email()
      .max(254)
      .transform((value) => value.toLowerCase()),
    firstName: identity,
    lastName: identity,
    title: identity,
  })
  .strict();
const resource = {
  ...scope,
  resourceId: z.uuid(),
  expectedLockVersion: z
    .string()
    .regex(/^(?:0|[1-9][0-9]*)$/u)
    .transform(Number)
    .pipe(z.number().int().nonnegative().safe()),
};
const mutationSchema = z.discriminatedUnion("action", [
  z
    .object({
      ...resource,
      roleId: z.uuid(),
      action: z.literal("assign"),
      followupPolicy: z.enum(["finish", "stop"]),
    })
    .strict(),
  z
    .object({ ...resource, roleId: z.uuid(), action: z.literal("attach") })
    .strict(),
  z.object({ ...resource, action: z.enum(["revoke", "disconnect"]) }).strict(),
  z
    .object({
      ...resource,
      action: z.literal("resolve_remediation"),
      remediationResolution: z.enum([
        "account_removed",
        "preexisting_account_retained",
      ]),
    })
    .strict(),
]);

function fields(form: FormData): unknown {
  const keys = Array.from(form.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (keys.some((key) => form.getAll(key).length !== 1)) return null;
  return Object.fromEntries(keys.map((key) => [key, form.get(key)]));
}

function refusal(outcome: string): ClientMailboxMutationState {
  switch (outcome) {
    case "actor_forbidden":
      return { status: "error", code: "forbidden" };
    case "invalid_request":
      return { status: "error", code: "invalid" };
    case "not_found":
      return { status: "error", code: "not_found" };
    case "state_conflict":
    case "idempotency_conflict":
      return { status: "error", code: "conflict" };
    case "mailbox_in_use":
      return { status: "error", code: "mailbox_in_use" };
    case "provider_unavailable":
      return { status: "error", code: "provider_unavailable" };
    case "address_in_use":
      return { status: "error", code: "ownership_conflict" };
    default:
      return { status: "error", code: "unavailable" };
  }
}

async function refreshRole(roleId: string | null): Promise<void> {
  try {
    if (roleId !== null) revalidatePath(`/roles/${roleId}/outreach`);
    revalidatePath("/companies/[companyId]", "page");
  } catch {
    /* The stored command remains successful. */
  }
}

export async function createClientMailboxInvitationAction(
  _previous: ClientMailboxMutationState,
  form: FormData,
): Promise<ClientMailboxMutationState> {
  const actor = await requireActiveMember();
  const parsed = inviteSchema.safeParse(fields(form));
  if (!parsed.success) return { status: "error", code: "invalid" };
  let database: Database | undefined;
  try {
    const connect = createClientMailboxToken();
    const admin = createClientMailboxToken();
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.commandClientMailbox(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      {
        ...parsed.data,
        action: "invite",
        resourceId: null,
        expectedLockVersion: 0,
        correlationId: randomUUID(),
        tokenHash: connect.hash,
        adminTokenHash: admin.hash,
      },
    );
    if (result.outcome !== "accepted") return refusal(result.outcome);
    await refreshRole(parsed.data.roleId);
    return {
      status: "success",
      connectionPath: `/connect/email/${connect.token}`,
      adminHelpPath: `/connect/email/admin/${admin.token}`,
    };
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export async function mutateClientMailboxAction(
  _previous: ClientMailboxMutationState,
  form: FormData,
): Promise<ClientMailboxMutationState> {
  const actor = await requireActiveMember();
  const parsed = mutationSchema.safeParse(fields(form));
  if (!parsed.success) return { status: "error", code: "invalid" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.commandClientMailbox(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      { ...parsed.data, correlationId: randomUUID() },
    );
    if (result.outcome !== "accepted") return refusal(result.outcome);
    await refreshRole(parsed.data.roleId);
    return { status: "success" };
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export async function loadClientMailboxRemediationAction(
  _previous: ClientMailboxRemediationState,
  form: FormData,
): Promise<ClientMailboxRemediationState> {
  const actor = await requireActiveMember();
  const parsed = z
    .object({ invitationId: z.uuid() })
    .strict()
    .safeParse(fields(form));
  if (!parsed.success) return { status: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadClientMailboxRemediation(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      parsed.data.invitationId,
    );
    return result.outcome === "loaded"
      ? { status: "ready", view: result }
      : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
