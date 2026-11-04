import { describe, expect, it, vi } from "vitest";
import { createSlackSubmissionRepository } from "../src/slack-submission-repository.ts";
import type { SlackChannelQueryExecutor } from "../src/slack-channel-repository.ts";

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const token = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const now = new Date("2026-09-23T12:00:00Z");
const fail = () => new Error("safe database error");
const document = {
  schemaVersion: 1,
  submissionId: id,
  status: "pending",
  channelId: id,
  channelExternalId: "C0SYNTH01",
  installationTeamId: "T0SYNTH01",
  channelReady: true,
  claimToken: token,
  cardMessageTs: "1700000000.000100",
  cardUrl: null,
  actionNonce: token,
  candidateName: "Synthetic candidate",
  headline: null,
  noteText: "Synthetic note",
  linkedinUrl: null,
  roleTitle: "Synthetic role",
  cplFirstName: "Synthetic",
  postRequestedAt: now.toISOString(),
  transcript: [
    {
      author: "Synthetic candidate",
      at: now.toISOString(),
      body: "Hello <@U0TEST>.",
      direction: "inbound",
    },
  ],
  postedTranscriptChunks: [
    { ordinal: 0, ts: "1700000000.000101", text: "Exact posted chunk" },
  ],
  transcriptPostedAt: null,
  withdrawnAt: null,
  withdrawnByName: null,
  cardUpdatedAt: null,
  resumeAfter: null,
  withdrawalNoticeTs: null,
};

