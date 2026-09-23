// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  syncSlackThreads,
  type SlackThreadMessage,
} from "@provena/application";
import { testUuid } from "@provena/testkit";
import {
  slackThreadRig,
  threadRootTs,
} from "../../testkit/slack-thread-fixture";
import { submissionFixtureStart } from "../test/slack-submission-fixture";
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
