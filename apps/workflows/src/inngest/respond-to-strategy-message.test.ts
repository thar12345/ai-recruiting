// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import type { StrategyAgent, StrategyAgentStore } from "@provena/application";
import {
  createStrategyAgentFake,
  createSyntheticStrategyAgentInput,
  testUuid,
  type StrategyAgentFakeScenario,
} from "@provena/testkit";

import {
  createRespondToStrategyMessage,
  parseStrategyAgentFailureCommand,
} from "./respond-to-strategy-message";

const ids = {
  aiRun: testUuid(910),
  assistantMessage: testUuid(911),
  claim: testUuid(912),
  company: testUuid(401),
  correlation: testUuid(801),
  job: testUuid(803),
  outbox: testUuid(804),
  role: testUuid(201),
} as const;

function database(): StrategyAgentStore {
  return {
    claimStrategyAgentTurn: vi.fn().mockResolvedValue({
      assistantMessageId: ids.assistantMessage,
      errorCode: null,
      jobId: ids.job,
      outcome: "replayed",
      proposalId: null,
      terminalStatus: "succeeded",
    }),
    completeStrategyAgentTurn: vi.fn(),
    deadLetterStrategyAgentTurn: vi
      .fn()
      .mockResolvedValue({ outcome: "finalized" }),
    failStrategyAgentTurn: vi.fn(),
    heartbeatStrategyAgentTurn: vi.fn(),
    loadStrategyAgentInput: vi.fn(),
    registerStrategyWorkflowRun: vi.fn().mockResolvedValue({
      jobStatus: "succeeded",
      outcome: "replayed",
      versionId: null,
    }),
  };
}

function agent(): StrategyAgent {
  return { respond: vi.fn() };
}

function event() {
  return {
    data: {
      candidacyId: null,
      causationId: testUuid(901),
      companyId: ids.company,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
      recordId: ids.job,
      roleId: ids.role,
      schemaVersion: 1,
    },
    name: "provena/strategy-agent.respond.requested.v1",
  };
}

