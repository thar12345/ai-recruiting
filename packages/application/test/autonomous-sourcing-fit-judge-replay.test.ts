import type {
  AutonomousSourcingBrief,
  AutonomousSourcingFitRejection,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  finalizeAutonomousFitJudgeReplay,
  prepareAutonomousFitJudgeReplayBrief,
  runAutonomousFitJudgeReplayStep,
  toAutonomousFitJudgeReplaySettleRow,
  toAutonomousSourcingFitSettleRow,
  buildAutonomousSourcingFitJudgeRequest,
  type AutonomousFitJudgeReplayBegun,
  type AutonomousFitJudgeReplayPendingBatch,
  type AutonomousFitJudgeReplayWorkerPort,
  type AutonomousSourcingFitJudgeOutcome,
  type AutonomousSourcingFitJudgeRequest,
  type BeginAutonomousFitJudgeReplayBatchCommand,
  type BeginAutonomousFitJudgeReplayBatchPortResult,
  type SettleAutonomousFitJudgeReplayBatchCommand,
  type SettleAutonomousFitJudgeReplayBatchPortResult,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const replayId = id(1);
const claimToken = id(2);
const briefId = id(3);
const now = new Date("2026-11-30T10:00:00.000Z");

const band = {
  levelMax: "senior",
  levelMin: "mid",
  yearsMax: 10,
  yearsMin: 3,
} as const;

const brief: AutonomousSourcingBrief = {
  antiPatterns: [
    { id: "a1", sourceKey: "anti_pattern:1", text: "Only agency work" },
  ],
  company: {
    growth: [],
    sellsTo: [{ text: "Banks" }],
    stage: {
      fundingTotalUsd: null,
      growthBasisPoints: null,
      headcount: null,
      latestRound: null,
    },
    stageAndFunding: [{ text: "A Series B company" }],
    whatTheyDo: [{ text: "Card payments" }],
  },
  locationRule: [],
  mustHaves: [
    { id: "m1", sourceKey: "must_have:1", text: "Runs payment systems" },
    {
      id: "m2",
      sourceKey: "must_have:2",
      text: "Has owned an on-call rotation",
    },
  ],
  namedCompanies: [],
  niceToHaves: [
    { id: "n1", sourceKey: "nice_to_have:1", text: "Maintains a library" },
  ],
  role: { companyId: id(90), id: id(91), title: "Payments Engineer" },
  schemaVersion: 1,
  seniority: { band, texts: [] },
  targetBackgrounds: [],
};

const profileJson = {
  currentCompanyName: "Employer One",
  currentEmployment: [
    {
      employerName: "Employer One",
      endDate: null,
      startDate: { precision: "month", value: "2019-01" },
      title: "Senior Payments Engineer",
    },
  ],
  currentTitle: "Senior Payments Engineer",
  fullName: "Zed Quill",
  location: "London",
  pastEmployment: [],
  profileText:
    "SYNTHETICPROFILETEXT Ran the payment ledger for six years. Owned the on-call rotation. Maintains a Kafka client library.",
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
    {
      basis: "inferred",
      id: "m2",
      inference: "SYNTHETICINFERENCE a rota is on-call ownership.",
      quotes: ["Owned the on-call rotation"],
      reading: "met",
    },
  ],
  niceToHaves: [
    { id: "n1", quotes: ["Maintains a Kafka client library"], reading: "met" },
  ],
  reason: "SYNTHETICREASON the profile shows payments work.",
  stillToCheck: "SYNTHETICSTILL confirm the notice period.",
  verdict: "strong",
};
// A quote that is not on the profile: code rejects it and asks once more.
const badQuoteAnswer = {
  ...goodAnswer,
  mustHaves: [
    { ...goodAnswer.mustHaves[0]!, quotes: ["Ran payments on the moon"] },
    goodAnswer.mustHaves[1]!,
  ],
};
const protectedAnswer = { ...goodAnswer, reason: "A young engineer." };
const emptyAnswer = { ...goodAnswer, mustHaves: [] };

function succeeded(output: unknown): AutonomousSourcingFitJudgeOutcome {
  return {
    inputTokenCount: 1000,
    outcome: "succeeded",
    output,
    outputTokenCount: 500,
    usage: null,
  };
}
function failed(
  errorCode: Extract<
    AutonomousSourcingFitJudgeOutcome,
    { outcome: "failed" }
  >["errorCode"],
): AutonomousSourcingFitJudgeOutcome {
  return { errorCode, outcome: "failed", retryable: false };
}

