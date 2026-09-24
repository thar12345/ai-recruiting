import { describe, expect, it } from "vitest";

import {
  parseLoadSubmissionDeliveryStateInput,
  parseLoadSubmissionDeliveryStateOutcome,
  parseRetrySubmissionDeliveryInput,
  parseRetrySubmissionDeliveryOutcome,
  parseWithdrawSubmissionInput,
  parseWithdrawSubmissionOutcome,
} from "../src/slack-submission-web.ts";

const id = "00000000-0000-4000-8000-000000000001";
const command = {
  actorMemberId: id,
  actorAuthUserId: id,
  submissionId: id,
  idempotencyKey: id,
  correlationId: id,
};
const delivery = {
  submissionId: id,
  status: "pending",
  holdReason: null,
  errorCode: null,
  lockVersion: 2,
  companyName: "Example Company",
  companySlug: "example-company",
  channelStatus: "connected",
  channelHealthReason: null,
  cardUrl:
    "https://app.slack.com/client/T0SYNTH/C0SYNTH/thread/C0SYNTH-123.456",
  postRequestedAt: "2026-09-23T00:00:00Z",
  postedAt: "2026-09-23T00:00:01Z",
  transcriptPostedAt: null,
  withdrawnAt: null,
  withdrawnByName: null,
};

describe("Member submission delivery boundary", () => {
  it("admits only exact actor-bound commands and safe lock versions", () => {
    expect(
      parseLoadSubmissionDeliveryStateInput({
        actorMemberId: id,
        actorAuthUserId: id,
        conversationId: id,
      }),
    ).not.toBeNull();
    expect(parseRetrySubmissionDeliveryInput(command)).toEqual(command);
    expect(
      parseWithdrawSubmissionInput({ ...command, expectedLockVersion: 0 }),
    ).not.toBeNull();
    expect(
      parseWithdrawSubmissionInput({ ...command, expectedLockVersion: -1 }),
    ).toBeNull();
    expect(
      parseWithdrawSubmissionInput({
        ...command,
        expectedLockVersion: Number.MAX_SAFE_INTEGER + 1,
      }),
    ).toBeNull();
    expect(
      parseRetrySubmissionDeliveryInput({
        ...command,
        actorMemberId: "forged",
      }),
    ).toBeNull();
    expect(
      parseRetrySubmissionDeliveryInput({
        ...command,
        providerToken: "unexpected",
      }),
    ).toBeNull();
  });

  it("reads a posted card whose transcript is still pending without inventing its completion", () => {
    expect(
      parseLoadSubmissionDeliveryStateOutcome({ outcome: "loaded", delivery }),
    ).toEqual({ outcome: "loaded", delivery });
    expect(
      parseLoadSubmissionDeliveryStateOutcome({
        outcome: "loaded",
        delivery: null,
      }),
    ).toEqual({ outcome: "loaded", delivery: null });
    expect(
      parseLoadSubmissionDeliveryStateOutcome({ outcome: "actor_forbidden" }),
    ).toEqual({ outcome: "actor_forbidden" });
  });

  it.each([
    { status: "new_unknown_status" },
    { lockVersion: "2" },
    { postedAt: "not-a-date" },
    { channelHealthReason: "unknown_fault" },
    { holdReason: "unknown_hold" },
    { cardUrl: "javascript:alert(1)" },
    { cardUrl: "https://slack.com.attacker.test/card" },
    { cardUrl: "https://user:password@app.slack.com/card" },
    { cardUrl: "http://app.slack.com/card" },
  ])("refuses malformed delivery data %j", (change) => {
    expect(
      parseLoadSubmissionDeliveryStateOutcome({
        outcome: "loaded",
        delivery: { ...delivery, ...change },
      }),
    ).toBeNull();
  });

  it("accepts an unposted withdrawal with no update event and preserves a conflict", () => {
    expect(
      parseWithdrawSubmissionOutcome({
        outcome: "withdrawn",
        lockVersion: 3,
        outboxEventId: null,
        wasReplayed: false,
      }),
    ).toEqual({
      outcome: "withdrawn",
      lockVersion: 3,
      outboxEventId: null,
      wasReplayed: false,
    });
    expect(
      parseWithdrawSubmissionOutcome({ outcome: "conflict", lockVersion: 4 }),
    ).toEqual({ outcome: "conflict", lockVersion: 4 });
    expect(
      parseWithdrawSubmissionOutcome({
        outcome: "withdrawn",
        lockVersion: 3,
        outboxEventId: null,
        wasReplayed: "false",
      }),
    ).toBeNull();
  });

  it("requires retry event evidence and retains the named channel refusal", () => {
    expect(
      parseRetrySubmissionDeliveryOutcome({
        outcome: "requested",
        outboxEventId: id,
        wasReplayed: true,
      }),
    ).not.toBeNull();
    expect(
      parseRetrySubmissionDeliveryOutcome({
        outcome: "requested",
        outboxEventId: null,
        wasReplayed: true,
      }),
    ).toBeNull();
    expect(
      parseRetrySubmissionDeliveryOutcome({
        outcome: "channel_unhealthy",
        refusalReason: "bot_removed",
      }),
    ).toEqual({ outcome: "channel_unhealthy", refusalReason: "bot_removed" });
    expect(
      parseRetrySubmissionDeliveryOutcome({
        outcome: "channel_unhealthy",
        refusalReason: "private provider error message",
      }),
    ).toBeNull();
  });
});
