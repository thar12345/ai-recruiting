"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import { executeProposedAction } from "@provena/agent-tools/confirmation";
import {
  dismissAgentProposedAction,
  loadAgentProposedAction,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";
import { z } from "zod";

import { assertChatPilot } from "@/features/chat/chat-pilot.server";
import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";
import { openAgentRuntimeGates } from "@/server/agent-runtime-gates";

import type {
  ConfirmProposedActionState,
  DismissProposedActionState,
  LoadProposedActionState,
} from "./proposal-action-state";

const proposalId = z.uuid();
const confirmKey = z.uuid();
const payloadSha256 = z.string().regex(/^[0-9a-f]{64}$/u);
const lockVersion = z.string().regex(/^(0|[1-9]\d{0,18})$/u);
/** Batch item keys are lowercase tokens, so a comma list carries them safely. */
const excludedItemKeys = z
  .string()
  .max(8_192)
  .transform((value) => (value === "" ? [] : value.split(",")));

const loadSchema = z.object({ proposalId }).strict();
const confirmSchema = z
  .object({
    confirmKey,
    excludedItemKeys,
    expectedPayloadSha256: payloadSha256,
    proposalId,
  })
  .strict();
const dismissSchema = z
  .object({ expectedLockVersion: lockVersion, proposalId })
  .strict();

/** The fields the form carries, once each, and nothing else. */
function readFields(
  formData: FormData,
  names: readonly string[],
): Record<string, string> | null {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== names.length ||
    names.some((name) => formData.getAll(name).length !== 1)
  )
    return null;
  const fields: Record<string, string> = {};
  for (const name of names) {
    const value = formData.get(name);
    if (typeof value !== "string") return null;
    fields[name] = value;
  }
  return fields;
}

async function withDatabase<T>(
  run: (database: Database) => Promise<T>,
): Promise<T | null> {
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    return await run(database);
  } catch {
    // An uncertain command is never reported as done.
    return null;
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/**
 * The card's live state. It is a read: it never confirms, and it ends a pending
 * proposal whose time has passed, which the countdown then shows.
 */
export async function loadProposedActionAction(
  formData: FormData,
): Promise<LoadProposedActionState> {
  const actor = await requireActiveMember();
  const input = loadSchema.safeParse(readFields(formData, ["proposalId"]));
  if (!input.success) return { code: "not_found", status: "error" };
  await assertChatPilot(actor);

  const result = await withDatabase((database) =>
    loadAgentProposedAction(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      proposalId: input.data.proposalId,
    }),
  );
  if (result === null) return { code: "unavailable", status: "error" };
  switch (result.outcome) {
    case "loaded": {
      const { proposal } = result;
      return {
        proposal: {
          canConfirm: proposal.canConfirm,
          excludedItemKeys: [...proposal.excludedItemKeys],
          items: proposal.items.map((item) => ({ key: item.key })),
          lockVersion: proposal.lockVersion,
          outcomeCode: proposal.outcomeCode,
          payloadSha256: proposal.payloadSha256,
          remainingMs: Math.max(
            0,
            proposal.expiresAt.getTime() - proposal.serverNow.getTime(),
          ),
          result: proposal.result,
          status: proposal.status,
        },
        status: "loaded",
      };
    }
    case "actor_forbidden":
      return redirect("/not-authorized");
    case "invalid_request":
    case "not_found":
      return { code: "not_found", status: "error" };
  }
}

/**
 * The owner's Confirm. This is the only caller of the confirmation subpath in
 * the app: the model's turn route and runtime cannot import this module, and no
 * tool is given the confirm door. The runtime gates are read here, from
 * configuration, so a closed gate refuses without touching the proposal.
 */
export async function confirmProposedActionAction(
  formData: FormData,
): Promise<ConfirmProposedActionState> {
  const actor = await requireActiveMember();
  const input = confirmSchema.safeParse(
    readFields(formData, [
      "confirmKey",
      "excludedItemKeys",
      "expectedPayloadSha256",
      "proposalId",
    ]),
  );
  if (!input.success) return { code: "invalid", status: "error" };
  await assertChatPilot(actor);

  const correlationId = randomUUID();
  const result = await withDatabase((database) =>
    executeProposedAction(
      {
        auditContext: database,
        card: database,
        confirmation: database,
        ports: database,
      },
      {
        actor: {
          actorAuthUserId: actor.authUserId,
          actorMemberId: actor.id,
        },
        confirmKey: input.data.confirmKey,
        correlationId,
        excludedItemKeys: input.data.excludedItemKeys,
        expectedPayloadSha256: input.data.expectedPayloadSha256,
        openGates: openAgentRuntimeGates(loadWebServerConfig),
        proposalId: input.data.proposalId,
      },
    ),
  );
  if (result === null) return { code: "unavailable", status: "error" };

  switch (result.outcome) {
    case "executed":
      if (result.outboxEventId !== null) {
        scheduleCommittedOutboxWake({
          correlationId,
          outboxEventId: result.outboxEventId,
        });
      }
      return { status: "settled" };
    case "partially_executed":
    case "failed":
    case "replayed":
    case "already_settled":
    case "expired":
      return { status: "settled" };
    case "stale":
      return result.outcomeCode === null
        ? { code: "stale", status: "error" }
        : { status: "settled" };
    case "in_progress":
      return { status: "in_progress" };
    case "gate_closed":
      return { code: "gate_closed", status: "error" };
    case "conversation_archived":
      return { code: "archived", status: "error" };
    case "actor_forbidden":
      return redirect("/not-authorized");
    case "not_found":
      return { code: "not_found", status: "error" };
    case "invalid_request":
      return { code: "invalid", status: "error" };
    case "unavailable":
      return { code: "unavailable", status: "error" };
  }
}

export async function dismissProposedActionAction(
  formData: FormData,
): Promise<DismissProposedActionState> {
  const actor = await requireActiveMember();
  const input = dismissSchema.safeParse(
    readFields(formData, ["expectedLockVersion", "proposalId"]),
  );
  if (!input.success) return { code: "invalid", status: "error" };
  await assertChatPilot(actor);

  const result = await withDatabase((database) =>
    dismissAgentProposedAction(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedLockVersion: input.data.expectedLockVersion,
      proposalId: input.data.proposalId,
    }),
  );
  if (result === null) return { code: "unavailable", status: "error" };
  switch (result.outcome) {
    case "dismissed":
      return { status: "dismissed" };
    case "already_settled":
    case "expired":
    case "in_progress":
      return { status: "settled" };
    case "conflict":
      return { code: "conflict", status: "error" };
    case "actor_forbidden":
      return redirect("/not-authorized");
    case "not_found":
      return { code: "not_found", status: "error" };
    case "invalid_request":
      return { code: "invalid", status: "error" };
  }
}
