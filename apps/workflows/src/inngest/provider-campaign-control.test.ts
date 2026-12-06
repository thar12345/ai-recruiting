// @vitest-environment node

import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import * as application from "@provena/application";
import { testUuid } from "@provena/testkit";
import { workflowsLogger } from "../observability";
import {
  createProviderCampaignControl,
  createRenewSendingDays,
  providerCampaignCommandForTransition,
  providerCampaignControlRetries,
  providerCampaignTransitionKinds,
  sendingDayRenewalBatchSize,
  sendingDayRenewalCron,
  unavailableProviderCampaignControlRunner,
  type ProviderCampaignCommand,
  type ProviderCampaignControlRunner,
  type ProviderCampaignControlSummary,
  type ProviderCampaignTransitionKind,
} from "./provider-campaign-control";

import { bindScopedSendingDatabase } from "../lib/scoped-sending-database";
import { createProviderCampaignControlRunner } from "../lib/sending-day-control";

const companyId = testUuid(0x5701);
const roleId = testUuid(0x5702);
const transitionId = testUuid(0x5703);
const outboxEventId = testUuid(0x5704);
const correlationId = testUuid(0x5705);
const now = new Date("2026-09-14T15:00:00.000Z");
const continuation = {
  fence: { effectToken: testUuid(0x5710) },
  intent: { requestId: testUuid(0x5711) },
} as never;
const event = {
  data: {
    candidacyId: null,
    causationId: null,
    companyId,
    correlationId,
    outboxEventId,
    recordId: transitionId,
    roleId,
    schemaVersion: 1,
  },
  name: "provena/provider-command.execute.requested.v1",
} as const;
const renewalEvent = {
  data: { cron: sendingDayRenewalCron },
  name: "inngest/scheduled.timer",
} as const;

function summary(
  command: ProviderCampaignCommand,
  outcome: Exclude<
    ProviderCampaignControlSummary["outcome"],
    "settlement_unknown"
  > = "complete",
): ProviderCampaignControlSummary {
  return {
    command,
    controlsVisited: 2,
    failureCode: outcome === "failed" ? "provider_unavailable" : null,
    outcome,
  };
}

function runner(
  transitionKind: ProviderCampaignTransitionKind = "launch",
): ProviderCampaignControlRunner {
  return {
    loadTransition: vi
      .fn()
      .mockResolvedValue({ outcome: "ready", transitionKind }),
    execute: vi
      .fn()
      .mockResolvedValue(
        summary(providerCampaignCommandForTransition(transitionKind)),
      ),
    renew: vi.fn().mockResolvedValue(summary("daily_opening")),
    recordExhausted: vi.fn().mockImplementation(async (input) => ({
      command: input.command,
      controlsVisited: 2,
      failureCode: "provider_unavailable" as const,
      outcome: "failed" as const,
    })),
  };
}

async function run(
  fn:
    | ReturnType<typeof createProviderCampaignControl>
    | ReturnType<typeof createRenewSendingDays>,
  selectedEvent: { readonly data: unknown; readonly name: string },
  attempt = 0,
) {
  const stepErrors: unknown[] = [];
  const result = await new InngestTestEngine({ function: fn }).execute({
    events: [selectedEvent],
    transformCtx: (ctx) => {
      const mocked = mockCtx(ctx);
      const original = mocked.step.run;
      const capturing: typeof original = Object.assign(
        (
          id: Parameters<typeof original>[0],
          handler: Parameters<typeof original>[1],
        ) =>
          original(id, async () => {
            try {
              return await handler();
            } catch (error) {
              stepErrors.push(error);
              throw error;
            }
          }),
        original,
      );
      return { ...mocked, attempt, step: { ...mocked.step, run: capturing } };
    },
  });
  return { ...result, stepErrors };
}

type RenewalHandler = (
  context: Readonly<{
    attempt: number;
    step: CheckpointStep;
  }>,
) => Promise<ProviderCampaignControlSummary>;
type InteractiveHandler = (
  context: Readonly<{
    attempt: number;
    event: Readonly<{ data: unknown }>;
    step: CheckpointStep;
  }>,
) => Promise<ProviderCampaignControlSummary>;
type FailureHandler = (
  context: Readonly<{
    event: Readonly<{
      data: Readonly<{ event: Readonly<{ data: unknown }> }>;
    }>;
    step: CheckpointStep;
  }>,
) => Promise<ProviderCampaignControlSummary>;
type CheckpointStep = Readonly<{
  run: <T>(id: string, handler: () => Promise<T> | T) => Promise<T>;
}>;

