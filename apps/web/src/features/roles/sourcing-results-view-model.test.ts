// @vitest-environment node
import { describe, expect, it } from "vitest";
import type {
  SourcingReviewFacetsRow,
  SourcingRunResultsPageResult,
} from "@provena/application";
import {
  candidateStatus,
  decisionControlsShown,
  isUndecidedReviewable,
  toSourcingResultsReviewRowView,
  toSourcingResultsView,
  type SourcingResultsDecisionView,
  type SourcingResultsReviewRowView,
} from "@/features/roles/sourcing-results-view-model";

const resultId = "33333333-3333-4333-8333-333333333333";
const pageResult: SourcingRunResultsPageResult & Readonly<{ ok: true }> = {
  ok: true,
  companyOptions: [{ value: "name:ramp", label: "Ramp" }],
  pagination: {
    page: 2,
    pageSize: 25,
    totalCount: 26,
    totalPages: 2,
    rangeStart: 26,
    rangeEnd: 26,
    hasPrevious: true,
    hasNext: false,
  },
  rows: [
    {
      alsoIn: null,
      resultId,
      candidacyId: null,
      currentCompanyName: "Ramp",
      currentTitle: "AE",
      eligibility: "eligible",
      evaluationKind: "judgement",
      evaluatedScore: 79.9999,
      fullName: "Jane Doe",
      fullyScored: true,
      headline: null,
      linkedinUrl: null,
      matchRank: 26,
      matchScore: 79.9999,
      providerRank: 26,
      rankingReason: "Saved evidence",
      tier: 2,
      band: null,
      checklistEvidence: null,
      displayedScore: 79.9999,
      scoringState: null,
      notFullyScored: false,
      signalScores: {
        criteria: [],
        facts: {
          tenure: {
            averageMonths: null,
            currentMonths: null,
            employers: 0,
          },
          trajectory: { label: "unknown", promotions: 0, spanMonths: null },
        },
        judgementPending: 1,
        schemaVersion: 1,
      },
    },
  ],
  run: {
    batchSize: 200,
    completedAt: new Date("2026-09-18T09:12:00.000Z"),
    createdAt: new Date("2026-09-18T09:10:00.000Z"),
    failureCode: null,
    eligibleCount: 124,
    scoredCount: 124,
    missingCount: 0,
    evaluationJobId: null,
    id: "22222222-2222-4222-8222-222222222222",
    judgementCriteriaCount: 1,
    netNewCount: 124,
    returnedCount: 124,
    runNumber: 2,
    status: "completed",
    kind: "legacy",
    matchCount: 0,
    nearMissCount: 0,
    hiddenCount: 0,
    pendingJudgementCount: 0,
    requestedByName: null,
    source: "crust_search" as const,
  },
};

