// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import type {
  StrategyExpansionAgent,
  StrategyExpansionWorkerStore,
} from "@provena/application";
import { testUuid } from "@provena/testkit";

import {
  createGenerateStrategyExpansion,
  parseStrategyExpansionFailureCommand,
} from "./generate-strategy-expansion";

const event = Object.freeze({
  data: Object.freeze({
    candidacyId: null,
    causationId: null,
    companyId: testUuid(1),
    correlationId: testUuid(2),
    outboxEventId: testUuid(3),
    recordId: testUuid(4),
    roleId: testUuid(5),
    schemaVersion: 1 as const,
  }),
  name: "provena/strategy-expansion.generate.requested.v1" as const,
});

function fixture() {
  const claim = vi
    .fn<StrategyExpansionWorkerStore["claimStrategyExpansion"]>()
    .mockResolvedValue({ outcome: "already_terminal" });
  const settle =
    vi.fn<StrategyExpansionWorkerStore["settleStrategyExpansion"]>();
  const deadLetter = vi
    .fn<StrategyExpansionWorkerStore["deadLetterStrategyExpansion"]>()
    .mockResolvedValue({ outcome: "finalized" });
  const generate = vi.fn<StrategyExpansionAgent["generate"]>();
  const fn = createGenerateStrategyExpansion(
    new Inngest({ id: "strategy-expansion-test", isDev: true }),
    {
      claimStrategyExpansion: claim,
      deadLetterStrategyExpansion: deadLetter,
      settleStrategyExpansion: settle,
    },
    { generate },
    { claimToken: () => testUuid(6) },
  );
  return { claim, deadLetter, fn, generate, settle };
}

describe("Strategy expansion worker", () => {
  it("runs one sensitive step and returns identifiers plus controlled state only", async () => {
    const f = fixture();
    const result = await new InngestTestEngine({ function: f.fn }).execute({
      events: [event],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      outcome: "already_terminal",
      proposalId: event.data.recordId,
    });
    expect(f.claim).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        correlationId: event.data.correlationId,
        outboxEventId: event.data.outboxEventId,
        proposalId: event.data.recordId,
      }),
    );
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.fn.opts).toMatchObject({
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      retries: 5,
    });
    expect(typeof f.fn.opts.onFailure).toBe("function");
  });

  it("retries an active claim instead of treating it as terminal", async () => {
    const f = fixture();
    f.claim.mockResolvedValue({ outcome: "claim_busy" });
    const result = await new InngestTestEngine({ function: f.fn }).execute({
      events: [event],
    });
    expect(result.error).toMatchObject({
      message: "strategy_expansion_generation_unavailable",
    });
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
  });

  it("settles a claimed input the loader refuses instead of retrying the claim", async () => {
    const f = fixture();
    f.claim.mockResolvedValue({
      claimToken: testUuid(6),
      generation: 1,
      outcome: "input_invalid",
    });
    f.settle.mockResolvedValue({ outcome: "failed" });
    const result = await new InngestTestEngine({ function: f.fn }).execute({
      events: [event],
    });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      outcome: "failed",
      proposalId: event.data.recordId,
    });
    expect(f.settle).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        errorCode: "input_invalid",
        generation: 1,
        output: null,
      }),
    );
    expect(f.generate).not.toHaveBeenCalled();
  });

  it("redacts private store failures behind a fixed error", async () => {
    const f = fixture();
    f.claim.mockRejectedValue(new Error("private Strategy and Brain sentinel"));
    const result = await new InngestTestEngine({ function: f.fn }).execute({
      events: [event],
    });
    expect(JSON.stringify(result.error)).toContain(
      "strategy_expansion_generation_unavailable",
    );
    expect(JSON.stringify(result.error)).not.toContain("private Strategy");
  });

  it("fences failure handling with the failed main run id", () => {
    expect(
      parseStrategyExpansionFailureCommand({
        failedMainWorkflowRunId: "main-expansion-run",
        payload: event.data,
      }),
    ).toEqual({
      correlationId: event.data.correlationId,
      outboxEventId: event.data.outboxEventId,
      proposalId: event.data.recordId,
      workflowRunId: "main-expansion-run",
    });
    expect(
      parseStrategyExpansionFailureCommand({
        failedMainWorkflowRunId: "derived-run",
        payload: { ...event.data, roleId: null },
      }),
    ).toBeNull();
  });
});
