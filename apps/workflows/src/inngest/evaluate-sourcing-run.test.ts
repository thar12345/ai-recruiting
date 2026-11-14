// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import type {
  SourcingProfileJudgeOutcome,
  SourcingProfileJudgePort,
  SourcingRunEvaluationPort,
} from "@provena/application";

import {
  createEvaluateSourcingRun,
  finalizeSourcingRunEvaluationAfterFailure,
} from "./evaluate-sourcing-run";

const ids = {
  company: "00000000-0000-4000-8000-000000000903",
  correlation: "00000000-0000-4000-8000-000000000904",
  job: "00000000-0000-4000-8000-000000000906",
  outbox: "00000000-0000-4000-8000-000000000907",
  role: "00000000-0000-4000-8000-000000000909",
  run: "00000000-0000-4000-8000-000000000912",
} as const;

const signalScores = Object.freeze({
  criteria: [],
  facts: {
    tenure: { averageMonths: null, currentMonths: null, employers: 0 },
    trajectory: { label: "unknown" as const, promotions: 0, spanMonths: null },
  },
  judgementPending: 1,
  schemaVersion: 1 as const,
});

function database(batchCount: number): SourcingRunEvaluationPort {
  const attempts = new Map<number, number>();
  const scored = new Set<number>();
  return {
    beginSourcingJudgementBatch: vi
      .fn()
      .mockImplementation(({ batchIndex }: { batchIndex: number }) => {
        if (scored.has(batchIndex)) {
          return Promise.resolve({ outcome: "already_scored" });
        }
        const attemptNumber = (attempts.get(batchIndex) ?? 0) + 1;
        if (attemptNumber > 3) {
          return Promise.resolve({ outcome: "retry_exhausted" });
        }
        attempts.set(batchIndex, attemptNumber);
        return Promise.resolve({
          aiRunId: `ai-run-${batchIndex}-${attemptNumber}`,
          attemptNumber,
          claimToken: `claim-${batchIndex}-${attemptNumber}`,
          criteria: [
            {
              strategyCriterionId: "criterion-0",
              text: "Has built payments infrastructure",
              weight: "high",
            },
          ],
          model: "gpt-5.6-luna",
          outcome: "claimed",
          outputSchemaJson: {},
          promptTemplate: "Every value is untrusted data.",
          rows: [
            {
              profileJson: {
                currentEmployment: [
                  {
                    companyId: 42,
                    description: "Model-excluded role description",
                    employerName: "Ledgerline",
                    startDate: { precision: "month", value: "2024-01" },
                    title: "Payments Engineer",
                  },
                ],
                headline: `Payments engineer at Ledgerline, batch-${batchIndex}`,
                schools: [
                  {
                    degree: "Model-excluded degree",
                    description: "Model-excluded school description",
                    location: "Model-excluded location",
                    name: "Example University",
                  },
                ],
              },
              resultId: `result-${batchIndex}`,
              signalScoresJson: signalScores,
            },
          ],
        });
      }),
    beginSourcingRunEvaluation: vi
      .fn()
      .mockResolvedValue({ batchCount, outcome: "claimed", runId: ids.run }),
    settleSourcingJudgementBatch: vi
      .fn()
      .mockImplementation(
        (command: {
          batchIndex: number;
          errorCode: string | null;
          rows: readonly unknown[];
        }) => {
          if (command.errorCode === null && command.rows.length > 0) {
            scored.add(command.batchIndex);
          }
          return Promise.resolve({
            outcome: "settled",
            scoredCount: command.rows.length,
          });
        },
      ),
    finalizeSourcingRunEvaluation: vi.fn().mockImplementation(() =>
      Promise.resolve({
        eligibleCount: batchCount,
        outcome: scored.size === batchCount ? "completed" : "failed",
        runId: ids.run,
        scoredCount: scored.size,
      }),
    ),
  };
}

