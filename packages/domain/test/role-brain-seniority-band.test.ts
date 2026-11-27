import { describe, expect, it } from "vitest";

import {
  isValidRoleBrainSeniorityBand,
  roleBrainSeniorityLevelRank,
  roleBrainSeniorityLevels,
  roleBrainSeniorityYearsMaximum,
} from "../src/index.js";

const band = Object.freeze({
  levelMax: "senior",
  levelMin: "mid",
  yearsMax: 10,
  yearsMin: 3,
});

describe("Role Brain seniority band", () => {
  it("orders the ladder from junior to executive", () => {
    expect(roleBrainSeniorityLevels).toEqual([
      "junior",
      "mid",
      "senior",
      "lead",
      "manager",
      "director",
      "executive",
    ]);
    expect(roleBrainSeniorityLevelRank("junior")).toBe(0);
    expect(roleBrainSeniorityLevelRank("executive")).toBe(6);
    expect(roleBrainSeniorityYearsMaximum).toBe(50);
  });

  it("accepts a complete band, a single level and the extreme years", () => {
    expect(isValidRoleBrainSeniorityBand(band)).toBe(true);
    expect(
      isValidRoleBrainSeniorityBand({
        ...band,
        levelMax: "mid",
        yearsMax: 3,
      }),
    ).toBe(true);
    expect(
      isValidRoleBrainSeniorityBand({
        levelMax: "executive",
        levelMin: "junior",
        yearsMax: 50,
        yearsMin: 0,
      }),
    ).toBe(true);
  });

  it("rejects a band with a missing, extra or misspelled field", () => {
    expect(isValidRoleBrainSeniorityBand(null)).toBe(false);
    expect(isValidRoleBrainSeniorityBand([])).toBe(false);
    expect(isValidRoleBrainSeniorityBand("mid")).toBe(false);
    expect(isValidRoleBrainSeniorityBand({})).toBe(false);
    expect(
      isValidRoleBrainSeniorityBand({ ...band, yearsMax: undefined }),
    ).toBe(false);
    expect(isValidRoleBrainSeniorityBand({ ...band, extra: 1 })).toBe(false);
    expect(
      isValidRoleBrainSeniorityBand({
        levelMax: "senior",
        levelMin: "mid",
        yearsMax: 10,
        yearsmin: 3,
      }),
    ).toBe(false);
  });

  it("rejects levels off the ladder and an inverted level range", () => {
    for (const level of ["staff", "principal", "Senior", "", 2, null]) {
      expect(isValidRoleBrainSeniorityBand({ ...band, levelMin: level })).toBe(
        false,
      );
      expect(isValidRoleBrainSeniorityBand({ ...band, levelMax: level })).toBe(
        false,
      );
    }
    expect(
      isValidRoleBrainSeniorityBand({
        ...band,
        levelMax: "mid",
        levelMin: "senior",
      }),
    ).toBe(false);
  });

  it("rejects years that are not whole numbers from 0 to 50 in order", () => {
    for (const years of [-1, 51, 2.5, Number.NaN, Infinity, "3", null]) {
      expect(isValidRoleBrainSeniorityBand({ ...band, yearsMin: years })).toBe(
        false,
      );
      expect(isValidRoleBrainSeniorityBand({ ...band, yearsMax: years })).toBe(
        false,
      );
    }
    expect(
      isValidRoleBrainSeniorityBand({ ...band, yearsMax: 2, yearsMin: 3 }),
    ).toBe(false);
  });
});