function checkpointStep(completed: Map<string, unknown>): CheckpointStep {
  return {
    run: async <T>(id: string, operation: () => Promise<T> | T) => {
      if (completed.has(id)) return completed.get(id) as T;
      const value = await operation();
      completed.set(id, value);
      return value;
    },
  };
}

/** @inngest/test hardcodes cron attempts to zero, so exercise the registered
 * handler itself when the attempt number is the behavior under test. */
function runRenewalAttempt(
  fn: ReturnType<typeof createRenewSendingDays>,
  attempt: number,
  completed = new Map<string, unknown>(),
) {
  const handler = (fn as unknown as { readonly fn: RenewalHandler }).fn;
  return handler({ attempt, step: checkpointStep(completed) });
}

function runInteractiveAttempt(
  fn: ReturnType<typeof createProviderCampaignControl>,
  attempt: number,
  completed: Map<string, unknown>,
) {
  const handler = (fn as unknown as { readonly fn: InteractiveHandler }).fn;
  return handler({ attempt, event, step: checkpointStep(completed) });
}

function runInteractiveFailure(
  fn: ReturnType<typeof createProviderCampaignControl>,
) {
  const handler = fn.opts.onFailure as unknown as FailureHandler;
  return handler({
    event: { data: { event: { data: event.data } } },
    step: checkpointStep(new Map()),
  });
}

