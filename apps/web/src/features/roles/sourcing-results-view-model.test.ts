// @vitest-environment node
import { describe, expect, it } from "vitest";
import type {
  SourcingReviewFacetsRow,
  SourcingRunResultsPageResult,
} from "@provena/application";
import {
  adjacentResultId,
  candidateStatus,
  decisionControlsShown,
  focusSelection,
  isUndecidedReviewable,
  nextUndecidedResultId,
  parseSourcingResultsPage,
  reviewCandidateItemKey,
  sourcingCandidateHref,
  sourcingResultsHref,
  sourcingResultsQuerySignature,
  toSourcingResultsDecisionPresentation,
  toSourcingResultsReviewRowView,
  toSourcingResultsView,
  type SourcingResultsDecisionView,
  type SourcingResultsReviewRowView,
} from "@/features/roles/sourcing-results-view-model";

const defaults = {
  page: 1,
  pageSize: 25,
  company: null,
  tier: "all",
  score: "all",
  band: "all",
  review: "all",
  view: "focus",
} as const;

describe("Sourcing results URL", () => {
  it("defaults to 25 and resets legacy cursors", () => {
    expect(parseSourcingResultsPage({})).toEqual(defaults);
    expect(
      parseSourcingResultsPage({ resultsAfter: "75", resultsBefore: "10" }),
    ).toEqual(defaults);
    expect(
      parseSourcingResultsPage({ resultsAfter: "75", resultsPage: "3" }),
    ).toEqual({ ...defaults, page: 3 });
  });
  it.each(["50", "100"])("accepts size %s", (size) => {
    expect(parseSourcingResultsPage({ resultsPageSize: size }).pageSize).toBe(
      Number(size),
    );
  });
  it.each(["1", "2", "3", "not_fully_scored"])("accepts Tier %s", (tier) => {
    expect(parseSourcingResultsPage({ resultsTier: tier }).tier).toBe(tier);
  });
  it.each(["80_plus", "50_to_80", "below_50"])("accepts Score %s", (score) => {
    expect(parseSourcingResultsPage({ resultsScore: score }).score).toBe(score);
  });
  it.each(["match", "near_miss"])(
    "accepts Band %s and forces Tier to all alongside it (S1, PRO-300)",
    (band) => {
      const parsed = parseSourcingResultsPage({
        resultsBand: band,
        resultsTier: "2",
      });
      expect(parsed.band).toBe(band);
      expect(parsed.tier).toBe("all");
    },
  );
  it.each(["undecided", "approved", "rejected"])(
    "accepts the Decision filter %s (PRO-329)",
    (review) => {
      expect(parseSourcingResultsPage({ resultsReview: review }).review).toBe(
        review,
      );
    },
  );
  it.each(["all", "bogus", "", "Undecided"])(
    "reads the Decision filter %j as all (PRO-329)",
    (review) => {
      expect(parseSourcingResultsPage({ resultsReview: review }).review).toBe(
        "all",
      );
    },
  );
  it("reads resultsView=cards as cards and anything else as Focus (PRO-370)", () => {
    expect(parseSourcingResultsPage({ resultsView: "cards" }).view).toBe(
      "cards",
    );
    expect(parseSourcingResultsPage({ resultsView: "focus" }).view).toBe(
      "focus",
    );
    expect(parseSourcingResultsPage({ resultsView: "grid" }).view).toBe(
      "focus",
    );
    expect(
      parseSourcingResultsPage({ resultsView: ["cards", "focus"] }).view,
    ).toBe("focus");
  });
  it("reads the old resultsView=table as Focus (PRO-370)", () => {
    expect(parseSourcingResultsPage({ resultsView: "table" }).view).toBe(
      "focus",
    );
  });
  it("ignores an unrecognized Band value", () => {
    expect(parseSourcingResultsPage({ resultsBand: "bogus" }).band).toBe("all");
  });
  it("retains a valid unknown company token without treating it as All", () => {
    expect(
      parseSourcingResultsPage({ resultsCompany: "name:missing company" })
        .company,
    ).toBe("name:missing company");
    expect(
      parseSourcingResultsPage({ resultsCompany: "unknown" }).company,
    ).toBe("unknown");
  });
  it.each([
    { resultsPage: "-1" },
    { resultsPage: "+2" },
    { resultsPage: "1.2" },
    { resultsPage: "1e4" },
    { resultsPage: ["2", "3"] },
    { resultsPageSize: "75" },
    { resultsPageSize: ["25", "100"] },
    { resultsTier: "4" },
    { resultsTier: ["1", "2"] },
    { resultsScore: "50" },
    { resultsScore: ["80_plus", "below_50"] },
    { resultsCompany: "name:" },
    { resultsCompany: "name: Leading" },
    { resultsCompany: "name:bad\ncompany" },
    { resultsCompany: ["name:a", "name:b"] },
  ])("normalizes one malformed selector %j", (raw) => {
    expect(parseSourcingResultsPage(raw)).toEqual(defaults);
  });
  it("caps a syntactically valid huge page at the SQL integer bound", () => {
    expect(
      parseSourcingResultsPage({ resultsPage: "9".repeat(200) }).page,
    ).toBe(2_147_483_647);
  });
  it("pins the loaded run and preserves independent params in one URL builder", () => {
    const href = sourcingResultsHref(
      "role-1",
      "reviewRunsBefore=3&resultsAfter=25&run=old",
      {
        page: 4,
        pageSize: 50,
        company: "name:ramp",
        tier: "2",
        score: "50_to_80",
        band: "all",
        review: "all",
        view: "focus",
      },
      "new",
    );
    expect(href).toBe(
      "/roles/role-1/sourcing?reviewRunsBefore=3&run=new&resultsPage=4&resultsPageSize=50&resultsCompany=name%3Aramp&resultsTier=2&resultsScore=50_to_80",
    );
    expect(sourcingResultsHref("role-1", "", defaults)).toBe(
      "/roles/role-1/sourcing",
    );
    expect(
      sourcingResultsHref("role-1", "run=old&resultsPage=4", defaults, "old"),
    ).toBe("/roles/role-1/sourcing?run=old");
  });
  it("emits resultsBand and never resultsTier alongside a chosen band (S1, PRO-300)", () => {
    const href = sourcingResultsHref("role-1", "", {
      ...defaults,
      band: "near_miss",
      tier: "2",
    });
    expect(href).toBe("/roles/role-1/sourcing?resultsBand=near_miss");
  });
  it("emits the Decision filter and the view only when they are not the defaults (PRO-329)", () => {
    expect(
      sourcingResultsHref("role-1", "", { ...defaults, review: "undecided" }),
    ).toBe("/roles/role-1/sourcing?resultsReview=undecided");
    expect(
      sourcingResultsHref("role-1", "", { ...defaults, view: "cards" }),
    ).toBe("/roles/role-1/sourcing?resultsView=cards");
    expect(sourcingResultsHref("role-1", "", defaults)).toBe(
      "/roles/role-1/sourcing",
    );
  });
  it("round-trips the Decision filter and the view through parse and href (PRO-329)", () => {
    const parsed = parseSourcingResultsPage({
      resultsReview: "undecided",
      resultsView: "cards",
    });
    expect(parsed).toEqual({ ...defaults, review: "undecided", view: "cards" });
    expect(sourcingResultsHref("role-1", "", parsed)).toBe(
      "/roles/role-1/sourcing?resultsReview=undecided&resultsView=cards",
    );
  });
  it("replaces a stale Decision filter and view from the current search (PRO-329)", () => {
    expect(
      sourcingResultsHref(
        "role-1",
        "resultsReview=rejected&resultsView=cards&run=r",
        defaults,
      ),
    ).toBe("/roles/role-1/sourcing?run=r");
  });
  it("strips an old resultsView=table when it builds the canonical address (PRO-370)", () => {
    expect(
      sourcingResultsHref(
        "role-1",
        "step=review&resultsView=table&resultsPage=2",
        { ...defaults, page: 2 },
      ),
    ).toBe("/roles/role-1/sourcing?step=review&resultsPage=2");
  });
  it("carries the view across a filter, band and page change (PRO-370)", () => {
    const cards = { ...defaults, view: "cards" } as const;
    expect(
      sourcingResultsHref("role-1", "step=review", {
        ...cards,
        review: "undecided",
      }),
    ).toBe(
      "/roles/role-1/sourcing?step=review&resultsReview=undecided&resultsView=cards",
    );
    expect(
      sourcingResultsHref("role-1", "step=review", { ...cards, band: "match" }),
    ).toBe(
      "/roles/role-1/sourcing?step=review&resultsBand=match&resultsView=cards",
    );
    expect(
      sourcingResultsHref("role-1", "step=review", { ...cards, page: 3 }),
    ).toBe(
      "/roles/role-1/sourcing?step=review&resultsPage=3&resultsView=cards",
    );
  });
  it("changes the results signature when the Decision filter or the view changes (PRO-329)", () => {
    const base = sourcingResultsQuerySignature(new URLSearchParams("run=r"));
    expect(
      sourcingResultsQuerySignature(
        new URLSearchParams("run=r&resultsReview=approved"),
      ),
    ).not.toBe(base);
    expect(
      sourcingResultsQuerySignature(
        new URLSearchParams("run=r&resultsView=cards"),
      ),
    ).not.toBe(base);
  });
  it("keeps the chat in the URL and pins it beside a pinned run (PRO-327)", () => {
    // A chat already in the URL is never touched, whatever else changes.
    expect(
      sourcingResultsHref(
        "role-1",
        "thread=chat-a&resultsPage=4",
        defaults,
        "run-a",
        "chat-b",
      ),
    ).toBe("/roles/role-1/sourcing?thread=chat-a&run=run-a");
    // A pinned run with no chat in the URL pins the chat the run belongs to.
    expect(sourcingResultsHref("role-1", "", defaults, "run-a", "chat-a")).toBe(
      "/roles/role-1/sourcing?run=run-a&thread=chat-a",
    );
    // Nothing is pinned unless asked.
    expect(
      sourcingResultsHref("role-1", "", defaults, undefined, "chat-a"),
    ).toBe("/roles/role-1/sourcing?thread=chat-a");
  });
  it("does not match a signature across chats (PRO-327)", () => {
    expect(sourcingResultsQuerySignature({ thread: "chat-a" })).not.toBe(
      sourcingResultsQuerySignature(new URLSearchParams("thread=chat-b")),
    );
    expect(sourcingResultsQuerySignature({ thread: "chat-a" })).toBe(
      sourcingResultsQuerySignature(new URLSearchParams("thread=chat-a")),
    );
  });
  it("drops the open candidate on a page, filter or band change and keeps the step (PRO-357)", () => {
    const search = "thread=chat-a&step=review&candidate=row-1&resultsPage=2";
    expect(
      sourcingResultsHref("role-1", search, { ...defaults, page: 3 }),
    ).toBe("/roles/role-1/sourcing?thread=chat-a&step=review&resultsPage=3");
    expect(
      sourcingResultsHref("role-1", search, {
        ...defaults,
        review: "undecided",
      }),
    ).toBe(
      "/roles/role-1/sourcing?thread=chat-a&step=review&resultsReview=undecided",
    );
    expect(
      sourcingResultsHref("role-1", search, { ...defaults, band: "near_miss" }),
    ).toBe(
      "/roles/role-1/sourcing?thread=chat-a&step=review&resultsBand=near_miss",
    );
    expect(
      sourcingResultsHref("role-1", search, defaults, "run-a", "chat-a"),
    ).toBe("/roles/role-1/sourcing?thread=chat-a&step=review&run=run-a");
  });
  it("keeps the open candidate only when asked, for canonicalizing the live URL (PRO-357)", () => {
    const search = "step=review&candidate=row-1&resultsPage=9";
    expect(
      sourcingResultsHref(
        "role-1",
        search,
        { ...defaults, page: 2 },
        undefined,
        undefined,
        { keepCandidate: true },
      ),
    ).toBe("/roles/role-1/sourcing?step=review&candidate=row-1&resultsPage=2");
    expect(
      sourcingResultsHref("role-1", search, defaults, undefined, undefined, {
        keepCandidate: false,
      }),
    ).toBe("/roles/role-1/sourcing?step=review");
    expect(
      sourcingResultsHref("role-1", search, defaults, undefined, undefined, {}),
    ).toBe("/roles/role-1/sourcing?step=review");
  });
  it("leaves the results signature unchanged by the step and the open candidate (PRO-357)", () => {
    const base = sourcingResultsQuerySignature({ run: "r", resultsPage: "2" });
    expect(
      sourcingResultsQuerySignature({
        run: "r",
        resultsPage: "2",
        step: "review",
        candidate: "row-1",
      }),
    ).toBe(base);
    expect(
      sourcingResultsQuerySignature(
        new URLSearchParams("candidate=row-1&step=setup&resultsPage=2&run=r"),
      ),
    ).toBe(base);
  });
  it("matches server and live URL signatures only for the same results state", () => {
    expect(sourcingResultsQuerySignature({ run: "r", resultsPage: "2" })).toBe(
      sourcingResultsQuerySignature(new URLSearchParams("resultsPage=2&run=r")),
    );
    expect(sourcingResultsQuerySignature({ resultsPage: "2" })).not.toBe(
      sourcingResultsQuerySignature(new URLSearchParams("resultsPage=3")),
    );
  });
});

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

