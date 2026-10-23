"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  addRoleSendingMailbox,
  launchCampaign,
  retireRoleSending,
  setupRoleSending,
  updateSendingInboxIdentity,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  sendingOrderRequestSchema,
  type SendingOrderRequest,
  type SendingOrderResponse,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import {
  isSendingForwardingDomainSelfReference,
  normalizeSendingDomainName,
  normalizeSendingForwardingDomain,
} from "@provena/domain";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import {
  type InboxFieldError,
  type InboxFieldName,
  type MailboxRefusal,
  type SendingDomainAvailability,
  type SendingMutationState,
} from "@/features/outreach/sending-action-state";
import { campaignReleaseRuntimeAvailable } from "@/features/outreach/campaign-runtime-availability.server";
import { requireActiveMember } from "@/lib/auth/require-member";
import { requestSendingOrderCheck } from "@/lib/workflows/sending-orders-client";

const maximumPostgresBigint = BigInt("9223372036854775807");
const maximumInboxes = 3;
const maximumNameLength = 60;
const maximumTitleLength = 60;
const maximumDomainLength = 253;
// Google done-for-you mailboxes, decided 2026-09-02 for the pilot; the
// simulation must ask about the product the worker will order.
const mailboxProduct = "google" as const;

// Both names are required because the sending provider refuses the whole
// order on a blank last name; the column checks hold the same sixty.
const inboxDraftSchema = z
  .object({
    firstName: z.string().trim().min(1).max(maximumNameLength),
    lastName: z.string().trim().min(1).max(maximumNameLength),
    localPart: z.string().min(1).max(64),
    title: z.string().trim().min(1).max(maximumTitleLength),
  })
  .strict();

const inboxFieldNames: ReadonlySet<string> = new Set<InboxFieldName>([
  "firstName",
  "lastName",
  "localPart",
  "title",
]);

function isInboxFieldName(value: unknown): value is InboxFieldName {
  return typeof value === "string" && inboxFieldNames.has(value);
}

/**
 * The mailbox rows are one JSON field, so a refused name would otherwise
 * surface as "the order is invalid" with no row to point at. Each issue under
 * `<rows>[n].field` becomes a field error naming that row.
 */