describe("provider campaign controls", () => {
  it("registers one ordered event consumer and one independent renewal sweep", () => {
    const client = new Inngest({ id: "sending-day-worker-test", isDev: true });
    const controls = createProviderCampaignControl(client, runner());
    const renewals = createRenewSendingDays(client, runner());

    expect(controls.opts).toMatchObject({
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "execute-provider-command-v1",
      retries: providerCampaignControlRetries,
      triggers: [{ event: "provena/provider-command.execute.requested.v1" }],
    });
    expect(renewals.opts).toMatchObject({
      concurrency: 1,
      id: "renew-sending-days-v1",
      retries: providerCampaignControlRetries,
      triggers: [{ cron: sendingDayRenewalCron }],
    });
  });

  it.each(providerCampaignTransitionKinds)(
    "derives the %s route from the loaded durable transition",
    async (transitionKind) => {
      const target = runner(transitionKind);
      const command = providerCampaignCommandForTransition(transitionKind);
      const fn = createProviderCampaignControl(
        new Inngest({ id: `sending-${transitionKind}-test`, isDev: true }),
        target,
      );
      const result = await run(fn, event);

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual(summary(command));
      expect(target.loadTransition).toHaveBeenCalledWith(event.data);
      expect(target.execute).toHaveBeenCalledWith({
        attempt: 0,
        command,
        envelope: event.data,
        priorUnknownSettlement: null,
        transitionKind,
      });
      expect(target.renew).not.toHaveBeenCalled();
    },
  );

  it("rejects a runner that reports launch for a Join transition", async () => {
    const target = runner("join");
    vi.mocked(target.execute).mockResolvedValue(summary("launch"));
    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-misroute-test", isDev: true }),
      target,
    );
    const result = await run(fn, event);

    expect(result.result).toBeUndefined();
    expect(result.error).toMatchObject({
      message: "provider_campaign_command_mismatch",
      name: "NonRetriableError",
    });
    expect(target.recordExhausted).not.toHaveBeenCalled();
  });

  it("rejects an unsupported loaded transition before command execution", async () => {
    const target = runner();
    vi.mocked(target.loadTransition).mockResolvedValue({
      outcome: "ready",
      transitionKind: "stop",
    } as never);
    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-invalid-transition-test", isDev: true }),
      target,
    );
    const result = await run(fn, event);

    expect(result.error).toMatchObject({
      message: "provider_campaign_transition_invalid",
      name: "NonRetriableError",
    });
    expect(target.execute).not.toHaveBeenCalled();
  });

  it("throws RetryAfterError for an interactive transient before exhaustion", async () => {
    const target = runner("resume");
    vi.mocked(target.execute).mockResolvedValue(summary("resume", "retry"));
    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-interactive-retry-test", isDev: true }),
      target,
    );
    const result = await run(fn, event, providerCampaignControlRetries - 1);

    expect(result.result).toBeUndefined();
    expect(result.error).toMatchObject({
      message: "provider_campaign_control_retry:provider_unavailable",
      name: "RetryAfterError",
    });
    expect(result.stepErrors).toEqual([
      expect.objectContaining({ name: "RetryAfterError", retryAfter: "60" }),
    ]);
    expect(target.recordExhausted).not.toHaveBeenCalled();
  });

  it("durably records interactive provider_unavailable at exhaustion", async () => {
    const target = runner("resume_sends");
    vi.mocked(target.execute).mockResolvedValue(
      summary("resume_sends", "retry"),
    );
    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-interactive-exhausted-test", isDev: true }),
      target,
    );
    const result = await run(fn, event, providerCampaignControlRetries);

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual(summary("resume_sends", "failed"));
    expect(target.recordExhausted).toHaveBeenCalledWith({
      attempt: providerCampaignControlRetries,
      command: "resume_sends",
      envelope: event.data,
      failureCode: "provider_unavailable",
      trigger: "interactive",
      transitionKind: "resume_sends",
    });
  });

  it.each([
    ["release_authority_timeout", "release_authority_timeout"],
    ["release_authority_unavailable", "provider_unavailable"],
  ] as const)(
    "retries an interactive Resume refused as %s and records %s at exhaustion",
    async (reason, failureCode) => {
      const providerCampaignId = testUuid(0x5a01);
      const ensure = vi
        .spyOn(application, "ensureProviderCampaignDayAuthorization")
        .mockResolvedValue({
          outcome: "control_result",
          intent: {
            requestId: testUuid(0x5a02),
            providerCampaignId,
            campaignId: testUuid(0x5a03),
            roleId,
            companyId,
            sendingInboxId: testUuid(0x5a04),
            providerConnectionId: testUuid(0x5a05),
            controlOrdinal: 1,
            desiredGeneration: 1,
            operation: "activate",
            requestHash: "a".repeat(64),
            subject: {
              kind: "provider_campaign_transition",
              id: transitionId,
              transitionKind: "resume",
            },
          },
          result: { outcome: "blocked", reason },
        });
      try {
        vi.mocked(workflowsLogger.info).mockClear();
        const store = {
          loadSendingDayCommand: vi.fn(async () => ({
            outcome: "ready" as const,
            providerCampaignId,
            transitionId,
            transitionKind: "resume" as const,
          })),
          failSendingDayCommand: vi.fn(async () => "failed" as const),
        };
        const provider = {
          pauseCampaign: vi.fn(),
          updateCampaignSequence: vi.fn(),
          configureCampaignDay: vi.fn(),
          activateCampaign: vi.fn(),
          readCampaign: vi.fn(),
        };
        const fn = createProviderCampaignControl(
          new Inngest({
            id: "sending-interactive-admission-test",
            isDev: true,
          }),
          createProviderCampaignControlRunner({
            store: store as unknown as Parameters<
              typeof createProviderCampaignControlRunner
            >[0]["store"],
            provider,
            sanitizer: { sanitizeBody: () => ({ ok: false, refusals: [] }) },
            now: () => now,
          }),
        );

        await expect(
          runInteractiveAttempt(
            fn,
            providerCampaignControlRetries - 1,
            new Map(),
          ),
        ).rejects.toMatchObject({ name: "RetryAfterError" });
        expect(store.failSendingDayCommand).not.toHaveBeenCalled();

        await expect(
          runInteractiveAttempt(fn, providerCampaignControlRetries, new Map()),
        ).resolves.toEqual({
          command: "resume",
          controlsVisited: 1,
          failureCode,
          outcome: "failed",
        });
        expect(store.failSendingDayCommand).toHaveBeenCalledExactlyOnceWith(
          transitionId,
          failureCode,
        );
        expect(workflowsLogger.info).toHaveBeenCalledWith(
          expect.objectContaining({ reason_code: reason }),
          "sending_day_control_blocked",
        );
        expect(workflowsLogger.info).toHaveBeenLastCalledWith(
          expect.objectContaining({
            failure_code: failureCode,
            outcome: "failed",
          }),
          "provider_campaign_control_completed",
        );
        expect(ensure).toHaveBeenCalledTimes(2);
        for (const method of Object.values(provider))
          expect(method).not.toHaveBeenCalled();
      } finally {
        ensure.mockRestore();
      }
    },
  );

  it("keeps the event correlation stable across interactive evaluations", async () => {
    const target = runner("resume");
    vi.mocked(target.execute).mockResolvedValue(summary("resume", "retry"));
    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-interactive-identity-test", isDev: true }),
      target,
    );
    const completed = new Map<string, unknown>();

    await expect(runInteractiveAttempt(fn, 0, completed)).rejects.toMatchObject(
      { name: "RetryAfterError" },
    );
    await expect(
      runInteractiveAttempt(fn, providerCampaignControlRetries, completed),
    ).resolves.toEqual(summary("resume", "failed"));

    expect(target.execute).toHaveBeenCalledTimes(2);
    expect(
      vi.mocked(target.execute).mock.calls.map(([input]) => ({
        attempt: input.attempt,
        correlationId: input.envelope.correlationId,
        outboxEventId: input.envelope.outboxEventId,
      })),
    ).toEqual([
      { attempt: 0, correlationId, outboxEventId },
      {
        attempt: providerCampaignControlRetries,
        correlationId,
        outboxEventId,
      },
    ]);
  });

  it("checkpoints an unknown settlement and recovers only through its exact continuation", async () => {
    const target = runner("resume");
    vi.mocked(target.execute)
      .mockResolvedValueOnce({
        command: "resume",
        continuation,
        controlsVisited: 1,
        failureCode: null,
        outcome: "settlement_unknown",
      })
      .mockResolvedValueOnce({
        command: "resume",
        continuation,
        controlsVisited: 1,
        failureCode: null,
        outcome: "settlement_unknown",
      })
      .mockResolvedValueOnce(summary("resume"));
    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-interactive-recovery-test", isDev: true }),
      target,
    );
    const completed = new Map<string, unknown>();

    await expect(runInteractiveAttempt(fn, 0, completed)).rejects.toMatchObject(
      {
        message: "provider_campaign_control_retry:settlement_unknown",
        name: "RetryAfterError",
      },
    );
    expect(completed.get("execute-provider-command")).toMatchObject({
      continuation,
      outcome: "settlement_unknown",
    });
    await expect(runInteractiveAttempt(fn, 1, completed)).resolves.toEqual(
      summary("resume"),
    );

    expect(target.execute).toHaveBeenCalledTimes(3);
    expect(
      vi
        .mocked(target.execute)
        .mock.calls.map(([input]) => input.priorUnknownSettlement),
    ).toEqual([null, continuation, continuation]);
  });

  it("retries an unavailable identity inside its checkpoint and reloads after recovery", async () => {
    const target = runner("resume");
    vi.mocked(target.loadTransition)
      .mockResolvedValueOnce({ outcome: "unavailable" })
      .mockResolvedValue({ outcome: "ready", transitionKind: "resume" });
    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-load-recovery-test", isDev: true }),
      target,
    );
    const completed = new Map<string, unknown>();
    await expect(runInteractiveAttempt(fn, 0, completed)).rejects.toMatchObject(
      {
        name: "RetryAfterError",
        message: "provider_campaign_control_load_retry",
      },
    );
    expect(completed.has("load-transition")).toBe(false);
    await expect(
      runInteractiveAttempt(fn, 1, completed),
    ).resolves.toMatchObject({
      command: "resume",
      outcome: "complete",
    });
    expect(target.loadTransition).toHaveBeenCalledTimes(2);
    expect(target.execute).toHaveBeenCalledTimes(1);
    expect(target.recordExhausted).not.toHaveBeenCalled();
  });

  it("defers a legacy unavailable checkpoint without executing or failing durable intent", async () => {
    const target = runner("resume");
    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-legacy-load-checkpoint-test", isDev: true }),
      target,
    );
    const completed = new Map<string, unknown>([
      ["load-transition", { outcome: "unavailable" }],
    ]);
    await expect(
      runInteractiveAttempt(fn, providerCampaignControlRetries, completed),
    ).resolves.toEqual({
      command: null,
      controlsVisited: 0,
      failureCode: null,
      outcome: "blocked",
    });
    expect(target.loadTransition).not.toHaveBeenCalled();
    expect(target.execute).not.toHaveBeenCalled();
    expect(target.recordExhausted).not.toHaveBeenCalled();
  });

  it("keeps an outside-window scoped Resume pending and lets later discovery execute it", async () => {
    let clock = Date.parse("2026-09-22T22:55:00Z");
    const opens = Date.parse("2026-09-22T23:00:00Z");
    const providerCampaignId = testUuid(0x5901);
    const raw = {
      listScopedSendingWork: vi.fn(async () => ({
        outcome: "ready",
        providerCampaignId,
        pendingTransitions: clock < opens ? [] : [{ transitionId }],
      })),
      listScopedSendingDayCommands: vi.fn(async () =>
        clock < opens ? [] : [{ transitionId }],
      ),
      loadSendingDayCommand: vi.fn(async () => ({
        outcome: "ready",
        providerCampaignId,
        transitionId,
        transitionKind: "resume",
      })),
      loadNextSendingDayControl: vi.fn(async (request: unknown) => ({
        outcome: clock < opens ? "blocked" : "complete",
        request,
      })),
      failSendingDayCommand: vi.fn(async () => "failed"),
    };
    const bound = bindScopedSendingDatabase(
      raw as unknown as Parameters<typeof bindScopedSendingDatabase>[0],
      {
        sendingScopedAcceptance: { grantId: testUuid(0x5902) },
        instantlyApiKey: "synthetic-window-test-key",
      },
    );
    const provider = {
      pauseCampaign: vi.fn(),
      updateCampaignSequence: vi.fn(),
      configureCampaignDay: vi.fn(),
      activateCampaign: vi.fn(),
      readCampaign: vi.fn(),
    };
    const target = createProviderCampaignControlRunner({
      store: bound as unknown as Parameters<
        typeof createProviderCampaignControlRunner
      >[0]["store"],
      provider,
      sanitizer: { sanitizeBody: () => ({ ok: false, refusals: [] }) },
      now: () => new Date(clock),
    });
    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-scoped-window-test", isDev: true }),
      target,
    );
    await expect(
      runInteractiveAttempt(fn, 0, new Map()),
    ).resolves.toMatchObject({
      command: "resume",
      outcome: "blocked",
      controlsVisited: 0,
    });
    expect(raw.failSendingDayCommand).not.toHaveBeenCalled();
    for (const method of Object.values(provider))
      expect(method).not.toHaveBeenCalled();
    const discovery = {
      grantId: testUuid(0x5902),
      providerCredentialSha256: "synthetic",
      limit: 50,
    };
    await expect(
      bound.listScopedSendingDayCommands(discovery),
    ).resolves.toEqual([]);
    clock = opens + 60_000;
    await expect(
      bound.listScopedSendingDayCommands(discovery),
    ).resolves.toEqual([{ transitionId }]);
    // The due sweep performs a fresh execution; the old blocked invocation is
    // complete, and it has not terminally changed the stored human command.
    await expect(
      runInteractiveAttempt(fn, 0, new Map()),
    ).resolves.toMatchObject({
      command: "resume",
      outcome: "complete",
    });
    expect(raw.loadNextSendingDayControl).toHaveBeenCalledTimes(2);
    expect(raw.failSendingDayCommand).not.toHaveBeenCalled();
  });

  it("does not acknowledge unavailable loads or thrown execution failures", async () => {
    const unavailable = runner("launch");
    vi.mocked(unavailable.loadTransition).mockResolvedValue({
      outcome: "unavailable",
    });
    const unavailableFn = createProviderCampaignControl(
      new Inngest({ id: "sending-load-unavailable-test", isDev: true }),
      unavailable,
    );
    await expect(
      runInteractiveAttempt(unavailableFn, 0, new Map()),
    ).rejects.toMatchObject({
      message: "provider_campaign_control_load_retry",
      name: "RetryAfterError",
    });

    const throwing = runner("launch");
    vi.mocked(throwing.execute).mockRejectedValue(new Error("transport_down"));
    const throwingFn = createProviderCampaignControl(
      new Inngest({ id: "sending-execution-error-test", isDev: true }),
      throwing,
    );
    await expect(
      runInteractiveAttempt(throwingFn, 0, new Map()),
    ).rejects.toThrow("transport_down");
    expect(typeof throwingFn.opts.onFailure).toBe("function");
  });

  it("records exact interactive exhaustion even when transition reload fails", async () => {
    const target = runner("launch");
    vi.mocked(target.loadTransition).mockRejectedValue(
      new Error("database_temporarily_unavailable"),
    );
    vi.mocked(target.recordExhausted).mockResolvedValue({
      command: null,
      controlsVisited: 0,
      failureCode: "provider_unavailable",
      outcome: "failed",
    });

    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-on-failure-test", isDev: true }),
      target,
    );
    await expect(runInteractiveFailure(fn)).resolves.toEqual({
      command: null,
      controlsVisited: 0,
      failureCode: "provider_unavailable",
      outcome: "failed",
    });
    expect(target.recordExhausted).toHaveBeenCalledExactlyOnceWith({
      attempt: providerCampaignControlRetries,
      command: null,
      envelope: event.data,
      failureCode: "provider_unavailable",
      trigger: "interactive",
      transitionKind: null,
    });
  });

  it("does not acknowledge exhaustion until the durable terminal write is confirmed", async () => {
    const target = runner("launch");
    vi.mocked(target.execute).mockResolvedValue(summary("launch", "retry"));
    vi.mocked(target.recordExhausted).mockResolvedValue(
      summary("launch", "retry"),
    );
    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-exhaustion-write-test", isDev: true }),
      target,
    );
    const result = await run(fn, event, providerCampaignControlRetries);

    expect(result.result).toBeUndefined();
    expect(result.error).toMatchObject({
      message: "provider_campaign_exhaustion_not_recorded",
      name: "Error",
    });
  });

  it("renews follow-up-only campaigns without queue or capacity input", async () => {
    const target = runner("authorize_day");
    const correlationFactory = vi
      .fn<() => string>()
      .mockReturnValueOnce(correlationId);
    const nowFactory = vi.fn<() => Date>().mockReturnValueOnce(now);
    const fn = createRenewSendingDays(
      new Inngest({ id: "sending-renewal-test", isDev: true }),
      target,
      { correlationId: correlationFactory, now: nowFactory },
    );
    const result = await run(fn, renewalEvent);

    expect(result.error).toBeUndefined();
    expect(target.renew).toHaveBeenCalledWith({
      attempt: 0,
      batchSize: sendingDayRenewalBatchSize,
      correlationId,
      now,
      priorUnknownSettlement: null,
    });
    expect(correlationFactory).toHaveBeenCalledOnce();
    expect(nowFactory).toHaveBeenCalledOnce();
    expect(JSON.stringify(vi.mocked(target.renew).mock.calls)).not.toMatch(
      /eligible|queue|capacity|lead/i,
    );
  });

  it("checkpoints one renewal correlation across retries and exhaustion while refreshing time", async () => {
    const target = runner("authorize_day");
    vi.mocked(target.renew).mockResolvedValue(
      summary("daily_opening", "retry"),
    );
    const correlationFactory = vi
      .fn<() => string>()
      .mockReturnValueOnce(correlationId)
      .mockReturnValueOnce(testUuid(0x5715))
      .mockReturnValueOnce(testUuid(0x5716));
    const firstNow = new Date("2026-09-14T15:00:00.000Z");
    const secondNow = new Date("2026-09-14T15:01:00.000Z");
    const exhaustedNow = new Date("2026-09-14T15:02:00.000Z");
    const nowFactory = vi
      .fn<() => Date>()
      .mockReturnValueOnce(firstNow)
      .mockReturnValueOnce(secondNow)
      .mockReturnValueOnce(exhaustedNow);
    const fn = createRenewSendingDays(
      new Inngest({ id: "sending-renewal-identity-test", isDev: true }),
      target,
      { correlationId: correlationFactory, now: nowFactory },
    );
    const completed = new Map<string, unknown>();

    await expect(runRenewalAttempt(fn, 0, completed)).rejects.toMatchObject({
      message: "provider_campaign_control_retry:provider_unavailable",
      name: "RetryAfterError",
      retryAfter: "60",
    });
    expect(target.recordExhausted).not.toHaveBeenCalled();
    await expect(
      runRenewalAttempt(fn, providerCampaignControlRetries - 1, completed),
    ).rejects.toMatchObject({ name: "RetryAfterError", retryAfter: "60" });
    await expect(
      runRenewalAttempt(fn, providerCampaignControlRetries, completed),
    ).resolves.toEqual(summary("daily_opening", "failed"));

    expect(correlationFactory).toHaveBeenCalledOnce();
    expect(nowFactory).toHaveBeenCalledTimes(3);
    expect(vi.mocked(target.renew).mock.calls.map(([input]) => input)).toEqual([
      {
        attempt: 0,
        batchSize: sendingDayRenewalBatchSize,
        correlationId,
        now: firstNow,
        priorUnknownSettlement: null,
      },
      {
        attempt: providerCampaignControlRetries - 1,
        batchSize: sendingDayRenewalBatchSize,
        correlationId,
        now: secondNow,
        priorUnknownSettlement: null,
      },
      {
        attempt: providerCampaignControlRetries,
        batchSize: sendingDayRenewalBatchSize,
        correlationId,
        now: exhaustedNow,
        priorUnknownSettlement: null,
      },
    ]);
    expect(target.recordExhausted).toHaveBeenCalledWith({
      attempt: providerCampaignControlRetries,
      command: "daily_opening",
      correlationId,
      failureCode: "provider_unavailable",
      trigger: "renewal",
    });
  });

  it("checkpoints renewal ambiguity and reuses its continuation and correlation", async () => {
    const target = runner("authorize_day");
    vi.mocked(target.renew)
      .mockResolvedValueOnce({
        command: "daily_opening",
        continuation,
        controlsVisited: 1,
        failureCode: null,
        outcome: "settlement_unknown",
      })
      .mockResolvedValueOnce({
        command: "daily_opening",
        continuation,
        controlsVisited: 1,
        failureCode: null,
        outcome: "settlement_unknown",
      })
      .mockResolvedValueOnce(summary("daily_opening"));
    const correlationFactory = vi.fn<() => string>(() => correlationId);
    const nowFactory = vi.fn<() => Date>(() => now);
    const fn = createRenewSendingDays(
      new Inngest({ id: "sending-renewal-recovery-test", isDev: true }),
      target,
      { correlationId: correlationFactory, now: nowFactory },
    );
    const completed = new Map<string, unknown>();

    await expect(runRenewalAttempt(fn, 0, completed)).rejects.toMatchObject({
      message: "provider_campaign_control_retry:settlement_unknown",
      name: "RetryAfterError",
    });
    expect(completed.get("renew-current-sending-days")).toMatchObject({
      continuation,
      outcome: "settlement_unknown",
    });
    await expect(runRenewalAttempt(fn, 1, completed)).resolves.toEqual(
      summary("daily_opening"),
    );

    expect(correlationFactory).toHaveBeenCalledOnce();
    expect(
      vi.mocked(target.renew).mock.calls.map(([input]) => ({
        correlationId: input.correlationId,
        priorUnknownSettlement: input.priorUnknownSettlement,
      })),
    ).toEqual([
      { correlationId, priorUnknownSettlement: null },
      { correlationId, priorUnknownSettlement: continuation },
      { correlationId, priorUnknownSettlement: continuation },
    ]);
  });

  it("retries checked composition while its runner remains unavailable", async () => {
    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-unavailable-test", isDev: true }),
      unavailableProviderCampaignControlRunner,
    );
    const result = await run(fn, event);

    expect(result.result).toBeUndefined();
    expect(result.error).toMatchObject({
      message: "provider_campaign_control_load_retry",
      name: "RetryAfterError",
    });
  });

  it.each([
    { ...event.data, outboxEventId: null },
    { ...event.data, companyId: null },
    { ...event.data, roleId: null },
    { ...event.data, candidacyId: testUuid(0x5799) },
  ])("rejects malformed campaign scope before the runner: %j", async (data) => {
    const target = runner();
    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-invalid-event-test", isDev: true }),
      target,
    );
    const result = await run(fn, { ...event, data });

    expect(result.error).toBeDefined();
    expect(target.loadTransition).not.toHaveBeenCalled();
    expect(target.execute).not.toHaveBeenCalled();
  });
});
