import { describe, expect, it } from "vitest";

import {
  campaignSubjectMaximumCharacters,
  deriveCampaignStepPositions,
  normalizeCampaignSequenceContent,
  validateCampaignSequenceShape,
  type CampaignSequenceStep,
} from "../../src/index.js";

function step(
  dayOffset: number,
  subject: string | null,
  body = "<p>Hi</p>",
): CampaignSequenceStep {
  return Object.freeze({ body, dayOffset, subject });
}

const validSequence = [
  step(0, "Two engineers at Warp"),
  step(3, null),
  step(7, null),
] as const;

describe("deriveCampaignStepPositions", () => {
  it("numbers by day offset rather than by the order given", () => {
    expect(
      deriveCampaignStepPositions([
        step(7, null, "<p>Third</p>"),
        step(0, "Subject", "<p>First</p>"),
        step(3, null, "<p>Second</p>"),
      ]).map((positioned) => [positioned.position, positioned.body]),
    ).toStrictEqual([
      [1, "<p>First</p>"],
      [2, "<p>Second</p>"],
      [3, "<p>Third</p>"],
    ]);
  });

  it("keeps the order given when two steps share a day", () => {
    expect(
      deriveCampaignStepPositions([
        step(3, null, "<p>A</p>"),
        step(3, null, "<p>B</p>"),
      ]).map((positioned) => positioned.body),
    ).toStrictEqual(["<p>A</p>", "<p>B</p>"]);
  });
});

describe("validateCampaignSequenceShape", () => {
  it("accepts two or three steps that climb from day zero", () => {
    expect(validateCampaignSequenceShape(validSequence)).toStrictEqual([]);
    expect(
      validateCampaignSequenceShape([step(0, "Subject"), step(4, null)]),
    ).toStrictEqual([]);
  });

  it("refuses one step and refuses four", () => {
    expect(
      validateCampaignSequenceShape([step(0, "Subject")]).at(0),
    ).toStrictEqual({ code: "step_count_refused", stepCount: 1 });
    expect(
      validateCampaignSequenceShape([...validSequence, step(10, null)]).at(0),
    ).toStrictEqual({ code: "step_count_refused", stepCount: 4 });
  });

  it("refuses a day that is not a whole day inside the window", () => {
    expect(
      validateCampaignSequenceShape([step(0, "Subject"), step(15, null)]),
    ).toStrictEqual([
      { code: "day_offset_refused", dayOffset: 15, stepNumber: 2 },
    ]);
    expect(
      validateCampaignSequenceShape([step(0, "Subject"), step(1.5, null)]),
    ).toStrictEqual([
      { code: "day_offset_refused", dayOffset: 1.5, stepNumber: 2 },
    ]);
  });

  it("refuses a step that does not go out after the one before it", () => {
    expect(
      validateCampaignSequenceShape([
        step(0, "Subject"),
        step(3, null),
        step(3, null),
      ]),
    ).toStrictEqual([
      { code: "day_offset_not_after_previous", dayOffset: 3, stepNumber: 3 },
    ]);
  });

  it("requires a subject on the first step and forbids one on a follow-up", () => {
    expect(
      validateCampaignSequenceShape([step(0, "  "), step(3, "Re: mine")]),
    ).toStrictEqual([
      { code: "subject_missing", stepNumber: 1 },
      { code: "follow_up_has_subject", stepNumber: 2 },
    ]);
  });

  it("names the step the day offsets made first, not the array's first", () => {
    expect(
      validateCampaignSequenceShape([step(3, null), step(0, null)]),
    ).toStrictEqual([{ code: "subject_missing", stepNumber: 1 }]);
  });

  it("bounds the subject", () => {
    const subject = "a".repeat(campaignSubjectMaximumCharacters + 1);
    expect(
      validateCampaignSequenceShape([step(0, subject), step(3, null)]),
    ).toStrictEqual([
      {
        characterCount: campaignSubjectMaximumCharacters + 1,
        code: "subject_too_long",
        maximumCharacters: campaignSubjectMaximumCharacters,
        stepNumber: 1,
      },
    ]);
  });
});

describe("normalizeCampaignSequenceContent", () => {
  it("is the same string however the steps were ordered in the array", () => {
    expect(
      normalizeCampaignSequenceContent([
        validSequence[2],
        validSequence[0],
        validSequence[1],
      ]),
    ).toBe(normalizeCampaignSequenceContent(validSequence));
  });

  it("changes when a day offset, a subject or a body changes", () => {
    const baseline = normalizeCampaignSequenceContent(validSequence);
    expect(
      normalizeCampaignSequenceContent([
        step(0, "Two engineers at Warp"),
        step(4, null),
        step(7, null),
      ]),
    ).not.toBe(baseline);
    expect(
      normalizeCampaignSequenceContent([
        step(0, "Two engineers at Nimbus"),
        step(3, null),
        step(7, null),
      ]),
    ).not.toBe(baseline);
    expect(
      normalizeCampaignSequenceContent([
        step(0, "Two engineers at Warp"),
        step(3, null),
        step(7, null, "<p>Different</p>"),
      ]),
    ).not.toBe(baseline);
  });

  it("ignores whitespace either side of the subject", () => {
    expect(
      normalizeCampaignSequenceContent([
        step(0, "  Two engineers at Warp  "),
        step(3, null),
        step(7, null),
      ]),
    ).toBe(normalizeCampaignSequenceContent(validSequence));
  });
});
