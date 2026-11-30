"use server";

import "server-only";

import { saveLinkedInSequence } from "@provena/application";
import { randomUUID } from "node:crypto";
import { createDatabase, type Database } from "@provena/database";
import { loadWebServerConfig } from "@provena/config/web-server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActiveMember } from "@/lib/auth/require-member";
import type {
  LinkedInSequenceActionState,
  LinkedInReviewState,
} from "./linkedin-sequence-view";

const uuidOrEmpty = z.union([z.literal(""), z.uuid()]);
const inputSchema = z
  .object({
    roleId: z.uuid(),
    currentVersionId: uuidOrEmpty,
    lockVersion: z.union([
      z.literal(""),
      z
        .string()
        .regex(/^(?:0|[1-9][0-9]{0,18})$/u)
        .refine((value) => BigInt(value) <= BigInt("9223372036854775807")),
    ]),
    connectionNote: z.string().max(3000),
    recruitingMessage: z.string().max(16000),
    restoredFromVersionId: uuidOrEmpty,
    idempotencyKey: z.uuid(),
  })
  .strict();

export async function saveLinkedInSequenceAction(
  _previous: LinkedInSequenceActionState,
  formData: FormData,
): Promise<LinkedInSequenceActionState> {
  const entries = [...formData.entries()].filter(
    ([key]) => !key.startsWith("$ACTION_"),
  );
  if (
    entries.length !== Object.keys(inputSchema.shape).length ||
    new Set(entries.map(([key]) => key)).size !== entries.length
  )
    return { status: "error", code: "invalid" };
  const parsed = inputSchema.safeParse(Object.fromEntries(entries));
  if (!parsed.success) return { status: "error", code: "invalid" };
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const input = parsed.data;
    const result = await saveLinkedInSequence(
      database,
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      {
        roleId: input.roleId,
        expectedCurrentVersionId: input.currentVersionId || null,
        expectedLockVersion:
          input.lockVersion === "" ? null : BigInt(input.lockVersion),
        connectionNote: input.connectionNote,
        recruitingMessage: input.recruitingMessage,
        restoredFromVersionId: input.restoredFromVersionId || null,
        idempotencyKey: input.idempotencyKey,
        correlationId: randomUUID(),
      },
    );
    if (
      result.outcome === "saved" ||
      result.outcome === "replayed" ||
      result.outcome === "unchanged"
    ) {
      try {
        revalidatePath(`/roles/${input.roleId}/outreach`);
      } catch {
        /* The persisted version remains authoritative if refresh fails. */
      }
      return {
        status: "success",
        versionId: result.versionId,
        idempotencyKey: input.idempotencyKey,
        lockVersion: result.lockVersion.toString(),
      };
    }
    switch (result.outcome) {
      case "conflict":
        return { status: "error", code: "conflict" };
      case "actor_forbidden":
      case "role_not_found":
        return { status: "error", code: "forbidden" };
      case "campaign_locked":
        return { status: "error", code: "locked" };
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

const reviewSchema = z
  .object({
    roleId: z.uuid(),
    versionId: z.uuid(),
    senderContextId: z.uuid(),
    lockVersion: z
      .string()
      .regex(/^(?:0|[1-9][0-9]{0,18})$/u)
      .refine((value) => BigInt(value) <= BigInt("9223372036854775807")),
  })
  .strict();

export async function reviewLinkedInSequenceAction(
  _previous: LinkedInReviewState,
  formData: FormData,
): Promise<LinkedInReviewState> {
  const entries = [...formData.entries()].filter(
    ([key]) => !key.startsWith("$ACTION_"),
  );
  if (entries.length !== 4 || new Set(entries.map(([key]) => key)).size !== 4)
    return { status: "error", code: "invalid" };
  const parsed = reviewSchema.safeParse(Object.fromEntries(entries));
  if (!parsed.success) return { status: "error", code: "invalid" };
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.reviewLinkedInSequence(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      {
        roleId: parsed.data.roleId,
        expectedCurrentVersionId: parsed.data.versionId,
        expectedLockVersion: BigInt(parsed.data.lockVersion),
        expectedSenderContextId: parsed.data.senderContextId,
      },
    );
    if (result.outcome === "reviewed") {
      try {
        revalidatePath(`/roles/${parsed.data.roleId}/outreach`);
      } catch {
        /* A refresh failure does not revoke stored review. */
      }
      return { status: "success" };
    }
    switch (result.outcome) {
      case "sender_unavailable":
        return { status: "error", code: "sender_unavailable" };
      case "actor_forbidden":
      case "role_not_found":
        return { status: "error", code: "forbidden" };
      case "conflict":
        return { status: "error", code: "conflict" };
      default:
        return { status: "error", code: "unavailable" };
    }
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
