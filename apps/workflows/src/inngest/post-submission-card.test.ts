// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  createFakeSlackPort,
  postSubmissionCard,
  updateSubmissionCard,
  type SlackSubmissionPorts,
  type SlackPort,
} from "@provena/application";
import { InMemoryProviderIdempotency } from "@provena/testkit";
import { slackSubmissionComposer } from "../lib/slack-submission";
import {
  FakeSubmissionStore,
  submissionFixtureId,
  submissionCorrelationId,
  submissionFixtureStart,
} from "../test/slack-submission-fixture";
import { createPostSubmissionCard } from "./post-submission-card";
import { createUpdateSubmissionCard } from "./update-submission-card";

function rig() {
  const store = new FakeSubmissionStore();
  const slack = createFakeSlackPort();
  const ledger = new InMemoryProviderIdempotency();
  let now = submissionFixtureStart;
  let sequence = 1;
  const ports: SlackSubmissionPorts = {
    store,
    slack,
    idempotency: ledger,
    composer: slackSubmissionComposer,
    signingSecret: "synthetic-signing-secret",
    enabled: true,
    observeFailure: vi.fn(async () => undefined),
    now: () => now,
    claimToken: () =>
      `00000000-0000-4000-8000-${String(57000 + sequence++).padStart(12, "0")}`,
  };
  return {
    ports,
    store,
    slack,
    ledger,
    advance: () => {
      now = new Date(now.getTime() + 301000);
    },
    run: () =>
      postSubmissionCard(ports, submissionFixtureId, submissionCorrelationId),
  };
}
const envelope = () => ({
  schemaVersion: 1,
  recordId: submissionFixtureId,
  outboxEventId: "00000000-0000-4000-8000-000000005711",
  correlationId: submissionCorrelationId,
  causationId: null,
  companyId: "00000000-0000-4000-8000-000000005712",
  roleId: "00000000-0000-4000-8000-000000005713",
  candidacyId: "00000000-0000-4000-8000-000000005714",
});

const callsOf = (
  slack: ReturnType<typeof createFakeSlackPort>,
  method: string,
) => slack.calls.filter((call) => call.method === method);

const hasImage = (input: unknown) =>
  JSON.stringify(input).includes('"type":"image"');

