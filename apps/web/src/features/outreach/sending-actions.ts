"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import { launchCampaign, setupRoleSending } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import {
  type InboxFieldError,
  type InboxFieldName,
  type SendingMutationState,
} from "@/features/outreach/sending-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";

const maximumPostgresBigint = BigInt("9223372036854775807");
const maximumInboxes = 3;
const maximumNameLength = 60;
const maximumSignatureLength = 2_000;
const maximumDomainLength = 253;

// Both names are required because the sending provider refuses the whole
// order on a blank last name; the column checks hold the same sixty.
const inboxDraftSchema = z
  .object({
    firstName: z.string().trim().min(1).max(maximumNameLength),
    lastName: z.string().trim().min(1).max(maximumNameLength),
    localPart: z.string().min(1).max(64),
    signatureText: z.string().min(1).max(maximumSignatureLength),
  })
  .strict();

const inboxFieldNames: ReadonlySet<string> = new Set<InboxFieldName>([
  "firstName",
  "lastName",
  "localPart",
  "signatureText",
]);

function isInboxFieldName(value: unknown): value is InboxFieldName {
  return typeof value === "string" && inboxFieldNames.has(value);
}

/**
 * The mailbox rows are one JSON field, so a refused name would otherwise
 * surface as "the order is invalid" with no row to point at. Each issue under
 * `inboxes[n].field` becomes a field error naming that row.
 */
function inboxFieldErrors(error: z.ZodError): readonly InboxFieldError[] {
  const seen = new Set<string>();
  const errors: InboxFieldError[] = [];
  for (const issue of error.issues) {
    const [root, index, field] = issue.path;
    if (
      root !== "inboxes" ||
      typeof index !== "number" ||
      !isInboxFieldName(field) ||
      seen.has(`${String(index)}:${field}`)
    ) {
      continue;
    }
    seen.add(`${String(index)}:${field}`);
    errors.push(Object.freeze({ field, position: index + 1 }));
  }
  return Object.freeze(errors);
}

/**
 * The mailboxes arrive as one JSON field rather than parallel comma-joined
 * ones. Each mailbox is a different person, and parallel fields can lose their
 * alignment — which would put one person's name on another's address.
 */
const setupInputSchema = z
  .object({
    domainName: z.string().min(1).max(maximumDomainLength),
    idempotencyKey: z.uuid(),
    inboxes: z
      .string()
      .min(1)
      .max(maximumInboxes * 4_096)
      .transform((value, context) => {
        try {
          return JSON.parse(value) as unknown;
        } catch {
          context.addIssue({ code: "custom", message: "inboxes must be JSON" });
          return z.NEVER;
        }
      })
      .pipe(z.array(inboxDraftSchema).min(1).max(maximumInboxes)),
    roleId: z.uuid(),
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
export async function setupRoleSendingAction(
  _previousState: SendingMutationState,
  formData: FormData,
): Promise<SendingMutationState> {
  const actor = await requireActiveMember();
  const input = setupInputSchema.safeParse(
    exactFormData(
      formData,
      new Set(["domainName", "idempotencyKey", "inboxes", "roleId"]),
    ),
  );
  if (!input.success) {
    const inboxFields = inboxFieldErrors(input.error);
    return inboxFields.length === 0
      ? state({ code: "invalid-order", status: "error" })
      : state({ code: "invalid-inbox-fields", inboxFields, status: "error" });
  }

  const result = await executeSendingCommand((database) =>
    setupRoleSending(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      domainName: input.data.domainName,
      idempotencyKey: input.data.idempotencyKey,
      inboxes: input.data.inboxes,
      roleId: input.data.roleId,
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
      case "role_already_set_up":
        return state({ code: "role-already-set-up", status: "error" });
      case "too_many_inboxes":
        return state({ code: "too-many-inboxes", status: "error" });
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
