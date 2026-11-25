// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const logged = vi.hoisted(
  () => [] as { fields: Record<string, unknown>; message: string }[],
);
vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn((fields: Record<string, unknown>, message: string) => {
      logged.push({ fields, message });
    }),
    warn: vi.fn(),
  },
}));

import type { AutonomousJudgeReplayWorkerPort } from "@provena/application";
import {
  assertNoPersonalData,
  FakeAutonomousSourcingProfileJudge,
} from "@provena/testkit";

import { createReplayAutonomousSourcingJudgement } from "./replay-autonomous-sourcing-judgement";

const ids = {
  aiRun: "00000000-0000-4000-8000-000000c01001",
  batch: "00000000-0000-4000-8000-000000c01002",
  batchToken: "00000000-0000-4000-8000-000000c01003",
  claim: "00000000-0000-4000-8000-000000c01004",
  correlation: "00000000-0000-4000-8000-000000c01005",
  outbox: "00000000-0000-4000-8000-000000c01006",
  prompt: "00000000-0000-4000-8000-000000c01007",
  replay: "00000000-0000-4000-8000-000000c01008",
  result: "00000000-0000-4000-8000-000000c01009",
  snapshot: "00000000-0000-4000-8000-000000c0100a",
} as const;

type Doors = AutonomousJudgeReplayWorkerPort;

function database(overrides: Partial<Doors> = {}): Doors {
  return {
    beginAutonomousJudgeReplayBatch: vi
      .fn<Doors["beginAutonomousJudgeReplayBatch"]>()
      .mockResolvedValue({
        aiRunId: ids.aiRun,
        attemptNumber: 1,
        batchClaimToken: ids.batchToken,
        examples: [],
        jsonSchema: { type: "object" },
        learnings: [],
        learningsVersionId: null,
        model: "gpt-6-sol",
        outcome: "admitted",
        projectionVersion: 1,
        promptTemplate: "template",
        promptVersionId: ids.prompt,
        reasoningEffort: "medium",
        roleBrain: {
          antiPatterns: [],
          locationRule: [],
          mustHaveKeys: ["must_have:1"],
          mustHaves: [{ stableKey: "must_have:1", text: "Runs payments" }],
          niceToHaves: [],
          seniority: [],
          targetBackgrounds: [],
        },
        rows: [
          {
            profileJson: {
              currentTitle: "Staff Engineer",
              fullName: "Zed Quillfeather",
              profileText: "Led a team of engineers running card payments.",
              schemaVersion: 5,
            },
            profileSnapshotId: ids.snapshot,
            resultId: ids.result,
          },
        ],
      }),
    claimAutonomousJudgeReplay: vi
      .fn<Doors["claimAutonomousJudgeReplay"]>()
      .mockResolvedValue({
        claimToken: ids.claim,
        leaseExpiresAt: "2026-11-25T12:11:00.000Z",
        outcome: "claimed",
        pending: [{ attemptCount: 0, batchId: ids.batch, batchIndex: 0 }],
      }),
    deadLetterAutonomousJudgeReplay: vi
      .fn<Doors["deadLetterAutonomousJudgeReplay"]>()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    finalizeAutonomousJudgeReplay: vi
      .fn<Doors["finalizeAutonomousJudgeReplay"]>()
      .mockResolvedValue({
        invalidCount: 0,
        judgedCount: 1,
        notReachedCount: 0,
        outcome: "finalized",
        skippedCount: 0,
      }),
    releaseAutonomousJudgeReplay: vi
      .fn<Doors["releaseAutonomousJudgeReplay"]>()
      .mockResolvedValue({ outcome: "released" }),
    settleAutonomousJudgeReplayBatch: vi
      .fn<Doors["settleAutonomousJudgeReplayBatch"]>()
      .mockResolvedValue({
        batchStatus: "persisted",
        invalidCount: 0,
        judgedCount: 1,
        notReachedCount: 0,
        outcome: "settled",
      }),
    ...overrides,
  };
}

function event() {
  return {
    data: {
      candidacyId: null,
      causationId: null,
      companyId: null,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
      recordId: ids.replay,
      roleId: null,
      schemaVersion: 1,
    },
    name: "provena/autonomous-sourcing-judge-replay.requested.v1",
  };
}

const client = () =>
  new Inngest({ id: "replay-autonomous-sourcing-judgement-test", isDev: true });

type Sleep = Readonly<{ id: string; until: Date }>;

