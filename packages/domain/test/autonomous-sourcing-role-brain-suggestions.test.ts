import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/role-brain-suggestions.vectors.json" with { type: "json" };
import {
  autonomousSourcingRejectReasonCodes,
  autonomousSourcingRoleBrainSuggestionDefaults,
  autonomousSourcingRoleBrainSuggestionKinds,
  autonomousSourcingRoleBrainSuggestionRanges,
  autonomousSourcingRoleBrainSuggestionRejectPicks,
  autonomousSourcingRoleBrainSuggestionResolutions,
  autonomousSourcingRoleBrainSuggestionStatuses,
  findAutonomousSourcingRoleBrainDisagreements,
  listAutonomousSourcingRoleBrainDisagreements,
  type AutonomousSourcingRoleBrainDecision,
  type AutonomousSourcingRoleBrainSuggestionCitation,
} from "../src/index.js";

describe("autonomous sourcing Role Brain suggestion catalogue", () => {
  it("names the two kinds of disagreement", () => {
    expect([...autonomousSourcingRoleBrainSuggestionKinds]).toEqual([
      "approved_missing_must_have",
      "rejected_meeting_all",
    ]);
  });

  it("names the four states and the two a Member can set", () => {
    expect([...autonomousSourcingRoleBrainSuggestionStatuses]).toEqual([
      "open",
      "dismissed",
      "done",
      "out_of_date",
    ]);
    expect([...autonomousSourcingRoleBrainSuggestionResolutions]).toEqual([
      "dismissed",
      "done",
    ]);
  });

  it("takes every reject quick pick but other and company too strong as a subject", () => {
    expect([...autonomousSourcingRoleBrainSuggestionRejectPicks]).toEqual(
      autonomousSourcingRejectReasonCodes.filter(
        (code) => code !== "other" && code !== "company_too_strong",
      ),
    );
  });

  it("opens a suggestion at five disagreements, within the range the CHECK allows", () => {
    expect(autonomousSourcingRoleBrainSuggestionDefaults).toEqual({
      minDisagreements: 5,
    });
    expect(autonomousSourcingRoleBrainSuggestionRanges).toEqual({
      minDisagreements: [2, 100],
    });
  });
});

describe("shared SQL and TypeScript Role Brain suggestion vectors", () => {
  const mustHaveKeys = vectors.mustHaveKeys;

  it("carries the cases the pgTAP suite runs", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(vectors.cases).toHaveLength(28);
  });

  it.each(vectors.cases)("lists the disagreements of: $name", (entry) => {
    expect(
      listAutonomousSourcingRoleBrainDisagreements(
        entry.decisions as readonly AutonomousSourcingRoleBrainDecision[],
        { mustHaveKeys },
        entry.suggestions as readonly AutonomousSourcingRoleBrainSuggestionCitation[],
      ),
    ).toEqual(entry.disagreements);
  });

  it.each(vectors.cases)("plans the suggestions of: $name", (entry) => {
    expect(
      findAutonomousSourcingRoleBrainDisagreements(
        entry.decisions as readonly AutonomousSourcingRoleBrainDecision[],
        { minDisagreements: entry.minDisagreements, mustHaveKeys },
        entry.suggestions as readonly AutonomousSourcingRoleBrainSuggestionCitation[],
      ),
    ).toEqual(entry.plans);
  });

  it("never lists a decision twice on one subject", () => {
    for (const entry of vectors.cases) {
      const keys = entry.disagreements.map(
        (found) => `${found.kind}|${found.subjectKey}|${found.decisionId}`,
      );
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});
