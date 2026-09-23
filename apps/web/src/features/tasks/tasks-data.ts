import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";
import { requireActiveMember } from "@/lib/auth/require-member";
import type { TasksPageState } from "./tasks-state";

export async function loadTasksPageData(): Promise<TasksPageState> {
  if (!slackClientApprovalEnabled()) return { status: "unavailable" };
  const member = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadOperatorTasks({
      actorMemberId: member.id,
      actorAuthUserId: member.authUserId,
      limit: 100,
    });
    return result.outcome === "loaded"
      ? {
          status: "ready",
          generatedAt: result.generatedAt,
          rows: result.rows,
          truncated: result.truncated,
        }
      : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export async function loadTasksBadgeData(): Promise<number | null> {
  if (!slackClientApprovalEnabled()) return null;
  const member = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.countOpenOperatorTasks({
      actorMemberId: member.id,
      actorAuthUserId: member.authUserId,
    });
    return result.outcome === "loaded" && result.count > 0
      ? result.count
      : null;
  } catch {
    return null;
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/** A new read identity lets a page refresh supersede an intervening nav read. */
export async function loadTasksBadgeSnapshot() {
  const count = await loadTasksBadgeData();
  return { count, readAt: Date.now() };
}
