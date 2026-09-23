"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { createSlackInteractive } from "@provena/integrations/slack/interactive";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";
import {
  normalizeSlackChannelName,
  slackChannelNamePattern,
  slackInviteEmailPattern,
  type SlackChannelActionErrorCode,
  type SlackChannelActionKind,
  type SlackChannelActionState,
  type SlackChannelFormField,
  type SlackDirectorySearchResult,
} from "@/features/companies/slack-channel-action-state";
import {
  createSlackDirectoryCache,
  filterSlackDirectory,
  loadSlackTeamDirectory,
  slackDirectoryMaximumQueryLength,
} from "@/features/companies/slack-directory";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

const maximumSlugLength = 200;
const maximumEmailLength = 320;

const slugSchema = z.string().min(1).max(maximumSlugLength);

/**
 * The form is an untrusted boundary, so it is parsed before anything looks at
 * it. The name is lowercased here because that is what the command stores and
 * what Slack would do anyway; the address is checked for shape only, and the
 * command normalizes it.
 */
const requestInputSchema = z
  .object({
    channelName: z
      .string()
      .max(200)
      .transform(normalizeSlackChannelName)
      .pipe(z.string().regex(slackChannelNamePattern)),
    companyId: z.uuid(),
    companySlug: slugSchema,
    idempotencyKey: z.uuid(),
    inviteEmail: z
      .string()
      .trim()
      .max(maximumEmailLength)
      .regex(slackInviteEmailPattern),
    replacesChannelId: z.union([z.literal(""), z.uuid()]),
  })
  .strict();

/**
 * A resend goes to the stored address unless the dialog posts a different
 * one; the empty field is the OS3 button and the unchanged OS4 dialog alike.
 */
const resendInputSchema = z
  .object({
    channelId: z.uuid(),
    companySlug: slugSchema,
    idempotencyKey: z.uuid(),
    inviteEmail: z.union([
      z.literal(""),
      z.string().trim().max(maximumEmailLength).regex(slackInviteEmailPattern),
    ]),
  })
  .strict();

const memberInputSchema = z
  .object({
    channelId: z.uuid(),
    companySlug: slugSchema,
    // Slack's own user id shape, the same check the command makes.
    externalUserId: z.string().regex(/^[UW][A-Z0-9]{2,31}$/u),
    idempotencyKey: z.uuid(),
  })
  .strict();

const checkInputSchema = z
  .object({ channelId: z.uuid(), companySlug: slugSchema })
  .strict();

const directorySearchSchema = z
  .object({
    companyId: z.uuid(),
    query: z.string().max(slackDirectoryMaximumQueryLength),
  })
  .strict();

function failed(
  action: SlackChannelActionKind,
  code: SlackChannelActionErrorCode,
  field: SlackChannelFormField | null = null,
): SlackChannelActionState {
  return Object.freeze({ action, code, field, status: "error" });
}

function succeeded(
  action: SlackChannelActionKind,
  wasReplayed: boolean,
): SlackChannelActionState {
  return Object.freeze({ action, status: "success", wasReplayed });
}