// The engine runs the function again for each step, so a sleep reached on an earlier run is asked
// for again: what matters is each distinct sleep, in the order it was first asked for.
function distinctSleeps(sleeps: readonly Sleep[]): Sleep[] {
  const seen = new Map<string, Sleep>();
  for (const sleep of sleeps) {
    const known = seen.get(sleep.id);
    if (known !== undefined) {
      expect(sleep.until).toEqual(known.until);
    } else {
      seen.set(sleep.id, sleep);
    }
  }
  return [...seen.values()];
}

function workflow(
  db: Doors,
  judge: FakeAutonomousSourcingProfileJudge,
  sleeps?: Sleep[],
) {
  return new InngestTestEngine({
    function: createReplayAutonomousSourcingJudgement(client(), db, judge),
    // Without a recorder the engine would wait out a real sleep. With one, each sleep the function
    // asks for is recorded with its id and its target time, and completes at once.
    transformCtx: (ctx) => {
      if (sleeps === undefined) return ctx;
      return {
        ...ctx,
        step: {
          ...ctx.step,
          sleepUntil: vi.fn(async (id: string, until: Date) => {
            sleeps.push({ id, until: new Date(until) });
          }),
        },
      } as typeof ctx;
    },
  });
}

let db: Doors;

beforeEach(() => {
  db = database();
  logged.length = 0;
});

