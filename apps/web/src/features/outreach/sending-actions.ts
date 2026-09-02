"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  claimSendingInbox,
  launchCampaign,
  orderSendingDomain,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { type SendingMutationState } from "@/features/outreach/sending-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";

const maximumPostgresBigint = BigInt("9223372036854775807");
const maximumInboxes = 10;
const maximumNameLength = 120;
const maximumSignatureLength = 2_000;
const maximumDomainLength = 253;

const orderInputSchema = z
  .object({
    domainName: z.string().min(1).max(maximumDomainLength),
    idempotencyKey: z.uuid(),
    localParts: z
      .string()
      .min(1)
      .max(maximumInboxes * (64 + 1))
      .transform((value) =>
        value
          .split(",")
          .map((part) => part.trim())
          .filter((part) => part !== ""),
      )
      .refine(
        (parts) => parts.length >= 1 && parts.length <= maximumInboxes,
        "at least one and at most ten inboxes",
      ),
    roleId: z.uuid(),
    senderDisplayName: z.string().min(1).max(maximumNameLength),
    signatureText: z.string().min(1).max(maximumSignatureLength),
  })
  .strict();

const launchInputSchema = z
  .object({
    campaignId: z.uuid(),
    lockVersion: z
      .string()
      .regex(/^(?:0|[1-9][0-9]{0,18})$/u)
      .transform((value) => BigInt(value))
      .refine((value) => value <= maximumPostgresBigint),
    roleId: z.uuid(),
  })
  .strict();

function exactFormData(
  formData: FormData,
  expectedKeys: ReadonlySet<string>,
): Record<string, FormDataEntryValue> | null {
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== expectedKeys.size ||
    keys.some(
      (key) => !expectedKeys.has(key) || formData.getAll(key).length !== 1,
    )
  ) {
    return null;
  }

  return Object.fromEntries(keys.map((key) => [key, formData.get(key)!]));
}

async function executeSendingCommand<T>(
  operation: (database: Database) => Promise<T>,
): Promise<T | null> {
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await operation(database);
    await database.close();
    return result;
  } catch {
    await database?.close().catch(() => undefined);
    return null;
  }
}

function state(
  value: Exclude<SendingMutationState, { status: "idle" }>,
): SendingMutationState {
  return Object.freeze(value);
}

function revalidateOutreach(roleId: string): void {
  revalidatePath(`/roles/${roleId}/outreach`);
}

/**
 * PRD V1-OUT-1. The confirmation writes durable intent and appends the outbox
 * row that will later cause the provider order. It makes no provider call, and
 * the idempotency key the form carries means a double submit re-reads the first
 * order rather than ordering a second domain.
 */
export async function orderSendingDomainAction(
  _previousState: SendingMutationState,
  formData: FormData,
): Promise<SendingMutationState> {
  const actor = await requireActiveMember();
  const input = orderInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "domainName",
        "idempotencyKey",
        "localParts",
        "roleId",
        "senderDisplayName",
        "signatureText",
      ]),
    ),
  );
  if (!input.success) return state({ code: "invalid-order", status: "error" });

  const result = await executeSendingCommand((database) =>
    orderSendingDomain(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      domainName: input.data.domainName,
      idempotencyKey: input.data.idempotencyKey,
      localParts: input.data.localParts,
      roleId: input.data.roleId,
      senderDisplayName: input.data.senderDisplayName,
      signatureText: input.data.signatureText,
    }),
  );
  if (result === null) return state({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    switch (result.error.code) {
      case "outreach_role_not_found":
        return state({ code: "not-found", status: "error" });
      case "domain_already_ordered":
        return state({ code: "domain-already-ordered", status: "error" });
      case "inbox_local_part_invalid":
        return state({ code: "inbox-local-part-invalid", status: "error" });
      case "inbox_required":
        return state({ code: "inbox-required", status: "error" });
      case "invalid_order_request":
        return state({ code: "invalid-order", status: "error" });
    }
  }

  revalidateOutreach(input.data.roleId);
  return state({ code: "domain-ordered", status: "success" });
}

export async function launchCampaignAction(
  _previousState: SendingMutationState,
  formData: FormData,
): Promise<SendingMutationState> {
  const actor = await requireActiveMember();
  const input = launchInputSchema.safeParse(
    exactFormData(formData, new Set(["campaignId", "lockVersion", "roleId"])),
  );
  if (!input.success) return state({ code: "invalid-order", status: "error" });

  const result = await executeSendingCommand((database) =>
    launchCampaign(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      campaignId: input.data.campaignId,
      correlationId: randomUUID(),
      expectedLockVersion: input.data.lockVersion,
    }),
  );
  if (result === null) return state({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    if (result.error.kind === "blocked") {
      revalidateOutreach(input.data.roleId);
      return state({
        block: Object.freeze({
          healthScore: result.error.healthScore,
          minimumHealthScore: result.error.minimumHealthScore,
          minimumWarmupHours: result.error.minimumWarmupHours,
          safeToSendAt: result.error.safeToSendAt?.toISOString() ?? null,
          unmet: result.error.unmet,
        }),
        status: "blocked",
      });
    }
    revalidateOutreach(input.data.roleId);
    return state({
      code:
        result.error.code === "campaign_not_found" ? "not-found" : "conflict",
      status: "error",
    });
  }

  revalidateOutreach(input.data.roleId);
  return state({ code: "launched", status: "success" });
}

const claimInputSchema = z.object({
  roleId: z.uuid(),
  sendingInboxId: z.uuid(),
});

/**
 * PRD V1-OUT-2, amended: a Role holds its inboxes exclusively, so a second Role
 * at a Company claims a warm spare rather than sharing one. Claiming is what
 * lets it start sending today instead of ordering another mailbox and waiting
 * out a warm-up.
 */
export async function claimSendingInboxAction(
  _previous: SendingMutationState,
  formData: FormData,
): Promise<SendingMutationState> {
  const input = claimInputSchema.safeParse({
    roleId: formData.get("roleId"),
    sendingInboxId: formData.get("sendingInboxId"),
  });
  if (!input.success) {
    return Object.freeze({ code: "invalid-order", status: "error" });
  }

  const actor = await requireActiveMember();
  let database: Database | undefined;

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await claimSendingInbox(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: input.data.roleId,
      sendingInboxId: input.data.sendingInboxId,
    });
    await database.close();

    if (!result.ok) {
      return Object.freeze({
        code:
          "code" in result.error && result.error.code === "sending_inbox_held"
            ? ("conflict" as const)
            : ("unavailable" as const),
        status: "error",
      });
    }

    revalidateOutreach(input.data.roleId);
    return Object.freeze({ code: "inbox-claimed", status: "success" });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ code: "unavailable", status: "error" });
  }
}