describe("Strategy agent workflow", () => {
  it("registers delivery before one sensitive, replay-safe step", async () => {
    const store = database();
    const strategyAgent = agent();
    const fn = createRespondToStrategyMessage(
      new Inngest({ id: "strategy-agent-test", isDev: true }),
      store,
      strategyAgent,
      { claimToken: () => ids.claim },
    );
    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      assistantMessageId: ids.assistantMessage,
      assistantSequenceNumber: null,
      jobId: ids.job,
      outcome: "completed",
      proposalId: null,
      proposalStatus: null,
      sourceCount: 0,
    });
    expect(store.registerStrategyWorkflowRun).toHaveBeenCalledWith({
      correlationId: ids.correlation,
      jobId: ids.job,
      outboxEventId: ids.outbox,
      workflowRunId: expect.any(String),
    });
    expect(store.claimStrategyAgentTurn).toHaveBeenCalledWith({
      claimToken: ids.claim,
      correlationId: ids.correlation,
      jobId: ids.job,
      leaseSeconds: 120,
      outboxEventId: ids.outbox,
      workflowRunId: expect.any(String),
    });
    expect(result.ctx.step.run.mock.calls.map(([name]) => name)).toEqual([
      "register-strategy-agent-workflow-run",
      "respond-and-persist-strategy-message",
    ]);
    expect(strategyAgent.respond).not.toHaveBeenCalled();
  });

  it.each([
    ["grounded_explanation", false],
    ["out_of_scope_refusal", false],
    ["proposed_change", true],
    ["pushback_warning", true],
  ] as const)(
    "persists the %s fake outcome through the fenced runner",
    async (scenario: StrategyAgentFakeScenario, hasProposal) => {
      const input = await createSyntheticStrategyAgentInput();
      const store = database();
      vi.mocked(store.claimStrategyAgentTurn).mockResolvedValue({
        claim: {
          aiRunId: ids.aiRun,
          executionAttemptNumber: 1,
          jobId: ids.job,
        },
        outcome: "claimed",
      });
      vi.mocked(store.loadStrategyAgentInput).mockResolvedValue({
        input,
        outcome: "loaded",
      });
      vi.mocked(store.heartbeatStrategyAgentTurn).mockResolvedValue({
        outcome: "extended",
      });
      vi.mocked(store.completeStrategyAgentTurn).mockResolvedValue({
        assistantMessageId: ids.assistantMessage,
        assistantSequenceNumber: 2,
        outcome: "created",
        proposalId: hasProposal ? testUuid(913) : null,
        proposalStatus: hasProposal ? "pending" : null,
        sourceCount: scenario === "out_of_scope_refusal" ? 0 : 1,
      });
      const strategyAgent = createStrategyAgentFake({ scenario });
      const fn = createRespondToStrategyMessage(
        new Inngest({ id: `strategy-agent-${scenario}-test`, isDev: true }),
        store,
        strategyAgent,
        { claimToken: () => ids.claim },
      );

      const result = await new InngestTestEngine({ function: fn }).execute({
        events: [
          {
            ...event(),
            data: {
              ...event().data,
              companyId: input.company.id,
              roleId: input.role.id,
            },
          },
        ],
      });

      expect(result.error).toBeUndefined();
      expect(result.result).toMatchObject({
        assistantMessageId: ids.assistantMessage,
        jobId: ids.job,
        outcome: "completed",
        proposalStatus: hasProposal ? "pending" : null,
      });
      expect(strategyAgent.invocationCount()).toBe(1);
      expect(store.completeStrategyAgentTurn).toHaveBeenCalledWith(
        expect.objectContaining({
          aiRunId: ids.aiRun,
          claimToken: ids.claim,
          diffChecksum: hasProposal
            ? expect.stringMatching(/^[0-9a-f]{64}$/u)
            : null,
          jobId: ids.job,
          output: expect.objectContaining({ kind: scenario }),
          proposalChecksum: hasProposal
            ? expect.stringMatching(/^[0-9a-f]{64}$/u)
            : null,
        }),
      );
    },
  );

  it("persists an unrepresentable pushback warning without inventing a proposal", async () => {
    const input = await createSyntheticStrategyAgentInput();
    const sourceKey = input.roleBrain.items[0]!.sourceKey;
    const store = database();
    vi.mocked(store.claimStrategyAgentTurn).mockResolvedValue({
      claim: {
        aiRunId: ids.aiRun,
        executionAttemptNumber: 1,
        jobId: ids.job,
      },
      outcome: "claimed",
    });
    vi.mocked(store.loadStrategyAgentInput).mockResolvedValue({
      input,
      outcome: "loaded",
    });
    vi.mocked(store.heartbeatStrategyAgentTurn).mockResolvedValue({
      outcome: "extended",
    });
    vi.mocked(store.completeStrategyAgentTurn).mockResolvedValue({
      assistantMessageId: ids.assistantMessage,
      assistantSequenceNumber: 2,
      outcome: "created",
      proposalId: null,
      proposalStatus: null,
      sourceCount: 1,
    });
    const strategyAgent = createStrategyAgentFake({
      output: {
        kind: "pushback_warning",
        message: "That request conflicts with the supplied Brain context.",
        proposal: null,
        schemaVersion: 1,
        sources: [
          {
            claimKey: "brain_conflict",
            sourceKey,
            sourceKind: "role_brain_item",
          },
        ],
        warningCode: "brain_contradiction",
      },
    });
    const fn = createRespondToStrategyMessage(
      new Inngest({
        id: "strategy-agent-unrepresentable-warning-test",
        isDev: true,
      }),
      store,
      strategyAgent,
      { claimToken: () => ids.claim },
    );

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [
        {
          ...event(),
          data: {
            ...event().data,
            companyId: input.company.id,
            roleId: input.role.id,
          },
        },
      ],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "completed",
      proposalId: null,
      proposalStatus: null,
    });
    expect(store.completeStrategyAgentTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        diffChecksum: null,
        output: expect.objectContaining({
          kind: "pushback_warning",
          proposal: null,
        }),
        proposalChecksum: null,
      }),
    );
  });

  it("does not claim a displaced duplicate delivery", async () => {
    const store = database();
    vi.mocked(store.registerStrategyWorkflowRun).mockResolvedValue({
      jobStatus: "pending",
      outcome: "duplicate_delivery",
      versionId: null,
    });
    const strategyAgent = agent();
    const fn = createRespondToStrategyMessage(
      new Inngest({ id: "strategy-agent-duplicate-test", isDev: true }),
      store,
      strategyAgent,
    );

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      jobId: ids.job,
      outcome: "already_terminal",
    });
    expect(store.claimStrategyAgentTurn).not.toHaveBeenCalled();
    expect(strategyAgent.respond).not.toHaveBeenCalled();
  });

  it("converges a redelivery after a successful assistant result", async () => {
    const store = database();
    vi.mocked(store.registerStrategyWorkflowRun).mockResolvedValue({
      jobStatus: "succeeded",
      outcome: "already_terminal",
      versionId: null,
    });
    const strategyAgent = agent();
    const fn = createRespondToStrategyMessage(
      new Inngest({
        id: "strategy-agent-terminal-redelivery-test",
        isDev: true,
      }),
      store,
      strategyAgent,
    );

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      jobId: ids.job,
      outcome: "already_terminal",
    });
    expect(store.claimStrategyAgentTurn).not.toHaveBeenCalled();
    expect(strategyAgent.respond).not.toHaveBeenCalled();
  });

  it("throws the controlled retry signal for a busy aggregate", async () => {
    const store = database();
    vi.mocked(store.claimStrategyAgentTurn).mockResolvedValue({
      assistantMessageId: null,
      errorCode: null,
      jobId: ids.job,
      outcome: "busy",
      proposalId: null,
      terminalStatus: null,
    });
    const fn = createRespondToStrategyMessage(
      new Inngest({ id: "strategy-agent-retry-test", isDev: true }),
      store,
      agent(),
      { claimToken: () => ids.claim },
    );

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [event()],
    });

    expect(result.result).toBeUndefined();
    expect(result.error).toMatchObject({ message: "strategy_agent_retryable" });
  });

  it("fails a claimed input the loader refuses with its cause instead of retrying", async () => {
    const store = database();
    vi.mocked(store.registerStrategyWorkflowRun).mockResolvedValue({
      jobStatus: "processing",
      outcome: "registered",
      versionId: null,
    });
    vi.mocked(store.claimStrategyAgentTurn).mockResolvedValue({
      claim: { aiRunId: ids.aiRun, executionAttemptNumber: 1, jobId: ids.job },
      outcome: "claimed",
    });
    vi.mocked(store.loadStrategyAgentInput).mockResolvedValue({
      outcome: "input_invalid",
    });
    vi.mocked(store.failStrategyAgentTurn).mockResolvedValue({
      jobStatus: "failed",
      outcome: "failed",
    });
    const strategyAgent = agent();
    const fn = createRespondToStrategyMessage(
      new Inngest({ id: "strategy-agent-input-invalid-test", isDev: true }),
      store,
      strategyAgent,
      { claimToken: () => ids.claim },
    );

    const result = await new InngestTestEngine({ function: fn }).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ jobId: ids.job, outcome: "failed" });
    expect(store.failStrategyAgentTurn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        aiRunId: ids.aiRun,
        errorCode: "strategy_input_invalid",
        jobId: ids.job,
        retryable: false,
      }),
    );
    expect(strategyAgent.respond).not.toHaveBeenCalled();
  });

  it.each([
    ["registration", "strategy_agent_registration_failed"],
    ["execution", "strategy_agent_execution_failed"],
  ] as const)(
    "keeps private database detail out of durable %s errors",
    async (failurePoint, expectedCode) => {
      const store = database();
      const privateSentinel = "private-strategy-message-must-not-persist";
      if (failurePoint === "registration") {
        vi.mocked(store.registerStrategyWorkflowRun).mockRejectedValueOnce(
          new Error(privateSentinel),
        );
      } else {
        vi.mocked(store.claimStrategyAgentTurn).mockRejectedValueOnce(
          new Error(privateSentinel),
        );
      }
      const fn = createRespondToStrategyMessage(
        new Inngest({
          id: `strategy-agent-private-${failurePoint}-test`,
          isDev: true,
        }),
        store,
        agent(),
        { claimToken: () => ids.claim },
      );

      const result = await new InngestTestEngine({ function: fn }).execute({
        events: [event()],
      });

      expect(result.error).toMatchObject({ message: expectedCode });
      expect(JSON.stringify(result.error)).not.toContain(privateSentinel);
    },
  );

  it("keeps concurrency within staging's five-step plan and serializes each Role", () => {
    const fn = createRespondToStrategyMessage(
      new Inngest({ id: "strategy-agent-policy-test", isDev: true }),
      database(),
      agent(),
    );

    expect(fn.opts).toMatchObject({
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      retries: 5,
    });
  });

  it("fences a derived failure replay with the failed main run id", () => {
    expect(
      parseStrategyAgentFailureCommand({
        failedMainWorkflowRunId: "main_run_retained_by_inngest",
        payload: event().data,
      }),
    ).toEqual({
      correlationId: ids.correlation,
      jobId: ids.job,
      outboxEventId: ids.outbox,
      workflowRunId: "main_run_retained_by_inngest",
    });
    expect(
      parseStrategyAgentFailureCommand({
        failedMainWorkflowRunId: "new_derived_handler_run",
        payload: { ...event().data, roleId: null },
      }),
    ).toBeNull();
  });
});
