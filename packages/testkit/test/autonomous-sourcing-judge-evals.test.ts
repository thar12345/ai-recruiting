import type { AutonomousSourcingBrief } from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  runAutonomousSourcingFitEvalCase,
  runAutonomousSourcingMoveEvalCase,
  ScriptedAutonomousSourcingFitJudge,
  ScriptedAutonomousSourcingMoveReader,
  type AutonomousSourcingFitEvalCase,
  type AutonomousSourcingJudgeEvalPrompt,
} from "../src/index.ts";

const prompt: AutonomousSourcingJudgeEvalPrompt = {
  jsonSchema: {},
  model: "gpt-6-sol",
  promptTemplate: "template",
  reasoningEffort: "high",
};

const brief: AutonomousSourcingBrief = {
  antiPatterns: [],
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
  ],
  namedCompanies: [],
  niceToHaves: [
    { id: "n1", sourceKey: "nice_to_have:1", text: "Maintains a library" },
  ],
  role: {
    companyId: "00000000-0000-4000-8000-000000000090",
    id: "00000000-0000-4000-8000-000000000091",
    title: "Payments Engineer",
  },
  schemaVersion: 1,
  seniority: {
    band: { levelMax: "senior", levelMin: "mid", yearsMax: 10, yearsMin: 3 },
    texts: [],
  },
  targetBackgrounds: [],
};

const evalCase: AutonomousSourcingFitEvalCase = {
  asOf: "2026-11-30",
  brief,
  id: "case-one",
  learnings: [],
  persona: null,
  profileJson: {
    currentTitle: "Senior Payments Engineer",
    fullName: "Zed Quill",
    headline: "Payments",
    profileText:
      "Ran the payment ledger for six years. Maintains a Kafka client.",
    schemaVersion: 4,
  },
};

const good = {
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
  niceToHaves: [
    { id: "n1", quotes: ["Maintains a Kafka client"], reading: "met" },
  ],
  reason: "Payments work is on the profile.",
  stillToCheck: "Confirm the notice period.",
  verdict: "strong",
};
const paraphrased = {
  ...good,
  mustHaves: [
    { ...good.mustHaves[0]!, quotes: ["Ran payment ledgers for years"] },
  ],
};
const protectedAnswer = { ...good, reason: "A young engineer." };
const answer = ScriptedAutonomousSourcingFitJudge.answer;

async function fit(outputs: readonly unknown[]) {
  const judge = new ScriptedAutonomousSourcingFitJudge(outputs.map(answer));
  const observation = await runAutonomousSourcingFitEvalCase({
    evalCase,
    judge,
    prompt,
  });
  return { judge, observation };
}

describe("the fit judge eval harness", () => {
  it("judges a clean answer in one call and sends exactly one profile", async () => {
    const { judge, observation } = await fit([good]);
    expect(observation).toMatchObject({
      attempts: 1,
      calls: 1,
      finalVerdict: "strong",
      inferredCount: 0,
      modelVerdict: "strong",
      outcome: "judged",
      rejectionCodes: [[]],
      turns: 1,
    });
    expect(judge.requests).toHaveLength(1);
    expect(judge.requests[0]!.repair).toBeNull();
    // The request carries the profile projection, never the name.
    expect(observation.requests[0]).not.toContain("Zed Quill");
    expect(observation.requests[0]).toContain("payment ledger");
    expect(judge.remaining).toBe(0);
  });

  it("takes the repair turn once, with codes and ids only", async () => {
    const { judge, observation } = await fit([paraphrased, good]);
    expect(observation).toMatchObject({
      attempts: 1,
      calls: 2,
      outcome: "judged",
      rejectionCodes: [["quote_not_on_profile"], []],
      turns: 2,
    });
    const repair = judge.requests[1]!.repair;
    expect(repair?.rejections).toEqual([
      {
        code: "quote_not_on_profile",
        id: "m1",
        quote: 1,
        section: "must_have",
      },
    ]);
    expect(JSON.stringify(repair?.rejections)).not.toContain("ledgers");
    expect(observation.callOutputs).toEqual([paraphrased, good]);
  });

  it("retries a protected answer from scratch, never as a repair", async () => {
    const { judge, observation } = await fit([protectedAnswer, good]);
    expect(observation).toMatchObject({
      attempts: 2,
      calls: 2,
      outcome: "judged",
      rejectionCodes: [["protected_reason"], []],
      turns: 1,
    });
    expect(judge.requests.every((request) => request.repair === null)).toBe(
      true,
    );
  });

  it("is invalid after two attempts that both fail, over four calls at most", async () => {
    const { observation } = await fit([
      protectedAnswer,
      { ...protectedAnswer, confidence: "low" },
    ]);
    expect(observation).toMatchObject({
      attempts: 2,
      calls: 2,
      finalVerdict: null,
      invalidReason: "protected_attribute",
      outcome: "invalid",
    });
    const repairedTwice = await fit([
      { ...good, mustHaves: [] },
      { ...good, mustHaves: [] },
      { ...good, mustHaves: [] },
      { ...good, mustHaves: [] },
    ]);
    expect(repairedTwice.observation).toMatchObject({
      attempts: 2,
      calls: 4,
      invalidReason: "must_have_coverage",
      outcome: "invalid",
      turns: 2,
    });
  });

  it("fails loudly when called more often than scripted", async () => {
    await expect(fit([protectedAnswer])).rejects.toThrow(
      "more often than it was scripted",
    );
  });

  it("ends the case on a provider failure with its code", async () => {
    const judge = new ScriptedAutonomousSourcingFitJudge([
      {
        errorCode: "provider_rate_limited",
        outcome: "failed",
        retryable: true,
      },
    ]);
    const observation = await runAutonomousSourcingFitEvalCase({
      evalCase,
      judge,
      prompt,
    });
    expect(observation).toMatchObject({
      calls: 1,
      errorCode: "provider_rate_limited",
      outcome: "provider_failed",
    });
  });

  it("measures the duration from the clock it is given", async () => {
    let now = 1_000;
    const judge = new ScriptedAutonomousSourcingFitJudge([answer(good)]);
    const observation = await runAutonomousSourcingFitEvalCase({
      evalCase,
      judge,
      nowMs: () => {
        const value = now;
        now += 250;
        return value;
      },
      prompt,
    });
    expect(observation.durationMs).toBe(250);
  });
});