describe("toSourcingResultsView", () => {
  it("preserves run-wide summary and exact evaluated score on a filtered row", () => {
    const view = toSourcingResultsView(pageResult);
    expect(view).toMatchObject({
      outcome: "loaded",
      pagination: { page: 2, rangeStart: 26 },
      companyOptions: [{ value: "name:ramp" }],
      rows: [
        {
          evaluatedScore: 79.9999,
          evaluationKind: "judgement",
          notFullyScored: false,
          scoringState: null,
          tier: 2,
        },
      ],
      run: { eligibleCount: 124, pendingJudgementCount: 0 },
    });
  });

  const facet: SourcingReviewFacetsRow = {
    candidacyId: "44444444-4444-4444-8444-444444444444",
    candidacyLockVersion: "0",
    decision: {
      action: "reject",
      actorDisplayName: "Facet Reviewer",
      actorMemberId: "55555555-5555-4555-8555-555555555555",
      feedback: {
        note: "Leadership scope",
        sourceKind: "standard",
        sourceText: "Too senior",
      },
      occurredAt: new Date("2026-10-08T23:29:44.628Z"),
    },
    profile: null,
    criteria: null,
    profileSnapshotId: "66666666-6666-4666-8666-666666666666",
    resultId,
    reviewable: false,
    reviewDisposition: "rejected",
    strategyVersionId: "77777777-7777-4777-8777-777777777777",
    unavailableReason: "already_decided",
  };

  it("attaches the facet to the matching row and null to an unmatched one (PRO-329)", () => {
    const matched = toSourcingResultsView(
      pageResult,
      new Map([[resultId, facet]]),
    );
    const unmatched = toSourcingResultsView(
      pageResult,
      new Map([["88888888-8888-4888-8888-888888888888", facet]]),
    );
    const withoutFacets = toSourcingResultsView(pageResult);
    if (
      matched.outcome !== "loaded" ||
      unmatched.outcome !== "loaded" ||
      withoutFacets.outcome !== "loaded"
    ) {
      throw new Error("unreachable");
    }
    expect(matched.rows[0]?.review).toMatchObject({
      candidacyLockVersion: "0",
      reviewable: false,
      unavailableReason: "already_decided",
    });
    expect(unmatched.rows[0]?.review).toBeNull();
    expect(withoutFacets.rows[0]?.review).toBeNull();
  });

  it("fills each row's photo and location from the faces read by result id, and nulls where none names it (PRO-505)", () => {
    const face = {
      location: "Lisbon, Portugal",
      photoUrl: "https://images.example.test/face.jpg",
      resultId,
    };
    const named = toSourcingResultsView(
      pageResult,
      null,
      new Map([[resultId, face]]),
    );
    const other = toSourcingResultsView(
      pageResult,
      null,
      new Map([
        [
          "88888888-8888-4888-8888-888888888888",
          { ...face, resultId: "88888888-8888-4888-8888-888888888888" },
        ],
      ]),
    );
    const withoutFaces = toSourcingResultsView(pageResult);
    if (
      named.outcome !== "loaded" ||
      other.outcome !== "loaded" ||
      withoutFaces.outcome !== "loaded"
    ) {
      throw new Error("unreachable");
    }
    expect(named.rows[0]).toMatchObject({
      location: "Lisbon, Portugal",
      photoUrl: "https://images.example.test/face.jpg",
    });
    expect(other.rows[0]).toMatchObject({ location: null, photoUrl: null });
    expect(withoutFaces.rows[0]).toMatchObject({
      location: null,
      photoUrl: null,
    });
  });

  it("turns a stored decision into ISO time and splits feedback into reason and note (PRO-329)", () => {
    expect(toSourcingResultsReviewRowView(facet).decision).toEqual({
      action: "reject",
      actorDisplayName: "Facet Reviewer",
      actorMemberId: "55555555-5555-4555-8555-555555555555",
      note: "Leadership scope",
      occurredAt: "2026-10-08T23:29:44.628Z",
      reasonText: "Too senior",
    });
    expect(
      toSourcingResultsReviewRowView({
        ...facet,
        decision: { ...facet.decision!, feedback: null },
      }).decision,
    ).toMatchObject({ note: null, reasonText: null });
    expect(
      toSourcingResultsReviewRowView({ ...facet, decision: null }).decision,
    ).toBeNull();
  });

  it("shortens, for display only, a saved reason or note longer than the cards contract allows (PRO-518)", () => {
    const view = (sourceText: string, note: string | null) =>
      toSourcingResultsReviewRowView({
        ...facet,
        decision: {
          ...facet.decision!,
          feedback: { sourceKind: "standard", sourceText, note },
        },
      }).decision!;
    const long = view("Too senior; ".repeat(300), "x".repeat(2_000));
    expect(long.reasonText).toHaveLength(2_000);
    expect(long.reasonText?.endsWith("…")).toBe(true);
    expect(long.note).toBe("x".repeat(2_000));
    const emoji = view("😀".repeat(1_500), null);
    expect(emoji.reasonText!.length).toBeLessThanOrEqual(2_000);
    expect(emoji.reasonText?.endsWith("😀…")).toBe(true);
    expect(view("a".repeat(2_000), null).reasonText).toBe("a".repeat(2_000));
  });

  it("reads each judged criterion with the judge's verdict and the stored correction (PRO-347)", () => {
    const requirement = {
      correction: {
        actorMemberId: "55555555-5555-4555-8555-555555555555",
        humanVerdict: "partly" as const,
        note: "Only adjacent work.",
        occurredAt: new Date("2026-10-11T12:00:00.000Z"),
      },
      criterionEvaluationId: "99999999-9999-4999-8999-999999999991",
      judgeOutcome: "matched" as const,
      requirementId: "payments-infra",
      role: "requirement" as const,
      strategyCriterionId: "99999999-9999-4999-8999-999999999992",
    };
    const preference = {
      correction: null,
      criterionEvaluationId: "99999999-9999-4999-8999-999999999993",
      judgeOutcome: "unknown" as const,
      requirementId: null,
      role: "preference" as const,
      strategyCriterionId: "99999999-9999-4999-8999-999999999994",
    };
    expect(
      toSourcingResultsReviewRowView({
        ...facet,
        criteria: [requirement, preference],
      }).criteria,
    ).toEqual([
      {
        correction: { humanVerdict: "partly", note: "Only adjacent work." },
        criterionEvaluationId: requirement.criterionEvaluationId,
        judgeVerdict: "met",
        requirementId: "payments-infra",
        role: "requirement",
      },
      {
        correction: null,
        criterionEvaluationId: preference.criterionEvaluationId,
        judgeVerdict: "not_enough_evidence",
        requirementId: null,
        role: "preference",
      },
    ]);
    expect(toSourcingResultsReviewRowView(facet).criteria).toEqual([]);
    expect(
      toSourcingResultsReviewRowView({
        ...facet,
        criteria: [{ ...requirement, judgeOutcome: "not_applicable" }],
      }).criteria[0]?.judgeVerdict,
    ).toBeNull();
  });

  it("reads a saved approval reason the way it reads a rejection reason (PRO-346)", () => {
    expect(
      toSourcingResultsReviewRowView({
        ...facet,
        decision: {
          ...facet.decision!,
          action: "approve",
          feedback: {
            note: "Led the migration",
            sourceKind: "approval",
            sourceText: "Exact skill match, Strong trajectory",
          },
        },
        reviewDisposition: "approved",
      }).decision,
    ).toEqual({
      action: "approve",
      actorDisplayName: "Facet Reviewer",
      actorMemberId: "55555555-5555-4555-8555-555555555555",
      note: "Led the migration",
      occurredAt: "2026-10-08T23:29:44.628Z",
      reasonText: "Exact skill match, Strong trajectory",
    });
  });
});

