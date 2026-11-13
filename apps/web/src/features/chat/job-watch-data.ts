import "server-only";

import { loadAgentJobWatches } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import {
  toChatJobWatch,
  type ChatJobWatch,
} from "@/features/chat/job-watch-contract";
import { requireActiveMember } from "@/lib/auth/require-member";

export type JobWatchData = Readonly<{
  /** The chat's watches, newest first; empty when none could be read. */
  watches: readonly ChatJobWatch[];
}>;

/**
 * The watches a chat's page starts from, so a reload shows each job where it is
 * and the poller takes over without a flash. A read that fails gives no watch:
 * the page still opens, and a card that needs one asks the route itself.
 */
export async function loadJobWatchData(
  conversationId: string,
): Promise<JobWatchData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: Awaited<ReturnType<typeof loadAgentJobWatches>>;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await loadAgentJobWatches(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      conversationId,
    });
  } catch {
    return Object.freeze({ watches: Object.freeze([]) });
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome === "actor_forbidden") redirect("/not-authorized");
  return Object.freeze({
    watches: Object.freeze(
      result.outcome === "loaded" ? result.watches.map(toChatJobWatch) : [],
    ),
  });
}
