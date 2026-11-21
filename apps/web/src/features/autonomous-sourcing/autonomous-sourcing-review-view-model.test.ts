import { describe, expect, it } from "vitest";

import {
  applicationCard,
  applicationDecided,
  applicationQueue,
  decisionId,
  resultId,
  roleId,
  secondResultId,
} from "./autonomous-sourcing-review-test-fixtures";
import { toAutonomousSourcingReviewView } from "./autonomous-sourcing-review-view-model";

const now = new Date("2026-11-20T12:30:00Z");

describe("toAutonomousSourcingReviewView", () => {
  it("projects a card to what the page draws and keeps no person detail it does not draw", () => {
    const view = toAutonomousSourcingReviewView(
      roleId,
      applicationQueue(),
      now,
    );

    expect(view.cards).toEqual([
      {
        antiPatterns: [],
        foundBy: { companyName: "Aurora Pay", group: "mentioned" },
        fullName: "Zed Quillfeather",
        headline: "Builds payment platforms",
        linkedinUrl: "https://www.linkedin.com/in/zed",
        mustHaves: [
          {
            evidence: "Led card payment systems.",
            reading: "met",
            stableKey: "must_have:1",
            text: "Five years running payment systems",
          },
          {
            evidence: null,
            reading: "cant_tell",
            stableKey: "must_have:2",
            text: "Has led a team of engineers",
          },
        ],
        reason: "Meets the first must-have and the second is not stated.",
        rejectSample: false,
        resultId,
        verdict: "strong",
      },
    ]);
    expect(JSON.stringify(view)).not.toContain("personaVersionId");
    expect(JSON.stringify(view)).not.toContain("photoUrl");
  });

  it("keeps the order the database gave: strong before maybe", () => {
    const view = toAutonomousSourcingReviewView(
      roleId,
      applicationQueue({
        cards: [
          applicationCard({ resultId, verdict: "strong" }),
          applicationCard({ resultId: secondResultId, verdict: "maybe" }),
        ],
        summary: {
          inPipelineCount: 0,
          maybeCount: 1,
          rejectSampleCount: 0,
          strongCount: 1,
          suppressedCount: 0,
          truncated: false,
          waitingCount: 2,
        },
      }),
      now,
    );

    expect(view.cards.map((card) => card.verdict)).toEqual(["strong", "maybe"]);
  });

  it("marks a drawn judge rejection and counts the drawn ones, after the strong card", () => {
    const view = toAutonomousSourcingReviewView(
      roleId,
      applicationQueue({
        cards: [
          applicationCard({ resultId, verdict: "strong" }),
          applicationCard({
            rejectSample: true,
            resultId: secondResultId,
            verdict: "no",
          }),
        ],
        decided: [applicationDecided({ rejectSample: true })],
        summary: {
          inPipelineCount: 0,
          maybeCount: 0,
          rejectSampleCount: 1,
          strongCount: 1,
          suppressedCount: 0,
          truncated: false,
          waitingCount: 2,
        },
      }),
      now,
    );

    expect(view.cards.map((card) => [card.verdict, card.rejectSample])).toEqual(
      [
        ["strong", false],
        ["no", true],
      ],
    );
    expect(view.rejectSampleCount).toBe(1);
    expect(view.decided[0]?.rejectSample).toBe(true);
  });

  it("carries the counts and says which UTC day the durations are measured to", () => {
    const view = toAutonomousSourcingReviewView(
      roleId,
      applicationQueue({
        summary: {
          inPipelineCount: 3,
          maybeCount: 4,
          rejectSampleCount: 51,
          strongCount: 5,
          suppressedCount: 2,
          truncated: true,
          waitingCount: 60,
        },
      }),
      now,
    );

    expect(view).toMatchObject({
      asOfUtc: "2026-11-20",
      inPipelineCount: 3,
      maybeCount: 4,
      rejectSampleCount: 51,
      roleId,
      strongCount: 5,
      suppressedCount: 2,
      truncated: true,
      waitingCount: 60,
    });
  });

  it("projects a decision with an ISO time and whether it can be approved", () => {
    const view = toAutonomousSourcingReviewView(
      roleId,
      applicationQueue({
        decided: [
          applicationDecided(),
          applicationDecided({
            candidacyId: "00000000-0000-4000-8000-000000000801",
            canApprove: false,
            decision: "approved",
            decisionId: "00000000-0000-4000-8000-000000000402",
            note: "Strong trajectory",
            quickPicks: ["great_fit"],
            resultId,
          }),
        ],
      }),
      now,
    );

    expect(view.decided).toEqual([
      {
        canApprove: true,
        decidedAt: "2026-11-20T07:00:00.000Z",
        decidedByName: "Active Member",
        decision: "rejected",
        decisionId,
        fullName: "Ada Byron",
        note: null,
        quickPicks: ["wrong_level"],
        rejectSample: false,
        resultId: secondResultId,
      },
      {
        canApprove: false,
        decidedAt: "2026-11-20T07:00:00.000Z",
        decidedByName: "Active Member",
        decision: "approved",
        decisionId: "00000000-0000-4000-8000-000000000402",
        fullName: "Ada Byron",
        note: "Strong trajectory",
        quickPicks: ["great_fit"],
        rejectSample: false,
        resultId,
      },
    ]);
  });

  it("projects an empty queue as a ready view with no cards", () => {
    const view = toAutonomousSourcingReviewView(
      roleId,
      applicationQueue({
        cards: [],
        decided: [],
        summary: {
          inPipelineCount: 0,
          maybeCount: 0,
          rejectSampleCount: 0,
          strongCount: 0,
          suppressedCount: 0,
          truncated: false,
          waitingCount: 0,
        },
      }),
      now,
    );

    expect(view.cards).toEqual([]);
    expect(view.decided).toEqual([]);
    expect(view.waitingCount).toBe(0);
  });

  it("freezes the view so a component cannot change what the page was given", () => {
    const view = toAutonomousSourcingReviewView(
      roleId,
      applicationQueue(),
      now,
    );

    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view.cards)).toBe(true);
    expect(Object.isFrozen(view.cards[0])).toBe(true);
  });
});
