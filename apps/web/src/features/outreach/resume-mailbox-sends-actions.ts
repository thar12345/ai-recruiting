"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

export type ResumeMailboxSendsActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "success"; sendingInboxId: string }>
  | Readonly<{
      status: "error";
      code: "invalid_request" | "not_halted" | "not_found" | "unavailable";
    }>;

export const idleResumeMailboxSendsActionState = Object.freeze({
  status: "idle",
} as const satisfies ResumeMailboxSendsActionState);

const schema = z
  .object({ roleId: z.uuid(), sendingInboxId: z.uuid() })
  .strict();

function parse(formData: FormData) {
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== 2 ||
    keys.some((key) => formData.getAll(key).length !== 1)
  )
    return null;
  const result = schema.safeParse(
    Object.fromEntries(keys.map((key) => [key, formData.get(key)])),
  );
  return result.success ? result.data : null;
}

export async function resumeMailboxSendsAction(
  _previous: ResumeMailboxSendsActionState,
  formData: FormData,
): Promise<ResumeMailboxSendsActionState> {
  const actor = await requireActiveMember();
  const input = parse(formData);
  if (input === null) return { status: "error", code: "invalid_request" };

  let database: Database | undefined;
  let result: Awaited<ReturnType<Database["resumeMailboxSends"]>>;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await database.resumeMailboxSends({
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      sendingInboxId: input.sendingInboxId,
      correlationId: randomUUID(),
    });
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome !== "resume_requested") {
    return { status: "error", code: result.outcome };
  }
  try {
    revalidatePath(`/roles/${input.roleId}/outreach`);
  } catch {
    // The accepted durable request remains true even if cache refresh fails.
  }
  return { status: "success", sendingInboxId: result.sendingInboxId };
}
