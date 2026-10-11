// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  boundCandidateDecisionDwellMs,
  candidateDecisionContextFieldNames,
  candidateDecisionShownAtValue,
  toCandidateDecisionContext,
  toCandidateDecisionPresentationFields,
} from "@/features/roles/candidate-decision-context";
import type { SourcingResultsDecisionPresentation } from "@/features/roles/sourcing-results-view-model";

const presentation: SourcingResultsDecisionPresentation = {
  band: "near_miss",
  review: "undecided",
  tier: "all",
  score: "50_to_80",
  company: "name:Acme Robotics",
  view: "cards",
  page: 3,
  pageSize: 50,
  ordinalOnPage: 12,
};
const now = 1_790_000_000_000;

function fields(
  override: Partial<typeof presentation> = {},
  shownAtMs: number | null = null,
) {
  return {
    ...toCandidateDecisionPresentationFields({ ...presentation, ...override }),
    contextShownAt: candidateDecisionShownAtValue(shownAtMs),
  };
}

describe("candidate decision context fields", () => {
  it("renders every named field but the shown-at reading as strings", () => {
    const rendered = toCandidateDecisionPresentationFields(presentation);
    expect(Object.keys(rendered).sort()).toEqual(
      candidateDecisionContextFieldNames
        .filter((name) => name !== "contextShownAt")
        .sort(),
    );
    expect(rendered).toMatchObject({
      contextBand: "near_miss",
      contextCompany: "name:Acme Robotics",
      contextPage: "3",
      contextPageSize: "50",
      contextOrdinalOnPage: "12",
    });
  });

  it("renders no company filter and an unknown shownAt as empty strings", () => {
    expect(
      toCandidateDecisionPresentationFields({ ...presentation, company: null }),
    ).toMatchObject({ contextCompany: "" });
    expect(candidateDecisionShownAtValue(null)).toBe("");
    expect(candidateDecisionShownAtValue(now - 4_000)).toBe(
      String(now - 4_000),
    );
  });

  it("round-trips a presentation into a context with the bounded dwell", () => {
    expect(toCandidateDecisionContext(fields({}, now - 4_000), now)).toEqual({
      schemaVersion: 1,
      ...presentation,
      dwellMs: 4_000,
    });
    expect(toCandidateDecisionContext(fields({ company: null }), now)).toEqual({
      schemaVersion: 1,
      ...presentation,
      company: null,
      dwellMs: null,
    });
  });

  it("refuses fields outside the vocabularies", () => {
    expect(
      toCandidateDecisionContext({ ...fields(), contextBand: "hidden" }, now),
    ).toBeNull();
    expect(
      toCandidateDecisionContext({ ...fields(), contextPage: "2e1" }, now),
    ).toBeNull();
    expect(
      toCandidateDecisionContext({ ...fields(), contextPageSize: "10" }, now),
    ).toBeNull();
  });
});

describe("boundCandidateDecisionDwellMs", () => {
  it.each([
    [now - 1, 1],
    [now, 0],
    [now - 86_400_000, 86_400_000],
    [now + 1, null],
    [now - 86_400_001, null],
    [null, null],
    [Number.NaN, null],
    [Number.MAX_VALUE, null],
  ])("reads shownAt %s as %s", (shownAt, expected) => {
    expect(boundCandidateDecisionDwellMs(shownAt, now)).toBe(expected);
  });
});