type World = {
  begun: BeginAutonomousFitJudgeReplayBatchCommand[];
  clockMs: { value: number };
  deps: Parameters<typeof runAutonomousFitJudgeReplayStep>[0];
  doors: AutonomousFitJudgeReplayWorkerPort;
  released: number;
  requests: AutonomousSourcingFitJudgeRequest[];
  settled: SettleAutonomousFitJudgeReplayBatchCommand[];
};

/**
 * A replay in memory that answers the way the doors do: a batch is one decided profile with two
 * attempts of up to two calls, a repair request leaves it pending, a judged answer persists it, and a
 * second invalid attempt persists it as invalid.
 */
function world(
  script:
    | readonly AutonomousSourcingFitJudgeOutcome[]
    | ((
        request: AutonomousSourcingFitJudgeRequest,
        call: number,
      ) => AutonomousSourcingFitJudgeOutcome),
  options: {
    briefId?: string | null;
    budgetMilliseconds?: number;
    callMilliseconds?: number;
    claim?: "busy" | "stale" | "not_found";
    count?: number;
    onBegin?: (
      command: BeginAutonomousFitJudgeReplayBatchCommand,
      call: number,
    ) => BeginAutonomousFitJudgeReplayBatchPortResult["outcome"] | null;
    pending?: readonly AutonomousFitJudgeReplayPendingBatch[];
    releaseOutcome?: "released" | "stale" | "invalid_state";
    settleOutcome?: "stale" | "invalid_request";
    waveSize?: number;
  } = {},
): World {
  const count = options.count ?? 1;
  const pending =
    options.pending ??
    Array.from({ length: count }, (_, index) => ({
      attemptCount: 0,
      batchId: id(1000 + index),
      batchIndex: index,
      resultId: id(2000 + index),
    }));
  const batches = new Map(
    pending.map((batch) => [
      batch.batchId,
      {
        attempts: batch.attemptCount,
        lastRun: "",
        resultId: batch.resultId,
        status: "pending" as "pending" | "claimed" | "persisted",
        turn: 0,
      },
    ]),
  );
  const state: World = {
    begun: [],
    clockMs: { value: 0 },
    deps: undefined as never,
    doors: undefined as never,
    released: 0,
    requests: [],
    settled: [],
  };
  let beginCalls = 0;
  let judgeCalls = 0;
  const doors: AutonomousFitJudgeReplayWorkerPort = {
    beginAutonomousFitJudgeReplayBatch: vi.fn(
      async (
        command,
      ): Promise<BeginAutonomousFitJudgeReplayBatchPortResult> => {
        beginCalls += 1;
        state.begun.push(command);
        const forced = options.onBegin?.(command, beginCalls) ?? null;
        if (forced !== null) {
          return {
            outcome: forced,
          } as BeginAutonomousFitJudgeReplayBatchPortResult;
        }
        const batch = batches.get(command.batchId);
        if (batch === undefined) return { outcome: "not_found" };
        if (batch.status === "persisted") return { outcome: "already_settled" };
        if (command.repairOfAiRunId === null) {
          if (batch.attempts >= 2) return { outcome: "already_settled" };
          batch.attempts += 1;
          batch.turn = 1;
        } else {
          batch.turn = 2;
        }
        batch.status = "claimed";
        batch.lastRun = id(5000 + beginCalls);
        const admitted: AutonomousFitJudgeReplayBegun = {
          aiRunId: batch.lastRun,
          attemptNumber: batch.attempts,
          batchClaimToken: id(6000 + beginCalls),
          brief,
          briefId,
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
          promptVersionId: id(7),
          reasoningEffort: "high",
          row: {
            profileJson,
            profileSnapshotId: id(8),
            resultId: batch.resultId,
          },
          seniorityBand: band,
          turn: batch.turn as 1 | 2,
        };
        return admitted;
      },
    ),
    claimAutonomousFitJudgeReplay: vi.fn(async () => {
      if (options.claim === "busy") {
        return {
          outcome: "busy",
          retryAt: "2026-11-30T10:05:00.000Z",
        } as const;
      }
      if (options.claim !== undefined)
        return { outcome: options.claim } as const;
      return {
        briefId: options.briefId === undefined ? briefId : options.briefId,
        claimToken,
        leaseExpiresAt: "2026-11-30T10:11:00.000Z",
        outcome: "claimed",
        pending,
        roleId: id(91),
      } as const;
    }),
    deadLetterAutonomousJudgeReplay: vi.fn(async () => ({
      outcome: "dead_lettered" as const,
    })),
    finalizeAutonomousFitJudgeReplay: vi.fn(async () => ({
      invalidCount: 1,
      judgedCount: 2,
      notReachedCount: 3,
      outcome: "finalized" as const,
      skippedCount: 4,
    })),
    pinAutonomousFitJudgeReplayBrief: vi.fn(async () => ({
      outcome: "pinned" as const,
    })),
    releaseAutonomousJudgeReplay: vi.fn(async () => {
      state.released += 1;
      return { outcome: options.releaseOutcome ?? ("released" as const) };
    }),
    settleAutonomousFitJudgeReplayBatch: vi.fn(
      async (
        command,
      ): Promise<SettleAutonomousFitJudgeReplayBatchPortResult> => {
        state.settled.push(command);
        if (options.settleOutcome !== undefined) {
          return { outcome: options.settleOutcome };
        }
        const batch = [...batches.values()].find(
          (candidate) => candidate.lastRun === command.aiRunId,
        );
        if (batch === undefined) return { outcome: "not_found" };
        let judged = 0;
        let invalid = 0;
        let notReached = 0;
        if (command.kind === "repair_requested") {
          batch.status = "pending";
        } else if (command.kind === "answered") {
          if (command.row?.status === "judged") {
            judged = 1;
            batch.status = "persisted";
          } else if (batch.attempts >= 2) {
            invalid = 1;
            batch.status = "persisted";
          } else {
            batch.status = "pending";
          }
        } else if (command.kind === "provider_failed") {
          if (batch.attempts >= 2) {
            notReached = 1;
            batch.status = "persisted";
          } else {
            batch.status = "pending";
          }
        } else {
          batch.status = "pending";
        }
        return {
          batchStatus: batch.status === "persisted" ? "persisted" : "pending",
          invalidCount: invalid,
          judgedCount: judged,
          notReachedCount: notReached,
          outcome: "settled" as const,
        };
      },
    ),
  };
  state.doors = doors;
  state.deps = {
    ...(options.budgetMilliseconds === undefined
      ? {}
      : { budgetMilliseconds: options.budgetMilliseconds }),
    clock: { now: () => now },
    doors,
    judge: {
      judge: vi.fn(async (request: AutonomousSourcingFitJudgeRequest) => {
        judgeCalls += 1;
        state.requests.push(request);
        state.clockMs.value += options.callMilliseconds ?? 0;
        return typeof script === "function"
          ? script(request, judgeCalls)
          : (script[judgeCalls - 1] ?? failed("provider_unknown_failure"));
      }),
    },
    now: () => new Date(now.getTime() + state.clockMs.value),
    ...(options.waveSize === undefined ? {} : { waveSize: options.waveSize }),
  };
  return state;
}

