// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createFakeSlackPort,
  type InterestedReplyAlertContent,
  type SlackPort,
} from "@provena/application";
import { FakeInterestedReplyAlertStore } from "@provena/testkit";

import { createInterestedReplyAlertPorts } from "../lib/interested-reply-alert";
import {
  createNotifyInterestedReply,
  deadLetterInterestedReplyAlert,
  notifyInterestedReplySchedule,
  settleInterestedReplyAlertFailure,
} from "./notify-interested-reply";

const ids = {
  company: "00000000-0000-4000-8000-000000000901",
  conversation: "00000000-0000-4000-8000-000000000902",
  correlation: "00000000-0000-4000-8000-000000000903",
  notification: "00000000-0000-4000-8000-000000000904",
  outbox: "00000000-0000-4000-8000-000000000905",
  second: "00000000-0000-4000-8000-000000000906",
} as const;
const internalChannel = "C0INTERNAL1";
const clientChannel = "C0CLIENT01";
const start = new Date("2026-10-30T12:00:00.000Z");

const candidateWords = "Synthetic reply: Tuesday at ten works for a call.";
const content: InterestedReplyAlertContent = {
  conversationId: ids.conversation,
  candidateName: "Synthetic Candidate",
  linkedinUrl: "https://linkedin.com/in/synthetic-candidate",
  companyName: "Synthetic Company",
  roleTitle: "Synthetic Role",
  step: { position: 2, count: 3 },
  replyBody: candidateWords,
};

function rig(
  options: Readonly<{ slack?: SlackPort; channelId?: string | null }> = {},
) {
  const store = new FakeInterestedReplyAlertStore(start);
  store.add(ids.notification, content);
  const fakeSlack = createFakeSlackPort();
  const slack = options.slack ?? fakeSlack;
  const ports = createInterestedReplyAlertPorts(
    {
      appOrigin: "https://app.example.test",
      ...(options.channelId === null
        ? {}
        : {
            slackInterestedReplyChannelId: options.channelId ?? internalChannel,
          }),
    },
    store,
    slack,
  );
  const fn = createNotifyInterestedReply(
    new Inngest({ id: "notify-interested-reply-test", isDev: true }),
    ports,
  );
  const engine = () => new InngestTestEngine({ function: fn });
  const posts = () =>
    fakeSlack.calls.filter((call) => call.method === "postMessage");
  return { store, fakeSlack, ports, fn, engine, posts };
}

function event(recordId: string = ids.notification) {
  return {
    name: "provena/interested-reply.notify.requested.v1",
    data: {
      candidacyId: null,
      causationId: null,
      companyId: ids.company,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
      recordId,
      roleId: null,
      schemaVersion: 1,
    },
  };
}

const cronEvent = Object.freeze({
  data: { cron: notifyInterestedReplySchedule },
  name: "inngest/scheduled.timer",
});

