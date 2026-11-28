import "server-only";

import type { Database } from "@provena/database";

import {
  toTriageBadgeCount,
  toTriageBadgeView,
} from "@/features/triage/view-model";
import { webLogger } from "@/observability";

export type BadgeReadPair = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

/**
 * One count a shell surface shows. A read that failed is `unavailable`, never
 * zero, so a caller that must tell the two apart (the chat home) can, and one
 * that draws no badge for either (the sidebar) maps both to nothing.
 */
export type BadgeRead =
  | Readonly<{ count: number; status: "ready" }>
  | Readonly<{ status: "unavailable" }>;

const unavailable: BadgeRead = Object.freeze({ status: "unavailable" });

/** The unread triage replies the sidebar badge and the chat home both count. */
export async function readTriageUnread(
  database: Database,
  pair: BadgeReadPair,
): Promise<BadgeRead> {
  try {
    const result = await database.loadTriageBadge(pair);
    if (result.outcome !== "loaded") {
      webLogger.warn(
        { badge: "triage", outcome: result.outcome },
        "shell_badge_read_refused",
      );
      return unavailable;
    }
    return Object.freeze({
      count:
        toTriageBadgeCount({
          status: "ready",
          view: toTriageBadgeView(result),
        }) ?? 0,
      status: "ready" as const,
    });
  } catch {
    webLogger.warn({ badge: "triage" }, "shell_badge_read_failed");
    return unavailable;
  }
}

/**
 * The open operator tasks, which is where Slack client decisions arrive: there
 * is no separate read for them.
 */
export async function readTasksOpen(
  database: Database,
  pair: BadgeReadPair,
): Promise<BadgeRead> {
  try {
    const result = await database.countOpenOperatorTasks(pair);
    if (result.outcome !== "loaded") {
      webLogger.warn(
        { badge: "tasks", outcome: result.outcome },
        "shell_badge_read_refused",
      );
      return unavailable;
    }
    return Object.freeze({ count: result.count, status: "ready" as const });
  } catch {
    webLogger.warn({ badge: "tasks" }, "shell_badge_read_failed");
    return unavailable;
  }
}

/**
 * The open LinkedIn sender tasks. They are read through their own door: the
 * Slack task count never includes them.
 */
export async function readLinkedInTasksOpen(
  database: Database,
  pair: BadgeReadPair,
): Promise<BadgeRead> {
  try {
    const result = await database.countOpenLinkedInSenderTasks(pair);
    if (result.outcome !== "loaded") {
      webLogger.warn(
        { badge: "linkedin_tasks", outcome: result.outcome },
        "shell_badge_read_refused",
      );
      return unavailable;
    }
    return Object.freeze({ count: result.count, status: "ready" as const });
  } catch {
    webLogger.warn({ badge: "linkedin_tasks" }, "shell_badge_read_failed");
    return unavailable;
  }
}

/**
 * The one Tasks count from each gated source's read; `null` is a closed gate
 * that made no read. A single open source is returned as read, and any failed
 * read makes the whole count unavailable rather than a smaller number.
 */
export function combineTaskReads(
  reads: readonly (BadgeRead | null)[],
): BadgeRead | null {
  const made = reads.filter((read): read is BadgeRead => read !== null);
  if (made.length === 0) return null;
  if (made.length === 1) return made[0] ?? null;
  let count = 0;
  for (const read of made) {
    if (read.status !== "ready") return unavailable;
    count += read.count;
  }
  return Object.freeze({ count, status: "ready" as const });
}

/** The sidebar's number: absent at zero and whenever the read failed. */
export function badgeNumber(read: BadgeRead): number | null {
  return read.status === "ready" && read.count > 0 ? read.count : null;
}
