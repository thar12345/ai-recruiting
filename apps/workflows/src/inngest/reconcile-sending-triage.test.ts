// @vitest-environment node

import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

const logger = vi.hoisted(() => ({ info: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("../observability", () => ({ workflowsLogger: logger }));

import type {
  SendingHistoryPageProcessor,
  SendingHistoryResourceKind,
  SentReplyListOutcome,
  TriageReplySendStorePort,
} from "@provena/application";

import { inngestCheckpoints } from "../test/inngest-checkpoints";
import {
  createReconcileSending,
  type ReconcileSendingDatabase,
  type ReconcileSendingRecoveryDatabase,
  type ReconcileSendingTriageRuntime,
} from "./reconcile-sending";

const now = new Date("2026-09-17T12:00:00.000Z");
const enabledConfig = Object.freeze({
  openAiApiKey: "synthetic-not-used",
  triageClassifierEnabled: true,
});

function messageId(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

function triageStore(
  overrides: Partial<ReconcileSendingTriageRuntime["store"]> = {},
) {
  return {
    acceptReplyHandoff: vi.fn<
      ReconcileSendingTriageRuntime["store"]["acceptReplyHandoff"]
    >(async (command) => ({
      acknowledgement:
        command.dispatchGeneration === null ? "not_found" : "accepted",
      classificationState: "requested",
      dispatchGeneration: command.dispatchGeneration,
      outcome: "accepted",
    })),
    listRepliesDueForClassification: vi.fn<
      ReconcileSendingTriageRuntime["store"]["listRepliesDueForClassification"]
    >(async () => []),
    listReplyHandoffsDueForTriage: vi.fn<
      ReconcileSendingTriageRuntime["store"]["listReplyHandoffsDueForTriage"]
    >(async () => []),
    requestReplyClassification: vi.fn<
      ReconcileSendingTriageRuntime["store"]["requestReplyClassification"]
    >(async () => ({ outcome: "not_enabled" })),
    sweepStuckTriageReplySends: vi.fn<
      ReconcileSendingTriageRuntime["store"]["sweepStuckTriageReplySends"]
    >(async () => ({ expired: 0, scanned: 0, tasked: 0 })),
    sweepStaleAmbiguousTriageReplySends: vi.fn<
      ReconcileSendingTriageRuntime["store"]["sweepStaleAmbiguousTriageReplySends"]
    >(async () => ({ resolved: 0, scanned: 0 })),
    ...overrides,
  };
}

function reconciler(
  options: Readonly<{
    clock?: () => number;
    database?: Partial<ReconcileSendingDatabase>;
    order?: string[];
    processPage?: SendingHistoryPageProcessor["processPage"];
    recovery?: ReconcileSendingRecoveryDatabase | null;
    triage: ReconcileSendingTriageRuntime | null;
  }>,
) {
  const database: ReconcileSendingDatabase = {
    admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
    claimNext: vi.fn(async () => {
      options.order?.push("history");
      return null;
    }),
    settle: vi.fn(async () => "settled" as const),
    ...options.database,
  };
  const processor: SendingHistoryPageProcessor = {
    processPage: vi.fn(options.processPage),
  };
  const processors: Record<
    SendingHistoryResourceKind,
    SendingHistoryPageProcessor
  > = { attribution: processor, inbound: processor, outbound: processor };
  const function_ = createReconcileSending(
    new Inngest({ id: "reconcile-sending-triage-test", isDev: true }),
    database,
    processors,
    options.recovery ?? null,
    null,
    null,
    {
      now: () => new Date(options.clock?.() ?? now.valueOf()),
      token: () => "00000000-0000-4000-8000-000000000999",
    },
    null,
    null,
    null,
    undefined,
    null,
    null,
    options.triage,
  );
  return { database, function_ };
}

/** The run's Triage counts, as the summary step logs them. */
function loggedTriage(): Record<string, unknown> {
  const call = logger.info.mock.calls.at(-1);
  const fields = (call?.[0] ?? {}) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([key]) => key.startsWith("triage_") && !key.startsWith("triage_reply_"),
    ),
  );
}

/** The run's ambiguity settlement counts, as the summary step logs them. */
function loggedReplySend(): Record<string, unknown> {
  const call = logger.info.mock.calls.at(-1);
  const fields = (call?.[0] ?? {}) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(fields).filter(([key]) => key.startsWith("triage_reply_")),
  );
}

const ambiguousSend = Object.freeze({
  ambiguousAt: "2026-09-17T11:40:00.000Z",
  bodyText: "Synthetic reply: the team is remote-first.",
  isIntro: false,
  companyName: "Warp",
  expectedProviderThreadId: "00000000-0000-4000-8000-00000000c001",
  mailboxAddress: "sam@warp-talent.example",
  reconcilePassCount: 0,
  sendId: "00000000-0000-4000-8000-00000000c002",
  sender: Object.freeze({
    firstName: "Sam",
    lastName: "Lee",
    title: "Head of Talent",
  }),
  sendingInboxId: "00000000-0000-4000-8000-00000000c003",
  subject: "Re: A Staff role at Warp",
  windowStartedAt: "2026-09-17T11:39:00.000Z",
});

const stuckSend = Object.freeze({
  candidacyId: "00000000-0000-4000-8000-00000000d001",
  companyId: "00000000-0000-4000-8000-00000000d002",
  createdAt: "2026-09-17T11:00:00.000Z",
  leaseExpiresAt: null,
  outboxEventId: "00000000-0000-4000-8000-00000000d003",
  roleId: "00000000-0000-4000-8000-00000000d004",
  sendId: "00000000-0000-4000-8000-00000000d005",
  status: "queued" as const,
});

function replySendRuntime(
  available: boolean,
  history: SentReplyListOutcome = {
    items: [
      {
        bodyText:
          "Synthetic reply: the team is remote-first.\n\nSam Lee\nHead of Talent @ Warp",
        createdAt: "2026-09-17T11:39:30.000Z",
        emailId: "00000000-0000-4000-8000-00000000c004",
        mailboxAddress: "sam@warp-talent.example",
        subject: "Re: A Staff role at Warp",
        threadId: "00000000-0000-4000-8000-00000000c001",
      },
    ],
    nextCursor: null,
    outcome: "listed",
  },
) {
  return {
    available,
    idempotency: {
      claim: vi.fn(async () => ({ outcome: "claimed" as const })),
      complete: vi.fn(async () => undefined),
      fail: vi.fn(async () => undefined),
      markAmbiguous: vi.fn(async () => undefined),
      release: vi.fn(async () => undefined),
    },
    reply: {
      listSentReplies: vi.fn(async () => history),
      replyToEmail: vi.fn(async () => ({
        emailId: "00000000-0000-4000-8000-00000000c005",
        messageId: "<m@warp-talent.example>",
        outcome: "accepted" as const,
        threadId: "00000000-0000-4000-8000-00000000c001",
      })),
    },
    store: {
      claimTriageReplySend: vi.fn(async () => ({ outcome: "stale" as const })),
      listTriageReplySendsDue: vi.fn(async () => [stuckSend]),
      recordTriageReplySent: vi.fn(async () => ({
        outcome: "recorded" as const,
      })),
      settleTriageReplySend: vi.fn(async () => ({
        outcome: "settled" as const,
      })),
      admitTriageReplyHistoryRead: vi.fn<
        TriageReplySendStorePort["admitTriageReplyHistoryRead"]
      >(async () => ({ outcome: "admitted" })),
      recordTriageReplyHistoryCooldown: vi.fn(async () => undefined),
      listAmbiguousTriageReplySendsDue: vi.fn(async () => [ambiguousSend]),
      recordAmbiguousTriageReplySent: vi.fn(async () => ({
        outcome: "recorded" as const,
      })),
      settleUnmatchedAmbiguousTriageReplySend: vi.fn(async () => ({
        outcome: "pending_second_pass" as const,
      })),
    },
  };
}

function run(function_: ReturnType<typeof reconciler>["function_"]) {
  return inngestCheckpoints({
    function: function_,
    events: [
      { data: { cron: "*/5 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  }).run();
}

describe("reconcile-sending-v1 Triage hooks", () => {
  it("is a no-op when Triage is absent from composition", async () => {
    logger.info.mockClear();
    const { database, function_ } = reconciler({ triage: null });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    expect(result.result).not.toHaveProperty("triageHandoffsScanned");
    expect(loggedTriage()).toEqual({
      triage_content_arrived_deferred: false,
      triage_content_arrived_failed: false,
      triage_content_arrived_listed_count: 0,
      triage_content_arrived_request_failure_count: 0,
      triage_content_arrived_requested_count: 0,
      triage_content_arrived_skipped_count: 0,
      triage_handoff_accept_failure_count: 0,
      triage_handoff_accepted_count: 0,
      triage_handoff_acknowledged_count: 0,
      triage_handoff_already_accepted_count: 0,
      triage_handoff_deferred: false,
      triage_handoff_failed: false,
      triage_handoff_not_found_count: 0,
      triage_handoff_scanned_count: 0,
      triage_handoff_stale_generation_count: 0,
    });
    expect(database.claimNext).toHaveBeenCalledTimes(1);
  });

  it("runs both hooks after history, bounded to fifty rows, with counts only", async () => {
    const order: string[] = [];
    const handoffs = Array.from({ length: 50 }, (_, index) => ({
      dispatchGeneration: index === 0 ? null : 1,
      messageId: messageId(index + 1),
    }));
    const arrived = Array.from({ length: 60 }, (_, index) =>
      messageId(index + 101),
    );
    const store = triageStore({
      listRepliesDueForClassification: vi.fn(async () => {
        order.push("content-arrived");
        return arrived;
      }),
      listReplyHandoffsDueForTriage: vi.fn(async () => {
        order.push("handoffs");
        return handoffs;
      }),
      requestReplyClassification: vi
        .fn<
          ReconcileSendingTriageRuntime["store"]["requestReplyClassification"]
        >()
        .mockResolvedValueOnce({ outcome: "label_set_by_member" })
        .mockRejectedValueOnce(new Error("synthetic outage"))
        .mockResolvedValue({
          aiRunId: messageId(900),
          attemptNumber: 1,
          jobId: messageId(901),
          outboxEventId: messageId(902),
          outcome: "requested",
        }),
    });
    logger.info.mockClear();
    const { function_ } = reconciler({
      order,
      triage: { config: enabledConfig, store },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    expect(order).toEqual(["history", "handoffs", "content-arrived"]);
    expect(store.listReplyHandoffsDueForTriage).toHaveBeenCalledWith({
      limit: 50,
      now,
    });
    expect(store.acceptReplyHandoff).toHaveBeenCalledTimes(50);
    expect(store.acceptReplyHandoff).toHaveBeenCalledWith(
      expect.objectContaining({
        classifierEnabled: true,
        dispatchGeneration: null,
        messageId: messageId(1),
      }),
    );
    expect(store.listRepliesDueForClassification).toHaveBeenCalledWith({
      classifierEnabled: true,
      limit: 50,
    });
    expect(store.requestReplyClassification).toHaveBeenCalledTimes(50);
    expect(loggedTriage()).toEqual({
      triage_content_arrived_deferred: false,
      triage_content_arrived_failed: false,
      triage_content_arrived_listed_count: 60,
      triage_content_arrived_request_failure_count: 1,
      triage_content_arrived_requested_count: 48,
      triage_content_arrived_skipped_count: 1,
      triage_handoff_accept_failure_count: 0,
      triage_handoff_accepted_count: 50,
      triage_handoff_acknowledged_count: 49,
      triage_handoff_already_accepted_count: 0,
      triage_handoff_deferred: false,
      triage_handoff_failed: false,
      triage_handoff_not_found_count: 0,
      triage_handoff_scanned_count: 50,
      triage_handoff_stale_generation_count: 0,
    });
    const persisted = JSON.stringify([result.result, logger.info.mock.calls]);
    for (const id of [...handoffs.map((row) => row.messageId), ...arrived]) {
      expect(persisted).not.toContain(id);
    }
  });

  it("reports a failed hook without failing Sending's reconcile", async () => {
    const recovery: ReconcileSendingRecoveryDatabase = {
      backfill: vi.fn(),
      recoverDue: vi.fn().mockResolvedValue([]),
    };
    const store = triageStore({
      listRepliesDueForClassification: vi.fn(async () => {
        throw new Error("synthetic due-list outage");
      }),
    });
    logger.info.mockClear();
    const { database, function_ } = reconciler({
      recovery,
      triage: { config: enabledConfig, store },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    expect(recovery.recoverDue).toHaveBeenCalledTimes(1);
    expect(database.claimNext).toHaveBeenCalledTimes(1);
    expect(store.requestReplyClassification).not.toHaveBeenCalled();
    expect(loggedTriage()).toMatchObject({
      triage_content_arrived_failed: true,
      triage_content_arrived_requested_count: 0,
      triage_handoff_failed: false,
    });
  });

  it("keeps accepting the handoffs behind one whose acceptance keeps failing", async () => {
    const handoffs = [1, 2, 3].map((index) => ({
      dispatchGeneration: 1,
      messageId: messageId(index),
    }));
    const acceptNormally = triageStore().acceptReplyHandoff;
    const acceptReplyHandoff = vi.fn<
      ReconcileSendingTriageRuntime["store"]["acceptReplyHandoff"]
    >(async (command) => {
      if (command.messageId === messageId(1)) {
        throw new Error("synthetic acceptance outage");
      }
      return acceptNormally(command);
    });
    const store = triageStore({
      acceptReplyHandoff,
      listReplyHandoffsDueForTriage: vi.fn(async () => handoffs),
    });
    logger.info.mockClear();
    const { function_ } = reconciler({
      triage: { config: enabledConfig, store },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    expect(
      acceptReplyHandoff.mock.calls.map(([command]) => command.messageId),
    ).toEqual(handoffs.map((row) => row.messageId));
    expect(loggedTriage()).toMatchObject({
      triage_handoff_accept_failure_count: 1,
      triage_handoff_accepted_count: 2,
      triage_handoff_deferred: false,
      triage_handoff_failed: false,
      triage_handoff_scanned_count: 3,
    });
    const persisted = JSON.stringify([result.result, logger.info.mock.calls]);
    for (const row of handoffs) expect(persisted).not.toContain(row.messageId);
  });

  it("stops the handoff pass between rows once the run budget is spent", async () => {
    let clock = now.valueOf();
    const acceptNormally = triageStore().acceptReplyHandoff;
    const store = triageStore({
      acceptReplyHandoff: vi.fn<
        ReconcileSendingTriageRuntime["store"]["acceptReplyHandoff"]
      >(async (command) => {
        clock += 200_000;
        return acceptNormally(command);
      }),
      listRepliesDueForClassification: vi.fn(async () => [
        messageId(11),
        messageId(12),
      ]),
      listReplyHandoffsDueForTriage: vi.fn(async () => [
        { dispatchGeneration: 1, messageId: messageId(1) },
        { dispatchGeneration: 1, messageId: messageId(2) },
      ]),
    });
    logger.info.mockClear();
    const { function_ } = reconciler({
      clock: () => clock,
      triage: { config: enabledConfig, store },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    expect(store.acceptReplyHandoff).toHaveBeenCalledOnce();
    expect(store.listRepliesDueForClassification).not.toHaveBeenCalled();
    expect(loggedTriage()).toMatchObject({
      triage_content_arrived_deferred: true,
      triage_handoff_accepted_count: 1,
      triage_handoff_deferred: true,
      triage_handoff_failed: false,
    });
  });

  it("recovers a terminal classification publication with the AI gate off and no new request", async () => {
    const store = triageStore({
      listRepliesDueForClassification: vi.fn(async () => [messageId(3)]),
      requestReplyClassification: vi.fn(async () => ({
        outcome: "publication_failed" as const,
      })),
    });
    logger.info.mockClear();
    const { function_ } = reconciler({
      triage: { config: { triageClassifierEnabled: false }, store },
    });
    const result = await run(function_);
    expect(result.error).toBeUndefined();
    expect(store.requestReplyClassification).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        classifierEnabled: false,
        messageId: messageId(3),
        triggerKind: "content_arrived",
      }),
    );
    expect(loggedTriage()).toMatchObject({
      triage_content_arrived_failed: false,
      triage_content_arrived_requested_count: 0,
      triage_content_arrived_skipped_count: 1,
    });
  });

  it("isolates the content-arrived hook from a failed handoff pass", async () => {
    const store = triageStore({
      listRepliesDueForClassification: vi.fn(async () => [messageId(3)]),
      listReplyHandoffsDueForTriage: vi.fn(async () => {
        throw new Error("synthetic due-list outage");
      }),
      requestReplyClassification: vi.fn(async () => ({
        aiRunId: messageId(900),
        attemptNumber: 1,
        jobId: messageId(901),
        outboxEventId: messageId(902),
        outcome: "requested" as const,
      })),
    });
    logger.info.mockClear();
    const { function_ } = reconciler({
      triage: { config: enabledConfig, store },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    expect(loggedTriage()).toMatchObject({
      triage_content_arrived_failed: false,
      triage_content_arrived_requested_count: 1,
      triage_handoff_failed: true,
    });
  });

  it.each([
    [{ triageClassifierEnabled: false }],
    [{ openAiApiKey: "synthetic-not-used", triageClassifierEnabled: false }],
    [{ triageClassifierEnabled: true }],
  ])(
    "tells the database the classifier is off unless gate and key are both present (%j)",
    async (config) => {
      const store = triageStore({
        listRepliesDueForClassification: vi.fn(async () => [messageId(3)]),
        listReplyHandoffsDueForTriage: vi.fn(async () => [
          { dispatchGeneration: 2, messageId: messageId(1) },
        ]),
      });
      logger.info.mockClear();
      const { function_ } = reconciler({ triage: { config, store } });

      const result = await run(function_);

      expect(result.error).toBeUndefined();
      expect(store.acceptReplyHandoff).toHaveBeenCalledWith(
        expect.objectContaining({ classifierEnabled: false }),
      );
      expect(store.listRepliesDueForClassification).toHaveBeenCalledWith({
        classifierEnabled: false,
        limit: 50,
      });
      expect(store.requestReplyClassification).toHaveBeenCalledWith(
        expect.objectContaining({
          classifierEnabled: false,
          triggerKind: "content_arrived",
        }),
      );
      expect(loggedTriage()).toMatchObject({
        triage_content_arrived_requested_count: 0,
        triage_content_arrived_skipped_count: 1,
        triage_handoff_accepted_count: 1,
      });
    },
  );

  it("defers both hooks once the run budget is spent", async () => {
    let clock = now.valueOf();
    const recovery: ReconcileSendingRecoveryDatabase = {
      backfill: vi.fn(),
      recoverDue: vi.fn(async () => {
        clock += 200_000;
        return [];
      }),
    };
    const store = triageStore();
    logger.info.mockClear();
    const { function_ } = reconciler({
      clock: () => clock,
      recovery,
      triage: { config: enabledConfig, store },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    expect(store.listReplyHandoffsDueForTriage).not.toHaveBeenCalled();
    expect(store.listRepliesDueForClassification).not.toHaveBeenCalled();
    expect(loggedTriage()).toMatchObject({
      triage_content_arrived_deferred: true,
      triage_content_arrived_failed: false,
      triage_handoff_deferred: true,
      triage_handoff_failed: false,
    });
  });

  it("settles ambiguous reply sends after both hooks, counts only", async () => {
    const replySend = replySendRuntime(true);
    logger.info.mockClear();
    const { function_ } = reconciler({
      triage: { config: enabledConfig, replySend, store: triageStore() },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    expect(
      replySend.store.listAmbiguousTriageReplySendsDue,
    ).toHaveBeenCalledWith({ limit: 50, now });
    expect(replySend.store.admitTriageReplyHistoryRead).toHaveBeenCalledWith({
      sendId: ambiguousSend.sendId,
      mailboxAddress: ambiguousSend.mailboxAddress,
      threadId: ambiguousSend.expectedProviderThreadId,
      budgetMs: 200000,
    });
    expect(replySend.store.recordAmbiguousTriageReplySent).toHaveBeenCalledWith(
      expect.objectContaining({
        providerEmailId: "00000000-0000-4000-8000-00000000c004",
        sendId: ambiguousSend.sendId,
      }),
    );
    expect(loggedReplySend()).toMatchObject({
      triage_reply_ambiguous_enabled: true,
      triage_reply_ambiguous_failed: false,
      triage_reply_ambiguous_listed_count: 1,
      triage_reply_ambiguous_recorded_count: 1,
    });
    const persisted = JSON.stringify([result.result, logger.info.mock.calls]);
    expect(persisted).not.toContain(ambiguousSend.sendId);
    expect(persisted).not.toContain("remote-first");
  });

  /**
   * Sending's three resources run first in this run against the same durable
   * twenty-per-sixty-second ledger. Reading history front to back, they spent
   * every slot, and Triage's first admission was refused on every run: no
   * ambiguous send ever settled and its operator task never closed.
   */
  it("keeps a slice of the shared window when Sending front-loads it", async () => {
    const admittedAt: number[] = [];
    const sharedLedger = () => {
      const live = admittedAt.filter((at) => at > now.valueOf() - 60_000);
      admittedAt.length = 0;
      admittedAt.push(...live);
      if (live.length >= 20)
        return {
          outcome: "deferred" as const,
          retryAt: new Date(now.valueOf() + 60_000),
        };
      admittedAt.push(now.valueOf());
      return { outcome: "admitted" as const };
    };
    let claimed = 0;
    const replySend = replySendRuntime(true);
    replySend.store.admitTriageReplyHistoryRead.mockImplementation(async () =>
      sharedLedger(),
    );
    logger.info.mockClear();
    const { function_ } = reconciler({
      database: {
        admitEmailRead: vi.fn(async () => sharedLedger()),
        claimNext: vi.fn(async () =>
          claimed++ < 30
            ? {
                cursor: null,
                cursorId: `cursor-${claimed}`,
                kind: "outbound" as const,
                mailboxEmail: "sender@example.invalid",
                previousCursors: [],
                providerCampaignId: "00000000-0000-4000-8000-0000000000c1",
                providerConnectionId: "00000000-0000-4000-8000-0000000000c2",
                scanLowerBound: new Date(now.valueOf() - 60_000),
                scanUpperBound: now,
                watermarkAt: null,
              }
            : null,
        ),
      },
      processPage: async () => ({
        nextCursor: null,
        observationsPersisted: 0,
        outcome: "committed" as const,
        pagination: "exhausted" as const,
        watermarkAt: now,
      }),
      triage: { config: enabledConfig, replySend, store: triageStore() },
    });

    expect((await run(function_)).error).toBeUndefined();

    expect(admittedAt).toHaveLength(16);
    expect(loggedReplySend()).toMatchObject({
      triage_reply_ambiguous_endpoint_call_count: 1,
      triage_reply_ambiguous_recorded_count: 1,
      triage_reply_ambiguous_stop_reason: null,
    });
  });

  it("defers Triage history when the shared connection quota refuses admission", async () => {
    const replySend = replySendRuntime(true);
    replySend.store.admitTriageReplyHistoryRead.mockResolvedValue({
      outcome: "deferred",
      retryAt: new Date(now.valueOf() + 60000),
    });
    logger.info.mockClear();
    const { function_ } = reconciler({
      triage: { config: enabledConfig, replySend, store: triageStore() },
    });
    expect((await run(function_)).error).toBeUndefined();
    expect(replySend.reply.listSentReplies).not.toHaveBeenCalled();
    expect(replySend.reply.replyToEmail).not.toHaveBeenCalled();
    expect(
      replySend.store.settleUnmatchedAmbiguousTriageReplySend,
    ).not.toHaveBeenCalled();
    expect(loggedReplySend()).toMatchObject({
      triage_reply_ambiguous_deferred: true,
      triage_reply_ambiguous_endpoint_call_count: 0,
      triage_reply_ambiguous_pending_second_pass_count: 0,
      triage_reply_ambiguous_retry_at: new Date(
        now.valueOf() + 60000,
      ).toISOString(),
      triage_reply_ambiguous_stop_reason: "window_held",
    });
  });
  it("stores a Triage history429 cooldown and counts no lost-reply pass", async () => {
    const replySend = replySendRuntime(true, {
      outcome: "rate_limited",
      retryAfterMs: 120000,
    });
    logger.info.mockClear();
    const { function_ } = reconciler({
      triage: { config: enabledConfig, replySend, store: triageStore() },
    });
    expect((await run(function_)).error).toBeUndefined();
    expect(replySend.reply.listSentReplies).toHaveBeenCalledTimes(1);
    expect(
      replySend.store.recordTriageReplyHistoryCooldown,
    ).toHaveBeenCalledWith({
      sendId: ambiguousSend.sendId,
      retryAt: new Date(now.valueOf() + 120000),
    });
    expect(
      replySend.store.settleUnmatchedAmbiguousTriageReplySend,
    ).not.toHaveBeenCalled();
    expect(loggedReplySend()).toMatchObject({
      // The one listed row is reported by its own outcome, so nothing is left
      // over; the cooldown and its retry time say why the pass ended.
      triage_reply_ambiguous_deferred: false,
      triage_reply_ambiguous_history_unavailable_count: 1,
      triage_reply_ambiguous_retry_at: new Date(
        now.valueOf() + 120000,
      ).toISOString(),
      triage_reply_ambiguous_stop_reason: "provider_cooldown",
    });
  });

  it("counts an unmatched pass against the captured run id", async () => {
    const replySend = replySendRuntime(true, {
      items: [],
      nextCursor: null,
      outcome: "listed",
    });
    logger.info.mockClear();
    const { function_ } = reconciler({
      triage: { config: enabledConfig, replySend, store: triageStore() },
    });

    await run(function_);

    expect(
      replySend.store.settleUnmatchedAmbiguousTriageReplySend,
    ).toHaveBeenCalledWith({
      now,
      reconcileRunId: "00000000-0000-4000-8000-000000000999",
      sendId: ambiguousSend.sendId,
    });
    expect(loggedReplySend()).toMatchObject({
      triage_reply_ambiguous_pending_second_pass_count: 1,
    });
  });

  it("drives a stuck send through the worker claim before settling ambiguity", async () => {
    const replySend = replySendRuntime(true);
    logger.info.mockClear();
    const { function_ } = reconciler({
      triage: { config: enabledConfig, replySend, store: triageStore() },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    expect(replySend.store.listTriageReplySendsDue).toHaveBeenCalledWith({
      limit: 50,
      now,
    });
    expect(replySend.store.claimTriageReplySend).toHaveBeenCalledWith({
      now,
      sendId: stuckSend.sendId,
    });
    // A stale claim means another attempt settled it: nothing is sent.
    expect(replySend.reply.replyToEmail).not.toHaveBeenCalled();
    expect(loggedReplySend()).toMatchObject({
      triage_reply_stuck_enabled: true,
      triage_reply_stuck_listed_count: 1,
      triage_reply_stuck_sent_count: 0,
      triage_reply_stuck_unchanged_count: 1,
    });
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain(
      stuckSend.sendId,
    );
  });

  it("reads no history and settles nothing while reply sending is unavailable", async () => {
    const replySend = replySendRuntime(false);
    logger.info.mockClear();
    const { function_ } = reconciler({
      triage: { config: enabledConfig, replySend, store: triageStore() },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    expect(
      replySend.store.listAmbiguousTriageReplySendsDue,
    ).not.toHaveBeenCalled();
    expect(replySend.store.listTriageReplySendsDue).not.toHaveBeenCalled();
    expect(replySend.store.claimTriageReplySend).not.toHaveBeenCalled();
    expect(replySend.reply.listSentReplies).not.toHaveBeenCalled();
    expect(replySend.store.admitTriageReplyHistoryRead).not.toHaveBeenCalled();
    expect(loggedReplySend()).toMatchObject({
      triage_reply_ambiguous_enabled: false,
      triage_reply_ambiguous_listed_count: 0,
    });
  });

  it("expires stuck sends and raises their tasks while reply sending is unavailable", async () => {
    const replySend = replySendRuntime(false);
    const sweep = vi.fn<
      ReconcileSendingTriageRuntime["store"]["sweepStuckTriageReplySends"]
    >(async () => ({ expired: 2, scanned: 3, tasked: 1 }));
    const store = triageStore({ sweepStuckTriageReplySends: sweep });
    logger.info.mockClear();
    const { function_ } = reconciler({
      triage: { config: enabledConfig, replySend, store },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    // The gates decide whether a reply can be sent, never whether one that
    // cannot be sent reaches a terminal state.
    expect(sweep).toHaveBeenCalledWith({ limit: 50, now });
    expect(replySend.store.listTriageReplySendsDue).not.toHaveBeenCalled();
    expect(loggedReplySend()).toMatchObject({
      triage_reply_stuck_sweep_expired_count: 2,
      triage_reply_stuck_sweep_failed: false,
      triage_reply_stuck_sweep_scanned_count: 3,
      triage_reply_stuck_sweep_tasked_count: 1,
    });
  });

  it("stops waiting on stale ambiguous sends while reply sending is unavailable", async () => {
    const replySend = replySendRuntime(false);
    const sweep = vi.fn<
      ReconcileSendingTriageRuntime["store"]["sweepStaleAmbiguousTriageReplySends"]
    >(async () => ({ resolved: 1, scanned: 4 }));
    const store = triageStore({ sweepStaleAmbiguousTriageReplySends: sweep });
    logger.info.mockClear();
    const { function_ } = reconciler({
      triage: { config: enabledConfig, replySend, store },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    // Reconciliation is the gated lane, so an environment whose key is gone is
    // exactly the one where an ambiguous send would otherwise wait for ever.
    expect(sweep).toHaveBeenCalledWith({ limit: 50, now });
    expect(
      replySend.store.listAmbiguousTriageReplySendsDue,
    ).not.toHaveBeenCalled();
    expect(loggedReplySend()).toMatchObject({
      triage_reply_ambiguity_sweep_failed: false,
      triage_reply_ambiguity_sweep_resolved_count: 1,
      triage_reply_ambiguity_sweep_scanned_count: 4,
    });
  });

  it("reports the ambiguity dwell failing without failing the run", async () => {
    const store = triageStore({
      sweepStaleAmbiguousTriageReplySends: vi.fn<
        ReconcileSendingTriageRuntime["store"]["sweepStaleAmbiguousTriageReplySends"]
      >(async () => {
        throw new Error("unavailable");
      }),
    });
    logger.info.mockClear();
    const { function_ } = reconciler({
      triage: { config: enabledConfig, store },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    expect(loggedReplySend()).toMatchObject({
      triage_reply_ambiguity_sweep_failed: true,
      triage_reply_ambiguity_sweep_resolved_count: 0,
      triage_reply_ambiguity_sweep_scanned_count: 0,
    });
  });

  it("sweeps stuck sends with no reply-send runtime composed at all", async () => {
    const store = triageStore();
    logger.info.mockClear();
    const { function_ } = reconciler({
      triage: { config: enabledConfig, store },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    expect(store.sweepStuckTriageReplySends).toHaveBeenCalledWith({
      limit: 50,
      now,
    });
    expect(store.sweepStaleAmbiguousTriageReplySends).toHaveBeenCalledWith({
      limit: 50,
      now,
    });
  });

  it("reports a failed stuck sweep without failing Sending's reconcile", async () => {
    const store = triageStore({
      sweepStuckTriageReplySends: vi.fn<
        ReconcileSendingTriageRuntime["store"]["sweepStuckTriageReplySends"]
      >(async () => {
        throw new Error("synthetic sweep outage");
      }),
    });
    logger.info.mockClear();
    const { database, function_ } = reconciler({
      triage: { config: enabledConfig, store },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    expect(database.claimNext).toHaveBeenCalledTimes(1);
    expect(loggedReplySend()).toMatchObject({
      triage_reply_stuck_sweep_expired_count: 0,
      triage_reply_stuck_sweep_failed: true,
    });
  });

  it("reports a failed settlement step without failing Sending's reconcile", async () => {
    const replySend = replySendRuntime(true);
    replySend.store.listAmbiguousTriageReplySendsDue.mockRejectedValue(
      new Error("synthetic due-list outage"),
    );
    logger.info.mockClear();
    const { database, function_ } = reconciler({
      triage: { config: enabledConfig, replySend, store: triageStore() },
    });

    const result = await run(function_);

    expect(result.error).toBeUndefined();
    expect(database.claimNext).toHaveBeenCalledTimes(1);
    expect(loggedReplySend()).toMatchObject({
      triage_reply_ambiguous_failed: true,
    });
  });
});
