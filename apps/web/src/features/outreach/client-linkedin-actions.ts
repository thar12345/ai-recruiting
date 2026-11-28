"use server";
import "server-only";
import { randomUUID } from "node:crypto";
import { createDatabase, type Database } from "@provena/database";
import { loadWebServerConfig } from "@provena/config/web-server";
import { revalidatePath } from "next/cache";
import { normalizeSuppressionLinkedInUrl } from "@provena/domain";
import { z } from "zod";
import { requireActiveMember } from "@/lib/auth/require-member";
import { createClientMailboxToken } from "./client-mailbox-token.server";
import type { ClientLinkedInMutationState } from "./client-linkedin-view";
const scope = {
  companyId: z.uuid(),
  roleId: z.uuid(),
  idempotencyKey: z.uuid(),
};
const schema = z.discriminatedUnion("action", [
  z
    .object({
      ...scope,
      action: z.literal("invite"),
      expectedProfileUrl: z.url().max(2048),
      senderTitle: z.string().trim().max(200),
      proxyCountryCode: z.string().regex(/^[A-Z]{2}$/u),
    })
    .strict(),
  z
    .object({
      ...scope,
      action: z.literal("revoke"),
      invitationId: z.uuid(),
      lockVersion: z
        .string()
        .regex(/^(?:0|[1-9][0-9]{0,8})$/u)
        .transform(Number),
    })
    .strict(),
]);
export async function commandClientLinkedInAction(
  _previous: ClientLinkedInMutationState,
  form: FormData,
): Promise<ClientLinkedInMutationState> {
  const entries = [...form.entries()].filter(
    ([key]) => !key.startsWith("$ACTION_"),
  );
  if (new Set(entries.map(([key]) => key)).size !== entries.length)
    return { status: "error", code: "invalid" };
  const parsed = schema.safeParse(Object.fromEntries(entries));
  if (!parsed.success) return { status: "error", code: "invalid" };
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    const config = loadWebServerConfig();
    if (parsed.data.action === "invite" && !config.heyReachConnectionEnabled)
      return { status: "error", code: "workspace_unavailable" };
    database = createDatabase(config.databaseUrl, { runtime: "web" });
    const input = parsed.data;
    const normalizedProfile =
      input.action === "invite"
        ? normalizeSuppressionLinkedInUrl(input.expectedProfileUrl)
        : null;
    if (normalizedProfile && !normalizedProfile.ok)
      return { status: "error", code: "invalid" };
    const token = input.action === "invite" ? createClientMailboxToken() : null;
    const result = await database.commandClientLinkedInInvitation(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      {
        action: input.action,
        companyId: input.companyId,
        roleId: input.roleId,
        invitationId: input.action === "revoke" ? input.invitationId : null,
        expectedLockVersion: input.action === "revoke" ? input.lockVersion : 0,
        expectedProfileUrl: normalizedProfile?.ok
          ? `https://www.${normalizedProfile.value.normalizedValue}/`
          : null,
        senderTitle: input.action === "invite" ? input.senderTitle : null,
        proxyCountryCode:
          input.action === "invite" ? input.proxyCountryCode : null,
        tokenHash: token?.hash ?? null,
        idempotencyKey: input.idempotencyKey,
        correlationId: randomUUID(),
      },
    );
    if (result.outcome !== "accepted") {
      switch (result.outcome) {
        case "actor_forbidden":
        case "not_found":
          return { status: "error", code: "forbidden" };
        case "state_conflict":
        case "idempotency_conflict":
          return { status: "error", code: "conflict" };
        case "invalid_request":
          return { status: "error", code: "invalid" };
        case "workspace_unavailable":
          return { status: "error", code: "workspace_unavailable" };
        default:
          return { status: "error", code: "unavailable" };
      }
    }
    try {
      revalidatePath(`/roles/${input.roleId}/outreach`);
    } catch {
      /* The invitation already exists. */
    }
    return {
      status: "success",
      invitationId: result.invitationId,
      lockVersion: result.lockVersion,
      ...(token ? { token: token.token } : {}),
    };
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

const attachSchema = z
  .object({
    companyId: z.uuid(),
    roleId: z.uuid(),
    senderAccountId: z.uuid(),
    senderTitle: z.string().trim().max(200),
    lockVersion: z
      .string()
      .regex(/^(?:0|[1-9][0-9]{0,8})$/u)
      .transform(Number),
    idempotencyKey: z.uuid(),
  })
  .strict();
export async function attachClientLinkedInSenderAction(
  _previous: ClientLinkedInMutationState,
  form: FormData,
): Promise<ClientLinkedInMutationState> {
  const entries = [...form.entries()].filter(
    ([key]) => !key.startsWith("$ACTION_"),
  );
  if (new Set(entries.map(([key]) => key)).size !== entries.length)
    return { status: "error", code: "invalid" };
  const parsed = attachSchema.safeParse(Object.fromEntries(entries));
  if (!parsed.success) return { status: "error", code: "invalid" };
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    const config = loadWebServerConfig();
    if (!config.heyReachConnectionEnabled)
      return { status: "error", code: "workspace_unavailable" };
    database = createDatabase(config.databaseUrl, { runtime: "web" });
    const input = parsed.data;
    const result = await database.attachClientLinkedInSender(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      {
        companyId: input.companyId,
        roleId: input.roleId,
        senderAccountId: input.senderAccountId,
        senderTitle: input.senderTitle,
        expectedLockVersion: input.lockVersion,
        idempotencyKey: input.idempotencyKey,
        correlationId: randomUUID(),
      },
    );
    if (result.outcome !== "accepted")
      return {
        status: "error",
        code:
          result.outcome === "actor_forbidden" || result.outcome === "not_found"
            ? "forbidden"
            : result.outcome === "invalid_request"
              ? "invalid"
              : result.outcome === "workspace_unavailable"
                ? "workspace_unavailable"
                : "conflict",
      };
    try {
      revalidatePath(`/roles/${input.roleId}/outreach`);
    } catch {
      /* The binding already exists. */
    }
    return {
      status: "success",
      invitationId: result.senderAccountId,
      lockVersion: result.lockVersion,
    };
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
