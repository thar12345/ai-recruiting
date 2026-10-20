// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  syncSlackThreads,
  type SlackDecisionCardPorts,
  type SlackThreadMessage,
} from "@provena/application";
import { testUuid } from "@provena/testkit";
import {
  slackThreadRig,
  threadRootTs,
} from "../../testkit/slack-thread-fixture";
import { submissionFixtureStart } from "../test/slack-submission-fixture";
import {
  createSyncSlackThreads,
  slackThreadSyncSchedule,
} from "./sync-slack-threads";
const input = {
  sweepId: "synthetic-sweep",
  correlationId: testUuid(0x1150),
  now: submissionFixtureStart,
  limit: 100,
};
const message = (n: number): SlackThreadMessage => ({
  ts: `1790154000.00000${n}`,
  userId: "U0CLIENT",
  botId: null,
  text: `Synthetic missing reply ${n}`,
  edited: false,
  threadTs: threadRootTs,
  files: [],
});

function scheduledWorker(ports: SlackDecisionCardPorts) {
  const fn = createSyncSlackThreads(
    new Inngest({ id: "synthetic-slack-sync", isDev: true }),
    ports,
  );
  const event = {
    name: "inngest/scheduled.timer",
    data: { cron: slackThreadSyncSchedule },
    ts: submissionFixtureStart.getTime(),
  };
  return {
    fn,
    run: (runId: string, attempt = 0) =>
      new InngestTestEngine({
        function: fn,
        events: [event],
        // The test engine injects an event ID that hosted cron deliveries omit.
        transformCtx: (ctx) => ({
          ...mockCtx(ctx),
          event,
          events: [event],
          runId,
          attempt,
        }),
      }).execute(),
  };
}

describe("scheduled Slack thread sync", () => {
  it("declares a serialized ten-minute sweep with bounded retries", () => {
    expect(scheduledWorker(slackThreadRig().ports).fn.opts).toMatchObject({
      id: "sync-slack-threads-v1",
      retries: 5,
      concurrency: 1,
      triggers: [{ cron: "*/10 * * * *" }],
    });
  });

  it("captures missed replies when the cron event has no ID", async () => {
    const r = slackThreadRig();
    r.store.decision = null;
    r.store.actors.set("U0CLIENT", {
      teamId: "T0CLIENT",
      displayName: "Synthetic Client",
    });
    const listThreadReplies = vi.fn(async () => ({
      ok: true as const,
      value: { messages: [message(1)], nextCursor: null },
    }));
    const worker = scheduledWorker({
      ...r.ports,
      slack: { ...r.slack, listThreadReplies },
    });

    const result = await worker.run("synthetic-sync-run-a");

    expect(result.ctx.event.id).toBeUndefined();
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      outcome: "completed",
      threads: 1,
      messages: 1,
      updated: 0,
      retryAfterSeconds: 0,
    });
    expect(r.store.messages.size).toBe(1);
    expect(listThreadReplies).toHaveBeenCalledOnce();
  });

  it("reuses completed reads on a retry but reads new history on the next run", async () => {
    const r = slackThreadRig();
    r.store.decision = null;
    const listThreadReplies = vi.fn(async () => ({
      ok: true as const,
      value: { messages: [], nextCursor: null },
    }));
    const worker = scheduledWorker({
      ...r.ports,
      slack: { ...r.slack, listThreadReplies },
    });

    expect((await worker.run("synthetic-sync-run-a")).error).toBeUndefined();
    expect((await worker.run("synthetic-sync-run-a", 1)).error).toBeUndefined();
    expect(listThreadReplies).toHaveBeenCalledOnce();
    expect(r.ledger.records.size).toBe(1);

    expect((await worker.run("synthetic-sync-run-b")).error).toBeUndefined();
    expect(listThreadReplies).toHaveBeenCalledTimes(2);
    expect(r.ledger.records.size).toBe(2);
  });

  it("recovers a rate-limited run with the same effect identity", async () => {
    const r = slackThreadRig();
    r.store.decision = null;
    const listThreadReplies = vi
      .fn<SlackDecisionCardPorts["slack"]["listThreadReplies"]>()
      .mockResolvedValueOnce({
        ok: false,
        error: "ratelimited",
        retryAfterSeconds: 120,
      })
      .mockResolvedValue({
        ok: true,
        value: { messages: [], nextCursor: null },
      });
    const claim = vi.spyOn(r.ledger, "claim");
    const worker = scheduledWorker({
      ...r.ports,
      slack: { ...r.slack, listThreadReplies },
    });

    const first = await worker.run("synthetic-sync-run-a");
    expect(first.error).toMatchObject({
      name: "RetryAfterError",
      message: "slack_thread_sync_retry",
    });
    r.advance();
    const retried = await worker.run("synthetic-sync-run-a", 1);

    expect(retried.error).toBeUndefined();
    expect(retried.result).toMatchObject({ outcome: "completed", threads: 1 });
    expect(listThreadReplies).toHaveBeenCalledTimes(2);
    expect(claim.mock.calls[1]?.[0].idempotencyKey).toBe(
      claim.mock.calls[0]?.[0].idempotencyKey,
    );
    expect(r.ledger.records.size).toBe(1);
  });

  it("does no work while disabled, even without a run ID", async () => {
    const r = slackThreadRig();
    const list = vi.spyOn(r.store, "listSlackSubmissionThreads");
    const result = await scheduledWorker({
      ...r.ports,
      enabled: false,
    }).run("");

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "disabled" });
    expect(list).not.toHaveBeenCalled();
    expect(r.slack.calls).toEqual([]);
  });

  it("refuses a missing run ID before any database or provider work", async () => {
    const r = slackThreadRig();
    const list = vi.spyOn(r.store, "listSlackSubmissionThreads");
    const result = await scheduledWorker(r.ports).run("");

    expect(result.error).toMatchObject({
      message: "slack_sync_run_id_missing",
    });
    expect(list).not.toHaveBeenCalled();
    expect(r.slack.calls).toEqual([]);
  });

  it("keeps a database failure retryable without exposing its detail", async () => {
    const r = slackThreadRig();
    vi.spyOn(r.store, "listSlackSubmissionThreads").mockRejectedValue(
      new Error("synthetic database detail"),
    );
    const result = await scheduledWorker(r.ports).run("synthetic-sync-run-a");

    expect(result.error).toMatchObject({ message: "slack_thread_sync_failed" });
    expect(JSON.stringify(result.error)).not.toContain(
      "synthetic database detail",
    );
  });
});

