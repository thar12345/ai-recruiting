// @vitest-environment node

import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";
import type { ProviderCampaignControlRunner } from "./provider-campaign-control";

vi.mock("server-only", () => ({}));
vi.mock("../observability", () => ({
  workflowsLogger: { info: vi.fn() },
}));

import type {
  OperatorAlertPort,
  ProviderIdempotencyPort,
  SendingHistoryPageProcessor,
  SendingHistoryResourceKind,
  SendingWebhookRecoveryStore,
  SendingProviderStateRecoveryStore,
} from "@provena/application";

import { inngestCheckpoints } from "../test/inngest-checkpoints";
import {
  createReconcileSending,
  type ReconcileSendingDatabase,
  type ReconcileSendingControlDatabase,
  type ReconcileSendingRecoveryDatabase,
  type ReconcileSendingWebhookPorts,
} from "./reconcile-sending";
import {
  createSendingWebhookRecoveryRuntime,
  type SendingWebhookRecoveryRuntime,
} from "../lib/sending-history";

const now = new Date("2026-09-09T12:00:00.000Z");

function reconciler() {
  const database: ReconcileSendingDatabase = {
    admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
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
    null,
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
  it("runs one pass at a time, which provider status readback evidence relies on", () => {
    expect(reconciler().opts).toMatchObject({
      concurrency: 1,
      id: "reconcile-sending-v1",
    });
  });

  it.each([
    "complete",
    "mismatched",
    "budget",
    "slow-discovery",
    "slow-load",
    "unavailable",
  ] as const)(
    "recovers the exact already-requested interactive command with safe bounds: %s",
    async (mode) => {
      let clock = now.valueOf();
      const envelope = {
        schemaVersion: 1 as const,
        recordId: "00000000-0000-4000-8000-000000000001",
        outboxEventId: "00000000-0000-4000-8000-000000000002",
        correlationId: "00000000-0000-4000-8000-000000000003",
        companyId: "00000000-0000-4000-8000-000000000004",
        roleId: "00000000-0000-4000-8000-000000000005",
        candidacyId: null,
        causationId: null,
      };
      const discover = vi.fn(async () => {
        if (mode === "slow-discovery") clock += 2_000;
        return [{ transitionKind: "resume" as const, envelope }];
      });
      const execute = vi.fn<ProviderCampaignControlRunner["execute"]>(
        async () => {
          if (mode === "unavailable")
            throw new Error("private transport error");
          return {
            command: "resume",
            outcome: "complete",
            controlsVisited: 2,
            failureCode: null,
          };
        },
      );
      const loadTransition = vi.fn<
        ProviderCampaignControlRunner["loadTransition"]
      >(async () => {
        if (mode === "slow-load") clock += 2_000;
        return {
          outcome: "ready",
          transitionKind: mode === "mismatched" ? "pause" : "resume",
        };
      });
      const handoffs = recoveryDatabase([]);
      const function_ = createReconcileSending(
        new Inngest({ id: "interactive-command-reconcile-test", isDev: true }),
        {
          admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
          claimNext: vi.fn(async () => null),
          settle: vi.fn(),
        },
        null,
        handoffs,
        null,
        null,
        { now: () => new Date(clock), token: () => "token-1" },
        null,
        null,
        null,
        undefined,
        {
          recover: async () => {
            if (mode === "budget") clock += 40_000;
            if (mode === "slow-discovery" || mode === "slow-load")
              clock += 29_000;
            return {
              visited: 0,
              resolved: 0,
              retired: 0,
              operatorRequired: 0,
              unavailable: 0,
            };
          },
        },
        {
          store: { listPendingSendingDayCommands: discover },
          runner: {
            execute,
            loadTransition,
            renew: vi.fn(),
            recordExhausted: vi.fn(),
          },
        },
      );
      const result = await inngestCheckpoints({
        function: function_,
        events: [{ data: {}, name: "provena/sending.reconcile.requested.v1" }],
      }).run();
      expect(result.error).toBeUndefined();
      expect(handoffs.recoverDue).toHaveBeenCalledOnce();
      if (mode === "budget") expect(discover).not.toHaveBeenCalled();
      else expect(discover).toHaveBeenCalledExactlyOnceWith(1);
      if (mode === "complete" || mode === "unavailable") {
        expect(execute).toHaveBeenCalledExactlyOnceWith({
          attempt: 1,
          command: "resume",
          transitionKind: "resume",
          envelope,
          priorUnknownSettlement: null,
        });
      } else expect(execute).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])(
    "runs bounded day recovery independently of provider history (failure=%s)",
    async (fails) => {
      const handoffs = recoveryDatabase([]);
      const recover = vi.fn(async () => {
        if (fails) throw new Error("private driver failure");
        return {
          visited: 1,
          resolved: 1,
          retired: 0,
          operatorRequired: 0,
          unavailable: 0,
        };
      });
      const function_ = createReconcileSending(
        new Inngest({ id: "day-control-reconcile-test", isDev: true }),
        {
          admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
          claimNext: vi.fn(async () => null),
          settle: vi.fn(),
        },
        null,
        handoffs,
        null,
        null,
        { now: () => now, token: () => "token-1" },
        null,
        null,
        null,
        undefined,
        { recover },
      );
      const result = await inngestCheckpoints({
        function: function_,
        events: [{ data: {}, name: "provena/sending.reconcile.requested.v1" }],
      }).run();
      expect(result.error).toBeUndefined();
      expect(recover).toHaveBeenCalledExactlyOnceWith(null, 5);
      expect(handoffs.recoverDue).toHaveBeenCalledOnce();
    },
  );

  it("keeps history and database recovery running with the real local HTTP webhook composition", async () => {
    const fetchApi = vi.fn();
    const webhookRuntime = createSendingWebhookRecoveryRuntime(
      {
        instantlyApiKey: "synthetic-key",
        instantlyProviderExecutionEnabled: true,
        instantlyWebhookSecret: "synthetic-secret",
        workflowsOrigin: "http://localhost:3001",
      },
      fetchApi,
    );
    const database: ReconcileSendingDatabase = {
      admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
      claimNext: vi
        .fn()
        .mockResolvedValueOnce({
          cursor: null,
          cursorId: "11111111-1111-4111-8111-111111111111",
          kind: "outbound",
          previousCursors: [],
          providerCampaignId: "22222222-2222-4222-8222-222222222222",
          providerConnectionId: "33333333-3333-4333-8333-333333333333",
          mailboxEmail: "synthetic@example.invalid",
          scanLowerBound: new Date(now.valueOf() - 60_000),
          scanUpperBound: now,
          watermarkAt: null,
        })
        .mockResolvedValue(null),
      settle: vi.fn().mockResolvedValue("settled"),
    };
    const processor: SendingHistoryPageProcessor = {
      processPage: vi.fn().mockResolvedValue({
        observationsPersisted: 1,
        outcome: "committed",
        pagination: "exhausted",
        nextCursor: null,
        watermarkAt: now,
      }),
    };
    const recovery = recoveryDatabase([]);
    const providerStateStore: SendingProviderStateRecoveryStore = {
      reconcileSequenceCompletions: vi.fn(async () => 1),
      listProviderCampaignRecoveryCandidates: vi.fn(async () => []),
      listSuppressedLeadRecoveryCandidates: vi.fn(async () => []),
      recordProviderCampaignRecovery: vi.fn(),
      recordSuppressedLeadRecovery: vi.fn(),
    };
    const webhookStore: SendingWebhookRecoveryStore = {
      adopt: vi.fn(),
      completeResume: vi.fn(),
      load: vi.fn(),
      refreshLifecycle: vi.fn(),
      listConnections: vi.fn(async () => [
        {
          providerConnectionId: "33333333-3333-4333-8333-333333333333",
          publicId: "44444444-4444-4444-8444-444444444444",
          resumeTransitionId: null,
        },
      ]),
    };
    const function_ = createReconcileSending(
      new Inngest({ id: "reconcile-sending-http-test", isDev: true }),
      database,
      { attribution: processor, inbound: processor, outbound: processor },
      recovery,
      null,
      null,
      { now: () => now, token: () => "55555555-5555-4555-8555-555555555555" },
      webhookRuntime,
      {
        alerts: { raise: vi.fn() },
        idempotency: {
          claim: vi.fn(),
          complete: vi.fn(),
          fail: vi.fn(),
          markAmbiguous: vi.fn(),
          release: vi.fn(),
        },
        store: webhookStore,
      },
      { provider: null, store: providerStateStore },
    );
    const result = await inngestCheckpoints({
      function: function_,
      events: [{ data: {}, name: "provena/sending.reconcile.requested.v1" }],
    }).run();
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      pagesCommitted: 1,
      observationsPersisted: 1,
      resourcesClaimed: 1,
    });
    expect(recovery.recoverDue).toHaveBeenCalled();
    expect(
      providerStateStore.reconcileSequenceCompletions,
    ).toHaveBeenCalledWith(100);
    expect(processor.processPage).toHaveBeenCalledTimes(1);
    expect(database.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: null,
        progress: expect.objectContaining({ watermarkAt: now }),
      }),
    );
    expect(webhookStore.listConnections).not.toHaveBeenCalled();
    expect(fetchApi).not.toHaveBeenCalled();
  });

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
      endpointWindowDeferred: false,
      leaseLost: 0,
      observationsPersisted: 0,
      pagesCommitted: 0,
      pagesIncomplete: 0,
      rateLimited: false,
      controlCandidates: 0,
      controlOperatorRequired: 0,
      controlProcessed: 0,
      controlRetries: 0,
      providerCampaignDrifts: 0,
      providerCampaignsExamined: 0,
      providerCampaignsMissing: 0,
      providerLeadGroupsExamined: 0,
      providerLeadsExamined: 0,
      providerStateRetries: 0,
      replyHandoffsExhausted: 0,
      replyHandoffsQueued: 0,
      replyHandoffsScanned: 0,
      resourcesClaimed: 0,
      suppressedStopsQueued: 0,
    });
  });

  it("recovers pending Triage handoffs while provider history is unavailable", async () => {
    const database: ReconcileSendingDatabase = {
      admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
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
      null,
      null,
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

  it("recovers bounded controls before history and isolates a failed control", async () => {
    const order: string[] = [];
    const database: ReconcileSendingDatabase = {
      admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
      claimNext: vi.fn(async () => {
        order.push("history");
        return null;
      }),
      settle: vi.fn(),
    };
    const controlDatabase = {
      claimEnrollmentControl: vi
        .fn()
        .mockRejectedValueOnce(new Error("synthetic outage"))
        .mockResolvedValueOnce({ outcome: "already_settled" }),
      listEnrollmentControlOperatorAttention: vi
        .fn()
        .mockResolvedValue([{ transitionId: "operator-transition" }]),
      listEnrollmentControlRecovery: vi.fn(async () => {
        order.push("controls");
        return [
          { recoveryKind: "process", transitionId: "transition-1" },
          { recoveryKind: "process", transitionId: "transition-2" },
        ] as const;
      }),
      markEnrollmentControlDispatched: vi.fn(),
      recordEnrollmentControlFailure: vi.fn(),
      releaseEnrollmentControlClaim: vi.fn(),
      settleEnrollmentControl: vi.fn(),
    } satisfies ReconcileSendingControlDatabase;
    const processor: SendingHistoryPageProcessor = {
      processPage: vi.fn(),
    };
    const function_ = createReconcileSending(
      new Inngest({ id: "reconcile-sending-test", isDev: true }),
      database,
      { attribution: processor, inbound: processor, outbound: processor },
      null,
      controlDatabase,
      {
        listLeads: vi.fn(),
        resumeLead: vi.fn(),
        stopLead: vi.fn(),
      },
      { now: () => now, token: () => "token-1" },
      null,
      null,
      {
        provider: {
          listLeads: vi.fn(),
          readCampaign: vi.fn(),
        },
        store: {
          reconcileSequenceCompletions: vi.fn(async () => 0),
          listProviderCampaignRecoveryCandidates: vi.fn(async () => {
            order.push("provider-state");
            return [];
          }),
          listSuppressedLeadRecoveryCandidates: vi.fn(async () => []),
          recordProviderCampaignRecovery: vi.fn(),
          recordSuppressedLeadRecovery: vi.fn(),
        },
      },
    );

    const result = await inngestCheckpoints({
      function: function_,
      events: [
        { data: { cron: "*/5 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    }).run();

    expect(result.error).toBeUndefined();
    expect(order).toEqual(["controls", "provider-state", "history"]);
    expect(result.result).toMatchObject({
      controlCandidates: 2,
      controlOperatorRequired: 1,
      controlProcessed: 0,
      controlRetries: 1,
      endpointCalls: 0,
    });
    expect(controlDatabase.listEnrollmentControlRecovery).toHaveBeenCalledWith(
      25,
    );
    expect(controlDatabase.claimEnrollmentControl).toHaveBeenCalledTimes(2);
    expect(database.claimNext).toHaveBeenCalledTimes(1);
  });

  it("scans past five immediate control failures and still advances history", async () => {
    const database: ReconcileSendingDatabase = {
      admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
      claimNext: vi.fn().mockResolvedValue(null),
      settle: vi.fn(),
    };
    const controlDatabase = {
      claimEnrollmentControl: vi
        .fn()
        .mockRejectedValueOnce(new Error("failure-1"))
        .mockRejectedValueOnce(new Error("failure-2"))
        .mockRejectedValueOnce(new Error("failure-3"))
        .mockRejectedValueOnce(new Error("failure-4"))
        .mockRejectedValueOnce(new Error("failure-5"))
        .mockResolvedValueOnce({ outcome: "already_settled" }),
      listEnrollmentControlOperatorAttention: vi.fn().mockResolvedValue([]),
      listEnrollmentControlRecovery: vi.fn().mockResolvedValue(
        Array.from({ length: 6 }, (_, index) => ({
          recoveryKind: "process" as const,
          transitionId: `transition-${index + 1}`,
        })),
      ),
      markEnrollmentControlDispatched: vi.fn(),
      recordEnrollmentControlFailure: vi.fn(),
      releaseEnrollmentControlClaim: vi.fn(),
      settleEnrollmentControl: vi.fn(),
    } satisfies ReconcileSendingControlDatabase;
    const processor: SendingHistoryPageProcessor = { processPage: vi.fn() };
    const function_ = createReconcileSending(
      new Inngest({ id: "reconcile-sending-test", isDev: true }),
      database,
      { attribution: processor, inbound: processor, outbound: processor },
      null,
      controlDatabase,
      { listLeads: vi.fn(), resumeLead: vi.fn(), stopLead: vi.fn() },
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
      controlCandidates: 6,
      controlRetries: 5,
    });
    expect(controlDatabase.claimEnrollmentControl).toHaveBeenCalledTimes(6);
    expect(database.claimNext).toHaveBeenCalledTimes(1);
  });

  it("uses the checkpointed run start to withhold history after the combined budget", async () => {
    let clock = now.valueOf();
    const database: ReconcileSendingDatabase = {
      admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
      claimNext: vi.fn(),
      settle: vi.fn(),
    };
    const controlDatabase = {
      claimEnrollmentControl: vi.fn(),
      listEnrollmentControlOperatorAttention: vi.fn().mockResolvedValue([]),
      listEnrollmentControlRecovery: vi.fn(async () => {
        clock += 200_001;
        return [];
      }),
      markEnrollmentControlDispatched: vi.fn(),
      recordEnrollmentControlFailure: vi.fn(),
      releaseEnrollmentControlClaim: vi.fn(),
      settleEnrollmentControl: vi.fn(),
    } satisfies ReconcileSendingControlDatabase;
    const processor: SendingHistoryPageProcessor = { processPage: vi.fn() };
    const function_ = createReconcileSending(
      new Inngest({ id: "reconcile-sending-test", isDev: true }),
      database,
      { attribution: processor, inbound: processor, outbound: processor },
      null,
      controlDatabase,
      { listLeads: vi.fn(), resumeLead: vi.fn(), stopLead: vi.fn() },
      { now: () => new Date(clock), token: () => "token-1" },
    );

    const result = await inngestCheckpoints({
      function: function_,
      events: [
        { data: { cron: "*/5 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    }).run();

    expect(result.error).toBeUndefined();
    expect(database.claimNext).not.toHaveBeenCalled();
  });

  it("claims no cursor when runtime composition is unavailable", async () => {
    const database: ReconcileSendingDatabase = {
      admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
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

  it("runs webhook recovery with the exact public callback route and injected ports", async () => {
    const connectionId = "11111111-1111-4111-8111-111111111111";
    const publicId = "22222222-2222-4222-8222-222222222222";
    const webhookId = "provider-hook-1";
    const targetUrl = `https://workflows.example.test/api/webhooks/instantly/${publicId}`;
    const database: ReconcileSendingDatabase = {
      admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
      claimNext: vi.fn().mockResolvedValue(null),
      settle: vi.fn(),
    };
    const store: SendingWebhookRecoveryStore = {
      adopt: vi.fn(async () => "adopted" as const),
      completeResume: vi.fn(async () => "completed" as const),
      listConnections: vi.fn(async () => [
        {
          providerConnectionId: connectionId,
          publicId,
          resumeTransitionId: null,
        },
      ]),
      load: vi.fn(async () => null),
      refreshLifecycle: vi.fn(async () => "refreshed" as const),
    };
    const alerts: OperatorAlertPort = { raise: vi.fn(async () => undefined) };
    const idempotency: ProviderIdempotencyPort = {
      claim: vi.fn(async () => ({ outcome: "claimed" as const })),
      complete: vi.fn(async () => undefined),
      fail: vi.fn(async () => undefined),
      markAmbiguous: vi.fn(async () => undefined),
      release: vi.fn(async () => undefined),
    };
    const createWebhook = vi.fn(async () => ({
      outcome: "accepted" as const,
      value: {
        campaignId: null,
        eventType: "all_events" as const,
        id: webhookId,
        lifecycle: "active" as const,
        rawStatus: 200,
        targetUrl,
      },
    }));
    const runtime: SendingWebhookRecoveryRuntime = {
      bearerSecret: "synthetic-secret",
      provider: {
        createWebhook,
        listWebhooks: vi.fn(async () => ({
          outcome: "accepted" as const,
          value: {
            items: [],
            nextCursor: null,
            pagination: "exhausted" as const,
          },
        })),
        readWebhook: vi.fn(async () => ({
          outcome: "accepted" as const,
          value: {
            campaignId: null,
            eventType: "all_events" as const,
            id: webhookId,
            lifecycle: "active" as const,
            rawStatus: 200,
            targetUrl,
          },
        })),
        resumeWebhook: vi.fn(),
      },
      workflowsOrigin: "https://workflows.example.test",
    };
    const ports: ReconcileSendingWebhookPorts = { alerts, idempotency, store };
    const function_ = createReconcileSending(
      new Inngest({ id: "reconcile-sending-test", isDev: true }),
      database,
      null,
      null,
      null,
      null,
      {
        now: () => now,
        token: () => "33333333-3333-4333-8333-333333333333",
      },
      runtime,
      ports,
    );

    const result = await inngestCheckpoints({
      function: function_,
      events: [
        { data: { cron: "*/5 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    }).run();

    expect(result.error).toBeUndefined();
    expect(store.listConnections).toHaveBeenCalledWith(100);
    expect(createWebhook).toHaveBeenCalledWith(
      { bearerSecret: "synthetic-secret", campaignId: null, targetUrl },
      expect.objectContaining({ providerConnectionId: connectionId }),
    );
    expect(store.adopt).toHaveBeenCalledWith(
      expect.objectContaining({ providerConnectionId: connectionId }),
    );
  });
});

it("retries retained send evidence in its own checkpoint even without provider history", async () => {
  const database: ReconcileSendingDatabase = {
    admitEmailRead: vi.fn(),
    claimNext: vi.fn().mockResolvedValue(null),
    settle: vi.fn(),
  };
  const retained = {
    listRetryableSendingAttribution: vi
      .fn()
      .mockResolvedValue(["00000000-0000-4000-8000-000000000001"]),
    retryRetainedSendingAttribution: vi.fn().mockResolvedValue("attributed"),
  };
  const function_ = createReconcileSending(
    new Inngest({ id: "retained-attribution-test", isDev: true }),
    database,
    null,
    null,
    null,
    null,
    { now: () => now, token: () => "token" },
    null,
    null,
    null,
    undefined,
    null,
    null,
    null,
    retained,
  );
  const result = await inngestCheckpoints({
    function: function_,
    events: [
      { data: { cron: "*/5 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  }).run();
  expect(result.error).toBeUndefined();
  expect(retained.listRetryableSendingAttribution).toHaveBeenCalledWith({
    limit: 50,
    now,
  });
  expect(retained.retryRetainedSendingAttribution).toHaveBeenCalledWith({
    evidenceId: "00000000-0000-4000-8000-000000000001",
    now,
  });
});