const text = (value: unknown) => JSON.stringify(value);

describe("runAutonomousFitJudgeReplayStep", () => {
  it("judges one profile in one call and stores readings and bases, never text", async () => {
    const w = world([succeeded(goodAnswer)]);
    const result = await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(result).toMatchObject({
      calls: 1,
      invalid: 0,
      judged: 1,
      outcome: "replay_done",
      pending: 0,
      repairTurns: 0,
      stopReason: null,
    });
    expect(w.settled).toHaveLength(1);
    expect(w.settled[0]).toMatchObject({
      errorCode: null,
      kind: "answered",
      repairRejections: null,
      row: {
        antiPatternHitKeys: [],
        confidence: "high",
        fitRank: 1,
        modelVerdict: "strong",
        mustHaves: [
          { basis: "stated", key: "must_have:1", reading: "met" },
          { basis: "inferred", key: "must_have:2", reading: "met" },
        ],
        status: "judged",
        turns: 1,
        verdict: "strong",
      },
    });
    // The settle row, every step result and every request to the door hold none of the model's prose.
    const stored = text([w.settled, result]);
    for (const secret of [
      "SYNTHETICREASON",
      "SYNTHETICSTILL",
      "SYNTHETICINFERENCE",
      "Ran the payment ledger",
      "SYNTHETICPROFILETEXT",
    ]) {
      expect(stored).not.toContain(secret);
    }
    expect(w.released).toBe(1);
  });

  it("sends one profile and the pinned brief, with the persona and examples the begin door gave", async () => {
    const w = world([succeeded(goodAnswer)]);
    await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(w.requests).toHaveLength(1);
    const input = w.requests[0]!.input;
    expect(Object.keys(input).sort()).toEqual([
      "brief",
      "examples",
      "learnings",
      "persona",
      "profile",
      "role",
    ]);
    expect(input.brief.mustHaves.map((item) => item.id)).toEqual(["m1", "m2"]);
    expect(input.examples).toEqual([]);
    expect(text(input.profile)).not.toContain("Zed Quill");
    expect(w.requests[0]!.repair).toBeNull();
  });

  it("builds the request exactly as the engine's fit judge does for the same columns", async () => {
    const w = world([succeeded(goodAnswer)]);
    await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    const fresh = world([succeeded(goodAnswer)]);
    const admitted = (await fresh.doors.beginAutonomousFitJudgeReplayBatch({
      batchId: id(1000),
      claimToken,
      repairOfAiRunId: null,
      replayId,
    })) as AutonomousFitJudgeReplayBegun;
    expect(
      buildAutonomousSourcingFitJudgeRequest(admitted, now).request,
    ).toEqual(w.requests[0]);
  });

  it("takes the repair turn once, naming codes and ids only", async () => {
    const w = world([succeeded(badQuoteAnswer), succeeded(goodAnswer)]);
    const result = await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(result).toMatchObject({ calls: 2, judged: 1, repairTurns: 1 });
    expect(w.settled.map((command) => command.kind)).toEqual([
      "repair_requested",
      "answered",
    ]);
    const rejections = w.settled[0]!.repairRejections!;
    expect(rejections).toEqual([
      {
        code: "quote_not_on_profile",
        id: "m1",
        quote: 1,
        section: "must_have",
      },
    ] satisfies AutonomousSourcingFitRejection[]);
    expect(text(w.settled[0])).not.toContain("moon");
    expect(w.begun[1]!.repairOfAiRunId).toBe(id(5001));
    expect(w.requests[1]!.repair?.rejections).toEqual(rejections);
    expect(w.settled[1]!.row).toMatchObject({ status: "judged", turns: 2 });
    expect(w.settled[1]!.aiRunId).toBe(id(5002));
  });

  it("retries a protected answer from scratch, never as a repair", async () => {
    const w = world([succeeded(protectedAnswer), succeeded(goodAnswer)]);
    const result = await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(result).toMatchObject({ calls: 2, judged: 1, repairTurns: 0 });
    expect(w.settled.map((command) => command.row?.status)).toEqual([
      "invalid",
      "judged",
    ]);
    expect(w.settled[0]!.row).toEqual({
      invalidReason: "protected_attribute",
      resultId: id(2000),
      status: "invalid",
      turns: 1,
    });
    expect(w.begun.every((command) => command.repairOfAiRunId === null)).toBe(
      true,
    );
    expect(w.requests.every((request) => request.repair === null)).toBe(true);
  });

  it("retries malformed output as an invalid answer", async () => {
    const w = world([
      failed("autonomous_sourcing_fit_judge_output_invalid"),
      succeeded(goodAnswer),
    ]);
    const result = await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(result).toMatchObject({ calls: 2, judged: 1 });
    expect(w.settled[0]!.row).toMatchObject({
      invalidReason: "output_invalid",
      status: "invalid",
    });
  });

  it("ends a profile as invalid after two attempts that fail, in four calls at most", async () => {
    const w = world([
      succeeded(emptyAnswer),
      succeeded(emptyAnswer),
      succeeded(emptyAnswer),
      succeeded(emptyAnswer),
    ]);
    const result = await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(result).toMatchObject({
      calls: 4,
      invalid: 1,
      judged: 0,
      outcome: "replay_done",
      repairTurns: 2,
    });
    expect(w.settled.map((command) => command.kind)).toEqual([
      "repair_requested",
      "answered",
      "repair_requested",
      "answered",
    ]);
    expect(w.settled[3]!.row).toMatchObject({
      invalidReason: "must_have_coverage",
      status: "invalid",
      turns: 2,
    });
  });

  it("starts a fresh attempt when the repair turn cannot be admitted", async () => {
    const w = world([succeeded(badQuoteAnswer), succeeded(goodAnswer)], {
      onBegin: (command) =>
        command.repairOfAiRunId === null ? null : "repair_unavailable",
    });
    const result = await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(result).toMatchObject({ calls: 2, judged: 1, repairTurns: 0 });
  });

  it("makes no call for a profile the begin door skips or finds settled", async () => {
    for (const outcome of ["skipped", "already_settled"] as const) {
      const w = world([succeeded(goodAnswer)], { onBegin: () => outcome });
      const result = await runAutonomousFitJudgeReplayStep(w.deps, {
        replayId,
      });
      expect(w.requests).toHaveLength(0);
      expect(w.settled).toHaveLength(0);
      expect(result).toMatchObject({
        calls: 0,
        outcome: "replay_done",
        skipped: outcome === "skipped" ? 1 : 0,
        stopReason: null,
      });
    }
  });

  it("stops the replay when the cap or the prompt says so, leaving the rest pending", async () => {
    for (const [outcome, reason] of [
      ["cost_cap_reached", "cost_cap_reached"],
      ["prompt_unavailable", "prompt_unavailable"],
    ] as const) {
      const w = world([succeeded(goodAnswer)], {
        count: 3,
        onBegin: (_command, call) => (call === 2 ? outcome : null),
        waveSize: 1,
      });
      const result = await runAutonomousFitJudgeReplayStep(w.deps, {
        replayId,
      });
      expect(result).toMatchObject({
        calls: 1,
        judged: 1,
        outcome: "replay_done",
        stopReason: reason,
      });
      expect(w.begun).toHaveLength(2);
    }
  });

  it("stops with judge_unavailable when the provider refuses the judge itself", async () => {
    const w = world([failed("provider_authentication_failed")], {
      count: 3,
      waveSize: 1,
    });
    const result = await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(result).toMatchObject({
      calls: 1,
      outcome: "replay_done",
      stopReason: "judge_unavailable",
    });
    expect(w.settled[0]).toMatchObject({
      errorCode: "provider_authentication_failed",
      kind: "judge_unavailable",
      row: null,
    });
    expect(w.begun).toHaveLength(1);
  });

  it("backs off 30 seconds for each attempt a rate limit hit", async () => {
    const w = world([failed("provider_rate_limited")]);
    const result = await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(result).toMatchObject({
      outcome: "replay_backoff",
      pending: 1,
      retryAt: "2026-11-30T10:00:30.000Z",
    });
    expect(w.settled[0]).toMatchObject({
      errorCode: "provider_rate_limited",
      kind: "provider_failed",
    });
  });

  it("settles a provider failure as failed and gives the profile its second attempt", async () => {
    const w = world([failed("provider_unavailable"), succeeded(goodAnswer)]);
    const result = await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(result).toMatchObject({ calls: 2, judged: 1 });
    expect(w.settled.map((command) => command.kind)).toEqual([
      "provider_failed",
      "answered",
    ]);
  });

  it("gates a profile on the budget for its two calls and yields with the rest pending", async () => {
    const w = world([succeeded(goodAnswer), succeeded(goodAnswer)], {
      budgetMilliseconds: 450_000,
      callMilliseconds: 150_000,
      count: 3,
      waveSize: 1,
    });
    const result = await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(result).toMatchObject({
      judged: 1,
      outcome: "replay_yielded",
      pending: 2,
    });
    expect(w.begun).toHaveLength(1);
  });

  it("runs the profiles of a wave together and reads every result", async () => {
    const w = world(() => succeeded(goodAnswer), { count: 4, waveSize: 6 });
    const result = await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(result).toMatchObject({
      calls: 4,
      judged: 4,
      outcome: "replay_done",
    });
  });

  it("throws after the wave settles when a settle is refused, and releases the claim", async () => {
    const w = world([succeeded(goodAnswer)], {
      settleOutcome: "invalid_request",
    });
    await expect(
      runAutonomousFitJudgeReplayStep(w.deps, { replayId }),
    ).rejects.toThrow("autonomous_fit_judge_replay_settle_refused");
    expect(w.released).toBe(1);
  });

  it("returns stale when a settle says the call is stale", async () => {
    const w = world([succeeded(goodAnswer)], { settleOutcome: "stale" });
    const result = await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(result.outcome).toBe("stale");
    expect(w.released).toBe(1);
  });

  it("answers busy, stale or not found from the claim without a call, and never releases a claim it lacks", async () => {
    for (const claim of ["busy", "stale", "not_found"] as const) {
      const w = world([succeeded(goodAnswer)], { claim });
      const result = await runAutonomousFitJudgeReplayStep(w.deps, {
        replayId,
      });
      expect(result.outcome).toBe(claim);
      expect(w.requests).toHaveLength(0);
      expect(w.released).toBe(0);
    }
    const busy = await runAutonomousFitJudgeReplayStep(
      world([], { claim: "busy" }).deps,
      { replayId },
    );
    expect(busy.retryAt).toBe("2026-11-30T10:05:00.000Z");
  });

  it("refuses to judge before the brief is pinned, releasing the claim", async () => {
    const w = world([succeeded(goodAnswer)], { briefId: null });
    await expect(
      runAutonomousFitJudgeReplayStep(w.deps, { replayId }),
    ).rejects.toThrow("autonomous_fit_judge_replay_brief_not_pinned");
    expect(w.requests).toHaveLength(0);
    expect(w.released).toBe(1);
  });

  it("reports stale when the claim cannot be released", async () => {
    const w = world([succeeded(goodAnswer)], { releaseOutcome: "stale" });
    const result = await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(result.outcome).toBe("stale");
  });

  it("treats a thrown judge as a failed call", async () => {
    const w = world([]);
    w.deps = {
      ...w.deps,
      judge: {
        judge: async () => {
          throw new Error("SYNTHETICPROVIDERTEXT");
        },
      },
    };
    const result = await runAutonomousFitJudgeReplayStep(w.deps, { replayId });
    expect(result.calls).toBe(2);
    expect(text([w.settled, result])).not.toContain("SYNTHETICPROVIDERTEXT");
  });
});