describe("replay autonomous sourcing judgement workflow", () => {
  it("declares one replay at a time, three crash retries and the replay event", () => {
    const fn = createReplayAutonomousSourcingJudgement(
      client(),
      db,
      new FakeAutonomousSourcingProfileJudge(),
    );
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          retries: number;
          triggers: { event: string }[];
        };
      }
    ).opts;

    expect(options.id).toBe("replay-autonomous-sourcing-judgement-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([{ limit: 1 }]);
    expect(options.triggers.map((trigger) => trigger.event)).toEqual([
      "provena/autonomous-sourcing-judge-replay.requested.v1",
    ]);
  });

  it("judges the batch in one round and finalizes with no stop reason", async () => {
    const judge = new FakeAutonomousSourcingProfileJudge();

    const result = await workflow(db, judge).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      invalid: 0,
      judged: 1,
      notReached: 0,
      outcome: "finalized",
      replayId: ids.replay,
      skipped: 0,
      stopReason: null,
    });
    expect(judge.requests).toHaveLength(1);
    expect(db.claimAutonomousJudgeReplay).toHaveBeenCalledTimes(2);
    expect(db.claimAutonomousJudgeReplay).toHaveBeenCalledWith(ids.replay);
    expect(db.beginAutonomousJudgeReplayBatch).toHaveBeenCalledWith({
      batchId: ids.batch,
      claimToken: ids.claim,
      replayId: ids.replay,
    });
    expect(db.settleAutonomousJudgeReplayBatch).toHaveBeenCalledTimes(1);
    expect(db.releaseAutonomousJudgeReplay).toHaveBeenCalledWith({
      claimToken: ids.claim,
      replayId: ids.replay,
    });
    expect(db.finalizeAutonomousJudgeReplay).toHaveBeenCalledWith({
      claimToken: ids.claim,
      replayId: ids.replay,
      stopReason: null,
    });
    // One memoized step for the round and one for the end, so a re-run replays the round
    // and never judges its batch again.
    expect(Object.keys(result.state)).toHaveLength(2);
  });

  it("stops at the cap without a model call and finalizes with that stop reason", async () => {
    vi.mocked(db.beginAutonomousJudgeReplayBatch).mockResolvedValue({
      outcome: "cost_cap_reached",
    });
    const judge = new FakeAutonomousSourcingProfileJudge();

    const result = await workflow(db, judge).execute({ events: [event()] });

    expect(judge.requests).toHaveLength(0);
    expect(db.settleAutonomousJudgeReplayBatch).not.toHaveBeenCalled();
    expect(db.finalizeAutonomousJudgeReplay).toHaveBeenCalledWith({
      claimToken: ids.claim,
      replayId: ids.replay,
      stopReason: "cost_cap_reached",
    });
    expect(result.result).toMatchObject({ stopReason: "cost_cap_reached" });
  });

  it("stops when the prompt was retired in the meantime", async () => {
    vi.mocked(db.beginAutonomousJudgeReplayBatch).mockResolvedValue({
      outcome: "prompt_unavailable",
    });

    const result = await workflow(
      db,
      new FakeAutonomousSourcingProfileJudge(),
    ).execute({ events: [event()] });

    expect(result.result).toMatchObject({ stopReason: "prompt_unavailable" });
  });

  it("ends with the judge-unavailable stop reason when the judge is not configured", async () => {
    const judge = new FakeAutonomousSourcingProfileJudge("unavailable");

    const result = await workflow(db, judge).execute({ events: [event()] });

    expect(judge.requests).toHaveLength(1);
    expect(
      vi.mocked(db.settleAutonomousJudgeReplayBatch).mock.calls[0]![0],
    ).toMatchObject({
      errorCode: "configuration_unavailable",
      outcome: "judge_unavailable",
      rows: null,
    });
    expect(result.result).toMatchObject({ stopReason: "judge_unavailable" });
  });

  it("sleeps until the retry time after a rate limit and judges again in the next round", async () => {
    const judge = new FakeAutonomousSourcingProfileJudge("rate_limited");
    const rateLimited = judge.judge;
    judge.judge = async (request) => {
      const outcome = await rateLimited(request);
      judge.setScenario("success");
      return outcome;
    };
    vi.mocked(db.settleAutonomousJudgeReplayBatch).mockResolvedValueOnce({
      batchStatus: "pending",
      invalidCount: 0,
      judgedCount: 0,
      notReachedCount: 0,
      outcome: "settled",
    });

    const sleeps: Sleep[] = [];

    const result = await workflow(db, judge, sleeps).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(judge.requests).toHaveLength(2);
    expect(
      vi.mocked(db.settleAutonomousJudgeReplayBatch).mock.calls[0]![0],
    ).toMatchObject({
      errorCode: "provider_rate_limited",
      outcome: "provider_failed",
    });
    expect(logged.map((entry) => entry.fields.outcome)).toEqual([
      "replay_backoff",
      "replay_done",
      "finalized",
    ]);
    // The function slept once, under the first backoff's id, until exactly the retry time the
    // rate-limited round returned: thirty seconds after the attempt.
    const rounds = await Promise.all(Object.values(result.state));
    const backoff = rounds.find(
      (step) =>
        typeof step === "object" &&
        step !== null &&
        (step as { outcome?: string }).outcome === "replay_backoff",
    ) as { retryAt: string } | undefined;
    expect(backoff?.retryAt).toBeDefined();
    expect(distinctSleeps(sleeps)).toEqual([
      { id: "judge-replay-backoff-1", until: new Date(backoff!.retryAt) },
    ]);
    expect(sleeps[0]!.until.getTime() - Date.now()).toBeGreaterThan(20_000);
    expect(db.finalizeAutonomousJudgeReplay).toHaveBeenCalledWith({
      claimToken: ids.claim,
      replayId: ids.replay,
      stopReason: null,
    });
  });

  it("ends with rounds_exhausted when sixty rounds leave work and does not run a sixty-first", async () => {
    const judge = new FakeAutonomousSourcingProfileJudge("rate_limited");
    vi.mocked(db.settleAutonomousJudgeReplayBatch).mockResolvedValue({
      batchStatus: "pending",
      invalidCount: 0,
      judgedCount: 0,
      notReachedCount: 0,
      outcome: "settled",
    });

    const sleeps: Sleep[] = [];

    const result = await workflow(db, judge, sleeps).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(judge.requests).toHaveLength(60);
    expect(distinctSleeps(sleeps).map((sleep) => sleep.id)).toEqual(
      Array.from(
        { length: 60 },
        (_, index) => `judge-replay-backoff-${String(index + 1)}`,
      ),
    );
    // One claim for each round and one for the end.
    expect(db.claimAutonomousJudgeReplay).toHaveBeenCalledTimes(61);
    expect(db.finalizeAutonomousJudgeReplay).toHaveBeenCalledWith({
      claimToken: ids.claim,
      replayId: ids.replay,
      stopReason: "rounds_exhausted",
    });
    expect(result.result).toMatchObject({ stopReason: "rounds_exhausted" });
  }, 60_000);

  it("returns a stale or missing replay without calling the judge or finalizing", async () => {
    for (const outcome of ["stale", "not_found"] as const) {
      vi.mocked(db.claimAutonomousJudgeReplay).mockResolvedValue({ outcome });
      const judge = new FakeAutonomousSourcingProfileJudge();
      const result = await workflow(db, judge).execute({ events: [event()] });
      expect(result.result).toEqual({
        outcome,
        replayId: ids.replay,
        stopReason: null,
      });
      expect(judge.requests).toHaveLength(0);
    }
    expect(db.finalizeAutonomousJudgeReplay).not.toHaveBeenCalled();
  });

  it("asks for a retry when another claim holds the lease", async () => {
    vi.mocked(db.claimAutonomousJudgeReplay).mockResolvedValue({
      outcome: "busy",
      retryAt: "2026-11-25T12:11:00.000Z",
    });
    const judge = new FakeAutonomousSourcingProfileJudge();

    const result = await workflow(db, judge).execute({ events: [event()] });

    expect(result.error).toBeDefined();
    expect(JSON.stringify(result.error)).toContain(
      "autonomous_judge_replay_claim_busy",
    );
    expect(judge.requests).toHaveLength(0);
    expect(db.beginAutonomousJudgeReplayBatch).not.toHaveBeenCalled();
  });

  it("asks for a retry when the final claim finds a live lease", async () => {
    vi.mocked(db.claimAutonomousJudgeReplay)
      .mockResolvedValueOnce({
        claimToken: ids.claim,
        leaseExpiresAt: "2026-11-25T12:11:00.000Z",
        outcome: "claimed",
        pending: [],
      })
      .mockResolvedValue({
        outcome: "busy",
        retryAt: "2026-11-25T12:12:00.000Z",
      });

    const result = await workflow(
      db,
      new FakeAutonomousSourcingProfileJudge(),
    ).execute({ events: [event()] });

    expect(JSON.stringify(result.error)).toContain(
      "autonomous_judge_replay_claim_busy",
    );
    expect(db.finalizeAutonomousJudgeReplay).not.toHaveBeenCalled();
  });

  it("holds no profile, name, reason, claim token or batch token in any step output or log", async () => {
    const result = await workflow(
      db,
      new FakeAutonomousSourcingProfileJudge(),
    ).execute({ events: [event()] });

    const serialised = JSON.stringify({ logged, result: result.result });
    expect(serialised).not.toContain("Quillfeather");
    expect(serialised).not.toContain("card payments");
    expect(serialised).not.toContain(ids.claim);
    expect(serialised).not.toContain(ids.batchToken);
    assertNoPersonalData("replay result", result.result);
    assertNoPersonalData("replay log records", logged);
    for (const step of await Promise.all(Object.values(result.state))) {
      const text = JSON.stringify(step);
      expect(text).not.toContain("Quillfeather");
      expect(text).not.toContain(ids.claim);
      expect(text).not.toContain(ids.batchToken);
    }
    expect(logged.map((entry) => entry.message)).toEqual([
      "autonomous_judge_replay_step",
      "autonomous_judge_replay_finalize_step",
    ]);
  });

  describe("failure handler", () => {
    type FailureHandler = (context: {
      event: { data: { event: { data: unknown } } };
      step: {
        run: (id: string, handler: () => unknown) => Promise<unknown>;
        sleepUntil: (id: string, date: Date) => Promise<void>;
      };
    }) => Promise<unknown>;

    function failure(store: Doors) {
      const fn = createReplayAutonomousSourcingJudgement(
        client(),
        store,
        new FakeAutonomousSourcingProfileJudge(),
      );
      const onFailure = (
        fn as unknown as { opts: { onFailure: FailureHandler } }
      ).opts.onFailure;
      const steps: string[] = [];
      const wakeTimes: Date[] = [];
      return {
        run: () =>
          onFailure({
            event: { data: { event: event() } },
            step: {
              run: async (id, handler) => {
                steps.push(id);
                return handler();
              },
              sleepUntil: vi.fn(async (id: string, date: Date) => {
                steps.push(id);
                wakeTimes.push(date);
              }),
            },
          }),
        steps,
        wakeTimes,
      };
    }

    it("dead-letters the replay the original event named", async () => {
      const handler = failure(db);
      await expect(handler.run()).resolves.toStrictEqual({
        outcome: "dead_lettered",
      });
      expect(db.deadLetterAutonomousJudgeReplay).toHaveBeenCalledWith(
        ids.replay,
      );
      expect(handler.steps).toEqual(["dead-letter-judge-replay"]);
    });

    it("waits through each live lease before dead-lettering", async () => {
      vi.mocked(db.deadLetterAutonomousJudgeReplay)
        .mockResolvedValueOnce({
          outcome: "busy",
          retryAt: "2026-11-25T12:11:00.000Z",
        })
        .mockResolvedValueOnce({ outcome: "dead_lettered" });
      const handler = failure(db);

      await expect(handler.run()).resolves.toStrictEqual({
        outcome: "dead_lettered",
      });
      expect(handler.steps).toEqual([
        "dead-letter-judge-replay",
        "wait-for-judge-replay-lease",
        "dead-letter-judge-replay-after-lease-1",
      ]);
      expect(handler.wakeTimes).toEqual([new Date("2026-11-25T12:11:01.000Z")]);
    });
  });
});