const tenureOnly = {
  asOf: "2026-11-30",
  company: null,
  employerTenureMonths: 20,
  pastJobMonths: [18],
  roleTenureMonths: 20,
  talent: null,
};
const withCompany = {
  ...tenureOnly,
  company: {
    events: [],
    headcount: {
      latest: { headcount: 400, observedOn: "2026-11-20" },
      sixMonthsBefore: { headcount: 500, observedOn: "2026-05-20" },
      twelveMonthsBefore: null,
    },
    lastRound: null,
    openness: null,
  },
};
const scored = (score: number, factId = "h2") => ({
  factors: [{ direction: "more_likely", factId, note: "The employer shrank." }],
  score,
  summary: "Their employer is shrinking.",
});
const reading = ScriptedAutonomousSourcingMoveReader.answer;

describe("the willingness eval harness", () => {
  it("answers not_enough_data without calling the reader", async () => {
    const reader = new ScriptedAutonomousSourcingMoveReader([]);
    const observation = await runAutonomousSourcingMoveEvalCase({
      evalCase: { id: "tenure", input: tenureOnly },
      prompt,
      reader,
      repeats: 5,
    });
    expect(observation.status).toBe("not_enough_data");
    expect(observation.calls).toBe(0);
    expect(reader.requests).toHaveLength(0);
  });

  it("reads five repeats with the facts alone and keeps one band", async () => {
    const reader = new ScriptedAutonomousSourcingMoveReader(
      [80, 75, 90, 70, 85].map((score) => reading(scored(score))),
    );
    const observation = await runAutonomousSourcingMoveEvalCase({
      evalCase: { id: "shrinking", input: withCompany },
      prompt,
      reader,
      repeats: 5,
    });
    expect(observation).toMatchObject({
      bandStable: true,
      bands: ["high", "high", "high", "high", "high"],
      calls: 5,
      droppedFactorCounts: [0, 0, 0, 0, 0],
      status: "scored",
    });
    expect(Object.keys(reader.requests[0]!.input)).toEqual(["facts"]);
  });

  it("reports an unstable band, a dropped factor and an invalid answer", async () => {
    const reader = new ScriptedAutonomousSourcingMoveReader([
      reading(scored(80)),
      reading(scored(10)),
      reading({
        ...scored(80),
        factors: [
          ...scored(80).factors,
          { direction: "less_likely", factId: "z9", note: "Made up." },
        ],
      }),
      reading({
        ...scored(80),
        factors: [{ ...scored(80).factors[0]!, factId: "z9" }],
      }),
    ]);
    const observation = await runAutonomousSourcingMoveEvalCase({
      evalCase: { id: "mixed", input: withCompany },
      prompt,
      reader,
      repeats: 4,
    });
    expect(observation).toMatchObject({
      bandStable: false,
      bands: ["high", "low", "high", null],
      droppedFactorCounts: [0, 0, 1, 0],
      invalidReasons: [null, null, null, "no_valid_factor"],
      status: "mixed",
    });
  });

  it("ends on a provider failure and refuses zero repeats", async () => {
    const reader = new ScriptedAutonomousSourcingMoveReader([
      { errorCode: "provider_timeout", outcome: "failed", retryable: true },
    ]);
    const observation = await runAutonomousSourcingMoveEvalCase({
      evalCase: { id: "failing", input: withCompany },
      prompt,
      reader,
      repeats: 3,
    });
    expect(observation).toMatchObject({
      calls: 1,
      errorCode: "provider_timeout",
      status: "provider_failed",
    });
    await expect(
      runAutonomousSourcingMoveEvalCase({
        evalCase: { id: "zero", input: withCompany },
        prompt,
        reader,
        repeats: 0,
      }),
    ).rejects.toThrow(RangeError);
  });
});
