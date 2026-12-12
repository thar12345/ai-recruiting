"use server";

import "server-only";
import { randomUUID } from "node:crypto";
import { refresh, revalidatePath } from "next/cache";
import { z } from "zod";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";
import { linkedInTasksEnabled } from "./linkedin-tasks-runtime.server";
import type { TaskActionState } from "./tasks-state";

const inputSchema = z
  .object({ taskId: z.uuid(), idempotencyKey: z.uuid() })
  .strict();

/**
 * Dismissing or restoring a LinkedIn sender task changes only the task's
 * visibility. The incident stays unresolved, its owner is unchanged, and no
 * sender, binding or hold is touched.
 */
async function mutateLinkedInTask(
  operation: "dismissLinkedInSenderTask" | "restoreLinkedInSenderTask",
  raw: unknown,
  member: Awaited<ReturnType<typeof requireActiveMember>>,
): Promise<TaskActionState> {
  const input = inputSchema.safeParse(raw);
  if (!input.success) return { status: "error", code: "invalid" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database[operation]({
      ...input.data,
      actorMemberId: member.id,
      actorAuthUserId: member.authUserId,
      correlationId: randomUUID(),
    });
    if (
      result.outcome === "dismissed" ||
      result.outcome === "restored" ||
      result.outcome === "replayed"
    ) {
      try {
        revalidatePath("/tasks");
        refresh();
      } catch {
        // The task change is stored; a failed revalidation must not hide it.
      }
      return { status: "success" };
    }
    return {
      status: "error",
      code:
        result.outcome === "actor_forbidden" ? "unavailable" : result.outcome,
    };
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export async function dismissLinkedInTaskAction(
  raw: unknown,
): Promise<TaskActionState> {
  if (!linkedInTasksEnabled()) return { status: "error", code: "not_enabled" };
  const member = await requireActiveMember();
  return mutateLinkedInTask("dismissLinkedInSenderTask", raw, member);
}

export async function restoreLinkedInTaskAction(
  raw: unknown,
): Promise<TaskActionState> {
  if (!linkedInTasksEnabled()) return { status: "error", code: "not_enabled" };
  const member = await requireActiveMember();
  return mutateLinkedInTask("restoreLinkedInSenderTask", raw, member);
}