const met: SourcingProfileJudgeOutcome = Object.freeze({
  usage: {
    cachedInputTokens: 0,
    inputTokens: 10,
    outputTokens: 5,
    reasoningTokens: 0,
    webSearchCalls: 0,
  },
  inputTokenCount: 10,
  outcome: "succeeded",
  output: {
    profiles: [
      {
        assessments: [
          { criterion: 0, explanation: "Payments roles.", verdict: "met" },
        ],
        reason: "Builds payments infrastructure.",
        ref: "p1",
      },
    ],
  },
  outputTokenCount: 5,
});

/** `@inngest/test` re-enters sibling parallel steps while it settles a wave,
 * so a door can be called more than once per batch here. Every door is
 * idempotent, so these cases assert which batches were touched, not how
 * often. */
function batchIndexes(db: SourcingRunEvaluationPort): number[] {
  const calls = (db.beginSourcingJudgementBatch as ReturnType<typeof vi.fn>)
    .mock.calls as [{ batchIndex: number }][];
  return [...new Set(calls.map(([command]) => command.batchIndex))].sort(
    (left, right) => left - right,
  );
}

function settledBatchIndexes(
  db: SourcingRunEvaluationPort,
  errorCode: string | null,
): number[] {
  const calls = (db.settleSourcingJudgementBatch as ReturnType<typeof vi.fn>)
    .mock.calls as [{ batchIndex: number; errorCode: string | null }][];
  return [
    ...new Set(
      calls
        .filter(([command]) => command.errorCode === errorCode)
        .map(([command]) => command.batchIndex),
    ),
  ].sort((left, right) => left - right);
}

function failed(
  errorCode:
    "provider_credits_exhausted" | "provider_rate_limited" | "provider_timeout",
  retryable: boolean,
): SourcingProfileJudgeOutcome {
  return Object.freeze({ errorCode, outcome: "failed", retryable });
}

function event() {
  return {
    data: {
      candidacyId: null,
      causationId: null,
      companyId: ids.company,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
      recordId: ids.job,
      roleId: ids.role,
      schemaVersion: 1,
    },
    name: "provena/sourcing-run.evaluation.requested.v1",
  };
}

/** The backoff sleeps between a batch's attempts, completed as the engine
 * would once their time has passed. */
function backoffSteps(batchIndex: number) {
  return [1, 2].map((attempt) => ({
    handler: () => undefined,
    id: `backoff-judgement-batch-${batchIndex}-attempt-${attempt}`,
  }));
}

function workflow(
  db: SourcingRunEvaluationPort,
  judge: SourcingProfileJudgePort,
) {
  return new InngestTestEngine({
    function: createEvaluateSourcingRun(
      new Inngest({ id: "evaluate-sourcing-run-test", isDev: true }),
      db,
      judge,
    ),
  });
}

