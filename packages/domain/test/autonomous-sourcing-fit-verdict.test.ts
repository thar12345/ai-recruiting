import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/fit-verdict.vectors.json" with { type: "json" };
import {
  autonomousSourcingFitAbsencePhrases,
  autonomousSourcingFitBases,
  autonomousSourcingFitConfidences,
  autonomousSourcingFitJudgeInvalidReasons,
  autonomousSourcingFitRejectionCodes,
  autonomousSourcingFitRepairRequest,
  autonomousSourcingReadings,
  autonomousSourcingSeniorityFits,
  autonomousSourcingVerdicts,
  isAutonomousSourcingFitJudgementBounded,
  resolveAutonomousSourcingFitAnswer,
  type AutonomousSourcingFitJudgeAnswer,
  type AutonomousSourcingFitResolution,
  type AutonomousSourcingFitStoredJudgement,
  type AutonomousSourcingSeniorityFit,
  type AutonomousSourcingVerdict,
} from "../src/index.js";

type AnswerVector = (typeof vectors.answers)[number];

const verdictRank: Record<AutonomousSourcingVerdict, number> = {
  maybe: 1,
  no: 0,
  strong: 2,
};

function resolve(
  entry: AnswerVector,
  overrides: Partial<AutonomousSourcingFitJudgeAnswer> = {},
): AutonomousSourcingFitResolution {
  return resolveAutonomousSourcingFitAnswer({
    answer: {
      ...(entry.answer as AutonomousSourcingFitJudgeAnswer),
      ...overrides,
    },
    brief: {
      antiPatternIds: entry.brief.antiPatterns,
      mustHaveIds: entry.brief.mustHaves,
      niceToHaveIds: entry.brief.niceToHaves,
    },
    mentionsProtectedAttribute: (text) =>
      (entry.protectedTexts as readonly string[]).includes(text),
    profileTexts: entry.profileTexts,
    seniorityFit: entry.seniorityFit as AutonomousSourcingSeniorityFit | null,
  });
}

function storedFrom(
  entry: AnswerVector,
  resolution: AutonomousSourcingFitResolution,
): AutonomousSourcingFitStoredJudgement {
  if (resolution.outcome !== "judged") {
    throw new Error("Only a judged resolution has a stored shape.");
  }
  return {
    antiPatternHits: resolution.antiPatternHits.map((hit) => ({
      key: hit.id,
      quotes: hit.quotes,
    })),
    confidence: resolution.confidence,
    finalVerdict: resolution.finalVerdict,
    fitRank: resolution.fitRank,
    modelVerdict: resolution.modelVerdict,
    mustHaves: resolution.mustHaves.map((reading) => ({
      basis: reading.basis,
      inference: reading.inference,
      key: reading.id,
      modelReading: reading.modelReading,
      quotes: reading.quotes,
      reading: reading.reading,
    })),
    niceToHaves: resolution.niceToHaves.map((reading) => ({
      key: reading.id,
      modelReading: reading.modelReading,
      quotes: reading.quotes,
      reading: reading.reading,
    })),
    seniorityFit: entry.seniorityFit as AutonomousSourcingSeniorityFit | null,
  };
}

const judgedEntries = vectors.answers.filter(
  (entry) => entry.expected.outcome === "judged",
);

