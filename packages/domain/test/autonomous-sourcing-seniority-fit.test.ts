import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/seniority-fit.vectors.json" with { type: "json" };
import {
  autonomousSourcingSeniorityFits,
  isValidRoleBrainSeniorityBand,
  readAutonomousSourcingSeniority,
  roleBrainSeniorityLevelRank,
  type RoleBrainSeniorityBand,
} from "../src/index.js";

function bandOf(value: unknown): RoleBrainSeniorityBand | null {
  if (value === null) return null;
  if (!isValidRoleBrainSeniorityBand(value)) {
    throw new Error("A fit vector carries an invalid band.");
  }
  return value;
}

const midToSenior = Object.freeze({
  levelMax: "senior",
  levelMin: "mid",
  yearsMax: 10,
  yearsMin: 3,
} as const);

describe("autonomous sourcing seniority fit", () => {
  it("has the vectors this suite expects", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(vectors.fits.length).toBeGreaterThanOrEqual(20);
  });

  it.each(vectors.fits)("$name", (entry) => {
    expect(
      readAutonomousSourcingSeniority({
        band: bandOf(entry.band),
        currentTitle: entry.currentTitle,
        experienceMonths: entry.experienceMonths,
      }),
    ).toEqual(entry.expected);
  });

  it("covers every fit the stored column allows, and a null band", () => {
    expect(autonomousSourcingSeniorityFits).toEqual([
      "below",
      "within",
      "above",
      "unknown",
    ]);
    const seen = new Set(vectors.fits.map((entry) => entry.expected.fit));
    for (const fit of autonomousSourcingSeniorityFits) {
      expect(seen.has(fit)).toBe(true);
    }
    expect(seen.has(null)).toBe(true);
  });

  it("states no level without a band or a title marker, and never a level for unknown", () => {
    for (const entry of vectors.fits) {
      if (entry.band === null || entry.expected.fit === "unknown") {
        expect(entry.expected.level).toBeNull();
      }
    }
  });

  it("never states a level that contradicts the fit beside it", () => {
    for (const entry of vectors.fits) {
      const band = bandOf(entry.band);
      const { fit, level } = entry.expected;
      if (band === null || level === null) continue;
      const rank = roleBrainSeniorityLevelRank(
        level as Parameters<typeof roleBrainSeniorityLevelRank>[0],
      );
      if (fit === "within") {
        expect(rank).toBeGreaterThanOrEqual(
          roleBrainSeniorityLevelRank(band.levelMin),
        );
        expect(rank).toBeLessThanOrEqual(
          roleBrainSeniorityLevelRank(band.levelMax),
        );
      } else if (fit === "below") {
        expect(rank).toBeLessThan(roleBrainSeniorityLevelRank(band.levelMin));
      } else {
        expect(fit).toBe("above");
        expect(rank).toBeGreaterThan(
          roleBrainSeniorityLevelRank(band.levelMax),
        );
      }
    }
  });

  it("states the first level of a spanning title that is inside the band", () => {
    expect(
      readAutonomousSourcingSeniority({
        band: {
          levelMax: "executive",
          levelMin: "director",
          yearsMax: 30,
          yearsMin: 12,
        },
        currentTitle: "Head of Engineering",
        experienceMonths: null,
      }),
    ).toEqual({ fit: "within", level: "director" });
  });

  it("returns a frozen answer", () => {
    expect(
      Object.isFrozen(
        readAutonomousSourcingSeniority({
          band: midToSenior,
          currentTitle: "Senior Engineer",
          experienceMonths: 60,
        }),
      ),
    ).toBe(true);
  });
});
