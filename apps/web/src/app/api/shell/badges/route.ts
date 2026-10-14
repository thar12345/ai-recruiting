import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import {
  shellBadgesResponseSchema,
  type ShellBadgesResponse,
} from "@/components/product/shell-badges-contract";
import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";
import { triageInboxEnabled } from "@/features/triage/triage-runtime-availability.server";
import {
  toTriageBadgeCount,
  toTriageBadgeView,
} from "@/features/triage/view-model";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

export const runtime = "nodejs";

const privateHeaders = { "Cache-Control": "private, no-store" } as const;

type Pair = Readonly<{ actorAuthUserId: string; actorMemberId: string }>;

/** Null draws no badge: zero, and any read that failed, which is not zero. */
async function readTriageUnread(
  database: Database,
  pair: Pair,
): Promise<number | null> {
  try {
    const result = await database.loadTriageBadge(pair);
    if (result.outcome !== "loaded") {
      webLogger.warn(
        { badge: "triage", outcome: result.outcome },
        "shell_badge_read_refused",
      );
      return null;
    }
    return toTriageBadgeCount({
      status: "ready",
      view: toTriageBadgeView(result),
    });
  } catch {
    webLogger.warn({ badge: "triage" }, "shell_badge_read_failed");
    return null;
  }
}

async function readTasksOpen(
  database: Database,
  pair: Pair,
): Promise<number | null> {
  try {
    const result = await database.countOpenOperatorTasks(pair);
    if (result.outcome !== "loaded") {
      webLogger.warn(
        { badge: "tasks", outcome: result.outcome },
        "shell_badge_read_refused",
      );
      return null;
    }
    return result.count > 0 ? result.count : null;
  } catch {
    webLogger.warn({ badge: "tasks" }, "shell_badge_read_failed");
    return null;
  }
}

/**
 * The sidebar's two counts for the Member, read once per page change. The
 * Member is verified once and both counts share one database handle. A closed
 * gate makes no read.
 */
export async function GET() {
  const actor = await requireActiveMember();
  const triageOn = triageInboxEnabled();
  const tasksOn = slackClientApprovalEnabled();
  const pair: Pair = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };

  let database: Database | undefined;
  try {
    let triageUnread: number | null = null;
    let tasksOpen: number | null = null;
    if (triageOn || tasksOn) {
      database = createDatabase(loadWebServerConfig().databaseUrl, {
        runtime: "web",
      });
      [triageUnread, tasksOpen] = await Promise.all([
        triageOn ? readTriageUnread(database, pair) : null,
        tasksOn ? readTasksOpen(database, pair) : null,
      ]);
    }
    const body: ShellBadgesResponse = shellBadgesResponseSchema.parse({
      readAt: Date.now(),
      tasksOpen,
      triageUnread,
    });
    return Response.json(body, { headers: privateHeaders });
  } catch {
    return new Response(null, { headers: privateHeaders, status: 503 });
  } finally {
    await database?.close().catch(() => undefined);
  }
}
