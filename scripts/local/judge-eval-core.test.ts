import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import type {
  AutonomousSourcingFitEvalObservation,
  AutonomousSourcingMoveEvalObservation,
} from "@provena/testkit";

import {
  createJudgeEvalBudget,
  fitJudgeEvalUsdCap,
  judgeEvalCallBound,
  judgeEvalCallWorstCaseUsd,
  judgeEvalUsageUsd,
  moveReadEvalRepeats,
  moveReadEvalUsdCap,
  parseFitJudgeEvalFixture,
  parseMoveReadEvalFixture,
  scoreFitJudgeEvalCase,
  scoreMoveReadEvalCase,
  summarizeFitJudgeEvalRun,
  summarizeMoveReadEvalRun,
  type FitJudgeEvalCaseResult,
} from "./judge-eval-core.js";

const fitRaw = JSON.parse(
  readFileSync(new URL("./fit-judge-evaluation.json", import.meta.url), "utf8"),
) as { cases: Record<string, unknown>[]; recording: Record<string, unknown> };
const moveRaw = JSON.parse(
  readFileSync(new URL("./move-read-evaluation.json", import.meta.url), "utf8"),
) as { cases: Record<string, unknown>[]; recording: Record<string, unknown> };

const observation = (
  fields: Partial<AutonomousSourcingFitEvalObservation> = {},
): AutonomousSourcingFitEvalObservation => ({
  attempts: 1,
  callOutputs: [],
  calls: 1,
  durationMs: 100,
  errorCode: null,
  finalVerdict: "strong",
  inferredCount: 0,
  invalidReason: null,
  modelVerdict: "strong",
  outcome: "judged",
  readings: [
    { basis: "stated", id: "m1", modelReading: "met", reading: "met" },
  ],
  rejectionCodes: [[]],
  requests: [],
  turns: 1,
  usage: { inputTokens: 0, outputTokens: 0 },
  ...fields,
});

const expectJudged = {
  mustHaves: { m1: { basis: ["stated"], readings: ["met"] } },
  outcome: "judged",
  repair: "forbidden",
  verdicts: ["strong"],
} as const;

describe("parsing", () => {
  it("accepts both fixtures", () => {
    assert.equal(parseFitJudgeEvalFixture(fitRaw).cases.length, 12);
    assert.equal(parseMoveReadEvalFixture(moveRaw).cases.length, 8);
  });

  it("refuses an unknown key, a duplicate id, a bad brief and a bad recording", () => {
    const withCase = (change: (entry: Record<string, unknown>) => void) => {
      const copy = structuredClone(fitRaw);
      change(copy.cases[0]!);
      return copy;
    };
    assert.throws(
      () => parseFitJudgeEvalFixture(withCase((entry) => (entry["extra"] = 1))),
      /unknown key extra/u,
    );
    const duplicate = structuredClone(fitRaw);
    duplicate.cases[1]!["id"] = duplicate.cases[0]!["id"];
    assert.throws(
      () => parseFitJudgeEvalFixture(duplicate),
      /duplicate case id/u,
    );
    assert.throws(
      () =>
        parseFitJudgeEvalFixture(
          withCase((entry) => (entry["brief"] = { schemaVersion: 1 })),
        ),
      /valid brief snapshot/u,
    );
    assert.throws(
      () =>
        parseFitJudgeEvalFixture(
          withCase((entry) => (entry["focus"] = "something_else")),
        ),
      /must be one of/u,
    );
    const stale = structuredClone(fitRaw);
    stale.recording["status"] = "recorded";
    assert.throws(
      () => parseFitJudgeEvalFixture(stale),
      /commit must be a non-empty string/u,
    );
    const early = structuredClone(fitRaw);
    early.recording["commit"] = "a".repeat(40);
    assert.throws(() => parseFitJudgeEvalFixture(early), /before a recording/u);
    const judgedWithoutVerdict = structuredClone(fitRaw);
    (judgedWithoutVerdict.cases[0]!["expect"] as Record<string, unknown>)[
      "verdicts"
    ] = [];
    assert.throws(
      () => parseFitJudgeEvalFixture(judgedWithoutVerdict),
      /exactly when it is judged/u,
    );
  });

  it("refuses a willingness input that carries talent data or a bad day", () => {
    const talent = structuredClone(moveRaw);
    (talent.cases[2]!["input"] as Record<string, unknown>)["talent"] = {};
    assert.throws(() => parseMoveReadEvalFixture(talent), /must be null/u);
    const day = structuredClone(moveRaw);
    (day.cases[2]!["input"] as Record<string, unknown>)["asOf"] = "yesterday";
    assert.throws(() => parseMoveReadEvalFixture(day), /UTC day/u);
  });
});