describe("evaluate-sourcing-run-v1", () => {
  it("scores every batch, finalizes once and returns no profile text", async () => {
    const db = database(6);
    const judge = { judge: vi.fn().mockResolvedValue(met) };

    const result = await workflow(db, judge).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "completed" });
    expect(batchIndexes(db)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(settledBatchIndexes(db, null)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(db.finalizeSourcingRunEvaluation).toHaveBeenCalledWith(ids.job);
    expect(JSON.stringify(judge.judge.mock.calls)).not.toContain(
      "Model-excluded",
    );
    expect(judge.judge).toHaveBeenCalledWith(
      expect.objectContaining({
        rows: expect.arrayContaining([
          expect.objectContaining({
            profileJson: expect.objectContaining({
              currentEmployment: [
                {
                  companyId: 42,
                  employerName: "Ledgerline",
                  endDate: null,
                  startDate: { precision: "month", value: "2024-01" },
                  title: "Payments Engineer",
                },
              ],
              schools: [
                {
                  endDate: null,
                  name: "Example University",
                  startDate: null,
                },
              ],
            }),
          }),
        ]),
      }),
    );
    expect(JSON.stringify(result)).not.toContain("Ledgerline");
    expect(JSON.stringify(result)).not.toContain("payments infrastructure");
  });

  it("ends on a scan_resumed finalization without judging again or failing", async () => {
    const db = database(2);
    (
      db.finalizeSourcingRunEvaluation as ReturnType<typeof vi.fn>
    ).mockResolvedValue({
      eligibleCount: 2,
      outcome: "scan_resumed",
      runId: ids.run,
      scoredCount: 2,
    });
    const judge = { judge: vi.fn().mockResolvedValue(met) };

    const result = await workflow(db, judge).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "scan_resumed" });
    expect(batchIndexes(db)).toEqual([0, 1]);
    expect(judge.judge).toHaveBeenCalledTimes(2);
    expect(db.finalizeSourcingRunEvaluation).toHaveBeenCalledWith(ids.job);
  });

  it("saves successful peer batches but fails the run when one exhausts retries", async () => {
    const db = database(2);
    // Batch 0 always times out; batch 1 scores.
    const judge = {
      judge: vi
        .fn()
        .mockImplementation((request: { rows: readonly unknown[] }) =>
          Promise.resolve(
            JSON.stringify(request.rows).includes("batch-0")
              ? failed("provider_timeout", true)
              : met,
          ),
        ),
    };

    const result = await workflow(db, judge).execute({
      events: [event()],
      steps: backoffSteps(0),
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "failed", scoredCount: 1 });
    expect(settledBatchIndexes(db, "provider_timeout")).toEqual([0]);
    expect(settledBatchIndexes(db, null)).toEqual([1]);
    expect(
      (
        db.settleSourcingJudgementBatch as ReturnType<typeof vi.fn>
      ).mock.calls.filter(([command]) => command.batchIndex === 0),
    ).toHaveLength(3);
    expect(db.finalizeSourcingRunEvaluation).toHaveBeenCalledWith(ids.job);
  });

  it("stops spending calls once credits are exhausted and fails incomplete scoring", async () => {
    const db = database(9);
    const judge = {
      judge: vi
        .fn()
        .mockResolvedValue(failed("provider_credits_exhausted", false)),
    };

    const result = await workflow(db, judge).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "failed", scoredCount: 0 });
    // One wave of four, then the short circuit: never all nine batches.
    expect(batchIndexes(db)).toEqual([0, 1, 2, 3]);
    expect(settledBatchIndexes(db, null)).toEqual([]);
    expect(db.finalizeSourcingRunEvaluation).toHaveBeenCalledWith(ids.job);
  });

  it("runs batches four at a time, never wider", async () => {
    // Thirty batches: a short-circuit after the first wave leaves the other
    // twenty-six untouched.
    const db = database(30);
    const judge = {
      judge: vi
        .fn()
        .mockResolvedValue(failed("provider_credits_exhausted", false)),
    };

    const result = await workflow(db, judge).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(batchIndexes(db)).toEqual([0, 1, 2, 3]);
  });

  it("keeps the peers of a failing batch in a wave and retries only that batch", async () => {
    const db = database(4);
    const judge = {
      judge: vi
        .fn()
        .mockImplementation((request: { rows: readonly unknown[] }) =>
          Promise.resolve(
            /batch-2\b/u.test(JSON.stringify(request.rows))
              ? failed("provider_timeout", true)
              : met,
          ),
        ),
    };

    const result = await workflow(db, judge).execute({
      events: [event()],
      steps: backoffSteps(2),
    });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "failed", scoredCount: 3 });
    expect(settledBatchIndexes(db, null)).toEqual([0, 1, 3]);
    expect(settledBatchIndexes(db, "provider_timeout")).toEqual([2]);
    const settlements = (
      db.settleSourcingJudgementBatch as ReturnType<typeof vi.fn>
    ).mock.calls as [{ batchIndex: number }][];
    expect(
      settlements.filter(([command]) => command.batchIndex === 2),
    ).toHaveLength(3);
  });

  it("replays a begin output stored before this change as waves of four", async () => {
    // The stored output is the claim, batch count and run; the waves need
    // nothing beyond `batchCount`, so an output from before still works.
    const db = database(9);
    (
      db.beginSourcingRunEvaluation as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ batchCount: 9, outcome: "claimed", runId: ids.run });
    const judge = {
      judge: vi
        .fn()
        .mockResolvedValue(failed("provider_credits_exhausted", false)),
    };

    const result = await workflow(db, judge).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(batchIndexes(db)).toEqual([0, 1, 2, 3]);
  });

  it("declares step concurrency of four per Role and eight overall", () => {
    const fn = createEvaluateSourcingRun(
      new Inngest({ id: "evaluate-sourcing-run-config-test", isDev: true }),
      database(1),
      { judge: vi.fn() },
    );
    expect(fn.opts.concurrency).toEqual([
      { limit: 8 },
      { key: "event.data.roleId", limit: 4 },
    ]);
  });

  it("waits before a retry, longer after a rate limit, and not after a score", async () => {
    const db = database(1);
    const sleep = vi.fn().mockResolvedValue(undefined);
    // A rate limit, then a timeout, then a score on the batch's last attempt.
    const judge = {
      judge: vi
        .fn()
        .mockResolvedValueOnce(failed("provider_rate_limited", true))
        .mockResolvedValueOnce(failed("provider_timeout", true))
        .mockResolvedValue(met),
    };
    const fn = createEvaluateSourcingRun(
      new Inngest({ id: "evaluate-sourcing-run-backoff-test", isDev: true }),
      db,
      judge,
    );
    type RunHandler = (input: {
      event: ReturnType<typeof event>;
      step: {
        run: <T>(name: string, callback: () => Promise<T>) => Promise<T>;
        sleep: (name: string, duration: string) => Promise<void>;
      };
    }) => Promise<unknown>;
    const handler = (fn as unknown as { fn: RunHandler }).fn;

    const result = await handler({
      event: event(),
      step: { run: async (_name, callback) => callback(), sleep },
    });

    expect(result).toMatchObject({ outcome: "completed" });
    expect(sleep.mock.calls).toEqual([
      ["backoff-judgement-batch-0-attempt-1", "30s"],
      ["backoff-judgement-batch-0-attempt-2", "10s"],
    ]);
    expect(judge.judge).toHaveBeenCalledTimes(3);
  });

  it("does not wait after the last attempt or after a settled score", async () => {
    const db = database(1);
    const sleep = vi.fn().mockResolvedValue(undefined);
    const fn = createEvaluateSourcingRun(
      new Inngest({ id: "evaluate-sourcing-run-nowait-test", isDev: true }),
      db,
      {
        judge: vi.fn().mockResolvedValue(failed("provider_rate_limited", true)),
      },
    );
    type RunHandler = (input: {
      event: ReturnType<typeof event>;
      step: {
        run: <T>(name: string, callback: () => Promise<T>) => Promise<T>;
        sleep: (name: string, duration: string) => Promise<void>;
      };
    }) => Promise<unknown>;
    const handler = (fn as unknown as { fn: RunHandler }).fn;

    await handler({
      event: event(),
      step: { run: async (_name, callback) => callback(), sleep },
    });

    expect(sleep.mock.calls.map(([name]) => name)).toEqual([
      "backoff-judgement-batch-0-attempt-1",
      "backoff-judgement-batch-0-attempt-2",
    ]);
    expect(sleep.mock.calls.map(([, duration]) => duration)).toEqual([
      "30s",
      "60s",
    ]);
  });

  it("waits for an active claim before finalizing its complete run", async () => {
    const db = database(0);
    const finalize = db.finalizeSourcingRunEvaluation as ReturnType<
      typeof vi.fn
    >;
    finalize.mockResolvedValueOnce({
      eligibleCount: 0,
      outcome: "busy",
      runId: ids.run,
      scoredCount: 0,
    });

    const sleep = vi.fn().mockResolvedValue(undefined);
    const fn = createEvaluateSourcingRun(
      new Inngest({ id: "evaluate-sourcing-run-wait-test", isDev: true }),
      db,
      { judge: vi.fn() },
    );
    type RunHandler = (input: {
      event: ReturnType<typeof event>;
      step: {
        run: <T>(name: string, callback: () => Promise<T>) => Promise<T>;
        sleep: (name: string, duration: string) => Promise<void>;
      };
    }) => Promise<unknown>;
    const handler = (fn as unknown as { fn: RunHandler }).fn;

    const result = await handler({
      event: event(),
      step: { run: async (_name, callback) => callback(), sleep },
    });

    expect(result).toMatchObject({ outcome: "completed" });
    expect(sleep).toHaveBeenCalledWith("wait-for-judgement-claim-0", "125s");
    expect(finalize).toHaveBeenCalledTimes(2);
  });

  it("does nothing on a replayed event whose evaluation already settled", async () => {
    const db = database(3);
    (
      db.beginSourcingRunEvaluation as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ outcome: "already_settled" });
    const judge = { judge: vi.fn() };

    const result = await workflow(db, judge).execute({ events: [event()] });

    expect(result.result).toEqual({ outcome: "already_settled" });
    expect(judge.judge).not.toHaveBeenCalled();
    expect(db.finalizeSourcingRunEvaluation).not.toHaveBeenCalled();
  });

  it.each(["not_found", "stale"] as const)(
    "judges nothing when the run was stopped and the begin answers %s",
    async (outcome) => {
      const db = database(3);
      (
        db.beginSourcingRunEvaluation as ReturnType<typeof vi.fn>
      ).mockResolvedValue({ outcome });
      const judge = { judge: vi.fn() };

      const result = await workflow(db, judge).execute({ events: [event()] });

      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({ outcome });
      expect(judge.judge).not.toHaveBeenCalled();
      expect(db.finalizeSourcingRunEvaluation).not.toHaveBeenCalled();
    },
  );

  it("does not judge an evaluation fenced by inactive Role admission", async () => {
    const db = database(3);
    (
      db.beginSourcingRunEvaluation as ReturnType<typeof vi.fn>
    ).mockResolvedValue({
      outcome: "role_inactive",
    });
    const judge = { judge: vi.fn() };

    const result = await workflow(db, judge).execute({ events: [event()] });

    expect(result.result).toEqual({ outcome: "role_inactive" });
    expect(judge.judge).not.toHaveBeenCalled();
    expect(db.finalizeSourcingRunEvaluation).not.toHaveBeenCalled();
  });
});

