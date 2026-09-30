"use server";

import "server-only";
import { randomUUID } from "node:crypto";
import { refresh, revalidatePath } from "next/cache";
import { z } from "zod";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";
import { requireActiveMember } from "@/lib/auth/require-member";
import { loadTasksBadgeData } from "./tasks-data";
import type { TaskActionState } from "./tasks-state";

const inputSchema = z
  .object({ taskId: z.uuid(), idempotencyKey: z.uuid() })
  .strict();

async function mutateTask(
  operation: "dismissOperatorTask" | "restoreOperatorTask",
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
      revalidatePath("/tasks");
      refresh();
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

export async function dismissTaskAction(
  raw: unknown,
): Promise<TaskActionState> {
  if (!slackClientApprovalEnabled())
    return { status: "error", code: "not_enabled" };
  const member = await requireActiveMember();
  return mutateTask("dismissOperatorTask", raw, member);
}

export async function restoreTaskAction(
  raw: unknown,
): Promise<TaskActionState> {
  if (!slackClientApprovalEnabled())
    return { status: "error", code: "not_enabled" };
  const member = await requireActiveMember();
  return mutateTask("restoreOperatorTask", raw, member);
}

export async function loadTasksBadgeCountAction(): Promise<number | null> {
  if (!slackClientApprovalEnabled()) return null;
  await requireActiveMember();
  return loadTasksBadgeData();
}
