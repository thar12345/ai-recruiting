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

import type { AutonomousSourcingBrief } from "@provena/domain";
import {
  assertNoPersonalData,
  ScriptedAutonomousSourcingFitJudge,
} from "@provena/testkit";

import {
  createReplayAutonomousSourcingFitJudgement,
  type AutonomousFitJudgeReplayStore,
} from "./replay-autonomous-sourcing-fit-judgement";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ids = {
  aiRun: id(1),
  batch: id(2),
  batchToken: id(3),
  brief: id(4),
  claim: id(5),
  correlation: id(6),
  outbox: id(7),
  prompt: id(8),
  replay: id(9),
  result: id(10),
  role: id(11),
  snapshot: id(12),
} as const;

type Doors = AutonomousFitJudgeReplayStore;

const brief: AutonomousSourcingBrief = {
  antiPatterns: [],
  company: {
    growth: [],
    sellsTo: [],
    stage: {
      fundingTotalUsd: null,
      growthBasisPoints: null,
      headcount: null,
      latestRound: null,
    },
    stageAndFunding: [],
    whatTheyDo: [],
  },
  locationRule: [],
  mustHaves: [
    { id: "m1", sourceKey: "must_have:1", text: "Runs payment systems" },
  ],
  namedCompanies: [],
  niceToHaves: [],
  role: { companyId: id(90), id: id(91), title: "Payments Engineer" },
  schemaVersion: 1,
  seniority: {
    band: { levelMax: "senior", levelMin: "mid", yearsMax: 10, yearsMin: 3 },
    texts: [],
  },
  targetBackgrounds: [],
};

const profileJson = {
  currentCompanyName: "Employer One",
  currentEmployment: [],
  currentTitle: "Senior Payments Engineer",
  fullName: "Zed Quillfeather",
  location: "London",
  pastEmployment: [],
  profileText: "CANARYPROFILE Ran the payment ledger for six years.",
  schemaVersion: 5,
  schools: [],
} as const;

const goodAnswer = {
  antiPatterns: [],
  confidence: "high",
  mustHaves: [
    {
      basis: "stated",
      id: "m1",
      inference: null,
      quotes: ["Ran the payment ledger for six years"],
      reading: "met",
    },
  ],
  niceToHaves: [],
  reason: "CANARYREASON shows payments work.",
  stillToCheck: "CANARYSTILL confirm the notice period.",
  verdict: "strong",
};

function database(overrides: Partial<Doors> = {}): Doors {
  return {
    beginAutonomousFitJudgeReplayBatch: vi
      .fn<Doors["beginAutonomousFitJudgeReplayBatch"]>()
      .mockResolvedValue({
        aiRunId: ids.aiRun,
        attemptNumber: 1,
        batchClaimToken: ids.batchToken,
        brief,
        briefId: ids.brief,
        examples: [],
        jsonSchema: {},
        learnings: [],
        learningsVersionId: null,
        model: "gpt-6-sol",
        outcome: "admitted",
        persona: null,
        personaVersionId: null,
        projectionVersion: 2,
        promptTemplate: "template",
        promptVersionId: ids.prompt,
        reasoningEffort: "high",
        row: {
          profileJson,
          profileSnapshotId: ids.snapshot,
          resultId: ids.result,
        },
        seniorityBand: {
          levelMax: "senior",
          levelMin: "mid",
          yearsMax: 10,
          yearsMin: 3,
        },
        turn: 1,
      }),
    claimAutonomousFitJudgeReplay: vi
      .fn<Doors["claimAutonomousFitJudgeReplay"]>()
      .mockResolvedValue({
        briefId: ids.brief,
        claimToken: ids.claim,
        leaseExpiresAt: "2026-11-30T10:11:00.000Z",
        outcome: "claimed",
        pending: [
          {
            attemptCount: 0,
            batchId: ids.batch,
            batchIndex: 0,
            resultId: ids.result,
          },
        ],
        roleId: ids.role,
      }),
    deadLetterAutonomousJudgeReplay: vi
      .fn<Doors["deadLetterAutonomousJudgeReplay"]>()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    finalizeAutonomousFitJudgeReplay: vi
      .fn<Doors["finalizeAutonomousFitJudgeReplay"]>()
      .mockResolvedValue({
        invalidCount: 0,
        judgedCount: 1,
        notReachedCount: 0,
        outcome: "finalized",
        skippedCount: 0,
      }),
    loadAutonomousSourcingBriefInputs: vi
      .fn<Doors["loadAutonomousSourcingBriefInputs"]>()
      .mockResolvedValue({ outcome: "role_not_found" }),
    pinAutonomousFitJudgeReplayBrief: vi
      .fn<Doors["pinAutonomousFitJudgeReplayBrief"]>()
      .mockResolvedValue({ outcome: "pinned" }),
    releaseAutonomousJudgeReplay: vi
      .fn<Doors["releaseAutonomousJudgeReplay"]>()
      .mockResolvedValue({ outcome: "released" }),
    saveAutonomousSourcingBriefSnapshot: vi
      .fn<Doors["saveAutonomousSourcingBriefSnapshot"]>()
      .mockRejectedValue(new Error("the brief store must not be reached")),
    settleAutonomousFitJudgeReplayBatch: vi
      .fn<Doors["settleAutonomousFitJudgeReplayBatch"]>()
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
    name: "provena/autonomous-sourcing-fit-judge-replay.requested.v1",
  };
}

