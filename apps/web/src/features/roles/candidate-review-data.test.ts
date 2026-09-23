// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CandidateReviewQueueOutcome } from "@provena/application";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCandidateReviewQueue: vi.fn(),
  loadCandidateReviewDetail: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadCandidateReviewQueue: mocks.loadCandidateReviewQueue,
  loadCandidateReviewDetail: mocks.loadCandidateReviewDetail,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => undefined,
}));

import { loadCandidateReviewData } from "./candidate-review-data";

const actor = { id: "member-id", authUserId: "auth-user-id" };
const database = { close: mocks.close };
const queue: CandidateReviewQueueOutcome = {
  outcome: "loaded",
  queue: {
    runId: "run-id",
    runNumber: 2,
    runStatus: "completed",
    strategyVersionId: "strategy-id",
    storedCount: 60,
    pendingCount: 55,
    approvedCount: 2,
    rejectedCount: 1,
    skippedCount: 1,
    unavailableCount: 1,
    readyCount: 2,
    pass: "pending",
    afterResultId: null,
    recoveryAfterResultId: null,
    selectedResultId: "selected-result-id",
    selectedReviewable: true,
    selectedPosition: 51,
    previousResultId: "previous-result-id",
    nextResultId: "next-result-id",
  },
};

describe("candidate review loader", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
    mocks.loadCandidateReviewQueue.mockReset().mockResolvedValue(queue);
    mocks.loadCandidateReviewDetail
      .mockReset()
      .mockResolvedValue({ outcome: "not_found" });
  });

  it("retains the successful queue when the independent detail read throws", async () => {
    mocks.loadCandidateReviewDetail.mockRejectedValue(
      new Error("test detail failure"),
    );
    await expect(
      loadCandidateReviewData("role-id", "run-id", "selected-result-id"),
    ).resolves.toEqual({ queue, detail: { outcome: "unavailable" } });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("requests the selected result with the authenticated actor and the pinned role/run", async () => {
    await loadCandidateReviewData("role-id", "run-id", null);
    expect(mocks.loadCandidateReviewDetail).toHaveBeenCalledWith(database, {
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      roleId: "role-id",
      runId: "run-id",
      resultId: "selected-result-id",
    });
  });

  it("does not fetch a profile after the queue refuses a foreign run", async () => {
    mocks.loadCandidateReviewQueue.mockResolvedValue({
      outcome: "run_not_found",
    });
    await expect(
      loadCandidateReviewData(
        "role-id",
        "foreign-run-id",
        "selected-result-id",
      ),
    ).resolves.toEqual({ queue: { outcome: "run_not_found" }, detail: null });
    expect(mocks.loadCandidateReviewDetail).not.toHaveBeenCalled();
  });

  it("does not invent zero counts when the queue is unavailable", async () => {
    mocks.loadCandidateReviewQueue.mockRejectedValue(
      new Error("test queue failure"),
    );
    await expect(
      loadCandidateReviewData("role-id", "run-id", null),
    ).resolves.toEqual({ queue: { outcome: "unavailable" }, detail: null });
    expect(mocks.loadCandidateReviewDetail).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("loads the explicitly selected saved decision when no pending candidates remain", async () => {
    const completedQueue = {
      outcome: "no_pending_candidates",
      queue: {
        ...queue.queue,
        pendingCount: 0,
        selectedReviewable: false,
        nextResultId: null,
      },
    };
    const approvedDetail = {
      outcome: "loaded",
      detail: { resultId: "selected-result-id", reviewDisposition: "approved" },
    };
    mocks.loadCandidateReviewQueue.mockResolvedValue(completedQueue);
    mocks.loadCandidateReviewDetail.mockResolvedValue(approvedDetail);
    await expect(
      loadCandidateReviewData("role-id", "run-id", "selected-result-id"),
    ).resolves.toEqual({ queue: completedQueue, detail: approvedDetail });
    expect(mocks.loadCandidateReviewDetail).toHaveBeenCalledExactlyOnceWith(
      database,
      {
        actorMemberId: actor.id,
        actorAuthUserId: actor.authUserId,
        roleId: "role-id",
        runId: "run-id",
        resultId: "selected-result-id",
      },
    );
  });

  it("keeps a completed queue with no selected candidate empty instead of inventing a profile", async () => {
    const completedQueue = {
      outcome: "no_pending_candidates",
      queue: {
        ...queue.queue,
        pendingCount: 0,
        selectedResultId: null,
        selectedReviewable: false,
        nextResultId: null,
      },
    };
    mocks.loadCandidateReviewQueue.mockResolvedValue(completedQueue);
    await expect(
      loadCandidateReviewData("role-id", "run-id", null),
    ).resolves.toEqual({ queue: completedQueue, detail: null });
    expect(mocks.loadCandidateReviewDetail).not.toHaveBeenCalled();
  });
});
