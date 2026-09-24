import { describe, expect, it, vi } from "vitest";
import { createSlackSubmissionWebRepository } from "../src/slack-submission-web-repository.ts";
import type { SlackChannelQueryExecutor } from "../src/slack-channel-repository.ts";
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const actor = { actorMemberId: id, actorAuthUserId: id };
const command = {
  ...actor,
  submissionId: id,
  idempotencyKey: id,
  correlationId: id,
};
const fail = () => new Error("safe database error");
describe("Slack submission Member repository", () => {
  it("loads absent state with the exact Member pair and thread", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { loaded: { outcome: "loaded", delivery: null } },
    ]);
    const store = createSlackSubmissionWebRepository(execute, fail);
    await expect(
      store.loadSubmissionDeliveryState({ ...actor, conversationId: id }),
    ).resolves.toEqual({ outcome: "loaded", delivery: null });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([id, id, id]);
    expect(execute.mock.calls[0]?.[0].join("$")).toContain(
      "private.load_submission_delivery_state",
    );
  });
  it("rejects invalid inputs without executing a query", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>();
    const store = createSlackSubmissionWebRepository(execute, fail);
    await expect(
      store.withdrawSubmission({ ...command, expectedLockVersion: -1 }),
    ).rejects.toThrow("safe database error");
    await expect(
      store.retrySubmissionDelivery({ ...command, submissionId: "invalid" }),
    ).rejects.toThrow("safe database error");
    expect(execute).not.toHaveBeenCalled();
  });
  it.each([3n, "3", 3])(
    "normalizes driver lock %s and retains replay evidence",
    async (lockVersion) => {
      const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
        {
          outcome: "withdrawn",
          lockVersion,
          outboxEventId: id,
          wasReplayed: true,
        },
      ]);
      await expect(
        createSlackSubmissionWebRepository(execute, fail).withdrawSubmission({
          ...command,
          expectedLockVersion: 2,
        }),
      ).resolves.toEqual({
        outcome: "withdrawn",
        lockVersion: 3,
        outboxEventId: id,
        wasReplayed: true,
      });
      expect(execute.mock.calls[0]?.slice(1)).toEqual([id, id, id, 2, id, id]);
    },
  );
  it.each([4n, "4", 4])(
    "returns safe conflict version %s without irrelevant command fields",
    async (lockVersion) => {
      const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
        {
          outcome: "conflict",
          lockVersion,
          outboxEventId: null,
          wasReplayed: false,
        },
      ]);
      await expect(
        createSlackSubmissionWebRepository(execute, fail).withdrawSubmission({
          ...command,
          expectedLockVersion: 2,
        }),
      ).resolves.toEqual({ outcome: "conflict", lockVersion: 4 });
    },
  );
  it.each(["9007199254740992", 9007199254740992n, -1n, "3.2", "-1"])(
    "refuses an unsafe lock %s",
    async (lockVersion) => {
      const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
        {
          outcome: "conflict",
          lockVersion,
          outboxEventId: null,
          wasReplayed: false,
        },
      ]);
      await expect(
        createSlackSubmissionWebRepository(execute, fail).withdrawSubmission({
          ...command,
          expectedLockVersion: 2,
        }),
      ).rejects.toThrow("safe database error");
    },
  );
  it.each([
    [
      {
        outcome: "requested",
        outboxEventId: id,
        wasReplayed: false,
        refusalReason: null,
      },
      { outcome: "requested", outboxEventId: id, wasReplayed: false },
    ],
    [
      {
        outcome: "channel_unhealthy",
        outboxEventId: null,
        wasReplayed: false,
        refusalReason: "channel_archived",
      },
      { outcome: "channel_unhealthy", refusalReason: "channel_archived" },
    ],
    [
      {
        outcome: "not_failed",
        outboxEventId: null,
        wasReplayed: false,
        refusalReason: null,
      },
      { outcome: "not_failed" },
    ],
  ])("maps the closed retry result %#", async (result, expected) => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [result]);
    await expect(
      createSlackSubmissionWebRepository(execute, fail).retrySubmissionDelivery(
        command,
      ),
    ).resolves.toEqual(expected);
  });
  it("fails closed on a future outcome and hides sensitive driver diagnostics", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { loaded: { outcome: "unknown" } },
    ]);
    const store = createSlackSubmissionWebRepository(execute, fail);
    await expect(
      store.loadSubmissionDeliveryState({ ...actor, conversationId: id }),
    ).rejects.toThrow("safe database error");
    execute.mockRejectedValueOnce(new Error("private query personal content"));
    await expect(store.retrySubmissionDelivery(command)).rejects.toThrow(
      "safe database error",
    );
  });
});
