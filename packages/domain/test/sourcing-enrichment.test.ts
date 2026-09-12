import { describe, expect, it } from "vitest";

import {
  rankSourcingEnrichmentCandidates,
  roleMarksEngineering,
  sourcingDescriptionExceedsOneSentence,
  sourcingEnrichedProfileIsThin,
  sourcingEnrichmentRankValue,
  sourcingScoreBasisPoints,
  type SourcingEnrichmentCandidate,
} from "../src/index.ts";

const present = (value: string) => ({ availability: "present", value });
const absent = { availability: "absent", value: null };

function candidate(
  resultId: string,
  overrides: Partial<SourcingEnrichmentCandidate> = {},
): SourcingEnrichmentCandidate {
  return {
    providerRank: null,
    quadrant: "weaker_fit_less_likely",
    receptivityBp: 2500,
    resultId,
    scoreBp: 2600,
    ...overrides,
  };
}

describe("Stage-2 enrichment ranking", () => {
  it.each([
    ["26.0000", 2600],
    ["26", 2600],
    ["12.3450", 1235],
    ["12.3449", 1234],
    ["0.0049", 0],
    ["0.0050", 1],
    ["100.0000", 10000],
  ])("rounds the stored score %s half up to %i basis points", (score, bp) => {
    expect(sourcingScoreBasisPoints(score)).toBe(bp);
  });

  it.each(["-1", "abc", "101", "12.34567", " 12"])(
    "refuses the non-canonical score %j",
    (score) => {
      expect(sourcingScoreBasisPoints(score)).toBeNull();
    },
  );

  it("weights score by receptivity in integers and treats missing signals as zero", () => {
    expect(sourcingEnrichmentRankValue(5000, 6000)).toBe(40_000_000);
    expect(sourcingEnrichmentRankValue(5000, null)).toBe(25_000_000);
    expect(sourcingEnrichmentRankValue(10_000, 10_000)).toBe(100_000_000);
    expect(sourcingEnrichmentRankValue(10_001, 0)).toBeNull();
    expect(sourcingEnrichmentRankValue(5000, 6001)).toBeNull();
  });

  it("orders by quadrant, then rank value, provider order and identity, capped at K", () => {
    const ranked = rankSourcingEnrichmentCandidates(
      [
        candidate("d", { scoreBp: 9000, receptivityBp: 10_000 }),
        candidate("c", {
          quadrant: "strong_fit_less_likely",
          scoreBp: 5000,
        }),
        candidate("b", {
          quadrant: "strong_fit_likely_to_move",
          scoreBp: 5000,
          receptivityBp: 6000,
        }),
        candidate("a", {
          quadrant: "strong_fit_likely_to_move",
          scoreBp: 6000,
          receptivityBp: 5000,
        }),
        candidate("f", { providerRank: 2 }),
        candidate("e", { providerRank: 1 }),
        candidate("h"),
        candidate("g"),
        candidate("u", { quadrant: "unscored", receptivityBp: null }),
      ],
      8,
    );
    expect(ranked?.map((entry) => entry.resultId)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
      "g",
      "h",
    ]);
  });

  it("refuses an invalid candidate instead of reordering it", () => {
    expect(
      rankSourcingEnrichmentCandidates([candidate("a", { scoreBp: -1 })], 1),
    ).toBeNull();
    expect(
      rankSourcingEnrichmentCandidates(
        [candidate("a", { providerRank: 0 })],
        1,
      ),
    ).toBeNull();
    expect(rankSourcingEnrichmentCandidates([], -1)).toBeNull();
  });
});

describe("Stage-2 thin enriched profile rule", () => {
  it.each([
    ["Built payment APIs.", false],
    ["Built payment APIs. Led the migration.", true],
    ['Shipped "v2." Then scaled it', true],
    ["Owned the platform!  Hired the team", true],
    ["e.g. owned billing", true],
    ["x".repeat(200), false],
    ["x".repeat(201), true],
  ])("treats %j as longer than one sentence: %s", (text, expected) => {
    expect(sourcingDescriptionExceedsOneSentence(text)).toBe(expected);
  });

  it("is thin with no summary and only one-sentence descriptions", () => {
    expect(
      sourcingEnrichedProfileIsThin({
        currentEmployment: [{ description: present("Software engineer.") }],
        pastEmployment: [{ description: absent }],
        profileSummary: absent,
      }),
    ).toBe(true);
  });

  it("is not thin with a summary or a multi-sentence description", () => {
    expect(
      sourcingEnrichedProfileIsThin({
        currentEmployment: [],
        pastEmployment: [],
        profileSummary: present("Engineer."),
      }),
    ).toBe(false);
    expect(
      sourcingEnrichedProfileIsThin({
        currentEmployment: [],
        pastEmployment: [
          { description: present("Built the ledger. Ran on-call.") },
        ],
        profileSummary: absent,
      }),
    ).toBe(false);
  });
});

describe("Role engineering classifier", () => {
  it.each([
    [{ roleTitle: "Senior Software Engineer (NYC)", roleBrainItems: [] }, true],
    [{ roleTitle: "Staff SRE", roleBrainItems: [] }, true],
    [
      {
        roleTitle: "Founding Hire",
        roleBrainItems: [
          { section: "must_have", text: "Hands-on backend engineering" },
        ],
      },
      true,
    ],
    [
      {
        roleTitle: "Account Executive",
        roleBrainItems: [
          { section: "nice_to_have", text: "Has worked with engineers" },
          { section: "selling_point", text: "Engineering-led company" },
        ],
      },
      false,
    ],
    [{ roleTitle: "Engineered Growth Lead", roleBrainItems: [] }, false],
  ])("classifies %j as engineering: %s", (input, expected) => {
    expect(roleMarksEngineering(input)).toBe(expected);
  });
});