describe("submission card delivery", () => {
  it("posts the manual note with profile images and readable version 3 emails", async () => {
    const r = rig();
    r.store.state = {
      ...r.store.state,
      noteText: "Recruiter-written note.",
      presentation: {
        version: 3,
        photoUrl: "https://media.example.invalid/person.jpg",
        employerName: "Example Labs",
        employerLogoUrl: "https://media.example.invalid/company.jpg",
      },
      transcript: [
        {
          author: "Synthetic Candidate",
          at: submissionFixtureStart.toISOString(),
          body: "<p>Happy to talk.</p><blockquote><p>Earlier email.</p></blockquote>",
          direction: "inbound",
        },
      ],
    };
    await r.run();
    await r.run();
    const posts = callsOf(r.slack, "postMessage");
    expect(posts).toHaveLength(2);
    expect(JSON.stringify(posts[0])).toContain("Recruiter-written note.");
    expect(JSON.stringify(posts[0])).toContain(
      "https://media.example.invalid/person.jpg",
    );
    expect(JSON.stringify(posts[1])).toContain("Happy to talk.");
    expect(JSON.stringify(posts[1])).not.toContain("<p>");
    expect(JSON.stringify(posts[1])).not.toContain("Earlier email.");
  });

  it("lays out version 4 emails one line per provider div", async () => {
    const r = rig();
    r.store.state = {
      ...r.store.state,
      presentation: {
        version: 4,
        photoUrl: null,
        employerName: null,
        employerLogoUrl: null,
      },
      transcript: [
        {
          author: "Synthetic Sender",
          at: submissionFixtureStart.toISOString(),
          body: "<div>Best,</div><div>Sam Synthetic</div><div>Founder</div>",
          direction: "outbound",
        },
      ],
    };
    await r.run();
    const posts = callsOf(r.slack, "postMessage");
    expect(posts).toHaveLength(2);
    expect(JSON.stringify(posts[1])).toContain(
      JSON.stringify("Best,\nSam Synthetic\nFounder"),
    );
  });

  it("keeps frozen photos and safe formatted exchanges across duplicate delivery attempts", async () => {
    const r = rig();
    r.store.state = {
      ...r.store.state,
      presentation: {
        version: 2,
        photoUrl: "https://media.example.invalid/person.jpg",
        employerName: "Example Labs",
        employerLogoUrl: "https://media.example.invalid/company.jpg",
      },
    };
    await r.run();
    await r.run();
    const posts = callsOf(r.slack, "postMessage");
    expect(posts).toHaveLength(2);
    expect(posts[0]?.input).toMatchObject({
      blocks: expect.arrayContaining([
        expect.objectContaining({
          accessory: expect.objectContaining({
            image_url: "https://media.example.invalid/person.jpg",
          }),
        }),
      ]),
    });
    expect(posts[1]?.input).toMatchObject({
      plainText: true,
      blocks: expect.arrayContaining([
        {
          type: "section",
          text: {
            type: "plain_text",
            text: "Synthetic email <@U0MENTION>",
            emoji: false,
          },
        },
      ]),
    });
    expect(r.store.state.postedTranscriptChunks).toHaveLength(1);
  });
  it("holds with the gate off, even when credentials and a ready channel exist", async () => {
    const r = rig();
    expect(
      await postSubmissionCard(
        { ...r.ports, enabled: false },
        submissionFixtureId,
        submissionCorrelationId,
      ),
    ).toEqual({ outcome: "held", reasonCode: "gate_off" });
    expect(r.slack.calls).toEqual([]);
  });
  it("holds an unhealthy first channel without creating an effect", async () => {
    const r = rig();
    r.store.state = { ...r.store.state, channelReady: false };
    expect(await r.run()).toMatchObject({
      outcome: "held",
      reasonCode: "channel_unhealthy",
    });
    expect(r.ledger.records.size).toBe(0);
  });
  it("posts once across duplicate events through the actual worker", async () => {
    const r = rig();
    const fn = createPostSubmissionCard(
      new Inngest({ id: "test-slack" }),
      r.ports,
    );
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const engine = new InngestTestEngine({ function: fn });
      const run = await engine.execute({
        events: [
          {
            name: "provena/submission.delivery.requested.v1",
            data: {
              ...envelope(),
              outboxEventId: `00000000-0000-4000-8000-${String(58100 + attempt).padStart(12, "0")}`,
            },
          },
        ],
        transformCtx: mockCtx,
      });
      expect(run.error).toBeUndefined();
      expect(JSON.stringify(run.result)).not.toContain("Synthetic");
    }
    expect(callsOf(r.slack, "postMessage")).toHaveLength(2);
    expect(r.store.state.status).toBe("pending");
    expect(r.store.state.transcriptPostedAt).not.toBeNull();
    expect(callsOf(r.slack, "postMessage")[1]?.input).toMatchObject({
      plainText: true,
      threadTs: r.store.state.cardMessageTs,
    });
  });
  it("adopts a POST whose answer was lost by nonce without posting twice", async () => {
    const r = rig();
    let first = true;
    const slack: SlackPort = {
      ...r.slack,
      postMessage: async (input) => {
        const posted = await r.slack.postMessage(input);
        if (first) {
          first = false;
          throw new Error("synthetic lost response");
        }
        return posted;
      },
    };
    expect(
      await postSubmissionCard(
        { ...r.ports, slack },
        submissionFixtureId,
        submissionCorrelationId,
      ),
    ).toMatchObject({ outcome: "posted" });
    expect(callsOf(r.slack, "listChannelHistory")).toHaveLength(1);
    expect(callsOf(r.slack, "postMessage")).toHaveLength(2);
  });
  it("does not repost when uncertain history is empty or incomplete", async () => {
    const r = rig();
    let posts = 0;
    const slack: SlackPort = {
      ...r.slack,
      postMessage: async () => {
        posts += 1;
        throw new Error("lost");
      },
      listChannelHistory: async () => ({
        ok: true,
        value: { messages: [], nextCursor: null, hasMore: true },
      }),
    };
    const ports = { ...r.ports, slack };
    expect(
      await postSubmissionCard(
        ports,
        submissionFixtureId,
        submissionCorrelationId,
      ),
    ).toMatchObject({ outcome: "failed", reasonCode: "history_incomplete" });
    r.advance();
    await postSubmissionCard(
      ports,
      submissionFixtureId,
      submissionCorrelationId,
    );
    expect(posts).toBe(1);
  });
  it("resumes after card settlement failed and keeps the original channel", async () => {
    const r = rig();
    const settle = r.store.settleSubmissionDelivery;
    r.store.settleSubmissionDelivery = vi
      .fn()
      .mockRejectedValueOnce(new Error("driver private detail"))
      .mockImplementation(settle);
    await expect(r.run()).rejects.toThrow("driver private detail");
    r.advance();
    r.store.state = { ...r.store.state, channelReady: false };
    expect(await r.run()).toMatchObject({ outcome: "posted" });
    expect(callsOf(r.slack, "postMessage")).toHaveLength(2);
    expect(callsOf(r.slack, "postMessage")[0]?.input).toMatchObject({
      channelId: "C0SYNTHCHANNEL",
    });
  });
  it("resumes independently after a transcript chunk record fails", async () => {
    const r = rig();
    r.store.state = {
      ...r.store.state,
      transcript: [
        {
          author: "Synthetic",
          at: submissionFixtureStart.toISOString(),
          body: "x".repeat(9000),
          direction: "inbound",
        },
      ],
    };
    const record = r.store.recordSubmissionTranscriptChunk;
    r.store.recordSubmissionTranscriptChunk = vi
      .fn()
      .mockRejectedValueOnce(new Error("chunk write failed"))
      .mockImplementation(record);
    await expect(r.run()).rejects.toThrow("chunk write failed");
    expect(r.store.state.status).toBe("pending");
    expect(await r.run()).toMatchObject({ outcome: "posted" });
    const posts = callsOf(r.slack, "postMessage");
    expect(posts).toHaveLength(4);
    expect(r.store.state.postedTranscriptChunks).toHaveLength(3);
    for (const chunk of r.store.state.postedTranscriptChunks)
      expect(chunk.text.length).toBeLessThanOrEqual(4000);
  });
  it("makes exhausted definite failures visible and allows an explicit repaired retry", async () => {
    const r = rig();
    const slack = createFakeSlackPort({
      postMessage: { ok: false, error: "ratelimited", retryAfterSeconds: 1 },
    });
    const ports = { ...r.ports, slack };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      r.advance();
      await postSubmissionCard(
        ports,
        submissionFixtureId,
        submissionCorrelationId,
      );
    }
    expect(r.store.state.status).toBe("post_failed");
    expect(r.store.failure).toBe("ratelimited");
    r.advance();
    r.store.state = { ...r.store.state, status: "awaiting_delivery" };
    expect(await r.run()).toMatchObject({ outcome: "posted" });
  });
  it("re-sends a card Slack refuses with invalid_blocks once without images", async () => {
    const r = rig();
    r.store.state = {
      ...r.store.state,
      presentation: {
        version: 3,
        photoUrl: "https://media.example.invalid/person.jpg",
        employerName: "Example Labs",
        employerLogoUrl:
          "https://www.google.com/s2/favicons?domain=example.invalid&sz=64",
      },
    };
    const attempts: unknown[] = [];
    const slack: SlackPort = {
      ...r.slack,
      postMessage: async (input) => {
        attempts.push(input);
        return hasImage(input)
          ? { ok: false, error: "invalid_blocks" }
          : r.slack.postMessage(input);
      },
    };
    expect(
      await postSubmissionCard(
        { ...r.ports, slack },
        submissionFixtureId,
        submissionCorrelationId,
      ),
    ).toMatchObject({ outcome: "posted" });
    // The refused card, the card without images, then the transcript.
    expect(attempts).toHaveLength(3);
    expect(hasImage(attempts[0])).toBe(true);
    const resent = JSON.stringify(attempts[1]);
    expect(hasImage(attempts[1])).toBe(false);
    expect(resent).toContain("Example Labs");
    expect(resent).toContain("Approve intro");
    expect(resent).toContain("Synthetic submission note");
    expect(r.store.state.cardMessageTs).not.toBeNull();
    expect(r.store.failure).toBeNull();
  });
  it("sends no second card when invalid_blocks has no image to remove", async () => {
    const r = rig();
    const postMessage = vi.fn(async () => ({
      ok: false as const,
      error: "invalid_blocks",
    }));
    const result = await postSubmissionCard(
      { ...r.ports, slack: { ...r.slack, postMessage } },
      submissionFixtureId,
      submissionCorrelationId,
    );
    expect(result).toMatchObject({
      outcome: "failed",
      reasonCode: "invalid_blocks",
    });
    expect(postMessage).toHaveBeenCalledTimes(1);
  });
  it("does not strip images for any other refusal or an ambiguous outcome", async () => {
    for (const refusal of [
      { ok: false as const, error: "not_in_channel" },
      { ok: false as const, error: "request_timeout" },
    ]) {
      const r = rig();
      r.store.state = {
        ...r.store.state,
        presentation: {
          version: 3,
          photoUrl: "https://media.example.invalid/person.jpg",
          employerName: "Example Labs",
          employerLogoUrl: null,
        },
      };
      const postMessage = vi.fn(async () => refusal);
      await postSubmissionCard(
        { ...r.ports, slack: { ...r.slack, postMessage } },
        submissionFixtureId,
        submissionCorrelationId,
      );
      expect(postMessage).toHaveBeenCalledTimes(1);
    }
  });
  it("re-sends a withdrawn card rewrite once without images", async () => {
    const r = rig();
    r.store.state = {
      ...r.store.state,
      presentation: {
        version: 3,
        photoUrl: null,
        employerName: "Example Labs",
        employerLogoUrl:
          "https://www.google.com/s2/favicons?domain=example.invalid&sz=64",
      },
    };
    await r.run();
    r.store.withdraw();
    const slack: SlackPort = {
      ...r.slack,
      updateMessage: async (input) =>
        hasImage(input)
          ? { ok: false, error: "invalid_blocks" }
          : r.slack.updateMessage(input),
    };
    expect(
      await updateSubmissionCard({ ...r.ports, slack }, submissionFixtureId),
    ).toMatchObject({ outcome: "updated" });
    const updates = callsOf(r.slack, "updateMessage");
    expect(updates).toHaveLength(1);
    expect(JSON.stringify(updates[0]?.input)).toContain("Example Labs");
    expect(JSON.stringify(updates[0]?.input)).toContain("Withdrawn");
  });
  it("recovers the actual permalink without repeating the card or transcript", async () => {
    const r = rig();
    let attempts = 0;
    const slack: SlackPort = {
      ...r.slack,
      getPermalink: async (input) => {
        if (attempts++ === 0) return { ok: false, error: "request_timeout" };
        return r.slack.getPermalink(input);
      },
    };
    const run = () =>
      postSubmissionCard(
        { ...r.ports, slack },
        submissionFixtureId,
        submissionCorrelationId,
      );
    expect(await run()).toMatchObject({
      outcome: "retry",
      reasonCode: "permalink_unavailable",
    });
    expect(r.store.state.transcriptPostedAt).not.toBeNull();
    expect(r.store.state.cardUrl).toBeNull();
    expect(await run()).toMatchObject({ outcome: "settled" });
    expect(r.store.state.cardUrl).toContain(
      "https://provena.slack.com/archives/",
    );
    expect(callsOf(r.slack, "postMessage")).toHaveLength(2);
  });
  it("persists a transcript rate limit across recovery invocations", async () => {
    const r = rig();
    let attempts = 0;
    const slack: SlackPort = {
      ...r.slack,
      postMessage: async (input) => {
        if (input.threadTs !== undefined && attempts++ === 0)
          return { ok: false, error: "ratelimited", retryAfterSeconds: 300 };
        return r.slack.postMessage(input);
      },
    };
    const run = () =>
      postSubmissionCard(
        { ...r.ports, slack },
        submissionFixtureId,
        submissionCorrelationId,
      );
    expect(await run()).toMatchObject({
      outcome: "retry",
      retryAfterSeconds: 300,
    });
    expect(await run()).toMatchObject({
      outcome: "retry",
      retryAfterSeconds: 300,
    });
    expect(attempts).toBe(1);
    r.advance();
    expect(await run()).toMatchObject({ outcome: "posted" });
  });
  it("persists a withdrawal rewrite rate limit across recovery invocations", async () => {
    const r = rig();
    await r.run();
    r.store.withdraw();
    let attempts = 0;
    const slack: SlackPort = {
      ...r.slack,
      updateMessage: async (input) => {
        if (attempts++ === 0)
          return { ok: false, error: "ratelimited", retryAfterSeconds: 300 };
        return r.slack.updateMessage(input);
      },
    };
    const run = () =>
      updateSubmissionCard({ ...r.ports, slack }, submissionFixtureId);
    expect(await run()).toMatchObject({
      outcome: "retry",
      retryAfterSeconds: 300,
    });
    expect(await run()).toMatchObject({
      outcome: "retry",
      retryAfterSeconds: 300,
    });
    expect(attempts).toBe(1);
    r.advance();
    expect(await run()).toMatchObject({ outcome: "updated" });
  });
  it("stops new transcript chunks when withdrawal wins after the first chunk", async () => {
    const r = rig();
    r.store.state = {
      ...r.store.state,
      transcript: [
        {
          author: "Synthetic",
          at: submissionFixtureStart.toISOString(),
          body: "x".repeat(9000),
          direction: "inbound",
        },
      ],
    };
    let chunks = 0;
    const slack: SlackPort = {
      ...r.slack,
      postMessage: async (input) => {
        const answer = await r.slack.postMessage(input);
        if (
          input.metadata?.eventType === "provena_submission_transcript" &&
          ++chunks === 1
        )
          r.store.withdraw();
        return answer;
      },
    };
    expect(
      await postSubmissionCard(
        { ...r.ports, slack },
        submissionFixtureId,
        submissionCorrelationId,
      ),
    ).toMatchObject({ outcome: "updated" });
    expect(chunks).toBe(1);
    expect(r.store.state.transcriptPostedAt).toBeNull();
  });
  it("does not report successful delivery when durable receipts refuse the write", async () => {
    const r = rig();
    r.store.recordSubmissionTranscriptChunk = vi.fn(async () => ({
      outcome: "conflict",
    }));
    expect(await r.run()).toMatchObject({
      outcome: "retry",
      reasonCode: "transcript_receipt_refused",
    });
    expect(r.store.state.transcriptPostedAt).toBeNull();
  });
  it("withdraws a card posted while withdrawal won the database race", async () => {
    const r = rig();
    let first = true;
    const slack: SlackPort = {
      ...r.slack,
      postMessage: async (input) => {
        const answer = await r.slack.postMessage(input);
        if (first) {
          first = false;
          r.store.withdraw();
        }
        return answer;
      },
    };
    expect(
      await postSubmissionCard(
        { ...r.ports, slack },
        submissionFixtureId,
        submissionCorrelationId,
      ),
    ).toMatchObject({ outcome: "updated" });
    expect(r.store.state.status).toBe("withdrawn");
    expect(r.store.state.cardUpdatedAt).not.toBeNull();
    expect(callsOf(r.slack, "updateMessage")).toHaveLength(1);
    expect(callsOf(r.slack, "postMessage")).toHaveLength(2);
  });
  it("recovers a lost withdrawal notice and repeats neither update nor notice", async () => {
    const r = rig();
    await r.run();
    r.store.withdraw();
    let first = true;
    const slack: SlackPort = {
      ...r.slack,
      postMessage: async (input) => {
        const answer = await r.slack.postMessage(input);
        if (first) {
          first = false;
          throw new Error("lost notice");
        }
        return answer;
      },
    };
    const ports = { ...r.ports, slack };
    expect(
      await updateSubmissionCard(ports, submissionFixtureId),
    ).toMatchObject({ outcome: "updated" });
    expect(
      await updateSubmissionCard(ports, submissionFixtureId),
    ).toMatchObject({ outcome: "settled" });
    expect(callsOf(r.slack, "postMessage")).toHaveLength(3);
    expect(callsOf(r.slack, "updateMessage")).toHaveLength(1);
  });
  it("registers the withdrawal consumer and refuses malformed envelopes before provider work", async () => {
    const r = rig();
    const fn = createUpdateSubmissionCard(
      new Inngest({ id: "test-slack-update" }),
      r.ports,
    );
    const run = await new InngestTestEngine({ function: fn }).execute({
      events: [
        { name: "provena/submission.card.update.requested.v1", data: {} },
      ],
      transformCtx: mockCtx,
    });
    expect(run.error).toMatchObject({
      message: "submission_update_event_invalid",
    });
    expect(r.slack.calls).toEqual([]);
  });
});
