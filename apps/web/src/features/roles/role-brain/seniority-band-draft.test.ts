import { describe, expect, it } from "vitest";

import {
  emptySeniorityBandDraft,
  evaluateSeniorityBandDraft,
  seniorityBandDraftOf,
} from "./seniority-band-draft";

const complete = Object.freeze({
  levelMax: "senior",
  levelMin: "mid",
  yearsMax: "10",
  yearsMin: "3",
});

describe("seniority band draft", () => {
  it("round-trips a band through the editor's text fields", () => {
    const band = {
      levelMax: "senior",
      levelMin: "mid",
      yearsMax: 10,
      yearsMin: 3,
    } as const;
    expect(seniorityBandDraftOf(band)).toEqual(complete);
    expect(evaluateSeniorityBandDraft(seniorityBandDraftOf(band))).toEqual({
      band,
      status: "complete",
    });
    expect(seniorityBandDraftOf(null)).toEqual(emptySeniorityBandDraft);
  });

  it("treats four empty fields as no band", () => {
    expect(evaluateSeniorityBandDraft(emptySeniorityBandDraft)).toEqual({
      status: "empty",
    });
    expect(
      evaluateSeniorityBandDraft({
        ...emptySeniorityBandDraft,
        yearsMin: "  ",
      }),
    ).toEqual({ status: "empty" });
  });

  it("refuses a band with only some of its values", () => {
    for (const field of Object.keys(complete) as (keyof typeof complete)[]) {
      expect(evaluateSeniorityBandDraft({ ...complete, [field]: "" })).toEqual({
        problem: "incomplete",
        status: "invalid",
      });
    }
  });

  it("refuses levels that run backwards and levels off the ladder", () => {
    expect(
      evaluateSeniorityBandDraft({
        ...complete,
        levelMax: "junior",
        levelMin: "senior",
      }),
    ).toEqual({ problem: "levels_inverted", status: "invalid" });
    expect(
      evaluateSeniorityBandDraft({ ...complete, levelMin: "staff" }),
    ).toEqual({ problem: "incomplete", status: "invalid" });
  });

  it("refuses years that are not whole numbers from 0 to 50 in order", () => {
    for (const years of ["51", "-1", "2.5", "abc", "100", "1e1"]) {
      expect(
        evaluateSeniorityBandDraft({ ...complete, yearsMax: years }),
      ).toEqual({ problem: "years_invalid", status: "invalid" });
    }
    expect(
      evaluateSeniorityBandDraft({ ...complete, yearsMax: "2", yearsMin: "3" }),
    ).toEqual({ problem: "years_inverted", status: "invalid" });
    expect(
      evaluateSeniorityBandDraft({
        ...complete,
        yearsMax: "50",
        yearsMin: "0",
      }),
    ).toMatchObject({ status: "complete" });
  });
});
