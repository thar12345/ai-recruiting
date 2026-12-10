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
const noMarket = null;

describe("toAutonomousSourcingReviewView", () => {
  it("projects a card to what the page draws and keeps no person detail it does not draw", () => {
    const view = toAutonomousSourcingReviewView(
      roleId,
      applicationQueue(),
      now,
      noMarket,
    );

    expect(view.cards).toEqual([
      {
        antiPatterns: [],
        compensationBudget: null,
        foundBy: {
          companyName: "Aurora Pay",
          group: "mentioned",
          targetCompanyId: "00000000-0000-4000-8000-000000000501",
        },
        fullName: "Zed Quillfeather",
        headline: "Builds payment platforms",
        linkedinUrl: "https://www.linkedin.com/in/zed",
        market: { status: "unavailable" },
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
        seniority: null,
        verdict: "strong",
      },
    ]);
    expect(JSON.stringify(view)).not.toContain("personaVersionId");
    expect(JSON.stringify(view)).not.toContain("photoUrl");
  });

  describe("seniority", () => {
    const band = {
      levelMax: "senior",
      levelMin: "mid",
      yearsMax: 10,
      yearsMin: 3,
    } as const;
    const seniorityOf = (
      seniority: Parameters<typeof applicationCard>[0] extends infer O
        ? O extends { seniority?: infer S }
          ? S
          : never
        : never,
    ) =>
      toAutonomousSourcingReviewView(
        roleId,
        applicationQueue({ cards: [applicationCard({ seniority })] }),
        now,
        noMarket,
      ).cards[0]!.seniority;

    it("carries the level, the fit and the levels of the band, and never the band's years", () => {
      const seniority = seniorityOf({ band, fit: "above", level: "lead" });
      expect(seniority).toEqual({
        bandLevelMax: "senior",
        bandLevelMin: "mid",
        fit: "above",
        level: "lead",
      });
      expect(JSON.stringify(seniority)).not.toContain("years");
    });

    it("carries a fit decided by the work dates, with no level", () => {
      expect(seniorityOf({ band, fit: "below", level: null })).toEqual({
        bandLevelMax: "senior",
        bandLevelMin: "mid",
        fit: "below",
        level: null,
      });
      expect(seniorityOf({ band, fit: "unknown", level: null })?.fit).toBe(
        "unknown",
      );
    });

    it("shows nothing for a judgement that recorded no fit", () => {
      expect(seniorityOf({ band: null, fit: null, level: null })).toBeNull();
    });

    it("freezes what it returns", () => {
      expect(
        Object.isFrozen(seniorityOf({ band, fit: "within", level: "mid" })),
      ).toBe(true);
    });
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
      noMarket,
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
      noMarket,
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
      noMarket,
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
      noMarket,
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
      noMarket,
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
      noMarket,
    );

    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view.cards)).toBe(true);
    expect(Object.isFrozen(view.cards[0])).toBe(true);
  });
});

describe("the market cell of a card", () => {
  const marketRead = {
    companies: [
      {
        market: {
          liveSignalCount: 1,
          marketCompanyId: "00000000-0000-4000-8000-000000000901",
          score: {
            opennessScore: 30,
            scoredOn: "2026-11-23",
            state: "current",
          },
          signals: [
            {
              functionKey: null,
              kind: "layoffs",
              occurredOn: "2026-11-13",
              origin: "news_research",
              publisher: "news.example.test",
              signalId: "00000000-0000-4000-8000-000000000902",
              sourceUrl: "https://news.example.test/story",
              strength: "high",
            },
          ],
          signalsTruncated: false,
          trackingStatus: "tracked",
        },
        targetCompanyId: "00000000-0000-4000-8000-000000000501",
      },
    ],
    outcome: "loaded",
  } as const;

  it("gives a card the market of the company that found the person, with the score beside its signals", () => {
    const view = toAutonomousSourcingReviewView(
      roleId,
      applicationQueue(),
      now,
      marketRead,
    );

    expect(view.cards[0]?.market).toMatchObject({
      marketCompanyId: "00000000-0000-4000-8000-000000000901",
      status: "matched",
      summary: { liveSignalCount: 1, score: 30, scoreState: "current" },
    });
  });

  it("says a company no market company matches is untracked", () => {
    const view = toAutonomousSourcingReviewView(
      roleId,
      applicationQueue(),
      now,
      {
        companies: [
          {
            market: null,
            targetCompanyId: "00000000-0000-4000-8000-000000000501",
          },
        ],
        outcome: "loaded",
      },
    );

    expect(view.cards[0]?.market).toEqual({ status: "untracked" });
  });

  it.each([
    ["no read", null],
    ["a refusal", { outcome: "actor_forbidden" as const }],
    [
      "a read that does not name the company",
      { companies: [], outcome: "loaded" as const },
    ],
  ])(
    "leaves the card whole and the market unavailable for %s",
    (_name, read) => {
      const view = toAutonomousSourcingReviewView(
        roleId,
        applicationQueue(),
        now,
        read,
      );

      expect(view.cards).toHaveLength(1);
      expect(view.cards[0]?.market).toEqual({ status: "unavailable" });
    },
  );
});
