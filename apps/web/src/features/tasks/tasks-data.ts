import "server-only";

import type {
  LoadLinkedInSenderTasksResult,
  LoadOperatorTasksResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";
import { requireActiveMember } from "@/lib/auth/require-member";
import { linkedInTasksEnabled } from "./linkedin-tasks-runtime.server";
import type { TaskSourceStatus, TasksPageState } from "./tasks-state";
import { mergeTaskRows } from "./tasks-view-model";

type Loaded<Result> = Extract<Result, { outcome: "loaded" }>;
type SourceRead<Result> = Loaded<Result> | "unavailable" | "closed";

async function readSource<Result extends { outcome: string }>(
  open: boolean,
  read: () => Promise<Result>,
): Promise<SourceRead<Result>> {
  if (!open) return "closed";
  try {
    const result = await read();
    return result.outcome === "loaded"
      ? (result as Loaded<Result>)
      : "unavailable";
  } catch {
    return "unavailable";
  }
}

function sourceStatus(
  read: object | "unavailable" | "closed",
): TaskSourceStatus {
  return typeof read === "string" ? read : "ready";
}

/**
 * The Member's tasks from each gated source on one database handle. A source
 * whose read fails is reported as unavailable beside the other source's
 * tasks; the page is unavailable only when no open source loaded.
 */
export async function loadTasksPageData(): Promise<TasksPageState> {
  const slackOn = slackClientApprovalEnabled();
  const linkedInOn = linkedInTasksEnabled();
  if (!slackOn && !linkedInOn) return { status: "unavailable" };
  const member = await requireActiveMember();
  const pair = { actorMemberId: member.id, actorAuthUserId: member.authUserId };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const handle = database;
    const [slack, linkedIn] = await Promise.all([
      readSource<LoadOperatorTasksResult>(slackOn, () =>
        handle.loadOperatorTasks({ ...pair, limit: 100 }),
      ),
      readSource<LoadLinkedInSenderTasksResult>(linkedInOn, () =>
        handle.loadLinkedInSenderTasks({ ...pair, limit: 100 }),
      ),
    ]);
    const slackLoaded = typeof slack === "string" ? null : slack;
    const linkedInLoaded = typeof linkedIn === "string" ? null : linkedIn;
    const generatedAt = slackLoaded?.generatedAt ?? linkedInLoaded?.generatedAt;
    if (generatedAt === undefined) return { status: "unavailable" };
    return {
      status: "ready",
      generatedAt,
      rows: mergeTaskRows(slackLoaded?.rows ?? [], linkedInLoaded?.rows ?? []),
      truncated:
        (slackLoaded?.truncated ?? false) ||
        (linkedInLoaded?.truncated ?? false),
      sources: { slack: sourceStatus(slack), linkedin: sourceStatus(linkedIn) },
    };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/**
 * The open task count for the sidebar. A single open source is counted as
 * before; with both open, either read failing draws no number rather than a
 * smaller one.
 */
export async function loadTasksBadgeData(): Promise<number | null> {
  const slackOn = slackClientApprovalEnabled();
  const linkedInOn = linkedInTasksEnabled();
  if (!slackOn && !linkedInOn) return null;
  const member = await requireActiveMember();
  const pair = { actorMemberId: member.id, actorAuthUserId: member.authUserId };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const handle = database;
    const reads = await Promise.all([
      readSource(slackOn, () => handle.countOpenOperatorTasks(pair)),
      readSource(linkedInOn, () => handle.countOpenLinkedInSenderTasks(pair)),
    ]);
    let count = 0;
    for (const read of reads) {
      if (read === "unavailable") return null;
      if (read !== "closed") count += read.count;
    }
    return count > 0 ? count : null;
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