function inboxFieldErrors(
  error: z.ZodError,
  rows: "inboxes" | "mailboxes",
): readonly InboxFieldError[] {
  const seen = new Set<string>();
  const errors: InboxFieldError[] = [];
  for (const issue of error.issues) {
    const [root, index, field] = issue.path;
    if (
      root !== rows ||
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
    forwardingDomain: z
      .string()
      .max(2_048)
      .transform((value, context) => {
        const normalized = normalizeSendingForwardingDomain(value);
        if (normalized === null) {
          context.addIssue({
            code: "custom",
            message: "invalid_forwarding_domain",
          });
          return z.NEVER;
        }
        return normalized;
      }),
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

/**
 * Adding one mailbox to a domain a Role already has. The four fields arrive
 * flat rather than as JSON: there is exactly one mailbox, so there is no
 * alignment to lose, and a refused field can name itself.
 */
const addMailboxInputSchema = z
  .object({
    firstName: z.string().trim().min(1).max(maximumNameLength),
    idempotencyKey: z.uuid(),
    lastName: z.string().trim().min(1).max(maximumNameLength),
    localPart: z.string().min(1).max(64),
    roleId: z.uuid(),
    title: z.string().trim().min(1).max(maximumTitleLength),
  })
  .strict();

function mailboxFieldErrors(error: z.ZodError): readonly InboxFieldError[] {
  const seen = new Set<string>();
  const errors: InboxFieldError[] = [];
  for (const issue of error.issues) {
    const [field] = issue.path;
    if (!isInboxFieldName(field) || seen.has(field)) continue;
    seen.add(field);
    errors.push(Object.freeze({ field, position: 1 }));
  }
  return Object.freeze(errors);
}

/**
 * Correcting the person an unsent mailbox sends as. The address is not here:
 * it is what the provider ordered and what a reply would come back to, so only
 * the two names and the title can move.
 */
const editIdentityInputSchema = z
  .object({
    expectedFirstName: z.string().trim().min(1).max(maximumNameLength),
    expectedLastName: z.string().trim().min(1).max(maximumNameLength),
    expectedTitle: z.string().trim().min(1).max(maximumTitleLength),
    firstName: z.string().trim().min(1).max(maximumNameLength),
    lastName: z.string().trim().min(1).max(maximumNameLength),
    roleId: z.uuid(),
    sendingInboxId: z.uuid(),
    title: z.string().trim().min(1).max(maximumTitleLength),
  })
  .strict();

const retireInputSchema = z.object({ roleId: z.uuid() }).strict();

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

const domainCheckInputSchema = z.string().max(maximumDomainLength);

function availabilityFrom(
  response: SendingOrderResponse,
): SendingDomainAvailability {
  switch (response.outcome) {
    case "available":
    case "restricted":
      return Object.freeze({ outcome: response.outcome });
    case "taken":
      return Object.freeze({
        outcome: "taken",
        suggestions: Object.freeze([...response.suggestions]),
      });
    // A simulation verdict answers a question this action did not ask, so it
    // is no more a verdict on the domain than an outage would be.
    case "invalid":
    case "unverified":
    case "valid":
    case "suggestions":
      return Object.freeze({ outcome: "unverified" });
  }
}

/**
 * Asked when the CPL leaves the domain field, never per keystroke: the
 * provider allows thirty domain checks a minute across the whole account.
 */
export async function checkSendingDomainAction(
  domainName: unknown,
): Promise<SendingDomainAvailability> {
  await requireActiveMember();
  const input = domainCheckInputSchema.safeParse(domainName);
  const request = input.success
    ? sendingOrderRequestSchema.safeParse({
        domainName: input.data,
        mode: "domain",
      })
    : null;
  if (request === null || !request.success) {
    return Object.freeze({ outcome: "invalid" });
  }
  return availabilityFrom(
    await requestSendingOrderCheck(request.data, randomUUID()),
  );
}

type SimulationVerdict =
  | Readonly<{ kind: "proceed"; note: "confirmed_at_order" | null }>
  | Readonly<{ kind: "refused"; state: SendingMutationState }>;

/**
 * The provider names a refused mailbox by its address; the dialog knows rows.
 * The simulated request holds the rows in dialog order, so the address finds
 * its position there.
 */
function mailboxRefusals(
  request: Extract<SendingOrderRequest, { mode: "simulate" }>,
  response: Extract<SendingOrderResponse, { outcome: "invalid" }>,
): readonly MailboxRefusal[] {
  const refusals: MailboxRefusal[] = [];
  for (const { localPart, reason } of response.mailboxReasons) {
    const index = request.mailboxes.findIndex(
      (mailbox) => mailbox.localPart === localPart,
    );
    if (index !== -1) {
      refusals.push(Object.freeze({ position: index + 1, reason }));
    }
  }
  return Object.freeze(refusals);
}

/**
 * The order is simulated before the command writes anything, so a taken
 * domain or a refused name is reported while the CPL can still fix it. An
 * unverifiable answer lets the order through with a note: the worker checks
 * again when it places the order, and an outage must not block setup.
 */
async function simulateOrder(
  request: Extract<SendingOrderRequest, { mode: "simulate" }>,
  correlationId: string,
): Promise<SimulationVerdict> {
  const response = await requestSendingOrderCheck(request, correlationId);
  switch (response.outcome) {
    case "valid":
      return { kind: "proceed", note: null };
    case "invalid":
      return {
        kind: "refused",
        state: state({
          code: "order-refused",
          mailboxes: mailboxRefusals(request, response),
          reason: response.reason,
          status: "error",
        }),
      };
    case "available":
    case "restricted":
    case "taken":
    case "unverified":
    case "suggestions":
      return { kind: "proceed", note: "confirmed_at_order" };
  }
}

function revalidateOutreach(roleId: string): void {
  revalidatePath(`/roles/${roleId}/outreach`);
}

/**
 * PRD V1-OUT-1. The confirmation writes durable intent and appends the outbox
 * row that will later cause the provider order. The only provider contact is
 * the read-only simulation, which runs before and never inside the database
 * command, and the idempotency key the form carries means a double submit
 * re-reads the first order rather than ordering a second domain.
 */
export async function setupRoleSendingAction(
  _previousState: SendingMutationState,
  formData: FormData,
): Promise<SendingMutationState> {
  const actor = await requireActiveMember();
  const input = setupInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "domainName",
        "forwardingDomain",
        "idempotencyKey",
        "inboxes",
        "roleId",
      ]),
    ),
  );
  if (!input.success) {
    if (
      input.error.issues.some((issue) => issue.path[0] === "forwardingDomain")
    ) {
      return state({ code: "invalid-forwarding-domain", status: "error" });
    }
    const inboxFields = inboxFieldErrors(input.error, "inboxes");
    return inboxFields.length === 0
      ? state({ code: "invalid-order", status: "error" })
      : state({ code: "invalid-inbox-fields", inboxFields, status: "error" });
  }

  const normalizedDomain = normalizeSendingDomainName(input.data.domainName);
  if (
    normalizedDomain.ok &&
    isSendingForwardingDomainSelfReference(
      input.data.forwardingDomain,
      normalizedDomain.value,
    )
  ) {
    return state({ code: "invalid-forwarding-domain", status: "error" });
  }

  const simulation = sendingOrderRequestSchema.safeParse({
    domainName: input.data.domainName,
    forwardingDomain: input.data.forwardingDomain,
    mailboxes: input.data.inboxes.map(({ firstName, lastName, localPart }) => ({
      firstName,
      lastName,
      localPart,
    })),
    mode: "simulate",
    product: mailboxProduct,
  });
  if (!simulation.success) {
    const inboxFields = inboxFieldErrors(simulation.error, "mailboxes");
    return inboxFields.length === 0
      ? state({ code: "invalid-order", status: "error" })
      : state({ code: "invalid-inbox-fields", inboxFields, status: "error" });
  }
  if (simulation.data.mode !== "simulate") {
    return state({ code: "invalid-order", status: "error" });
  }

  const correlationId = randomUUID();
  const verdict = await simulateOrder(simulation.data, correlationId);
  if (verdict.kind === "refused") return verdict.state;

  const result = await executeSendingCommand((database) =>
    setupRoleSending(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      domainName: input.data.domainName,
      forwardingDomain: input.data.forwardingDomain,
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
  return state({
    code: "domain-ordered",
    note: verdict.note,
    status: "success",
  });
}

/**
 * PRD V1-OUT-1. A CPL who needs a second or third mailbox after setup adds it
 * here. The confirmation records the mailbox and appends the outbox row that
 * will later order it as an extra provider account; it contacts no provider,
 * and the idempotency key the dialog carries means a double submit re-reads the
 * first mailbox rather than ordering a second one.
 */
export async function addRoleSendingMailboxAction(
  _previousState: SendingMutationState,
  formData: FormData,
): Promise<SendingMutationState> {
  const actor = await requireActiveMember();
  const input = addMailboxInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "firstName",
        "idempotencyKey",
        "lastName",
        "localPart",
        "roleId",
        "title",
      ]),
    ),
  );
  if (!input.success) {
    const inboxFields = mailboxFieldErrors(input.error);
    return inboxFields.length === 0
      ? state({ code: "invalid-order", status: "error" })
      : state({ code: "invalid-inbox-fields", inboxFields, status: "error" });
  }

  const result = await executeSendingCommand((database) =>
    addRoleSendingMailbox(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      firstName: input.data.firstName,
      idempotencyKey: input.data.idempotencyKey,
      lastName: input.data.lastName,
      localPart: input.data.localPart,
      roleId: input.data.roleId,
      title: input.data.title,
    }),
  );
  if (result === null) return state({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    switch (result.error.code) {
      case "outreach_role_not_found":
        return state({ code: "not-found", status: "error" });
      case "domain_not_ready":
        return state({ code: "domain-not-ready", status: "error" });
      case "inbox_local_part_invalid":
        return state({ code: "inbox-local-part-invalid", status: "error" });
      case "invalid_order_request":
        return state({ code: "invalid-order", status: "error" });
      case "local_part_taken":
        return state({ code: "local-part-taken", status: "error" });
      case "too_many_inboxes":
        return state({ code: "too-many-inboxes", status: "error" });
    }
  }

  revalidateOutreach(input.data.roleId);
  return state({ code: "mailbox-added", status: "success" });
}