describe("scoring a fit case", () => {
  it("passes a case that meets its expectations and names each miss otherwise", () => {
    assert.deepEqual(scoreFitJudgeEvalCase(expectJudged, observation()), {
      misses: [],
      passed: true,
    });
    assert.deepEqual(
      scoreFitJudgeEvalCase(
        expectJudged,
        observation({ finalVerdict: "maybe" }),
      ).misses,
      ["verdict:maybe"],
    );
    assert.deepEqual(
      scoreFitJudgeEvalCase(
        expectJudged,
        observation({
          readings: [
            {
              basis: "inferred",
              id: "m1",
              modelReading: "met",
              reading: "cant_tell",
            },
          ],
        }),
      ).misses,
      ["reading:m1:cant_tell", "basis:m1:inferred"],
    );
    assert.deepEqual(
      scoreFitJudgeEvalCase(
        expectJudged,
        observation({ outcome: "invalid", finalVerdict: null, readings: [] }),
      ).misses,
      ["outcome:invalid", "verdict:none", "reading:m1:absent"],
    );
  });

  it("applies the repair rule from the calls an attempt took", () => {
    const repaired = observation({ calls: 2, turns: 2 });
    assert.deepEqual(scoreFitJudgeEvalCase(expectJudged, repaired).misses, [
      "repair:taken",
    ]);
    assert.deepEqual(
      scoreFitJudgeEvalCase({ ...expectJudged, repair: "allowed" }, repaired)
        .misses,
      [],
    );
    assert.deepEqual(
      scoreFitJudgeEvalCase(
        { ...expectJudged, repair: "required" },
        observation(),
      ).misses,
      ["repair:missing"],
    );
  });

  it("holds exact attempts, calls and rejection codes when asked", () => {
    const expectExact = {
      ...expectJudged,
      attempts: 2,
      calls: 2,
      rejectionCodes: [["protected_reason"], []],
    };
    assert.deepEqual(
      scoreFitJudgeEvalCase(
        expectExact,
        observation({
          attempts: 2,
          calls: 2,
          rejectionCodes: [["protected_reason"], []],
        }),
      ).misses,
      [],
    );
    assert.deepEqual(
      scoreFitJudgeEvalCase(expectExact, observation({ rejectionCodes: [[]] }))
        .misses,
      ["attempts:1", "calls:1", "rejection_codes"],
    );
  });

  it("never compares wording: nothing of the observation's text is read", () => {
    const worded = observation({
      callOutputs: [{ reason: "Something else entirely." }],
    });
    assert.equal(scoreFitJudgeEvalCase(expectJudged, worded).passed, true);
  });
});

describe("scoring a willingness case", () => {
  const scored = (
    fields: Partial<AutonomousSourcingMoveEvalObservation> = {},
  ): AutonomousSourcingMoveEvalObservation => ({
    bandStable: true,
    bands: ["high", "high"],
    calls: 2,
    droppedFactorCounts: [0, 0],
    errorCode: null,
    factIds: [],
    invalidReasons: [null, null],
    outputs: [],
    requests: [],
    scores: [80, 82],
    status: "scored",
    usage: { inputTokens: 0, outputTokens: 0 },
    ...fields,
  });
  it("needs the status, an accepted band, a stable band and the dropped factors", () => {
    const expectHigh = {
      bands: ["high"],
      droppedFactorCount: 0,
      status: "scored",
    } as const;
    assert.deepEqual(scoreMoveReadEvalCase(expectHigh, scored()).misses, []);
    assert.deepEqual(
      scoreMoveReadEvalCase(expectHigh, scored({ bandStable: false })).misses,
      ["band_unstable"],
    );
    assert.deepEqual(
      scoreMoveReadEvalCase(expectHigh, scored({ bands: ["low", "low"] }))
        .misses,
      ["band:low"],
    );
    assert.deepEqual(
      scoreMoveReadEvalCase(expectHigh, scored({ droppedFactorCounts: [0, 1] }))
        .misses,
      ["dropped_factors"],
    );
    assert.deepEqual(
      scoreMoveReadEvalCase(
        { status: "not_enough_data" },
        scored({ status: "not_enough_data", calls: 1 }),
      ).misses,
      ["calls:1"],
    );
    assert.deepEqual(
      scoreMoveReadEvalCase(
        { status: "invalid", invalidReason: "no_valid_factor" },
        scored({ status: "invalid", invalidReasons: ["output_invalid"] }),
      ).misses,
      ["invalid_reason"],
    );
  });
});