const client = () =>
  new Inngest({
    id: "replay-autonomous-sourcing-fit-judgement-test",
    isDev: true,
  });

type Sleep = Readonly<{ id: string; until: Date }>;

function distinctSleeps(sleeps: readonly Sleep[]): Sleep[] {
  const seen = new Map<string, Sleep>();
  for (const sleep of sleeps) {
    if (!seen.has(sleep.id)) seen.set(sleep.id, sleep);
  }
  return [...seen.values()];
}

function workflow(
  db: Doors,
  judge: ScriptedAutonomousSourcingFitJudge,
  sleeps?: Sleep[],
) {
  return new InngestTestEngine({
    function: createReplayAutonomousSourcingFitJudgement(client(), db, judge),
    transformCtx: (ctx) => {
      if (sleeps === undefined) return ctx;
      return {
        ...ctx,
        step: {
          ...ctx.step,
          sleepUntil: vi.fn(async (stepId: string, until: Date) => {
            sleeps.push({ id: stepId, until: new Date(until) });
          }),
        },
      } as typeof ctx;
    },
  });
}

const answered = () => [ScriptedAutonomousSourcingFitJudge.answer(goodAnswer)];

let db: Doors;

beforeEach(() => {
  db = database();
  logged.length = 0;
});

describe("replay autonomous sourcing fit judgement workflow", () => {
  it("declares one replay at a time, three crash retries and the fit replay event", () => {
    const fn = createReplayAutonomousSourcingFitJudgement(
      client(),
      db,
      new ScriptedAutonomousSourcingFitJudge([]),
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

    expect(options.id).toBe("replay-autonomous-sourcing-fit-judgement-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([{ limit: 1 }]);
    expect(options.triggers.map((trigger) => trigger.event)).toEqual([
      "provena/autonomous-sourcing-fit-judge-replay.requested.v1",
    ]);
  });

  it("pins the brief, judges the profile in one round and finalizes with no stop reason", async () => {
    const judge = new ScriptedAutonomousSourcingFitJudge(answered());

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
    expect(db.claimAutonomousFitJudgeReplay).toHaveBeenCalledTimes(3);
    expect(db.claimAutonomousFitJudgeReplay).toHaveBeenCalledWith(ids.replay);
    expect(db.pinAutonomousFitJudgeReplayBrief).not.toHaveBeenCalled();
    expect(db.beginAutonomousFitJudgeReplayBatch).toHaveBeenCalledTimes(1);
    expect(db.settleAutonomousFitJudgeReplayBatch).toHaveBeenCalledTimes(1);
    expect(db.releaseAutonomousJudgeReplay).toHaveBeenCalledWith({
      claimToken: ids.claim,
      replayId: ids.replay,
    });
    expect(db.finalizeAutonomousFitJudgeReplay).toHaveBeenCalledWith({
      claimToken: ids.claim,
      replayId: ids.replay,
      stopReason: null,
    });
    // One memoized step each for the brief, the round and the end, so a re-run replays the round and
    // never judges its profile again.
    expect(Object.keys(result.state)).toHaveLength(3);
  });

  it("stops before any call when the Role's brief cannot be built", async () => {
    vi.mocked(db.claimAutonomousFitJudgeReplay).mockResolvedValue({
      briefId: null,
      claimToken: ids.claim,
      leaseExpiresAt: "2026-11-30T10:11:00.000Z",
      outcome: "claimed",
      pending: [],
      roleId: ids.role,
    });
    const judge = new ScriptedAutonomousSourcingFitJudge([]);

    const result = await workflow(db, judge).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(judge.requests).toHaveLength(0);
    expect(db.beginAutonomousFitJudgeReplayBatch).not.toHaveBeenCalled();
    expect(db.finalizeAutonomousFitJudgeReplay).toHaveBeenCalledWith({
      claimToken: ids.claim,
      replayId: ids.replay,
      stopReason: "brief_not_ready",
    });
    expect(result.result).toMatchObject({ stopReason: "brief_not_ready" });
  });

  it("stops at the cap without a model call and finalizes with that stop reason", async () => {
    vi.mocked(db.beginAutonomousFitJudgeReplayBatch).mockResolvedValue({
      outcome: "cost_cap_reached",
    });
    const judge = new ScriptedAutonomousSourcingFitJudge([]);

    const result = await workflow(db, judge).execute({ events: [event()] });

    expect(judge.requests).toHaveLength(0);
    expect(db.settleAutonomousFitJudgeReplayBatch).not.toHaveBeenCalled();
    expect(db.finalizeAutonomousFitJudgeReplay).toHaveBeenCalledWith({
      claimToken: ids.claim,
      replayId: ids.replay,
      stopReason: "cost_cap_reached",
    });
    expect(result.result).toMatchObject({ stopReason: "cost_cap_reached" });
  });

  it("ends early for a replay that is stale or gone, without judging or finalizing", async () => {
    for (const outcome of ["stale", "not_found"] as const) {
      db = database({
        claimAutonomousFitJudgeReplay: vi
          .fn<Doors["claimAutonomousFitJudgeReplay"]>()
          .mockResolvedValue({ outcome }),
      });
      const judge = new ScriptedAutonomousSourcingFitJudge([]);

      const result = await workflow(db, judge).execute({ events: [event()] });

      expect(result.result).toEqual({
        outcome,
        replayId: ids.replay,
        stopReason: null,
      });
      expect(judge.requests).toHaveLength(0);
      expect(db.finalizeAutonomousFitJudgeReplay).not.toHaveBeenCalled();
    }
  });

  it("retries after the lease when the claim is busy, with no provider call", async () => {
    vi.mocked(db.claimAutonomousFitJudgeReplay).mockResolvedValue({
      outcome: "busy",
      retryAt: "2026-11-30T10:05:00.000Z",
    });
    const judge = new ScriptedAutonomousSourcingFitJudge([]);

    const result = await workflow(db, judge).execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "autonomous_fit_judge_replay_claim_busy",
    });
    expect(judge.requests).toHaveLength(0);
    expect(db.beginAutonomousFitJudgeReplayBatch).not.toHaveBeenCalled();
  });

  it("sleeps until the judge may be asked again, then judges the profile in the next round", async () => {
    vi.mocked(db.settleAutonomousFitJudgeReplayBatch)
      .mockResolvedValueOnce({
        batchStatus: "pending",
        invalidCount: 0,
        judgedCount: 0,
        notReachedCount: 0,
        outcome: "settled",
      })
      .mockResolvedValue({
        batchStatus: "persisted",
        invalidCount: 0,
        judgedCount: 1,
        notReachedCount: 0,
        outcome: "settled",
      });
    const judge = new ScriptedAutonomousSourcingFitJudge([
      {
        errorCode: "provider_rate_limited",
        outcome: "failed",
        retryable: true,
      },
      ScriptedAutonomousSourcingFitJudge.answer(goodAnswer),
    ]);
    const sleeps: Sleep[] = [];

    const result = await workflow(db, judge, sleeps).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(judge.requests).toHaveLength(2);
    expect(distinctSleeps(sleeps).map((sleep) => sleep.id)).toEqual([
      "fit-judge-replay-backoff-1",
    ]);
    expect(result.result).toMatchObject({ judged: 1, stopReason: null });
  });

  it("ends as rounds exhausted when sixty rounds leave a profile unjudged", async () => {
    vi.mocked(db.settleAutonomousFitJudgeReplayBatch).mockResolvedValue({
      batchStatus: "pending",
      invalidCount: 0,
      judgedCount: 0,
      notReachedCount: 0,
      outcome: "settled",
    });
    vi.mocked(db.finalizeAutonomousFitJudgeReplay).mockResolvedValue({
      invalidCount: 0,
      judgedCount: 0,
      notReachedCount: 1,
      outcome: "finalized",
      skippedCount: 0,
    });
    const rateLimited = {
      errorCode: "provider_rate_limited",
      outcome: "failed",
      retryable: true,
    } as const;
    const judge = new ScriptedAutonomousSourcingFitJudge(
      Array.from({ length: 60 }, () => rateLimited),
    );
    const sleeps: Sleep[] = [];

    const result = await workflow(db, judge, sleeps).execute({
      events: [event()],
    });

    expect(result.error).toBeUndefined();
    expect(judge.requests).toHaveLength(60);
    expect(distinctSleeps(sleeps)).toHaveLength(60);
    expect(db.finalizeAutonomousFitJudgeReplay).toHaveBeenCalledWith({
      claimToken: ids.claim,
      replayId: ids.replay,
      stopReason: "rounds_exhausted",
    });
    expect(result.result).toMatchObject({
      notReached: 1,
      stopReason: "rounds_exhausted",
    });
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
      const fn = createReplayAutonomousSourcingFitJudgement(
        client(),
        store,
        new ScriptedAutonomousSourcingFitJudge([]),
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
              run: async (stepId, handler) => {
                steps.push(stepId);
                return handler();
              },
              sleepUntil: vi.fn(async (stepId: string, date: Date) => {
                steps.push(stepId);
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
      expect(handler.steps).toEqual(["dead-letter-fit-judge-replay"]);
    });

    it("waits through each live lease before dead-lettering", async () => {
      vi.mocked(db.deadLetterAutonomousJudgeReplay)
        .mockResolvedValueOnce({
          outcome: "busy",
          retryAt: "2026-11-30T10:11:00.000Z",
        })
        .mockResolvedValueOnce({ outcome: "dead_lettered" });
      const handler = failure(db);

      await expect(handler.run()).resolves.toStrictEqual({
        outcome: "dead_lettered",
      });
      expect(handler.steps).toEqual([
        "dead-letter-fit-judge-replay",
        "wait-for-fit-judge-replay-lease",
        "dead-letter-fit-judge-replay-after-lease-1",
      ]);
      expect(handler.wakeTimes).toEqual([new Date("2026-11-30T10:11:01.000Z")]);
    });
  });

  it("keeps every profile, reason and quote out of its step outputs and logs", async () => {
    const judge = new ScriptedAutonomousSourcingFitJudge(answered());

    const result = await workflow(db, judge).execute({ events: [event()] });

    const serialised = JSON.stringify([result.state, result.result, logged]);
    assertNoPersonalData("fit replay result", result.result);
    assertNoPersonalData("fit replay log records", logged);
    for (const canary of [
      "CANARYPROFILE",
      "CANARYREASON",
      "CANARYSTILL",
      "Quillfeather",
    ]) {
      expect(serialised).not.toContain(canary);
    }
    expect(logged.map((entry) => entry.message)).toEqual([
      "autonomous_fit_judge_replay_brief_step",
      "autonomous_fit_judge_replay_step",
      "autonomous_fit_judge_replay_finalize_step",
    ]);
  });
});