/**
 * PRD V1-OUT-3. A name or a title is a draft until the mailbox has sent,
 * and correcting it is a database write and nothing else: the warm-up sync
 * carries the change to the provider the next time it runs, so this action
 * makes no provider call and orders nothing.
 */
export async function updateSendingInboxIdentityAction(
  _previousState: SendingMutationState,
  formData: FormData,
): Promise<SendingMutationState> {
  const actor = await requireActiveMember();
  const input = editIdentityInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "expectedFirstName",
        "expectedLastName",
        "expectedTitle",
        "firstName",
        "lastName",
        "roleId",
        "sendingInboxId",
        "title",
      ]),
    ),
  );
  if (!input.success) {
    const inboxFields = mailboxFieldErrors(input.error);
    return inboxFields.length === 0
      ? state({ code: "invalid-order", status: "error" })
      : state({ code: "invalid-inbox-fields", inboxFields, status: "error" });
  }

  const result = await executeSendingCommand((database) =>
    updateSendingInboxIdentity(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedFirstName: input.data.expectedFirstName,
      expectedLastName: input.data.expectedLastName,
      expectedTitle: input.data.expectedTitle,
      firstName: input.data.firstName,
      lastName: input.data.lastName,
      sendingInboxId: input.data.sendingInboxId,
      title: input.data.title,
    }),
  );
  if (result === null) return state({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    switch (result.error.code) {
      case "sending_inbox_identity_conflict":
        revalidateOutreach(input.data.roleId);
        return state({ code: "mailbox-conflict", status: "error" });
      case "sending_inbox_not_found":
        return state({ code: "mailbox-not-found", status: "error" });
      case "sending_inbox_has_sent":
        // The card hides the control once a mailbox has sent, so reaching this
        // means the first send landed while the dialog was open. Revalidating
        // is what replaces the control with the explanation.
        revalidateOutreach(input.data.roleId);
        return state({ code: "mailbox-has-sent", status: "error" });
      case "invalid_order_request":
        return state({ code: "invalid-order", status: "error" });
    }
  }

  revalidateOutreach(input.data.roleId);
  return state({ code: "identity-updated", status: "success" });
}