describe("toAutonomousFitJudgeReplaySettleRow", () => {
  it("keeps keys, readings, bases, verdicts, turns, rank and confidence from the engine's row", () => {
    const built = buildAutonomousSourcingFitJudgeRequest(
      {
        brief,
        examples: [],
        jsonSchema: {},
        learnings: [],
        model: "gpt-6-sol",
        persona: null,
        promptTemplate: "template",
        reasoningEffort: "high",
        row: { profileJson, profileSnapshotId: id(8), resultId: id(2000) },
        seniorityBand: band,
      },
      now,
    );
    const engineRow = toAutonomousSourcingFitSettleRow(
      {
        antiPatternHits: [],
        confidence: "high",
        finalVerdict: "strong",
        fitRank: 1,
        modelVerdict: "strong",
        mustHaves: [
          {
            basis: "stated",
            id: "m1",
            inference: null,
            modelReading: "met",
            quotes: ["Ran the payment ledger for six years"],
            reading: "met",
          },
          {
            basis: "inferred",
            id: "m2",
            inference: "SYNTHETICINFERENCE",
            modelReading: "met",
            quotes: ["Owned the on-call rotation"],
            reading: "met",
          },
        ],
        niceToHaves: [],
        outcome: "judged",
        reason: "SYNTHETICREASON",
        rejections: [],
        seniorityCapped: false,
        stillToCheck: "SYNTHETICSTILL",
      },
      built.context,
      { turns: 2 },
    );
    expect(toAutonomousFitJudgeReplaySettleRow(engineRow)).toEqual({
      antiPatternHitKeys: [],
      confidence: "high",
      fitRank: 1,
      modelVerdict: "strong",
      mustHaves: [
        { basis: "stated", key: "must_have:1", reading: "met" },
        { basis: "inferred", key: "must_have:2", reading: "met" },
      ],
      resultId: id(2000),
      status: "judged",
      turns: 2,
      verdict: "strong",
    });
    expect(text(toAutonomousFitJudgeReplaySettleRow(engineRow))).not.toMatch(
      /SYNTHETIC|Ran the payment/u,
    );
    expect(
      toAutonomousFitJudgeReplaySettleRow({
        invalidReason: "protected_attribute",
        resultId: id(2000),
        status: "invalid",
        turns: 1,
      }),
    ).toEqual({
      invalidReason: "protected_attribute",
      resultId: id(2000),
      status: "invalid",
      turns: 1,
    });
  });
});