function formField(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

async function withDatabase<T>(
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

/**
 * Every command here appends an outbox row inside its own transaction, and
 * the generic dispatcher's sweep owns recovery; the wake only shortens the
 * wait. The card is server-rendered from the stored row, so the new state
 * comes from a re-read rather than from client state that could disagree.
 */
function committed(
  companySlug: string,
  wake: Readonly<{ correlationId: string; outboxEventId: string }>,
): void {
  revalidatePath(`/companies/${companySlug}`);
  scheduleCommittedOutboxWake(wake);
}

export async function requestSlackChannelAction(
  _previous: SlackChannelActionState,
  formData: FormData,
): Promise<SlackChannelActionState> {
  const actor = await requireActiveMember();
  if (!slackClientApprovalEnabled()) {
    return failed("request", "not-configured");
  }
  const rawName = formField(formData, "channelName");
  const rawEmail = formField(formData, "inviteEmail");
  const input = requestInputSchema.safeParse({
    channelName: rawName,
    companyId: formField(formData, "companyId"),
    companySlug: formField(formData, "companySlug"),
    idempotencyKey: formField(formData, "idempotencyKey"),
    inviteEmail: rawEmail,
    replacesChannelId: formField(formData, "replacesChannelId"),
  });
  if (!input.success) {
    const [issue] = input.error.issues;
    if (issue?.path[0] === "channelName") {
      return failed("request", "name-invalid", "channelName");
    }
    if (issue?.path[0] === "inviteEmail") {
      return failed("request", "email-invalid", "inviteEmail");
    }
    return failed("request", "unavailable");
  }

  const correlationId = randomUUID();
  const result = await withDatabase((database) =>
    database.requestSlackChannel({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      channelName: input.data.channelName,
      companyId: input.data.companyId,
      correlationId,
      idempotencyKey: input.data.idempotencyKey,
      inviteEmail: input.data.inviteEmail,
      replacesChannelId:
        input.data.replacesChannelId === ""
          ? null
          : input.data.replacesChannelId,
    }),
  );
  if (result === null) return failed("request", "unavailable");

  switch (result.outcome) {
    case "requested":
      committed(input.data.companySlug, {
        correlationId,
        outboxEventId: result.outboxEventId,
      });
      return succeeded("request", result.wasReplayed);
    case "name_claimed":
      return failed("request", "name-claimed", "channelName");
    case "actor_forbidden":
      return failed("request", "forbidden");
    case "channel_request_open":
      return failed("request", "request-open");
    case "channel_live":
      return failed("request", "channel-live");
    case "company_archived":
      return failed("request", "company-archived");
    case "company_not_found":
      return failed("request", "not-found");
    default:
      return failed("request", "unavailable");
  }
}

export async function resendSlackInvitationAction(
  _previous: SlackChannelActionState,
  formData: FormData,
): Promise<SlackChannelActionState> {
  const actor = await requireActiveMember();
  if (!slackClientApprovalEnabled()) {
    return failed("resend", "not-configured");
  }
  const input = resendInputSchema.safeParse({
    channelId: formField(formData, "channelId"),
    companySlug: formField(formData, "companySlug"),
    idempotencyKey: formField(formData, "idempotencyKey"),
    inviteEmail: formField(formData, "inviteEmail"),
  });
  if (!input.success) {
    const [issue] = input.error.issues;
    return issue?.path[0] === "inviteEmail"
      ? failed("resend", "email-invalid", "inviteEmail")
      : failed("resend", "unavailable");
  }

  const correlationId = randomUUID();
  const result = await withDatabase((database) =>
    database.resendSlackInvitation({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      channelId: input.data.channelId,
      correlationId,
      idempotencyKey: input.data.idempotencyKey,
      inviteEmail:
        input.data.inviteEmail === "" ? null : input.data.inviteEmail,
    }),
  );
  if (result === null) return failed("resend", "unavailable");

  switch (result.outcome) {
    case "requested":
      committed(input.data.companySlug, {
        correlationId,
        outboxEventId: result.outboxEventId,
      });
      return succeeded("resend", result.wasReplayed);
    case "invalid_request":
      return failed("resend", "email-invalid", "inviteEmail");
    case "too_soon":
      return failed("resend", "too-soon");
    case "not_pending":
      return failed("resend", "not-pending");
    case "not_found":
      return failed("resend", "not-found");
    case "actor_forbidden":
      return failed("resend", "forbidden");
    default:
      return failed("resend", "unavailable");
  }
}

export async function requestSlackChannelMemberAction(
  _previous: SlackChannelActionState,
  formData: FormData,
): Promise<SlackChannelActionState> {
  const actor = await requireActiveMember();
  if (!slackClientApprovalEnabled()) {
    return failed("member", "not-configured");
  }
  const input = memberInputSchema.safeParse({
    channelId: formField(formData, "channelId"),
    companySlug: formField(formData, "companySlug"),
    externalUserId: formField(formData, "externalUserId"),
    idempotencyKey: formField(formData, "idempotencyKey"),
  });
  if (!input.success) return failed("member", "unavailable");

  const correlationId = randomUUID();
  const result = await withDatabase((database) =>
    database.requestSlackChannelMember({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      channelId: input.data.channelId,
      correlationId,
      externalUserId: input.data.externalUserId,
      idempotencyKey: input.data.idempotencyKey,
    }),
  );
  if (result === null) return failed("member", "unavailable");

  switch (result.outcome) {
    case "requested":
      committed(input.data.companySlug, {
        correlationId,
        outboxEventId: result.outboxEventId,
      });
      return succeeded("member", result.wasReplayed);
    case "not_connected":
      return failed("member", "not-connected");
    case "not_found":
      return failed("member", "not-found");
    case "actor_forbidden":
      return failed("member", "forbidden");
    default:
      return failed("member", "unavailable");
  }
}

export async function requestSlackChannelCheckAction(
  _previous: SlackChannelActionState,
  formData: FormData,
): Promise<SlackChannelActionState> {
  const actor = await requireActiveMember();
  if (!slackClientApprovalEnabled()) {
    return failed("check", "not-configured");
  }
  const input = checkInputSchema.safeParse({
    channelId: formField(formData, "channelId"),
    companySlug: formField(formData, "companySlug"),
  });
  if (!input.success) return failed("check", "unavailable");

  const correlationId = randomUUID();
  const result = await withDatabase((database) =>
    database.requestSlackChannelCheck({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      channelId: input.data.channelId,
      correlationId,
    }),
  );
  if (result === null) return failed("check", "unavailable");

  switch (result.outcome) {
    case "requested":
      committed(input.data.companySlug, {
        correlationId,
        outboxEventId: result.outboxEventId,
      });
      // A check still queued is returned rather than queued twice.
      return succeeded("check", false);
    case "not_found":
      return failed("check", "not-found");
    default:
      return failed("check", "forbidden");
  }
}

// Provider data held for a minute per team; see `slack-directory.ts`.
const directoryCache = createSlackDirectoryCache();

/**
 * The Add-a-person search. The team is never taken from the browser: the
 * channel is re-read under this Member's own authorization and the first
 * client team Slack listed on it is what is searched, so a Member can only
 * ever list the people of a Company they can already open.
 */
export async function searchSlackDirectoryAction(
  rawInput: unknown,
): Promise<SlackDirectorySearchResult> {
  const actor = await requireActiveMember();
  if (!slackClientApprovalEnabled()) {
    return Object.freeze({ status: "not_configured" });
  }
  const input = directorySearchSchema.safeParse(rawInput);
  if (!input.success) return Object.freeze({ status: "unavailable" });

  const channel = await withDatabase(async (database) => {
    const loaded = await database.loadCompanySlackChannel(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      input.data.companyId,
    );
    return loaded.outcome === "loaded" ? loaded.snapshot.channel : null;
  });
  if (channel === null) return Object.freeze({ status: "unavailable" });
  const [teamId] = channel.remoteTeamIds;
  if (channel.status !== "connected" || teamId === undefined) {
    return Object.freeze({ status: "not_connected" });
  }

  let botToken: string | undefined;
  try {
    botToken = loadWebServerConfig().slackBotToken;
  } catch {
    botToken = undefined;
  }
  if (botToken === undefined)
    return Object.freeze({ status: "not_configured" });

  const interactive = createSlackInteractive({
    botToken,
    fetchApi: fetch,
    recordCall: (call) => webLogger.info(call, "slack_directory_call"),
  });
  let people: Awaited<ReturnType<typeof loadSlackTeamDirectory>>;
  try {
    people = await loadSlackTeamDirectory(
      directoryCache,
      interactive.listTeamUsers,
      teamId,
      Date.now(),
    );
  } catch {
    people = null;
  }
  if (people === null) return Object.freeze({ status: "unavailable" });
  return Object.freeze({
    people: filterSlackDirectory(people, input.data.query),
    status: "ok",
  });
}