describe("candidateStatus (PRO-357)", () => {
  const alsoIn = {
    decision: "approved",
    runId: "44444444-4444-4444-8444-444444444444",
    runNumber: 3,
    strategyId: "99999999-9999-4999-8999-999999999999",
    threadNumber: 1,
    threadTitle: null,
  } as const;
  const decision = (
    action: SourcingResultsDecisionView["action"],
    reasonText: string | null = null,
  ): SourcingResultsDecisionView => ({
    action,
    actorMemberId: "55555555-5555-4555-8555-555555555555",
    actorDisplayName: "Reviewer",
    occurredAt: "2026-10-08T23:29:44.628Z",
    reasonText,
    note: null,
  });
  const review = (
    reviewDisposition: SourcingResultsReviewRowView["reviewDisposition"],
    stored: SourcingResultsDecisionView | null = null,
  ): SourcingResultsReviewRowView => ({
    resultId,
    decisionRow: null,
    candidacyId: null,
    profileSnapshotId: "66666666-6666-4666-8666-666666666666",
    strategyVersionId: "77777777-7777-4777-8777-777777777777",
    candidacyLockVersion: "0",
    reviewDisposition,
    reviewable: true,
    unavailableReason: null,
    decision: stored,
    profile: null,
    criteria: [],
  });
  const row = {
    alsoIn: null,
    eligibility: "eligible",
    review: null,
  } as const;

  it("reads a stored approval from the decision or the disposition", () => {
    expect(
      candidateStatus({
        ...row,
        review: review("approved", decision("approve")),
      }),
    ).toEqual({ kind: "approved", reasonText: null });
    expect(candidateStatus({ ...row, review: review("approved") })).toEqual({
      kind: "approved",
      reasonText: null,
    });
  });

  it("carries the reason a stored approval was given", () => {
    expect(
      candidateStatus({
        ...row,
        review: review("approved", decision("approve", "Strong fit")),
      }),
    ).toEqual({ kind: "approved", reasonText: "Strong fit" });
  });

  it("reads a stored rejection with its reason, or without one", () => {
    expect(
      candidateStatus({
        ...row,
        review: review("rejected", decision("reject", "Too senior")),
      }),
    ).toEqual({ kind: "rejected", reasonText: "Too senior" });
    expect(candidateStatus({ ...row, review: review("rejected") })).toEqual({
      kind: "rejected",
      reasonText: null,
    });
    expect(
      candidateStatus({
        ...row,
        review: review("rejected", decision("reject")),
      }),
    ).toEqual({ kind: "rejected", reasonText: null });
  });

  it("lets a fresh action receipt override the stored decision", () => {
    const pending = { ...row, review: review("pending") };
    expect(candidateStatus(pending, decision("approve"))).toEqual({
      kind: "approved",
      reasonText: null,
    });
    expect(candidateStatus(pending, decision("approve", "Strong fit"))).toEqual(
      { kind: "approved", reasonText: "Strong fit" },
    );
    expect(candidateStatus(pending, decision("reject", "Not local"))).toEqual({
      kind: "rejected",
      reasonText: "Not local",
    });
    expect(
      candidateStatus(
        { ...row, review: review("approved", decision("approve")) },
        decision("reject", "Changed mind"),
      ),
    ).toEqual({ kind: "approved", reasonText: null });
  });

  it("reads an eligible row still to decide as undecided, a stored skip included", () => {
    expect(candidateStatus({ ...row, review: review("pending") })).toEqual({
      kind: "undecided_eligible",
    });
    expect(candidateStatus({ ...row, review: review("skipped") })).toEqual({
      kind: "undecided_eligible",
    });
  });

  it("puts a stored decision ahead of Also-in and Also-in ahead of eligibility", () => {
    expect(
      candidateStatus({
        alsoIn,
        eligibility: "duplicate",
        review: review("approved", decision("approve")),
      }),
    ).toEqual({ kind: "approved", reasonText: null });
    expect(
      candidateStatus({ alsoIn, eligibility: "duplicate", review: null }),
    ).toEqual({ kind: "also_in", alsoIn });
    expect(
      candidateStatus({
        alsoIn,
        eligibility: "duplicate",
        review: review("not_reviewable"),
      }),
    ).toEqual({ kind: "also_in", alsoIn });
  });

  it("falls back to eligibility only when nothing else covers the row", () => {
    expect(candidateStatus(row)).toEqual({
      kind: "eligibility",
      eligibility: "eligible",
    });
    expect(
      candidateStatus({
        ...row,
        eligibility: "suppressed",
        review: review("not_reviewable"),
      }),
    ).toEqual({ kind: "eligibility", eligibility: "suppressed" });
    expect(
      candidateStatus({
        ...row,
        eligibility: "awaiting_judgement",
        review: review("pending"),
      }),
    ).toEqual({ kind: "eligibility", eligibility: "awaiting_judgement" });
  });
});

