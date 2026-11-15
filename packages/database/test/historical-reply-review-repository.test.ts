import { describe, expect, it, vi } from "vitest";
import type { ReviewHistoricalReplyCommand } from "@provena/application";
import { createHistoricalReplyReviewRepository } from "../src/historical-reply-review-repository.ts";

const id = (n: number) =>
  `27700000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorMemberId: id(1), actorAuthUserId: id(2) };
const at = "2026-11-14T12:00:00.000Z";
const command: ReviewHistoricalReplyCommand = {
  actor,
  conversationId: id(3),
  replyMessageId: id(4),
  expectedLockVersion: 2,
  idempotencyKey: id(5),
  correlationId: id(6),
  classifierEnabled: false,
  decision: { kind: "link", enrollmentId: id(7) },
};
const candidate = {
  enrollmentId: id(7),
  candidacyId: id(8),
  roleId: id(9),
  roleTitle: "Historical role",
  companyName: "Synthetic company",
  candidateName: "Synthetic person",
  enrolledAt: at,
};
const review = {
  replyMessageId: id(4),
  receivedAt: at,
  senderAddress: "reply@example.test",
  mailboxAddress: "mailbox@example.test",
  candidates: [candidate],
};
const loaded = {
  outcome: "loaded",
  conversationId: id(3),
  triageLockVersion: 2,
  replies: [review],
};
const reviewed = {
  outcome: "reviewed",
  conversationId: id(10),
  triageLockVersion: 3,
  wasReplayed: false,
  decision: "link",
};
function fixture(value: unknown) {
  const execute = vi.fn().mockResolvedValue([{ result: value }]);
  const repository = createHistoricalReplyReviewRepository(
    execute,
    () => new Error("Sanitized database unavailable."),
  );
  return { execute, repository };
}

describe("historical reply review read", () => {
  it("retains exact messages and enrollments without guessing latest or current assignment", async () => {
    const { execute, repository } = fixture(loaded);
    expect(
      await repository.loadHistoricalReplyReviews({
        actor,
        conversationId: id(3),
      }),
    ).toEqual(loaded);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([id(1), id(2), id(3)]);
  });
  it.each(["actor_forbidden", "invalid_request", "not_found"])(
    "maps %s",
    async (outcome) => {
      const { repository } = fixture({ outcome });
      expect(
        await repository.loadHistoricalReplyReviews({
          actor,
          conversationId: id(3),
        }),
      ).toEqual({ outcome });
    },
  );
  it.each([
    { ...loaded, conversationId: id(20) },
    { ...loaded, replies: [review, review] },
    { ...loaded, replies: [{ ...review, candidates: [candidate, candidate] }] },
    {
      ...loaded,
      replies: [
        { ...review, candidates: [{ ...candidate, enrollmentId: "guess" }] },
      ],
    },
    { ...loaded, replies: [{ ...review, receivedAt: "yesterday" }] },
    { ...loaded, secret: "unexpected" },
    { outcome: "not_found", replies: [] },
    { outcome: "unexpected" },
  ])("rejects malformed or mismatched read evidence %#", async (value) => {
    const { repository } = fixture(value);
    await expect(
      repository.loadHistoricalReplyReviews({ actor, conversationId: id(3) }),
    ).rejects.toThrow("Sanitized database unavailable.");
  });
});

describe("historical reply review command", () => {
  it("passes exact message, enrollment, version and actor to the protected door", async () => {
    const { execute, repository } = fixture(reviewed);
    expect(await repository.reviewHistoricalReply(command)).toEqual(reviewed);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      id(1),
      id(2),
      id(3),
      id(4),
      id(7),
      "link",
      null,
      2,
      id(5),
      id(6),
      false,
    ]);
  });
  it("normalizes a dismissal note and supplies no enrollment", async () => {
    const { execute, repository } = fixture({
      ...reviewed,
      conversationId: id(3),
      decision: "dismiss",
    });
    await repository.reviewHistoricalReply({
      ...command,
      decision: { kind: "dismiss", note: "  Reviewed note  " },
    });
    expect(execute.mock.calls[0]?.slice(5, 8)).toEqual([
      null,
      "dismiss",
      "Reviewed note",
    ]);
  });
  it("retains replay and conflict receipts", async () => {
    const { repository } = fixture({ ...reviewed, wasReplayed: true });
    expect(await repository.reviewHistoricalReply(command)).toEqual({
      ...reviewed,
      wasReplayed: true,
    });
    const conflict = {
      outcome: "triage_conflict",
      triageLockVersion: 4,
      lastActorDisplayName: "Another Member",
    };
    expect(
      await fixture(conflict).repository.reviewHistoricalReply(command),
    ).toEqual(conflict);
  });
  it.each([
    "actor_forbidden",
    "invalid_request",
    "not_found",
    "not_pending",
    "owner_inactive",
    "candidate_not_eligible",
    "idempotency_conflict",
  ])("maps %s", async (outcome) => {
    expect(
      await fixture({ outcome }).repository.reviewHistoricalReply(command),
    ).toEqual({ outcome });
  });
  it.each([
    { ...command, replyMessageId: "latest" },
    { ...command, expectedLockVersion: -1 },
    {
      ...command,
      decision: { kind: "link" as const, enrollmentId: "current" },
    },
    {
      ...command,
      decision: { kind: "dismiss" as const, note: "x".repeat(2001) },
    },
  ])("rejects invalid command before opening SQL %#", async (input) => {
    const { execute, repository } = fixture(reviewed);
    expect(await repository.reviewHistoricalReply(input)).toEqual({
      outcome: "invalid_request",
    });
    expect(execute).not.toHaveBeenCalled();
  });
  it.each([
    { ...reviewed, decision: "resume" },
    { ...reviewed, wasReplayed: "yes" },
    { ...reviewed, triageLockVersion: -1 },
    { outcome: "unexpected" },
    { outcome: "not_pending", extra: true },
  ])("fails closed on invalid command receipt %#", async (value) => {
    await expect(
      fixture(value).repository.reviewHistoricalReply(command),
    ).rejects.toThrow("Sanitized database unavailable.");
  });
  it("refuses a receipt for a different decision or a dismissal on another thread", async () => {
    await expect(
      fixture({
        ...reviewed,
        decision: "dismiss",
      }).repository.reviewHistoricalReply(command),
    ).rejects.toThrow("Sanitized database unavailable.");
    await expect(
      fixture({
        ...reviewed,
        decision: "dismiss",
      }).repository.reviewHistoricalReply({
        ...command,
        decision: { kind: "dismiss", note: null },
      }),
    ).rejects.toThrow("Sanitized database unavailable.");
  });
  it("does not expose driver errors", async () => {
    const { execute, repository } = fixture(reviewed);
    execute.mockRejectedValue(new Error("private SQL detail"));
    await expect(repository.reviewHistoricalReply(command)).rejects.toThrow(
      "Sanitized database unavailable.",
    );
  });
});
