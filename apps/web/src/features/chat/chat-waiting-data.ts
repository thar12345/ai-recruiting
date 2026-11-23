import "server-only";

import {
  agentJobWatchLimits,
  listAgentWaitingJobs,
  type AgentWaitingPack,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import {
  combineTaskReads,
  readLinkedInTasksOpen,
  readTasksOpen,
  readTriageUnread,
  type BadgeRead,
  type BadgeReadPair,
} from "@/components/product/shell-badge-reads.server";
import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";
import { linkedInTasksEnabled } from "@/features/tasks/linkedin-tasks-runtime.server";
import { triageInboxEnabled } from "@/features/triage/triage-runtime-availability.server";
import { requireActiveMember } from "@/lib/auth/require-member";

/**
 * What a group of the home's "Waiting on you" is made of. `closed` is a gate
 * that is shut: nothing was read and the group does not exist for this
 * Member. `unavailable` is a read that failed, which is not "nothing waiting".
 */
export type WaitingGroup<Value> =
  | Readonly<{ status: "closed" }>
  | Readonly<{ status: "unavailable" }>
  | (Readonly<{ status: "ready" }> & Value);

export type ChatWaitingData = Readonly<{
  /** Finished candidate packs the Member has not opened yet. */
  packs: WaitingGroup<{ items: readonly AgentWaitingPack[] }>;
  /**
   * The open operator tasks, where Slack client decisions arrive, plus open
   * LinkedIn sender tasks when that gate is open. Either read failing makes
   * the group unavailable, never a smaller count.
   */
  tasks: WaitingGroup<{ count: number }>;
  /** Unread triage replies. */
  triage: WaitingGroup<{ count: number }>;
}>;

const closed = Object.freeze({ status: "closed" as const });
const unavailable = Object.freeze({ status: "unavailable" as const });

function fromBadge(read: BadgeRead): WaitingGroup<{ count: number }> {
  return read.status === "ready"
    ? Object.freeze({ count: read.count, status: "ready" as const })
    : unavailable;
}

async function readPacks(
  database: Database,
  pair: BadgeReadPair,
): Promise<ChatWaitingData["packs"] | "forbidden"> {
  try {
    const result = await listAgentWaitingJobs(database, {
      ...pair,
      limit: agentJobWatchLimits.waitingJobsMaximum,
    });
    if (result.outcome === "actor_forbidden") return "forbidden";
    return result.outcome === "loaded"
      ? Object.freeze({ items: result.packs, status: "ready" as const })
      : unavailable;
  } catch {
    return unavailable;
  }
}

/**
 * The home's "Waiting on you": finished packs, unread triage replies and open
 * tasks, in one read of the Member's own data on one database handle. A closed
 * gate makes no read, so with the triage gate shut no triage item can appear.
 * A read that fails hides its own group and never turns the others into an
 * error.
 */
export async function loadChatWaitingData(): Promise<ChatWaitingData> {
  const actor = await requireActiveMember();
  const pair: BadgeReadPair = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  const triageOn = triageInboxEnabled();
  const slackTasksOn = slackClientApprovalEnabled();
  const linkedInTasksOn = linkedInTasksEnabled();
  const tasksOn = slackTasksOn || linkedInTasksOn;

  let database: Database | undefined;
  let packs: Awaited<ReturnType<typeof readPacks>>;
  let triage: BadgeRead | null;
  let tasks: BadgeRead | null;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    let slackTasks: BadgeRead | null;
    let linkedInTasks: BadgeRead | null;
    [packs, triage, slackTasks, linkedInTasks] = await Promise.all([
      readPacks(database, pair),
      triageOn ? readTriageUnread(database, pair) : null,
      slackTasksOn ? readTasksOpen(database, pair) : null,
      linkedInTasksOn ? readLinkedInTasksOpen(database, pair) : null,
    ]);
    tasks = combineTaskReads([slackTasks, linkedInTasks]);
  } catch {
    return Object.freeze({
      packs: unavailable,
      tasks: tasksOn ? unavailable : closed,
      triage: triageOn ? unavailable : closed,
    });
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (packs === "forbidden") redirect("/not-authorized");
  return Object.freeze({
    packs,
    tasks: tasks === null ? closed : fromBadge(tasks),
    triage: triage === null ? closed : fromBadge(triage),
  });
}