describe("prepareAutonomousFitJudgeReplayBrief", () => {
  const inputs = {
    clientStage: {
      fundingTotalUsd: null,
      growthBasisPoints: null,
      headcount: 50,
      latestRound: null,
      lockVersion: 1,
    },
    companyBrain: null,
    role: { companyId: id(90), id: id(91), title: "Payments Engineer" },
    roleBrain: {
      items: [],
      seniorityBand: band,
      state: "missing",
      versionId: null,
    },
  } as const;
  function setup(
    options: {
      briefId?: string | null;
      claim?: "busy" | "stale" | "not_found";
      inputs?: unknown;
      pin?: "pinned" | "replayed" | "stale" | "not_found" | "invalid_request";
      save?: unknown;
    } = {},
  ) {
    const w = world([], {
      ...(options.briefId === undefined ? {} : { briefId: options.briefId }),
      ...(options.claim === undefined ? {} : { claim: options.claim }),
    });
    w.doors.pinAutonomousFitJudgeReplayBrief = vi.fn(async () => ({
      outcome: options.pin ?? ("pinned" as const),
    }));
    const save = vi.fn(
      async () =>
        options.save ?? { briefId, fingerprint: "f", outcome: "saved" },
    );
    return {
      deps: {
        briefSource: {
          loadAutonomousSourcingBriefInputs: vi.fn(async () =>
            options.inputs === undefined
              ? ({ outcome: "role_not_found" } as const)
              : (options.inputs as never),
          ),
        },
        briefStore: { saveAutonomousSourcingBriefSnapshot: save as never },
        doors: w.doors,
      },
      save,
      w,
    };
  }

  it("answers busy with the time to come back, and stale or not found from the claim", async () => {
    expect(
      await prepareAutonomousFitJudgeReplayBrief(
        setup({ claim: "busy" }).deps,
        { replayId },
      ),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-30T10:05:00.000Z" });
    for (const claim of ["stale", "not_found"] as const) {
      expect(
        await prepareAutonomousFitJudgeReplayBrief(setup({ claim }).deps, {
          replayId,
        }),
      ).toEqual({ outcome: claim });
    }
  });

  it("keeps a brief that is already pinned, without reading the Role's sources", async () => {
    const s = setup();
    expect(
      await prepareAutonomousFitJudgeReplayBrief(s.deps, { replayId }),
    ).toEqual({
      outcome: "ready",
    });
    expect(
      s.deps.briefSource.loadAutonomousSourcingBriefInputs,
    ).not.toHaveBeenCalled();
    expect(s.w.released).toBe(1);
  });

  it("stops the replay, releasing the claim, when the brief cannot be built", async () => {
    const s = setup({ briefId: null, inputs: { inputs, outcome: "loaded" } });
    expect(
      await prepareAutonomousFitJudgeReplayBrief(s.deps, { replayId }),
    ).toEqual({
      outcome: "stopped",
      stopReason: "brief_not_ready",
    });
    expect(s.save).not.toHaveBeenCalled();
    expect(s.w.released).toBe(1);
    const gone = setup({ briefId: null });
    expect(
      await prepareAutonomousFitJudgeReplayBrief(gone.deps, { replayId }),
    ).toEqual({
      outcome: "stopped",
      stopReason: "brief_not_ready",
    });
  });

  it("pins the brief it saved and releases the claim", async () => {
    const s = setup({
      briefId: null,
      inputs: { inputs: readyInputs(), outcome: "loaded" },
    });
    expect(
      await prepareAutonomousFitJudgeReplayBrief(s.deps, { replayId }),
    ).toEqual({
      outcome: "ready",
    });
    expect(s.w.doors.pinAutonomousFitJudgeReplayBrief).toHaveBeenCalledWith({
      briefId,
      claimToken,
      replayId,
    });
    expect(s.w.released).toBe(1);
  });

  it("returns stale or not found from the pin and throws for a refused pin, releasing every time", async () => {
    for (const pin of ["stale", "not_found"] as const) {
      const s = setup({
        briefId: null,
        inputs: { inputs: readyInputs(), outcome: "loaded" },
        pin,
      });
      expect(
        await prepareAutonomousFitJudgeReplayBrief(s.deps, { replayId }),
      ).toEqual({
        outcome: pin,
      });
      expect(s.w.released).toBe(1);
    }
    const refused = setup({
      briefId: null,
      inputs: { inputs: readyInputs(), outcome: "loaded" },
      pin: "invalid_request",
    });
    await expect(
      prepareAutonomousFitJudgeReplayBrief(refused.deps, { replayId }),
    ).rejects.toThrow("autonomous_fit_judge_replay_brief_pin_refused");
    expect(refused.w.released).toBeGreaterThanOrEqual(1);
  });

  it("throws, releasing the claim, when the sources changed or the store refused", async () => {
    for (const [save, message] of [
      [
        { outcome: "sources_changed" },
        "autonomous_fit_judge_replay_brief_sources_changed",
      ],
      [
        { outcome: "fingerprint_conflict" },
        "autonomous_fit_judge_replay_brief_store_refused",
      ],
    ] as const) {
      const s = setup({
        briefId: null,
        inputs: { inputs: readyInputs(), outcome: "loaded" },
        save,
      });
      await expect(
        prepareAutonomousFitJudgeReplayBrief(s.deps, { replayId }),
      ).rejects.toThrow(message);
      expect(s.w.released).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("finalizeAutonomousFitJudgeReplay", () => {
  it("claims once more and ends the replay with its stop reason", async () => {
    const w = world([]);
    expect(
      await finalizeAutonomousFitJudgeReplay(w.doors, {
        replayId,
        stopReason: "brief_not_ready",
      }),
    ).toEqual({
      invalid: 1,
      judged: 2,
      notReached: 3,
      outcome: "finalized",
      retryAt: null,
      skipped: 4,
    });
    expect(w.doors.finalizeAutonomousFitJudgeReplay).toHaveBeenCalledWith({
      claimToken,
      replayId,
      stopReason: "brief_not_ready",
    });
  });

  it("answers busy, stale and not found without finalizing, and throws on a refusal", async () => {
    const busy = world([], { claim: "busy" });
    expect(
      await finalizeAutonomousFitJudgeReplay(busy.doors, {
        replayId,
        stopReason: null,
      }),
    ).toMatchObject({ outcome: "busy", retryAt: "2026-11-30T10:05:00.000Z" });
    for (const claim of ["stale", "not_found"] as const) {
      const w = world([], { claim });
      expect(
        await finalizeAutonomousFitJudgeReplay(w.doors, {
          replayId,
          stopReason: null,
        }),
      ).toMatchObject({ outcome: claim });
      expect(w.doors.finalizeAutonomousFitJudgeReplay).not.toHaveBeenCalled();
    }
    const refused = world([]);
    refused.doors.finalizeAutonomousFitJudgeReplay = vi.fn(async () => ({
      outcome: "invalid_request" as const,
    }));
    await expect(
      finalizeAutonomousFitJudgeReplay(refused.doors, {
        replayId,
        stopReason: null,
      }),
    ).rejects.toThrow("autonomous_fit_judge_replay_finalize_refused");
  });
});

/** Inputs that build a brief: an approved Role Brain with a band and a must-have, and a Company Brain. */
function readyInputs() {
  return {
    clientStage: {
      fundingTotalUsd: null,
      growthBasisPoints: null,
      headcount: 50,
      latestRound: null,
      lockVersion: 1,
    },
    companyBrain: {
      items: [{ ordinal: 0, section: "what_they_do", text: "Card payments" }],
      versionId: id(71),
    },
    role: { companyId: id(90), id: id(91), title: "Payments Engineer" },
    roleBrain: {
      items: [
        {
          ordinal: 0,
          section: "must_have",
          sourceKey: "must_have:1",
          text: "Runs payment systems",
        },
      ],
      seniorityBand: band,
      state: "approved",
      versionId: id(72),
    },
  };
}