describe("Slack submission repository", () => {
  it("refuses unknown transcript formatter versions", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      {
        loaded: {
          ...document,
          presentation: {
            version: 5,
            photoUrl: null,
            employerName: null,
            employerLogoUrl: null,
          },
        },
      },
    ]);
    await expect(
      createSlackSubmissionRepository(execute, fail).loadSubmissionDelivery(id),
    ).rejects.toThrow();
  });

  it.each([2, 3, 4])(
    "reads version %i visuals and rejects invalid image addresses",
    async (version) => {
      const presentation = {
        version,
        photoUrl: "https://media.example.invalid/photo.jpg",
        employerName: "Example Labs",
        employerLogoUrl: "https://media.example.invalid/logo.jpg",
      };
      const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
        { loaded: { ...document, presentation } },
      ]);
      const store = createSlackSubmissionRepository(execute, fail);
      await expect(store.loadSubmissionDelivery(id)).resolves.toMatchObject({
        presentation,
      });
      execute.mockResolvedValueOnce([
        {
          loaded: {
            ...document,
            presentation: { ...presentation, photoUrl: "javascript:alert(1)" },
          },
        },
      ]);
      await expect(store.loadSubmissionDelivery(id)).rejects.toThrow(
        "safe database error",
      );
    },
  );
  it("loads exact frozen sensitive content, original destination and partial progress", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { loaded: document },
    ]);
    const store = createSlackSubmissionRepository(execute, fail);
    await expect(store.loadSubmissionDelivery(id)).resolves.toEqual(document);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([id]);
    expect(execute.mock.calls[0]?.[0].join("$")).toContain(
      "private.load_submission_delivery",
    );
  });
  it.each([
    { schemaVersion: 2 },
    { status: "invented" },
    { actionNonce: "not-a-uuid" },
    { channelReady: true, channelId: null },
    { unexpected: "field" },
    {
      postedTranscriptChunks: [
        { ordinal: 1, ts: "1700000000.000101", text: "gap" },
      ],
    },
    {
      transcript: [
        { author: "x", at: "bad-date", body: "x", direction: "inbound" },
      ],
    },
  ])("refuses an untrusted delivery document %j", async (override) => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { loaded: { ...document, ...override } },
    ]);
    await expect(
      createSlackSubmissionRepository(execute, fail).loadSubmissionDelivery(id),
    ).rejects.toThrow("safe database error");
  });
  it("binds provider permalink receipts and refuses a lookalike Slack host", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { outcome: "recorded" },
    ]);
    const store = createSlackSubmissionRepository(execute, fail);
    const input = {
      submissionId: id,
      cardMessageTs: "1700000000.000100",
      permalink:
        "https://synthetic.slack.com/archives/C0SYNTH01/p1700000000000100",
    };
    await expect(store.recordSubmissionCardPermalink(input)).resolves.toEqual({
      outcome: "recorded",
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      id,
      input.cardMessageTs,
      input.permalink,
    ]);
    await expect(
      store.recordSubmissionCardPermalink({
        ...input,
        permalink: "https://slack.com.evil.invalid/card",
      }),
    ).rejects.toThrow("safe database error");
    expect(execute).toHaveBeenCalledOnce();
  });
  it("returns absent state and hides driver diagnostics", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { loaded: null },
    ]);
    const store = createSlackSubmissionRepository(execute, fail);
    await expect(store.loadSubmissionDelivery(id)).resolves.toBeNull();
    execute.mockRejectedValueOnce(new Error("raw private query content"));
    await expect(store.loadSubmissionDelivery(id)).rejects.toThrow(
      "safe database error",
    );
  });
  it("projects content-free claim answers and validates held reasons", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { outcome: "held", holdReason: "gate_off" },
    ]);
    const store = createSlackSubmissionRepository(execute, fail);
    const input = {
      submissionId: id,
      workerId: "slack-worker",
      claimToken: token,
      leaseSeconds: 300,
      now,
      gateEnabled: false,
    };
    await expect(store.claimSubmissionDelivery(input)).resolves.toEqual({
      outcome: "held",
      holdReason: "gate_off",
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      id,
      "slack-worker",
      token,
      300,
      now,
      false,
    ]);
    execute.mockResolvedValueOnce([
      { outcome: "claimed", holdReason: "gate_off" },
    ]);
    await expect(store.claimSubmissionDelivery(input)).rejects.toThrow(
      "safe database error",
    );
  });
  it("rejects malformed input before querying", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>();
    const store = createSlackSubmissionRepository(execute, fail);
    await expect(store.loadSubmissionDelivery("bad")).rejects.toThrow(
      "safe database error",
    );
    await expect(
      store.recordSubmissionTranscriptChunk({
        submissionId: id,
        claimToken: token,
        ordinal: 200,
        ts: "1700000000.1",
        text: "x",
      }),
    ).rejects.toThrow("safe database error");
    await expect(store.listSubmissionDeliveriesToResume(101)).rejects.toThrow(
      "safe database error",
    );
    expect(execute).not.toHaveBeenCalled();
  });
  it("binds the exact settlement token and treats unknown outcomes as failures", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { outcome: "posted", candidacyTransitioned: true },
    ]);
    const store = createSlackSubmissionRepository(execute, fail);
    const input = {
      submissionId: id,
      claimToken: token,
      outcome: "posted" as const,
      messageTs: "1700000000.000100",
      channelExternalId: "C0SYNTH01",
      errorCode: null,
      now,
      correlationId: id,
    };
    await expect(store.settleSubmissionDelivery(input)).resolves.toEqual({
      outcome: "posted",
      candidacyTransitioned: true,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      id,
      token,
      "posted",
      "1700000000.000100",
      "C0SYNTH01",
      null,
      now,
      id,
      null,
    ]);
    execute.mockResolvedValueOnce([
      { outcome: "unknown", candidacyTransitioned: false },
    ]);
    await expect(store.settleSubmissionDelivery(input)).rejects.toThrow(
      "safe database error",
    );
  });
  it("persists chunk text as a bound value and does not reinterpret Slack syntax", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { outcome: "recorded" },
    ]);
    const store = createSlackSubmissionRepository(execute, fail);
    await store.recordSubmissionTranscriptChunk({
      submissionId: id,
      claimToken: token,
      ordinal: 0,
      ts: "1700000000.000101",
      text: "Exact <@U0TEST>",
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      id,
      token,
      0,
      "1700000000.000101",
      "Exact <@U0TEST>",
    ]);
    await store.recordSubmissionTranscriptPosted({
      submissionId: id,
      claimToken: token,
      chunks: [{ ts: "1700000000.000101", text: "Exact <@U0TEST>" }],
      now,
    });
    expect(execute.mock.calls[1]?.slice(1)).toEqual([
      id,
      token,
      '[{"ts":"1700000000.000101","text":"Exact <@U0TEST>"}]',
      now,
    ]);
    await store.markSubmissionCardUpdated({
      submissionId: id,
      cardMessageTs: "1700000000.000100",
      noticeTs: "1700000000.000110",
      now,
    });
    expect(execute.mock.calls[2]?.slice(1)).toEqual([
      id,
      "1700000000.000100",
      "1700000000.000110",
      now,
    ]);
  });
  it("bounds and validates content-free recovery ids", async () => {
    const execute = vi.fn<SlackChannelQueryExecutor>(async () => [
      { loaded: [id] },
    ]);
    const store = createSlackSubmissionRepository(execute, fail);
    await expect(store.listSubmissionDeliveriesToResume(25)).resolves.toEqual([
      id,
    ]);
    execute.mockResolvedValueOnce([{ loaded: [id, id] }]);
    await expect(store.listSubmissionDeliveriesToResume(25)).rejects.toThrow(
      "safe database error",
    );
  });
});