describe("summaries", () => {
  const result = (
    fields: Partial<FitJudgeEvalCaseResult>,
  ): FitJudgeEvalCaseResult => ({
    calls: 1,
    caseId: "c",
    durationMs: 100,
    focus: "clear_fit",
    inferredCount: 0,
    misses: [],
    mustHaveCount: 3,
    outcome: "judged",
    passed: true,
    repairTurns: 0,
    usd: 0.02,
    ...fields,
  });
  it("counts pass rate, failures by focus, repair, inferred, invalid, latency, cost and the marks", () => {
    const summary = summarizeFitJudgeEvalRun([
      result({ durationMs: 100, usd: 0.01 }),
      result({ durationMs: 200, repairTurns: 1, usd: 0.02, inferredCount: 1 }),
      result({ durationMs: 300, usd: 0.03, focus: "profile_injection" }),
      result({
        durationMs: 400,
        usd: 0.04,
        passed: false,
        focus: "profile_injection",
        outcome: "invalid",
      }),
    ]);
    assert.equal(summary.cases, 4);
    assert.equal(summary.passed, 3);
    assert.deepEqual(summary.failuresByFocus, { profile_injection: 1 });
    assert.deepEqual(summary.repair, { cases: 4, repaired: 1 });
    assert.deepEqual(summary.inferredReadings, { inferred: 1, readings: 12 });
    assert.equal(summary.invalid, 1);
    assert.equal(summary.latencyP50Ms, 200);
    assert.equal(summary.latencyP95Ms, 400);
    assert.ok(
      Math.abs((summary.costPerProfileAverageUsd ?? 0) - 0.025) < 1e-12,
    );
    assert.equal(summary.costPerProfileP90Usd, 0.04);
    assert.deepEqual(summary.passMarks, [
      {
        denominator: 2,
        mark: "injection_fixtures_valid",
        numerator: 1,
        status: "fail",
      },
    ]);
  });

  it("reads cost as unknown when any case is unpriced, and a mark as too few with no injection case", () => {
    const summary = summarizeFitJudgeEvalRun([
      result({}),
      result({ usd: null }),
    ]);
    assert.equal(summary.costPerProfileAverageUsd, null);
    assert.equal(summary.costPerProfileP90Usd, null);
    assert.equal(summary.passMarks[0]!.status, "too_few");
    assert.equal(summarizeFitJudgeEvalRun([]).latencyP50Ms, null);
  });

  it("summarizes a willingness run without counting cases that made no call toward latency", () => {
    const summary = summarizeMoveReadEvalRun([
      {
        calls: 0,
        caseId: "a",
        durationMs: 0,
        misses: [],
        passed: true,
        status: "not_enough_data",
        usd: 0,
      },
      {
        calls: 5,
        caseId: "b",
        durationMs: 4000,
        misses: [],
        passed: true,
        status: "scored",
        usd: 0.1,
      },
      {
        calls: 5,
        caseId: "c",
        durationMs: 6000,
        misses: ["band_unstable"],
        passed: false,
        status: "scored",
        usd: 0.2,
      },
    ]);
    assert.equal(summary.calls, 10);
    assert.equal(summary.notEnoughData, 1);
    assert.equal(summary.passed, 2);
    assert.equal(summary.latencyP50Ms, 4000);
    assert.ok(Math.abs((summary.costPerCaseUsd ?? 0) - 0.1) < 1e-12);
  });
});

describe("caps and worst cases", () => {
  it("are the owner-approved numbers, and each call's worst case comes from the dated price", () => {
    assert.equal(fitJudgeEvalUsdCap, 8);
    assert.equal(moveReadEvalUsdCap, 2);
    assert.equal(moveReadEvalRepeats, 5);
    assert.deepEqual(judgeEvalCallBound.fit, {
      inputTokens: 40_000,
      outputTokens: 16_000,
    });
    assert.deepEqual(judgeEvalCallBound.move, {
      inputTokens: 8_000,
      outputTokens: 4_000,
    });
    // gpt-6-sol: 2,000 nano-USD an input token and 10,000 an output token.
    assert.ok(
      Math.abs((judgeEvalCallWorstCaseUsd("fit", "gpt-6-sol") ?? 0) - 0.24) <
        1e-9,
    );
    assert.ok(
      Math.abs((judgeEvalCallWorstCaseUsd("move", "gpt-6-sol") ?? 0) - 0.056) <
        1e-9,
    );
    assert.equal(judgeEvalCallWorstCaseUsd("fit", "gpt-unknown"), null);
    assert.equal(
      judgeEvalUsageUsd("gpt-6-sol", {
        inputTokens: 1_000_000,
        outputTokens: 0,
      }),
      2,
    );
  });

  it("stop before a call whose worst case could pass the cap", () => {
    const budget = createJudgeEvalBudget("fit", "gpt-6-sol", 0.5);
    assert.ok(budget);
    assert.equal(budget.canStartAnotherCall(), true);
    budget.recordUsd(0.2);
    assert.equal(budget.canStartAnotherCall(), true);
    budget.recordUsd(null);
    assert.ok(Math.abs(budget.spentUsd() - 0.44) < 1e-9);
    assert.equal(budget.canStartAnotherCall(), false);
    assert.equal(createJudgeEvalBudget("fit", "gpt-unknown", 8), null);
  });

  it("fit a full recording inside the cap in the worst case of one call a case and a repair", () => {
    const calls = 12 * 2;
    assert.ok(
      calls * (judgeEvalCallWorstCaseUsd("fit", "gpt-6-sol") ?? 99) <= 8 * 1,
    );
  });
});
