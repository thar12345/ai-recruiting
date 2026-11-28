// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  countOpenLinkedInSenderTasks: vi.fn(),
  countOpenOperatorTasks: vi.fn(),
  loadTriageBadge: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/observability", () => ({ webLogger: { warn: mocks.warn } }));

import type { Database } from "@provena/database";

import {
  badgeNumber,
  combineTaskReads,
  readLinkedInTasksOpen,
  readTasksOpen,
  readTriageUnread,
} from "./shell-badge-reads.server";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const pair = { actorAuthUserId: id(2), actorMemberId: id(1) };
const database = {
  countOpenLinkedInSenderTasks: mocks.countOpenLinkedInSenderTasks,
  countOpenOperatorTasks: mocks.countOpenOperatorTasks,
  loadTriageBadge: mocks.loadTriageBadge,
} as unknown as Database;

describe("the shell badge reads", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("reads the unread triage replies as a count, zero included", async () => {
    mocks.loadTriageBadge.mockResolvedValueOnce({
      count: 4,
      generatedAt: "2026-10-14T12:00:00.000Z",
      linkedinReviewCount: 0,
      outcome: "loaded",
    });
    await expect(readTriageUnread(database, pair)).resolves.toEqual({
      count: 4,
      status: "ready",
    });
    expect(mocks.loadTriageBadge).toHaveBeenCalledWith(pair);
    mocks.loadTriageBadge.mockResolvedValueOnce({
      count: 0,
      generatedAt: "2026-10-14T12:00:00.000Z",
      linkedinReviewCount: 0,
      outcome: "loaded",
    });
    await expect(readTriageUnread(database, pair)).resolves.toEqual({
      count: 0,
      status: "ready",
    });
  });

  it("reads the open tasks as a count, zero included", async () => {
    mocks.countOpenOperatorTasks.mockResolvedValueOnce({
      count: 2,
      outcome: "loaded",
    });
    await expect(readTasksOpen(database, pair)).resolves.toEqual({
      count: 2,
      status: "ready",
    });
    expect(mocks.countOpenOperatorTasks).toHaveBeenCalledWith(pair);
    mocks.countOpenOperatorTasks.mockResolvedValueOnce({
      count: 0,
      outcome: "loaded",
    });
    await expect(readTasksOpen(database, pair)).resolves.toEqual({
      count: 0,
      status: "ready",
    });
  });

  it("calls a refused or failed read unavailable, never zero, and logs only the badge", async () => {
    mocks.loadTriageBadge
      .mockResolvedValueOnce({ outcome: "actor_forbidden" })
      .mockRejectedValueOnce(new Error("down with secret detail"));
    mocks.countOpenOperatorTasks
      .mockResolvedValueOnce({ outcome: "actor_forbidden" })
      .mockRejectedValueOnce(new Error("down with secret detail"));
    for (const read of [
      () => readTriageUnread(database, pair),
      () => readTriageUnread(database, pair),
      () => readTasksOpen(database, pair),
      () => readTasksOpen(database, pair),
    ])
      await expect(read()).resolves.toEqual({ status: "unavailable" });
    expect(mocks.warn.mock.calls).toEqual([
      [
        { badge: "triage", outcome: "actor_forbidden" },
        "shell_badge_read_refused",
      ],
      [{ badge: "triage" }, "shell_badge_read_failed"],
      [
        { badge: "tasks", outcome: "actor_forbidden" },
        "shell_badge_read_refused",
      ],
      [{ badge: "tasks" }, "shell_badge_read_failed"],
    ]);
  });

  it("reads the open LinkedIn sender tasks through their own door", async () => {
    mocks.countOpenLinkedInSenderTasks
      .mockResolvedValueOnce({ count: 2, outcome: "loaded" })
      .mockResolvedValueOnce({ outcome: "actor_forbidden" })
      .mockRejectedValueOnce(new Error("down with secret detail"));
    await expect(readLinkedInTasksOpen(database, pair)).resolves.toEqual({
      count: 2,
      status: "ready",
    });
    expect(mocks.countOpenLinkedInSenderTasks).toHaveBeenCalledWith(pair);
    expect(mocks.countOpenOperatorTasks).not.toHaveBeenCalled();
    await expect(readLinkedInTasksOpen(database, pair)).resolves.toEqual({
      status: "unavailable",
    });
    await expect(readLinkedInTasksOpen(database, pair)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.warn.mock.calls).toEqual([
      [
        { badge: "linkedin_tasks", outcome: "actor_forbidden" },
        "shell_badge_read_refused",
      ],
      [{ badge: "linkedin_tasks" }, "shell_badge_read_failed"],
    ]);
  });

  it("combines the gated task reads, keeping a single source as read", () => {
    const three = { count: 3, status: "ready" } as const;
    const zero = { count: 0, status: "ready" } as const;
    const down = { status: "unavailable" } as const;
    expect(combineTaskReads([null, null])).toBeNull();
    expect(combineTaskReads([three, null])).toBe(three);
    expect(combineTaskReads([down, null])).toBe(down);
    expect(combineTaskReads([null, zero])).toBe(zero);
    expect(combineTaskReads([three, { count: 2, status: "ready" }])).toEqual({
      count: 5,
      status: "ready",
    });
    expect(combineTaskReads([three, down])).toEqual(down);
    expect(combineTaskReads([down, three])).toEqual(down);
  });

  it("draws a badge only for a positive count", () => {
    expect(badgeNumber({ count: 3, status: "ready" })).toBe(3);
    expect(badgeNumber({ count: 0, status: "ready" })).toBeNull();
    expect(badgeNumber({ status: "unavailable" })).toBeNull();
  });
});
