"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import { campaignReleaseRuntimeAvailable } from "./campaign-runtime-availability.server";
import type { ResumeMailboxSendsActionState } from "./resume-mailbox-sends-action-state";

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
  if (!campaignReleaseRuntimeAvailable()) {
    return { status: "error", code: "unavailable" };
  }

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
