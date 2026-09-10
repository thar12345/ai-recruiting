// @vitest-environment node

import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../observability", () => ({
  workflowsLogger: { info: vi.fn() },
}));

import type {
  SendingHistoryPageProcessor,
  SendingHistoryResourceKind,
} from "@provena/application";

import { inngestCheckpoints } from "../test/inngest-checkpoints";
import {
  createReconcileSending,
  type ReconcileSendingDatabase,
  type ReconcileSendingRecoveryDatabase,
} from "./reconcile-sending";

const now = new Date("2026-09-09T12:00:00.000Z");

function reconciler() {
  const database: ReconcileSendingDatabase = {
    claimNext: vi.fn().mockResolvedValue(null),
    settle: vi.fn(),
  };
  const processor: SendingHistoryPageProcessor = {
    processPage: vi.fn(),
  };
  const processors: Record<
    SendingHistoryResourceKind,
    SendingHistoryPageProcessor
  > = {
    attribution: processor,
    inbound: processor,
    outbound: processor,
  };
  return createReconcileSending(
    new Inngest({ id: "reconcile-sending-test", isDev: true }),
    database,
    processors,
    null,
    { now: () => now, token: () => "token-1" },
  );
}

function unavailableReconciler(database: ReconcileSendingDatabase) {
  return createReconcileSending(
    new Inngest({ id: "reconcile-sending-test", isDev: true }),
    database,
    null,
    null,
    { now: () => now, token: () => "token-1" },
  );
}

function recoveryDatabase(
  rows: Awaited<ReturnType<ReconcileSendingRecoveryDatabase["recoverDue"]>>,
): ReconcileSendingRecoveryDatabase {
  return {
    backfill: vi.fn(),
    recoverDue: vi.fn().mockResolvedValue(rows),
  };
}

describe("reconcile-sending-v1", () => {
  it.each([
    { data: { cron: "*/5 * * * *" }, name: "inngest/scheduled.timer" },
    { data: {}, name: "provena/sending.reconcile.requested.v1" },
  ])("runs the same bounded history step for $name", async (event) => {
    const result = await inngestCheckpoints({
      function: reconciler(),
      events: [event],
    }).run();

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      endpointCalls: 0,
      leaseLost: 0,
      observationsPersisted: 0,
      pagesCommitted: 0,
      pagesIncomplete: 0,
      rateLimited: false,
      replyHandoffsExhausted: 0,
      replyHandoffsQueued: 0,
      replyHandoffsScanned: 0,
      resourcesClaimed: 0,
    });
  });

  it("recovers pending Triage handoffs while provider history is unavailable", async () => {
    const database: ReconcileSendingDatabase = {
      claimNext: vi.fn(),
      settle: vi.fn(),
    };
    const recovery = recoveryDatabase([
      {
        dispatchGeneration: 2,
        messageId: "message-1",
        outcome: "queued",
        outboxEventId: "outbox-1",
      },
      {
        dispatchGeneration: 3,
        messageId: "message-2",
        outcome: "exhausted",
        outboxEventId: null,
      },
    ]);
    const function_ = createReconcileSending(
      new Inngest({ id: "reconcile-sending-test", isDev: true }),
      database,
      null,
      recovery,
      { now: () => now, token: () => "token-1" },
    );

    const result = await inngestCheckpoints({
      function: function_,
      events: [
        { data: { cron: "*/5 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    }).run();

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      endpointCalls: 0,
      replyHandoffsExhausted: 1,
      replyHandoffsQueued: 1,
      replyHandoffsScanned: 2,
      resourcesClaimed: 0,
    });
    expect(recovery.recoverDue).toHaveBeenCalledWith({
      batchSize: 50,
      now,
    });
    expect(database.claimNext).not.toHaveBeenCalled();
  });

  it("claims no cursor when runtime composition is unavailable", async () => {
    const database: ReconcileSendingDatabase = {
      claimNext: vi.fn(),
      settle: vi.fn(),
    };

    const result = await inngestCheckpoints({
      function: unavailableReconciler(database),
      events: [
        { data: { cron: "*/5 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    }).run();

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      endpointCalls: 0,
      resourcesClaimed: 0,
    });
    expect(database.claimNext).not.toHaveBeenCalled();
    expect(database.settle).not.toHaveBeenCalled();
  });
});