describe("Review row helpers (PRO-370)", () => {
  const review = (
    overrides: Partial<SourcingResultsReviewRowView> = {},
  ): SourcingResultsReviewRowView => ({
    resultId,
    decisionRow: null,
    candidacyId: "88888888-8888-4888-8888-888888888888",
    profileSnapshotId: "66666666-6666-4666-8666-666666666666",
    strategyVersionId: "77777777-7777-4777-8777-777777777777",
    candidacyLockVersion: "0",
    reviewDisposition: "pending",
    reviewable: true,
    unavailableReason: null,
    decision: null,
    profile: null,
    criteria: [],
    ...overrides,
  });
  const decision: SourcingResultsDecisionView = {
    action: "approve",
    actorMemberId: "55555555-5555-4555-8555-555555555555",
    actorDisplayName: "Reviewer",
    occurredAt: "2026-10-08T23:29:44.628Z",
    reasonText: null,
    note: null,
  };
  describe("isUndecidedReviewable", () => {
    it.each([
      ["pending", true],
      ["skipped", true],
      ["approved", false],
      ["rejected", false],
    ] as const)(
      "reads a reviewable %s row as %s",
      (reviewDisposition, expected) => {
        expect(
          isUndecidedReviewable({ review: review({ reviewDisposition }) }),
        ).toBe(expected);
      },
    );

    it("refuses a row that cannot be decided, one with a decision and one with no facet", () => {
      expect(
        isUndecidedReviewable({ review: review({ reviewable: false }) }),
      ).toBe(false);
      expect(isUndecidedReviewable({ review: review({ decision }) })).toBe(
        false,
      );
      expect(isUndecidedReviewable({ review: null })).toBe(false);
    });
  });

  describe("decisionControlsShown", () => {
    const run = {
      runId: "33333333-3333-4333-8333-333333333333",
      runSuperseded: false,
      roleActive: true,
      roleBrainApproved: true,
      undecidedCount: 1,
      approvedCount: 0,
      rejectedCount: 0,
      unavailableCount: 0,
      readyCount: 0,
      rejectionReasons: {
        standardCatalogVersion: 1,
        standards: [],
        brainVersionId: null,
        brain: [],
      },
    } as const;

    it("shows a decided row's decision and a reviewable row's controls", () => {
      expect(decisionControlsShown(run, { review: review() })).toBe(true);
      expect(
        decisionControlsShown(run, {
          review: review({ decision, reviewable: false }),
        }),
      ).toBe(true);
    });

    it("shows nothing for an unreviewable undecided row, a row with no facet or an unread run", () => {
      expect(
        decisionControlsShown(run, { review: review({ reviewable: false }) }),
      ).toBe(false);
      expect(decisionControlsShown(run, { review: null })).toBe(false);
      expect(decisionControlsShown(null, { review: review() })).toBe(false);
    });
  });
});