describe("Slack thread catch-up", () => {
  it("stores three missed replies once, reads pending history from the root and drops root/unrelated/older messages", async () => {
    const r = slackThreadRig();
    r.store.decision = null;
    r.store.actors.set("U0CLIENT", {
      teamId: "T0CLIENT",
      displayName: "Synthetic Client",
    });
    const listThreadReplies = vi.fn(
      async (input: Parameters<typeof r.slack.listThreadReplies>[0]) => ({
        ok: true as const,
        value:
          input.cursor === undefined
            ? {
                messages: [
                  message(1),
                  message(2),
                  { ...message(9), ts: threadRootTs },
                  { ...message(8), threadTs: "1790000000.000000" },
                  { ...message(7), ts: "1700000000.000000" },
                ],
                nextCursor: "page2",
                hasMore: true,
              }
            : { messages: [message(3)], nextCursor: null, hasMore: false },
      }),
    );
    const ports = { ...r.ports, slack: { ...r.slack, listThreadReplies } };
    expect(await syncSlackThreads(ports, input)).toMatchObject({
      outcome: "completed",
      messages: 3,
    });
    expect(await syncSlackThreads(ports, input)).toMatchObject({
      outcome: "completed",
      messages: 0,
    });
    expect(r.store.messages.size).toBe(3);
    expect(listThreadReplies).toHaveBeenCalledTimes(2);
    expect(listThreadReplies.mock.calls[0]?.[0]).toMatchObject({
      oldest: threadRootTs,
    });
    expect(JSON.stringify([...r.ledger.records.values()])).not.toContain(
      "Synthetic missing",
    );
  });
  it("catches up an old pending card's reply and edit beyond seven days", async () => {
    const r = slackThreadRig();
    r.store.decision = null;
    r.store.actors.set("U0CLIENT", {
      teamId: "T0CLIENT",
      displayName: "Synthetic Client",
    });
    const later = new Date(input.now.getTime() + 14 * 86400000);
    const listThreadReplies = vi.fn(
      async (request: Parameters<typeof r.slack.listThreadReplies>[0]) => {
        expect(request.oldest).toBe(threadRootTs);
        return {
          ok: true as const,
          value: {
            messages: [
              { ...message(1), edited: true, editedAt: "1790154100.000001" },
            ],
            nextCursor: null,
          },
        };
      },
    );
    const result = await syncSlackThreads(
      { ...r.ports, slack: { ...r.slack, listThreadReplies } },
      { ...input, now: later, sweepId: "old-pending" },
    );
    expect(result).toMatchObject({ outcome: "completed", messages: 1 });
    expect(r.store.revisions).toHaveLength(1);
    expect(listThreadReplies.mock.calls[0]?.[0]).toMatchObject({
      oldest: threadRootTs,
    });
  });
  it("catches up an old reply edited after a recent decision", async () => {
    const r = slackThreadRig();
    r.store.actors.set("U0CLIENT", {
      teamId: "T0CLIENT",
      displayName: "Synthetic Client",
    });
    const later = new Date(input.now.getTime() + 14 * 86400000);
    const listThreadReplies = vi.fn(
      async (request: Parameters<typeof r.slack.listThreadReplies>[0]) => {
        expect(request.oldest).toBe(threadRootTs);
        return {
          ok: true as const,
          value: {
            messages: [
              { ...message(1), edited: true, editedAt: "1790154100.000001" },
            ],
            nextCursor: null,
          },
        };
      },
    );
    const result = await syncSlackThreads(
      { ...r.ports, slack: { ...r.slack, listThreadReplies } },
      { ...input, now: later, sweepId: "recent-decision-old-reply" },
    );
    expect(result).toMatchObject({
      outcome: "completed",
      messages: 1,
      updated: 1,
    });
    expect(r.store.revisions).toHaveLength(1);
    expect(listThreadReplies).toHaveBeenCalledOnce();
  });
  it("captures edits at the provider timestamp without user lookup for a known author", async () => {
    const r = slackThreadRig();
    r.store.decision = null;
    r.store.actors.set("U0CLIENT", {
      teamId: "T0CLIENT",
      displayName: "Synthetic",
    });
    const ports = {
      ...r.ports,
      slack: {
        ...r.slack,
        listThreadReplies: async () => ({
          ok: true as const,
          value: {
            messages: [
              { ...message(1), edited: true, editedAt: "1790154100.000001" },
            ],
            nextCursor: null,
          },
        }),
      },
    };
    await syncSlackThreads(ports, input);
    expect(r.store.revisions).toHaveLength(1);
    expect(r.store.revisions[0]?.occurredAt).toEqual(
      new Date(1790154100.000001 * 1000),
    );
    expect(r.slack.calls).toEqual([]);
  });
  it("recovers a partial page write after a provider failure without duplicate stored replies", async () => {
    const r = slackThreadRig();
    r.store.decision = null;
    r.store.actors.set("U0CLIENT", { teamId: "T0CLIENT", displayName: null });
    let fail = true;
    const ports = {
      ...r.ports,
      slack: {
        ...r.slack,
        listThreadReplies: async (
          i: Parameters<typeof r.slack.listThreadReplies>[0],
        ) =>
          i.cursor === undefined
            ? {
                ok: true as const,
                value: {
                  messages: [message(1)],
                  nextCursor: "next",
                  hasMore: true,
                },
              }
            : fail
              ? { ok: false as const, error: "internal_error" }
              : {
                  ok: true as const,
                  value: { messages: [message(2)], nextCursor: null },
                },
      },
    };
    expect((await syncSlackThreads(ports, input)).outcome).toBe("retry");
    fail = false;
    expect((await syncSlackThreads(ports, input)).outcome).toBe("completed");
    expect(r.store.messages.size).toBe(2);
  });
  it("does not claim a complete observation for cyclic or truncated provider history", async () => {
    const r = slackThreadRig();
    r.store.decision = null;
    const call = vi.fn(async () => ({
      ok: true as const,
      value: { messages: [], nextCursor: "loop", hasMore: true },
    }));
    expect(
      (
        await syncSlackThreads(
          { ...r.ports, slack: { ...r.slack, listThreadReplies: call } },
          input,
        )
      ).outcome,
    ).toBe("retry");
    expect(call).toHaveBeenCalledTimes(2);
  });
  it("durably delays 429 across distinct sweeps and checks gates before listing", async () => {
    const r = slackThreadRig();
    r.store.decision = null;
    const list = vi.spyOn(r.store, "listSlackSubmissionThreads");
    expect(
      (await syncSlackThreads({ ...r.ports, enabled: false }, input)).outcome,
    ).toBe("disabled");
    expect(list).not.toHaveBeenCalled();
    const call = vi.fn(async () => ({
      ok: false as const,
      error: "ratelimited",
      retryAfterSeconds: 7200,
    }));
    const ports = {
      ...r.ports,
      slack: { ...r.slack, listThreadReplies: call },
    };
    expect(await syncSlackThreads(ports, input)).toMatchObject({
      outcome: "retry",
      retryAfterSeconds: 7200,
    });
    await syncSlackThreads(ports, { ...input, sweepId: "different-sweep" });
    expect(call).toHaveBeenCalledTimes(1);
  });
  it("repairs a decided card before reading its replies", async () => {
    const r = slackThreadRig();
    expect((await syncSlackThreads(r.ports, input)).updated).toBe(1);
    expect(r.store.marked).toBe(true);
    expect(r.slack.calls[0]?.method).toBe("updateMessage");
  });
});
