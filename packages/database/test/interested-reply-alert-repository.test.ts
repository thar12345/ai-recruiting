import { describe, expect, it, vi } from "vitest";

import { createInterestedReplyAlertRepository } from "../src/interested-reply-alert-repository.ts";
import type { SlackChannelQueryExecutor } from "../src/slack-channel-repository.ts";

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const token = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const conversation = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const safeError = () => new Error("safe database error");

const notification = {
  conversationId: conversation,
  candidateName: "Synthetic Candidate",
  linkedinUrl: "https://linkedin.com/in/synthetic-candidate",
  companyName: "Synthetic Company",
  roleTitle: "Synthetic Role",
  stepPosition: 2,
  stepCount: 3,
  replyBody: "Yes, happy to talk.",
};

const claimed = {
  schemaVersion: 1,
  outcome: "claimed",
  attemptNumber: 1,
  leaseExpiresAt: "2026-10-30T12:02:00.000Z",
  notification,
};

function repository(loaded: unknown) {
  const execute = vi.fn<SlackChannelQueryExecutor>(async () => [{ loaded }]);
  return {
    execute,
    store: createInterestedReplyAlertRepository(execute, safeError),
  };
}

const claimInput = {
  notificationId: id,
  channelId: "C0INTERNAL1",
  claimToken: token,
  leaseSeconds: 120,
};

describe("interested reply alert repository", () => {
  it("reads a claim with its content and an attributed step", async () => {
    const { store } = repository(claimed);
    await expect(store.claimInterestedReplyAlert(claimInput)).resolves.toEqual({
      outcome: "claimed",
      attemptNumber: 1,
      content: {
        conversationId: conversation,
        candidateName: "Synthetic Candidate",
        linkedinUrl: "https://linkedin.com/in/synthetic-candidate",
        companyName: "Synthetic Company",
        roleTitle: "Synthetic Role",
        step: { position: 2, count: 3 },
        replyBody: "Yes, happy to talk.",
      },
    });
  });

  it.each([
    [null, null],
    [2, null],
    [null, 3],
    [4, 3],
  ])(
    "shows no step unless both halves agree (%s of %s)",
    async (stepPosition, stepCount) => {
      const { store } = repository({
        ...claimed,
        notification: { ...notification, stepPosition, stepCount },
      });
      const claim = await store.claimInterestedReplyAlert(claimInput);
      expect(claim).toMatchObject({ content: { step: null } });
    },
  );

  it("passes a null channel so the database settles the alert as skipped", async () => {
    const { store, execute } = repository({
      schemaVersion: 1,
      outcome: "skipped",
      reasonCode: "channel_not_configured",
    });
    await expect(
      store.claimInterestedReplyAlert({ ...claimInput, channelId: null }),
    ).resolves.toEqual({
      outcome: "skipped",
      reasonCode: "channel_not_configured",
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([id, null, token, 120]);
  });

  it("reads the client-channel refusal", async () => {
    const { store } = repository({
      schemaVersion: 1,
      outcome: "refused",
      reasonCode: "client_channel_refused",
    });
    await expect(store.claimInterestedReplyAlert(claimInput)).resolves.toEqual({
      outcome: "refused",
      reasonCode: "client_channel_refused",
    });
  });

  it("refuses an invalid channel id before any query runs", async () => {
    const { store, execute } = repository(claimed);
    await expect(
      store.claimInterestedReplyAlert({ ...claimInput, channelId: "#general" }),
    ).rejects.toThrow("safe database error");
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    { ...claimed, extra: true },
    { ...claimed, notification: { ...notification, email: "x@example.test" } },
    {
      ...claimed,
      notification: { ...notification, linkedinUrl: "javascript:alert(1)" },
    },
    { ...claimed, notification: { ...notification, conversationId: "nope" } },
    { schemaVersion: 1, outcome: "skipped", reasonCode: "Not a code" },
    { schemaVersion: 1, outcome: "surprise" },
  ])("refuses an answer it will not trust", async (loaded) => {
    const { store } = repository(loaded);
    await expect(store.claimInterestedReplyAlert(claimInput)).rejects.toThrow(
      "safe database error",
    );
  });

  it("hides a driver error that could carry query values", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => {
      throw new Error("Synthetic Candidate replied: Yes");
    });
    const store = createInterestedReplyAlertRepository(execute, safeError);
    await expect(store.claimInterestedReplyAlert(claimInput)).rejects.toThrow(
      /^safe database error$/u,
    );
  });

  it("settles with exact codes and refuses a free-text error", async () => {
    const { store, execute } = repository({
      schemaVersion: 1,
      outcome: "settled",
    });
    await expect(
      store.settleInterestedReplyAlert({
        notificationId: id,
        claimToken: token,
        outcome: "posted",
        errorCode: null,
        slackMessageTs: "1700000000.000100",
        retryAfterSeconds: null,
      }),
    ).resolves.toEqual({ outcome: "settled" });
    await expect(
      store.settleInterestedReplyAlert({
        notificationId: id,
        claimToken: token,
        outcome: "retry",
        errorCode: "Slack said something",
        slackMessageTs: null,
        retryAfterSeconds: 60,
      }),
    ).rejects.toThrow("safe database error");
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("reads dead-letter outcomes, including a live lease", async () => {
    await expect(
      repository({
        schemaVersion: 1,
        outcome: "busy",
        retryAt: "2026-10-30T12:02:00Z",
      }).store.deadLetterInterestedReplyAlert(id),
    ).resolves.toEqual({
      outcome: "busy",
      retryAt: "2026-10-30T12:02:00.000Z",
    });
    await expect(
      repository({
        schemaVersion: 1,
        outcome: "dead_lettered",
      }).store.deadLetterInterestedReplyAlert(id),
    ).resolves.toEqual({ outcome: "dead_lettered" });
    await expect(
      repository({
        schemaVersion: 1,
        outcome: "already_settled",
        status: "posted",
      }).store.deadLetterInterestedReplyAlert(id),
    ).resolves.toEqual({ outcome: "already_settled" });
  });

  it("lists resumable ids within the limit and refuses duplicates", async () => {
    await expect(
      repository([id, token]).store.listInterestedReplyAlertsToResume(25),
    ).resolves.toEqual([id, token]);
    await expect(
      repository([id, id]).store.listInterestedReplyAlertsToResume(25),
    ).rejects.toThrow("safe database error");
    await expect(
      repository([id, token]).store.listInterestedReplyAlertsToResume(1),
    ).rejects.toThrow("safe database error");
  });
});