describe("notify-interested-reply-v1", () => {
  it("declares the id, retries, concurrency and both triggers", () => {
    const { fn } = rig();
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          retries: number;
          triggers: { event?: string; cron?: string }[];
        };
      }
    ).opts;
    expect(options.id).toBe("notify-interested-reply-v1");
    expect(options.retries).toBe(5);
    expect(options.concurrency).toEqual([
      { limit: 4 },
      { key: "event.data.recordId", limit: 1 },
    ]);
    expect(options.triggers).toEqual([
      expect.objectContaining({
        event: "provena/interested-reply.notify.requested.v1",
      }),
      { cron: "*/5 * * * *" },
    ]);
  });

  it("posts once to the configured channel and persists no personal data", async () => {
    const r = rig();
    const run = await r.engine().execute({
      events: [event()],
      transformCtx: mockCtx,
    });
    expect(run.error).toBeUndefined();
    expect(run.result).toEqual({ outcome: "posted", reasonCode: null });
    const serialised = JSON.stringify(run.result);
    for (const word of ["Synthetic", "Tuesday", "linkedin"])
      expect(serialised).not.toContain(word);
    expect(r.posts()).toHaveLength(1);
    expect(r.posts()[0]?.input).toMatchObject({
      channelId: internalChannel,
      plainText: true,
    });
    expect(JSON.stringify(r.posts()[0]?.input)).toContain(
      `https://app.example.test/triage?thread=${ids.conversation}`,
    );
    expect(r.store.row(ids.notification)).toMatchObject({
      status: "posted",
      slackMessageTs: "1700000000.000001",
    });
  });

  it("posts nothing on a replayed event once the alert is posted", async () => {
    const r = rig();
    await r.engine().execute({ events: [event()], transformCtx: mockCtx });
    const replay = await r.engine().execute({
      events: [event()],
      transformCtx: mockCtx,
    });
    expect(replay.error).toBeUndefined();
    expect(replay.result).toEqual({ outcome: "settled", reasonCode: null });
    expect(r.posts()).toHaveLength(1);
  });

  it("sends nothing and raises nothing when no channel is configured", async () => {
    const r = rig({ channelId: null });
    const run = await r.engine().execute({
      events: [event()],
      transformCtx: mockCtx,
    });
    expect(run.error).toBeUndefined();
    expect(run.result).toEqual({
      outcome: "skipped",
      reasonCode: "channel_not_configured",
    });
    expect(r.fakeSlack.calls).toEqual([]);
    expect(r.store.row(ids.notification).status).toBe("skipped");
  });

  it("refuses to post when the configured channel is a client channel", async () => {
    const r = rig({ channelId: clientChannel });
    r.store.clientChannelIds.add(clientChannel);
    const run = await r.engine().execute({
      events: [event()],
      transformCtx: mockCtx,
    });
    expect(run.error).toBeUndefined();
    expect(run.result).toEqual({
      outcome: "refused",
      reasonCode: "client_channel_refused",
    });
    expect(r.fakeSlack.calls).toEqual([]);
    expect(r.store.row(ids.notification).status).toBe("refused");
  });

  it("releases the alert and asks Inngest to retry after a Slack failure", async () => {
    const slack = createFakeSlackPort({
      postMessage: { ok: false, error: "ratelimited", retryAfterSeconds: 30 },
    });
    const r = rig({ slack });
    const run = await r.engine().execute({
      events: [event()],
      transformCtx: mockCtx,
    });
    expect(run.error).toMatchObject({
      message: "interested_reply_alert_retry:ratelimited",
      name: "RetryAfterError",
    });
    expect(r.store.row(ids.notification)).toMatchObject({
      status: "pending",
      claimToken: null,
      lastErrorCode: "ratelimited",
    });
  });

  it("retries a busy claim after the lease without reaching Slack", async () => {
    const r = rig();
    r.store.row(ids.notification).claimToken =
      "00000000-0000-4000-8000-000000000999";
    r.store.row(ids.notification).leaseExpiresAt = new Date(
      start.getTime() + 60_000,
    );
    const run = await r.engine().execute({
      events: [event()],
      transformCtx: mockCtx,
    });
    expect(run.error).toMatchObject({
      message: "interested_reply_alert_claim_busy",
      name: "RetryAfterError",
    });
    expect(r.fakeSlack.calls).toEqual([]);
  });

  it("wraps a database failure in an opaque error", async () => {
    const r = rig();
    vi.spyOn(r.store, "claimInterestedReplyAlert").mockRejectedValue(
      new Error(`could not load ${candidateWords}`),
    );
    const failing = createNotifyInterestedReply(
      new Inngest({ id: "notify-interested-reply-test", isDev: true }),
      createInterestedReplyAlertPorts(
        {
          appOrigin: "https://app.example.test",
          slackInterestedReplyChannelId: internalChannel,
        },
        r.store,
        r.fakeSlack,
      ),
    );
    const run = await new InngestTestEngine({ function: failing }).execute({
      events: [event()],
      transformCtx: mockCtx,
    });
    expect(run.error).toMatchObject({
      message: "interested_reply_alert_failed",
    });
    expect(JSON.stringify(run.error)).not.toContain("Tuesday");
  });

  it("resumes a pending alert whose event was lost, from the cron sweep", async () => {
    const r = rig();
    r.store.now = new Date(start.getTime() + 6 * 60_000);
    const run = await r.engine().execute({
      events: [cronEvent],
      transformCtx: mockCtx,
    });
    expect(run.error).toBeUndefined();
    expect(run.result).toEqual({ resumed: 1, outcomes: { posted: 1 } });
    expect(r.posts()).toHaveLength(1);
    expect(JSON.stringify(run.result)).not.toContain("Synthetic");
  });

  it("leaves a fresh alert to its event path", async () => {
    const r = rig();
    const run = await r.engine().execute({
      events: [cronEvent],
      transformCtx: mockCtx,
    });
    expect(run.result).toEqual({ resumed: 0, outcomes: {} });
    expect(r.fakeSlack.calls).toEqual([]);
  });

  it("dead-letters after ten attempts across event and sweep runs", async () => {
    const slack = createFakeSlackPort({
      postMessage: { ok: false, error: "channel_not_found" },
    });
    const r = rig({ slack });
    // Each sweep runs after the longest wait, so every one finds the alert due.
    for (let attempt = 0; attempt < 11; attempt += 1) {
      r.store.now = new Date(start.getTime() + (attempt + 1) * 61 * 60_000);
      await r.engine().execute({ events: [cronEvent], transformCtx: mockCtx });
    }
    expect(r.store.row(ids.notification)).toMatchObject({
      status: "dead_lettered",
      lastErrorCode: "attempts_exhausted",
      attemptCount: 10,
    });
  });

  it("dead-letters the alert named by the original event when retries are spent", async () => {
    const r = rig();
    await expect(
      deadLetterInterestedReplyAlert(r.ports, event().data),
    ).resolves.toEqual({ outcome: "dead_lettered" });
    expect(r.store.row(ids.notification)).toMatchObject({
      status: "dead_lettered",
      lastErrorCode: "workflow_retries_exhausted",
    });
  });

  it("dead-letters nothing for a cron run or an envelope that no longer parses", async () => {
    const r = rig();
    for (const data of [cronEvent.data, { recordId: "not-a-uuid" }])
      await expect(
        deadLetterInterestedReplyAlert(r.ports, data),
      ).resolves.toEqual({ outcome: "not_found" });
    expect(r.store.row(ids.notification).status).toBe("pending");
  });

  it("waits past each live lease before dead-lettering", async () => {
    const deadLetter = vi
      .fn()
      .mockResolvedValueOnce({
        outcome: "busy",
        retryAt: "2026-10-30T12:02:00.000Z",
      })
      .mockResolvedValueOnce({ outcome: "dead_lettered" });
    const sleepUntil = vi.fn().mockResolvedValue(undefined);
    await expect(
      settleInterestedReplyAlertFailure(deadLetter, sleepUntil),
    ).resolves.toEqual({ outcome: "dead_lettered" });
    expect(sleepUntil.mock.calls).toEqual([
      [new Date("2026-10-30T12:02:01.000Z"), 0],
    ]);
  });
});