describe("toSourcingResultsDecisionPresentation", () => {
  const pagination = {
    page: 2,
    pageSize: 50,
    totalCount: 120,
    totalPages: 3,
    rangeStart: 51,
    rangeEnd: 100,
    hasPrevious: true,
    hasNext: true,
  } as const;

  it("names the filters and view of the query, the page that was served and the row's place on it (PRO-344)", () => {
    expect(
      toSourcingResultsDecisionPresentation(
        {
          ...defaults,
          page: 9,
          pageSize: 25,
          band: "near_miss",
          review: "undecided",
          score: "50_to_80",
          company: "name:Acme",
          view: "cards",
        },
        pagination,
        7,
      ),
    ).toEqual({
      band: "near_miss",
      review: "undecided",
      tier: "all",
      score: "50_to_80",
      company: "name:Acme",
      view: "cards",
      page: 2,
      pageSize: 50,
      ordinalOnPage: 7,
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

describe("Focus selection helpers (PRO-370)", () => {
  const review = (
    overrides: Partial<SourcingResultsReviewRowView> = {},
  ): SourcingResultsReviewRowView => ({
    resultId,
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
  const undecided = (id: string) => ({
    resultId: id,
    review: review({ resultId: id }),
  });
  const approved = (id: string) => ({
    resultId: id,
    review: review({
      resultId: id,
      decision,
      reviewDisposition: "approved",
      reviewable: false,
    }),
  });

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

  describe("focusSelection", () => {
    const rows = [approved("a"), undecided("b"), undecided("c")];

    it("selects the candidate the URL names, explicitly", () => {
      expect(focusSelection(rows, "c")).toEqual({
        selectedId: "c",
        explicit: true,
        notOnPage: false,
      });
    });

    it("defaults to the first undecided candidate without writing it down", () => {
      expect(focusSelection(rows, null)).toEqual({
        selectedId: "b",
        explicit: false,
        notOnPage: false,
      });
    });

    it("falls back to the first row when everything is decided", () => {
      expect(focusSelection([approved("a"), approved("b")], null)).toEqual({
        selectedId: "a",
        explicit: false,
        notOnPage: false,
      });
    });

    it("names a candidate this page does not hold and shows the default instead", () => {
      expect(focusSelection(rows, "elsewhere")).toEqual({
        selectedId: "b",
        explicit: false,
        notOnPage: true,
      });
    });

    it("selects nothing on an empty page", () => {
      expect(focusSelection([], null)).toEqual({
        selectedId: null,
        explicit: false,
        notOnPage: false,
      });
    });
  });

  describe("nextUndecidedResultId", () => {
    const rows = [
      undecided("a"),
      undecided("b"),
      approved("c"),
      undecided("d"),
    ];

    it("moves to the next undecided row, skipping a decided one", () => {
      expect(nextUndecidedResultId(rows, "b", new Set(["b"]))).toBe("d");
    });

    it("wraps to the top of the page", () => {
      expect(nextUndecidedResultId(rows, "d", new Set(["d"]))).toBe("a");
    });

    it("skips rows decided here that the page has not caught up with", () => {
      expect(nextUndecidedResultId(rows, "a", new Set(["a", "b"]))).toBe("d");
    });

    it("never returns the current row and returns null when nothing is left", () => {
      expect(
        nextUndecidedResultId(rows, "a", new Set(["a", "b", "d"])),
      ).toBeNull();
      expect(
        nextUndecidedResultId([undecided("a")], "a", new Set()),
      ).toBeNull();
    });

    it("starts at the top when the current row left the page", () => {
      expect(nextUndecidedResultId(rows, "gone", new Set(["gone"]))).toBe("a");
      expect(nextUndecidedResultId(rows, null, new Set())).toBe("a");
    });
  });

  describe("adjacentResultId", () => {
    const rows = [undecided("a"), approved("b"), undecided("c")];

    it("steps down and up the page, decided rows included", () => {
      expect(adjacentResultId(rows, "a", 1)).toBe("b");
      expect(adjacentResultId(rows, "b", 1)).toBe("c");
      expect(adjacentResultId(rows, "c", -1)).toBe("b");
      expect(adjacentResultId(rows, "b", -1)).toBe("a");
    });

    it("stops at either end of the page instead of wrapping", () => {
      expect(adjacentResultId(rows, "c", 1)).toBeNull();
      expect(adjacentResultId(rows, "a", -1)).toBeNull();
    });

    it("has no neighbour for a row that is not on the page", () => {
      expect(adjacentResultId(rows, "gone", 1)).toBeNull();
      expect(adjacentResultId(rows, null, -1)).toBeNull();
      expect(adjacentResultId([], "a", 1)).toBeNull();
    });
  });

  describe("sourcingCandidateHref", () => {
    it("writes the candidate before the results keys, where the canonicalizer keeps it", () => {
      const search = "step=review&thread=chat-a&run=run-a&resultsBand=match";
      const href = sourcingCandidateHref(
        "role-1",
        search,
        { ...defaults, band: "match" },
        "row-1",
      );
      expect(href).toBe(
        "/roles/role-1/sourcing?step=review&thread=chat-a&run=run-a&candidate=row-1&resultsBand=match",
      );
      // The canonicalizer reproduces it, so a replaceState needs no navigation.
      expect(
        sourcingResultsHref(
          "role-1",
          new URL(href, "https://example.test").search.slice(1),
          { ...defaults, band: "match" },
          undefined,
          undefined,
          { keepCandidate: true },
        ),
      ).toBe(href);
    });

    it("replaces a candidate already named and clears it on request", () => {
      const search = "step=review&candidate=row-1&resultsPage=2";
      expect(
        sourcingCandidateHref(
          "role-1",
          search,
          { ...defaults, page: 2 },
          "row-2",
        ),
      ).toBe(
        "/roles/role-1/sourcing?step=review&candidate=row-2&resultsPage=2",
      );
      expect(
        sourcingCandidateHref("role-1", search, { ...defaults, page: 2 }, null),
      ).toBe("/roles/role-1/sourcing?step=review&resultsPage=2");
    });
  });
});

describe("reviewCandidateItemKey", () => {
  const decision: SourcingResultsDecisionView = {
    action: "approve",
    actorDisplayName: "Reviewer",
    actorMemberId: "55555555-5555-4555-8555-555555555555",
    note: "not drawn",
    occurredAt: "2026-10-08T23:29:44.628Z",
    reasonText: "Strong trajectory",
  };
  const candidate = {
    alsoIn: null,
    band: null,
    displayedScore: 83.2,
    eligibility: "eligible" as const,
    evaluatedScore: 79.9999,
    fullName: "Jane Doe",
    fullyScored: true,
    matchScore: 83.2,
    resultId: "result-1",
    review: { reviewDisposition: "pending" as const },
    scoringState: null,
    tier: 2,
  };
  const key = (
    overrides: Record<string, unknown> = {},
    stored: SourcingResultsDecisionView | null = null,
    refusal: Readonly<{ code: string; variant: string }> | null = null,
  ) =>
    reviewCandidateItemKey(
      { ...candidate, ...overrides } as Parameters<
        typeof reviewCandidateItemKey
      >[0],
      stored,
      refusal,
    );

  it("is the same for the same values in new objects", () => {
    expect(key()).toBe(key({ review: { reviewDisposition: "pending" } }));
    expect(key({}, { ...decision })).toBe(key({}, { ...decision }));
    expect(key({}, null, { code: "invalid", variant: "approve" })).toBe(
      key({}, null, { code: "invalid", variant: "approve" }),
    );
    expect(key({ alsoIn: { threadId: "t", runNumber: 2 } })).toBe(
      key({ alsoIn: { threadId: "t", runNumber: 2 } }),
    );
  });

  it.each([
    ["resultId", { resultId: "result-2" }],
    ["fullName", { fullName: "Jane Roe" }],
    ["fullyScored", { fullyScored: false }],
    ["displayedScore", { displayedScore: 70 }],
    ["matchScore", { matchScore: 70 }],
    ["evaluatedScore", { evaluatedScore: 70 }],
    ["tier", { tier: 3 }],
    ["band", { band: "match" }],
    ["scoringState", { scoringState: "pending" }],
    ["eligibility", { eligibility: "awaiting_judgement" }],
    ["alsoIn", { alsoIn: { threadId: "t", runNumber: 2 } }],
    ["reviewDisposition", { review: { reviewDisposition: "approved" } }],
    ["no review", { review: null }],
  ])("changes with the row's %s", (_name, overrides) => {
    expect(key(overrides)).not.toBe(key());
  });

  it.each([
    ["action", { ...decision, action: "reject" as const }],
    ["time", { ...decision, occurredAt: "2026-10-09T00:00:00.000Z" }],
    ["reason", { ...decision, reasonText: "Too senior" }],
  ])("changes with the decision's %s", (_name, changed) => {
    expect(key({}, changed)).not.toBe(key({}, decision));
    expect(key({}, decision)).not.toBe(key());
  });

  it("changes with the refusal's code and kind", () => {
    const refused = key({}, null, { code: "invalid", variant: "approve" });
    expect(refused).not.toBe(key());
    expect(key({}, null, { code: "conflict", variant: "approve" })).not.toBe(
      refused,
    );
    expect(key({}, null, { code: "invalid", variant: "reject" })).not.toBe(
      refused,
    );
  });
});
