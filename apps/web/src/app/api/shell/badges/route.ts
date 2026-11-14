import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import {
  shellBadgesResponseSchema,
  type ShellBadgesResponse,
} from "@/components/product/shell-badges-contract";
import {
  badgeNumber,
  readTasksOpen,
  readTriageUnread,
  type BadgeReadPair,
} from "@/components/product/shell-badge-reads.server";
import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";
import { triageInboxEnabled } from "@/features/triage/triage-runtime-availability.server";
import { requireActiveMember } from "@/lib/auth/require-member";

export const runtime = "nodejs";

const privateHeaders = { "Cache-Control": "private, no-store" } as const;

/**
 * The sidebar's two counts for the Member, read once per page change. The
 * Member is verified once and both counts share one database handle. A closed
 * gate makes no read.
 */
export async function GET() {
  const actor = await requireActiveMember();
  const triageOn = triageInboxEnabled();
  const tasksOn = slackClientApprovalEnabled();
  const pair: BadgeReadPair = {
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
      const [triage, tasks] = await Promise.all([
        triageOn ? readTriageUnread(database, pair) : null,
        tasksOn ? readTasksOpen(database, pair) : null,
      ]);
      triageUnread = triage === null ? null : badgeNumber(triage);
      tasksOpen = tasks === null ? null : badgeNumber(tasks);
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
