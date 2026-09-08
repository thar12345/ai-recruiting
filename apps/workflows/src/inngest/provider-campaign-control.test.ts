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

import { testUuid } from "@provena/testkit";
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

const companyId = testUuid(0x5701);
const roleId = testUuid(0x5702);
const transitionId = testUuid(0x5703);
const outboxEventId = testUuid(0x5704);
const correlationId = testUuid(0x5705);
const now = new Date("2026-09-14T15:00:00.000Z");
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
  outcome: ProviderCampaignControlSummary["outcome"] = "complete",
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
    recordExhausted: vi
      .fn()
      .mockImplementation(async (input) => summary(input.command, "failed")),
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
      },
      {
        attempt: providerCampaignControlRetries - 1,
        batchSize: sendingDayRenewalBatchSize,
        correlationId,
        now: secondNow,
      },
      {
        attempt: providerCampaignControlRetries,
        batchSize: sendingDayRenewalBatchSize,
        correlationId,
        now: exhaustedNow,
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

  it("keeps checked composition unavailable without SND-06", async () => {
    const fn = createProviderCampaignControl(
      new Inngest({ id: "sending-unavailable-test", isDev: true }),
      unavailableProviderCampaignControlRunner,
    );
    const result = await run(fn, event);

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      command: null,
      controlsVisited: 0,
      failureCode: null,
      outcome: "unavailable",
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
