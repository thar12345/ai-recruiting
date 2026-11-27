import type {
  AutonomousSourcingReviewCard,
  AutonomousSourcingReviewDecided,
  AutonomousSourcingReviewQueue,
} from "@provena/application";

import type {
  AutonomousSourcingReviewCardView,
  AutonomousSourcingReviewDecidedView,
  AutonomousSourcingReviewView,
} from "./autonomous-sourcing-review-state";

export const roleId = "00000000-0000-4000-8000-000000000201";
export const resultId = "00000000-0000-4000-8000-000000000301";
export const secondResultId = "00000000-0000-4000-8000-000000000302";
export const decisionId = "00000000-0000-4000-8000-000000000401";

export function applicationCard(
  overrides: Partial<AutonomousSourcingReviewCard> = {},
): AutonomousSourcingReviewCard {
  return {
    antiPatterns: [],
    company: {
      domain: "aurora.example.test",
      name: "Aurora Pay",
      sourceGroup: "mentioned",
      targetCompanyId: "00000000-0000-4000-8000-000000000501",
    },
    cycleNumber: 1,
    judgedAt: new Date("2026-11-20T06:00:00Z"),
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
    person: {
      currentCompanyName: "Acme Payments",
      currentTitle: "Staff Engineer",
      fullName: "Zed Quillfeather",
      headline: "Builds payment platforms",
      linkedinUrl: "https://www.linkedin.com/in/zed",
      location: "London, UK",
      photoUrl: null,
    },
    reason: "Meets the first must-have and the second is not stated.",
    rejectSample: false,
    resultId,
    search: {
      personaVersionId: "00000000-0000-4000-8000-000000000601",
      searchId: "00000000-0000-4000-8000-000000000701",
    },
    seniority: { band: null, fit: null, level: null },
    shownAt: null,
    verdict: "strong",
    ...overrides,
  };
}

export function applicationDecided(
  overrides: Partial<AutonomousSourcingReviewDecided> = {},
): AutonomousSourcingReviewDecided {
  return {
    canApprove: true,
    candidacyId: null,
    decidedAt: new Date("2026-11-20T07:00:00Z"),
    decidedByName: "Active Member",
    decision: "rejected",
    decisionId,
    fullName: "Ada Byron",
    note: null,
    quickPicks: ["wrong_level"],
    rejectSample: false,
    resultId: secondResultId,
    ...overrides,
  };
}

export function applicationQueue(
  overrides: Partial<AutonomousSourcingReviewQueue> = {},
): AutonomousSourcingReviewQueue {
  return {
    cards: [applicationCard()],
    decided: [applicationDecided()],
    summary: {
      inPipelineCount: 0,
      maybeCount: 0,
      rejectSampleCount: 0,
      strongCount: 1,
      suppressedCount: 0,
      truncated: false,
      waitingCount: 1,
    },
    ...overrides,
  };
}

export function cardView(
  overrides: Partial<AutonomousSourcingReviewCardView> = {},
): AutonomousSourcingReviewCardView {
  return {
    antiPatterns: [],
    foundBy: {
      companyName: "Aurora Pay",
      group: "mentioned",
      targetCompanyId: "00000000-0000-4000-8000-000000000501",
    },
    fullName: "Zed Quillfeather",
    headline: "Builds payment platforms",
    linkedinUrl: "https://www.linkedin.com/in/zed",
    market: { status: "untracked" },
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
    ...overrides,
  };
}

export function decidedView(
  overrides: Partial<AutonomousSourcingReviewDecidedView> = {},
): AutonomousSourcingReviewDecidedView {
  return {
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
    ...overrides,
  };
}

export function reviewView(
  overrides: Partial<AutonomousSourcingReviewView> = {},
): AutonomousSourcingReviewView {
  return {
    asOfUtc: "2026-11-20",
    cards: [cardView()],
    decided: [],
    inPipelineCount: 0,
    maybeCount: 0,
    rejectSampleCount: 0,
    roleId,
    strongCount: 1,
    suppressedCount: 0,
    truncated: false,
    waitingCount: 1,
    ...overrides,
  };
}