/**
 * PRD V1-OUT-1. A refused order the CPL can fix is fixed by choosing a
 * different domain, and this is the half that makes room for it: the refused
 * domain and its mailboxes are retired, and the mailboxes come back so the
 * setup dialog can reopen with the same people. No provider is contacted, and
 * the Role's draft campaign is untouched.
 */
export async function retireRoleSendingAction(
  _previousState: SendingMutationState,
  formData: FormData,
): Promise<SendingMutationState> {
  const actor = await requireActiveMember();
  const input = retireInputSchema.safeParse(
    exactFormData(formData, new Set(["roleId"])),
  );
  if (!input.success) return state({ code: "invalid-order", status: "error" });

  const result = await executeSendingCommand((database) =>
    retireRoleSending(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      roleId: input.data.roleId,
    }),
  );
  if (result === null) return state({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    switch (result.error.code) {
      case "outreach_role_not_found":
        return state({ code: "not-found", status: "error" });
      case "nothing_to_retire":
        revalidateOutreach(input.data.roleId);
        return state({ code: "nothing-to-retire", status: "error" });
      case "role_sending_has_sent":
        revalidateOutreach(input.data.roleId);
        return state({ code: "sending-has-sent", status: "error" });
      // The card only offers this on a refused order, and a refused order
      // never passed the launch gate, so nobody should reach this through the
      // interface. It is here because the action is reachable by any active
      // Member and the database refuses it whoever asks.
      case "role_campaign_live":
        revalidateOutreach(input.data.roleId);
        return state({ code: "sending-campaign-live", status: "error" });
    }
  }

  revalidateOutreach(input.data.roleId);
  return state({
    code: "sending-retired",
    mailboxes: result.mailboxes,
    status: "success",
  });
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

  // M9 persists launch and release intent, but it is unsafe to admit that
  // intent until the matching release consumer and recovery path are live.
  // Keep this refusal in the action as well as the card so a direct POST
  // cannot move the campaign into a state no deployed worker can execute.
  if (!campaignReleaseRuntimeAvailable()) {
    return state({ code: "unavailable", status: "error" });
  }

  const result = await executeSendingCommand(async (database) => {
    const readiness = await database.loadCampaignSendingState({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: input.data.roleId,
    });
    if (readiness.kind !== "available")
      return { readiness: "unavailable" } as const;
    if (readiness.value.campaignId !== input.data.campaignId)
      return { readiness: "mismatch" } as const;
    if (!readiness.value.sendingApprovalRecorded)
      return { readiness: "missing" } as const;
    return launchCampaign(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      campaignId: input.data.campaignId,
      correlationId: randomUUID(),
      expectedLockVersion: input.data.lockVersion,
    });
  });
  if (result === null) return state({ code: "unavailable", status: "error" });
  if ("readiness" in result)
    return state({
      code:
        result.readiness === "missing"
          ? "sending-approval-required"
          : result.readiness === "mismatch"
            ? "not-found"
            : "unavailable",
      status: "error",
    });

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