describe("autonomous sourcing fit verdict", () => {
  it("has the vectors this suite expects", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(vectors.answers.length).toBeGreaterThanOrEqual(60);
    expect(vectors.bounds.length).toBeGreaterThanOrEqual(50);
    const names = vectors.answers.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(vectors.answers)("$name", (entry) => {
    const resolution = resolve(entry);
    expect(resolution).toEqual(entry.expected);
    expect(autonomousSourcingFitRepairRequest(resolution)).toEqual(
      entry.expectedRepair === null
        ? null
        : { rejections: entry.expectedRepair },
    );
  });

  it("uses every rejection code the contracts can raise from an answer", () => {
    const seen = new Set(
      vectors.answers.flatMap((entry) =>
        entry.expected.rejections.map((rejection) => rejection.code),
      ),
    );
    // `output_invalid` has no valid wire answer to carry it; the contracts
    // test covers it with malformed output.
    const missing = autonomousSourcingFitRejectionCodes.filter(
      (code) => code !== "output_invalid" && !seen.has(code),
    );
    expect(missing).toEqual([]);
  });

  it("uses every invalid reason an answer can have", () => {
    const seen = new Set(
      vectors.answers.flatMap((entry) =>
        entry.expected.outcome === "invalid"
          ? [entry.expected.invalidReason]
          : [],
      ),
    );
    const missing = autonomousSourcingFitJudgeInvalidReasons.filter(
      (reason) => reason !== "output_invalid" && !seen.has(reason),
    );
    expect(missing).toEqual([]);
  });

  it("covers every basis, reading, verdict and seniority fit", () => {
    const bases = new Set<string>();
    const readings = new Set<string>();
    for (const entry of vectors.answers) {
      for (const mustHave of entry.answer.mustHaves) {
        bases.add(mustHave.basis);
        readings.add(mustHave.reading);
      }
    }
    expect([...bases].sort()).toEqual([...autonomousSourcingFitBases].sort());
    expect([...readings].sort()).toEqual(
      [...autonomousSourcingReadings].sort(),
    );
    expect(
      new Set(judgedEntries.map((entry) => entry.expected.finalVerdict)),
    ).toEqual(new Set(autonomousSourcingVerdicts));
    expect(
      new Set(
        vectors.answers.map((entry) => entry.seniorityFit).filter(Boolean),
      ),
    ).toEqual(new Set(autonomousSourcingSeniorityFits));
    expect(vectors.answers.some((entry) => entry.seniorityFit === null)).toBe(
      true,
    );
  });

  it("covers every absence phrase", () => {
    for (const phrase of autonomousSourcingFitAbsencePhrases) {
      const probe = resolveAutonomousSourcingFitAnswer({
        answer: {
          antiPatterns: [],
          confidence: "high",
          mustHaves: [
            {
              basis: "inferred",
              id: "m1",
              inference: `The profile says: ${phrase.toUpperCase()}.`,
              quotes: ["Staff Backend Engineer at Acme Payments"],
              reading: "not_met",
            },
          ],
          niceToHaves: [],
          reason: "Probe.",
          stillToCheck: "Probe.",
          verdict: "strong",
        },
        brief: {
          antiPatternIds: [],
          mustHaveIds: ["m1"],
          niceToHaveIds: [],
        },
        mentionsProtectedAttribute: () => false,
        profileTexts: ["Staff Backend Engineer at Acme Payments"],
        seniorityFit: null,
      });
      expect(probe).toMatchObject({
        mustHaves: [{ reading: "cant_tell" }],
        rejections: [{ code: "not_met_from_silence" }],
      });
    }
  });

  it("passes the reason, still-to-check line and confidence through unchanged", () => {
    for (const confidence of autonomousSourcingFitConfidences) {
      for (const entry of judgedEntries) {
        const resolution = resolve(entry, { confidence });
        if (resolution.outcome !== "judged") throw new Error(entry.name);
        expect(resolution.confidence).toBe(confidence);
        expect(resolution.reason).toBe(entry.answer.reason);
        expect(resolution.stillToCheck).toBe(entry.answer.stillToCheck);
      }
    }
  });

  it("never raises the model's verdict", () => {
    for (const entry of judgedEntries) {
      for (const verdict of autonomousSourcingVerdicts) {
        const resolution = resolve(entry, { verdict });
        if (resolution.outcome !== "judged") throw new Error(entry.name);
        expect(verdictRank[resolution.finalVerdict]).toBeLessThanOrEqual(
          verdictRank[resolution.modelVerdict],
        );
        expect(resolution.modelVerdict).toBe(verdict);
      }
    }
  });

  it("never lets fitRank change a verdict", () => {
    for (const entry of judgedEntries) {
      const baseline = resolve(entry);
      if (baseline.outcome !== "judged") throw new Error(entry.name);
      for (const reading of ["met", "not_met", "cant_tell"] as const) {
        const resolution = resolve(entry, {
          niceToHaves: entry.answer.niceToHaves.map((niceToHave) => ({
            ...niceToHave,
            quotes: [entry.profileTexts[1]!.slice(0, 20)],
            reading,
          })),
        });
        if (resolution.outcome !== "judged") throw new Error(entry.name);
        expect(resolution.finalVerdict).toBe(baseline.finalVerdict);
        expect(resolution.seniorityCapped).toBe(baseline.seniorityCapped);
        expect(resolution.fitRank).toBe(
          resolution.niceToHaves.filter((item) => item.reading === "met")
            .length,
        );
      }
    }
  });

  it("keeps only readings whose every quote is valid, and only valid quotes", () => {
    for (const entry of judgedEntries) {
      const resolution = resolve(entry);
      if (resolution.outcome !== "judged") throw new Error(entry.name);
      for (const reading of [
        ...resolution.mustHaves,
        ...resolution.niceToHaves,
      ]) {
        if (reading.reading !== "cant_tell") {
          expect(reading.quotes.length).toBeGreaterThan(0);
          expect(reading.reading).toBe(reading.modelReading);
        }
        for (const quote of reading.quotes) {
          expect(entry.protectedTexts).not.toContain(quote);
        }
      }
    }
  });

  it("projects every judged vector to a stored judgement the bound accepts", () => {
    for (const entry of judgedEntries) {
      const resolution = resolve(entry);
      expect(
        isAutonomousSourcingFitJudgementBounded(storedFrom(entry, resolution)),
      ).toBe(true);
    }
  });

  it("returns frozen results", () => {
    for (const entry of vectors.answers) {
      const resolution = resolve(entry);
      expect(Object.isFrozen(resolution)).toBe(true);
      expect(Object.isFrozen(resolution.rejections)).toBe(true);
      for (const rejection of resolution.rejections) {
        expect(Object.isFrozen(rejection)).toBe(true);
      }
      if (resolution.outcome === "judged") {
        expect(Object.isFrozen(resolution.mustHaves)).toBe(true);
        expect(Object.isFrozen(resolution.niceToHaves)).toBe(true);
        expect(Object.isFrozen(resolution.antiPatternHits)).toBe(true);
        for (const reading of resolution.mustHaves) {
          expect(Object.isFrozen(reading)).toBe(true);
          expect(Object.isFrozen(reading.quotes)).toBe(true);
        }
      }
      const repair = autonomousSourcingFitRepairRequest(resolution);
      if (repair !== null) expect(Object.isFrozen(repair)).toBe(true);
    }
  });

  it("puts no profile text or quote in a repair request", () => {
    for (const entry of vectors.answers) {
      const repair = autonomousSourcingFitRepairRequest(resolve(entry));
      if (repair === null) continue;
      const serialised = JSON.stringify(repair);
      for (const text of entry.profileTexts) {
        expect(serialised).not.toContain(text);
      }
      for (const mustHave of entry.answer.mustHaves) {
        for (const quote of mustHave.quotes) {
          expect(serialised).not.toContain(quote);
        }
      }
    }
  });

  it("treats an anti-pattern hit with no quote as unverified", () => {
    const resolution = resolveAutonomousSourcingFitAnswer({
      answer: {
        antiPatterns: [{ id: "a1", quotes: [] }],
        confidence: "high",
        mustHaves: [],
        niceToHaves: [],
        reason: "Probe.",
        stillToCheck: "Probe.",
        verdict: "strong",
      },
      brief: { antiPatternIds: ["a1"], mustHaveIds: [], niceToHaveIds: [] },
      mentionsProtectedAttribute: () => false,
      profileTexts: ["Staff Backend Engineer at Acme Payments"],
      seniorityFit: null,
    });
    expect(resolution).toMatchObject({
      antiPatternHits: [],
      finalVerdict: "maybe",
      rejections: [
        {
          code: "reading_without_quote",
          id: "a1",
          quote: null,
          section: "anti_pattern",
        },
      ],
    });
  });

  it("gives no repair request to output that failed the schema", () => {
    expect(
      autonomousSourcingFitRepairRequest({
        invalidReason: "output_invalid",
        outcome: "invalid",
        rejections: [
          { code: "output_invalid", id: null, quote: null, section: "answer" },
        ],
      }),
    ).toBeNull();
  });
});

describe("autonomous sourcing fit judgement bound", () => {
  it.each(vectors.bounds)("$rule: $name", (entry) => {
    expect(
      isAutonomousSourcingFitJudgementBounded(
        entry.stored as AutonomousSourcingFitStoredJudgement,
      ),
    ).toBe(entry.bounded);
  });

  it("has a passing and a failing case for every rule", () => {
    const rules = [
      "enums",
      "keys",
      "quotes",
      "reading",
      "quote_required",
      "inference",
      "final_not_above_model",
      "verdict_cap",
      "strong_needs_all_met",
      "seniority_band",
      "fit_rank",
    ];
    expect(
      [...new Set(vectors.bounds.map((entry) => entry.rule))].sort(),
    ).toEqual([...rules].sort());
    for (const rule of rules) {
      const entries = vectors.bounds.filter((entry) => entry.rule === rule);
      expect(entries.some((entry) => entry.bounded)).toBe(true);
      expect(entries.some((entry) => !entry.bounded)).toBe(true);
    }
  });
});