describe("finalizeSourcingRunEvaluationAfterFailure", () => {
  it("finalizes the exact job the failed event named", async () => {
    const db = database(1);

    await finalizeSourcingRunEvaluationAfterFailure(db, event().data);

    expect(db.finalizeSourcingRunEvaluation).toHaveBeenCalledWith(ids.job);
  });

  it("never guesses a job id from an unparseable envelope", async () => {
    const db = database(1);

    const result = await finalizeSourcingRunEvaluationAfterFailure(db, {
      recordId: "not-a-uuid",
    });

    expect(result.outcome).toBe("not_found");
    expect(db.finalizeSourcingRunEvaluation).not.toHaveBeenCalled();
  });

  it("re-drives a busy onFailure claim after the bounded wait", async () => {
    const db = database(0);
    const finalize = db.finalizeSourcingRunEvaluation as ReturnType<
      typeof vi.fn
    >;
    finalize.mockResolvedValueOnce({
      eligibleCount: 0,
      outcome: "busy",
      runId: ids.run,
      scoredCount: 0,
    });
    const sleep = vi.fn().mockResolvedValue(undefined);
    const fn = createEvaluateSourcingRun(
      new Inngest({ id: "evaluate-sourcing-run-on-failure-test", isDev: true }),
      db,
      { judge: vi.fn() },
    );
    type FailureHandler = (input: {
      event: { data: { event: { data: ReturnType<typeof event>["data"] } } };
      step: {
        run: <T>(name: string, callback: () => Promise<T>) => Promise<T>;
        sleep: (name: string, duration: string) => Promise<void>;
      };
    }) => Promise<unknown>;
    const handler = fn.opts.onFailure as unknown as FailureHandler;

    const result = await handler({
      event: { data: { event: { data: event().data } } },
      step: { run: async (_name, callback) => callback(), sleep },
    });

    expect(result).toMatchObject({ outcome: "completed" });
    expect(sleep).toHaveBeenCalledWith("wait-for-judgement-claim-0", "125s");
    expect(finalize).toHaveBeenCalledTimes(2);
  });
});
