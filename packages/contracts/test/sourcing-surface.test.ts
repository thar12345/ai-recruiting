import { describe, expect, it } from "vitest";

import {
  candidateResultSignalsSchema,
  candidateSignalFlagKeys,
} from "../src/candidate-signals.ts";
import {
  confirmRecentContactOverrideRequestSchema,
  requestCandidateEnrichmentRequestSchema,
  requestCandidateEnrichmentResultSchema,
  sourcingRunResultEnrichmentSchema,
  sourcingRunResultEvaluationSchema,
  sourcingRunResultsPageSchema,
  sourcingSurfaceResultSchema,
  sourcingSurfaceSnapshotSchema,
} from "../src/sourcing-surface.ts";

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

const eligible = Object.freeze({
  candidacyId: id("1"),
  currentReviewability: "reviewable" as const,
  currentSuppression: null,
  display: Object.freeze({
    currentCompanyName: "Example Systems",
    currentTitle: "Engineering Lead",
    fullName: "Synthetic Candidate",
    headline: "Builds developer platforms",
    location: "Toronto, Ontario, Canada",
  }),
  eligibility: "eligible" as const,
  evaluationWorkItemId: id("2"),
  exclusionReason: null,
  id: id("3"),
  personId: id("4"),
  profileSnapshotId: id("5"),
  providerRank: 1,
  recentContact: null,
  reviewDisposition: "pending" as const,
});

const recentContact = Object.freeze({
  ...eligible,
  candidacyId: null,
  currentReviewability: "not_reviewable" as const,
  eligibility: "recent_contact" as const,
  evaluationWorkItemId: null,
  exclusionReason: "recent_contact_other_role" as const,
  id: id("6"),
  recentContact: Object.freeze({
    channel: "email" as const,
    checkedAt: "2026-09-08T12:00:00.000Z",
    contactSafetyCheckId: id("7"),
    expectedStateToken: "a".repeat(64),
    messageId: id("8"),
    otherRoleId: id("9"),
    sentAt: "2026-09-01T12:00:00.000Z",
    windowDays: 90 as const,
  }),
  reviewDisposition: "not_reviewable" as const,
});

const flags = Object.fromEntries(
  candidateSignalFlagKeys.map((key) => [key, "unknown" as const]),
);

const signals = Object.freeze({
  flags: { ...flags, between_jobs: "met", recently_left: "met" },
  inputs: {
    companyEvents: "unavailable" as const,
    employerFacts: "not_requested" as const,
    retrievalFlags: "not_requested" as const,
    schemaVersion: 1 as const,
  },
  measures: {
    company_tenure_months: null,
    current_role_tenure_months: null,
  },
  policyId: "candidate-signals-2026-09-11-v1",
  receptivityScore: 65,
  signalCoverageBp: 1111,
});

const summary = Object.freeze({
  candidateCount: 1,
  enrichedProfileCount: 0,
  stage2ScoredCount: 0,
  evaluatedCount: 1,
  stage1MedianEvidenceCoverage: "1.0000",
  stage2MedianEvidenceCoverage: null,
  medianSignalCoverageBp: 1111,
  needsEnrichedEvidenceCount: 0,
  aggregatePoolSize: null,
  routePools: [],
  quadrantCounts: {
    strong_fit_less_likely: 0,
    strong_fit_likely_to_move: 1,
    unscored: 0,
    weaker_fit_less_likely: 0,
    weaker_fit_likely_to_move: 0,
  },
  signalsComputedCount: 1,
});

describe("Sourcing surface contracts", () => {
  it("keeps receptivity signals closed and eligible-only", () => {
    expect(candidateResultSignalsSchema.safeParse(signals).success).toBe(true);
    expect(
      candidateResultSignalsSchema.safeParse({
        ...signals,
        flags: { ...signals.flags, between_jobs: "maybe" },
      }).success,
    ).toBe(false);
    expect(
      candidateResultSignalsSchema.safeParse({
        ...signals,
        flags: { ...signals.flags, invented_flag: "met" },
      }).success,
    ).toBe(false);
    expect(
      candidateResultSignalsSchema.safeParse({
        ...signals,
        receptivityScore: 101,
      }).success,
    ).toBe(false);
  });

  it("accepts exact persisted score evidence and reconciled page totals", () => {
    const fact = {
      availability: "absent" as const,
      fieldId: "basic_profile.profile_summary",
      value: null,
    };
    const evaluation = {
      allPositiveEvidenceUnknown: false,
      candidateEvaluationId: id("20"),
      createdAt: "2026-09-09T12:00:00.000Z",
      criteria: [
        {
          criterionId: "outbound_sales",
          description: "Has supported outbound experience.",
          effect: "positive" as const,
          evidence: [
            {
              fieldId: "employment.current.0.title",
              value: "Senior SDR",
            },
          ],
          explanation: "The current title supports this criterion.",
          fulfillment: "1",
          label: "Outbound sales",
          magnitude: 3 as const,
          outcome: "matched" as const,
          scoreContribution: "30",
          severity: "0",
        },
      ],
      evidenceCoverage: "1",
      evidenceStage: 1 as 1 | 2,
      hasLimitedEvidence: false,
      manualReviewRequired: false,
      needsEnrichedEvidence: null,
      outcome: "available" as const,
      rankingReason: "Strong outbound evidence.",
      rankingReasonEvidence: [],
      score: "90",
      scoringPolicyVersion: 1 as const,
      thresholdsVersion: 1 as const,
      tier: 1 as const,
    };
    const candidate = {
      ...eligible,
      evaluation,
      evaluationWorkItemId: undefined,
      kind: "candidate" as const,
      profile: {
        collections: {
          currentEmploymentTruncated: false,
          educationTruncated: false,
          pastEmploymentTruncated: false,
        },
        currentEmployment: [],
        education: [],
        pastEmployment: [],
        photoState: "unavailable" as const,
        profileSummary: fact,
      },
      enrichment: {
        devPlatformState: null,
        enrichedProfile: null,
        generation: null,
        request: {
          available: true,
          generation: 1 as const,
          priceMilliCredits: 3_000,
          reason: "available" as const,
          scoringReservationMilliUsd: 176,
        },
        source: null,
        stage2FailureSubCode: null,
        stage2Status: "not_registered" as const,
        state: "not_requested" as const,
      },
      quadrant: "strong_fit_likely_to_move" as const,
      retrievalFit: null,
      signals,
    };
    const row: Partial<typeof candidate> = { ...candidate };
    delete row.evaluationWorkItemId;
    const page = {
      company: { id: id("21"), name: "Example Systems" },
      page: { number: 1, size: 50, totalPages: 1, totalRows: 1 },
      role: { id: id("22"), title: "Engineering Lead" },
      rows: [row],
      run: {
        companyBrainVersionId: null,
        completedAt: null,
        completionRevision: 1,
        createdAt: "2026-09-09T11:00:00.000Z",
        failureCode: null,
        id: id("23"),
        isLatest: true,
        provenance: {
          companyBrainCurrent: false,
          roleBrainCurrent: true,
          strategyCurrent: true,
        },
        requestedBatchSize: 100,
        roleBrainVersionId: id("24"),
        runNumber: 1,
        source: "crust_search" as const,
        startedAt: null,
        status: "evaluating" as const,
        strategyVersionId: id("25"),
      },
      schemaVersion: 1,
      sort: "quadrant" as const,
      summary,
    };
    expect(sourcingRunResultsPageSchema.safeParse(page).success).toBe(true);
    expect(
      sourcingRunResultsPageSchema.safeParse({ ...page, sort: "random" })
        .success,
    ).toBe(false);
    expect(
      sourcingRunResultsPageSchema.safeParse({
        ...page,
        rows: [{ ...row, signals: null }],
      }).success,
    ).toBe(false);
    expect(
      sourcingRunResultsPageSchema.safeParse({
        ...page,
        rows: [{ ...row, quadrant: "unscored", signals: null }],
      }).success,
    ).toBe(true);
    // A ranked route's closed relevance tier is the only retrieval evidence.
    expect(
      sourcingRunResultsPageSchema.safeParse({
        ...page,
        rows: [{ ...row, retrievalFit: "strong" }],
      }).success,
    ).toBe(true);
    const withoutRetrievalFit = Object.fromEntries(
      Object.entries(row).filter(([key]) => key !== "retrievalFit"),
    );
    for (const invalid of [
      { ...row, retrievalFit: "excellent" },
      withoutRetrievalFit,
    ]) {
      expect(
        sourcingRunResultsPageSchema.safeParse({ ...page, rows: [invalid] })
          .success,
      ).toBe(false);
    }
    expect(
      sourcingRunResultsPageSchema.safeParse({
        ...page,
        summary: { ...summary, medianSignalCoverageBp: null },
      }).success,
    ).toBe(false);
    expect(
      sourcingRunResultsPageSchema.safeParse({
        ...page,
        page: { ...page.page, totalPages: 2 },
      }).success,
    ).toBe(false);
    expect(
      sourcingRunResultEvaluationSchema.safeParse({
        ...evaluation,
        allPositiveEvidenceUnknown: true,
      }).success,
    ).toBe(false);
  });

  it("accepts exact eligible and recent-contact evidence", () => {
    expect(sourcingSurfaceResultSchema.safeParse(eligible).success).toBe(true);
    expect(sourcingSurfaceResultSchema.safeParse(recentContact).success).toBe(
      true,
    );
  });

  it("keeps later suppression separate from immutable eligibility", () => {
    expect(
      sourcingSurfaceResultSchema.safeParse({
        ...eligible,
        currentReviewability: "suppressed",
        currentSuppression: { suppressionId: id("10") },
      }).success,
    ).toBe(true);
    expect(
      sourcingSurfaceResultSchema.safeParse({
        ...eligible,
        currentReviewability: "reviewable",
        currentSuppression: { suppressionId: id("10") },
      }).success,
    ).toBe(false);
  });

  it("rejects exclusions without exact evidence and aggregate duplicates", () => {
    expect(
      sourcingSurfaceResultSchema.safeParse({
        ...recentContact,
        recentContact: null,
      }).success,
    ).toBe(false);
    expect(
      sourcingSurfaceSnapshotSchema.safeParse({
        companyId: id("11"),
        identityConflicts: [],
        results: [eligible, eligible],
        roleId: id("12"),
        run: {
          id: id("13"),
          isLatest: true,
          runNumber: 1,
          source: "crust_search",
          status: "evaluating",
        },
        schemaVersion: 1,
      }).success,
    ).toBe(false);
  });

  it("accepts only bounded canonical identity-conflict evidence", () => {
    const snapshot = {
      companyId: id("11"),
      identityConflicts: [
        { displayName: null, id: id("14"), providerOrdinal: 0 },
        {
          displayName: "Conflicting Synthetic Profile",
          id: id("15"),
          providerOrdinal: 499,
        },
      ],
      results: [],
      roleId: id("12"),
      run: {
        id: id("13"),
        isLatest: true,
        runNumber: 1,
        source: "crust_search",
        status: "evaluating",
      },
      schemaVersion: 1,
    };
    expect(sourcingSurfaceSnapshotSchema.safeParse(snapshot).success).toBe(
      true,
    );
    expect(
      sourcingSurfaceSnapshotSchema.safeParse({
        ...snapshot,
        identityConflicts: [
          { ...snapshot.identityConflicts[0], providerOrdinal: 500 },
        ],
      }).success,
    ).toBe(false);
    expect(
      sourcingSurfaceSnapshotSchema.safeParse({
        ...snapshot,
        identityConflicts: [
          { ...snapshot.identityConflicts[0], displayName: " untrimmed " },
        ],
      }).success,
    ).toBe(false);
  });

  it("requires the exact override state token and normalized reason", () => {
    const request = {
      companyId: id("11"),
      contactSafetyCheckId: id("7"),
      expectedStateToken: "a".repeat(64),
      idempotencyKey: id("14"),
      personId: id("4"),
      reason: "Reviewed the prior contact and approved continuation.",
      recentMessageId: id("8"),
      resultId: id("6"),
      roleId: id("12"),
      runId: id("13"),
    };
    expect(
      confirmRecentContactOverrideRequestSchema.safeParse(request).success,
    ).toBe(true);
    expect(
      confirmRecentContactOverrideRequestSchema.safeParse({
        ...request,
        reason: " untrimmed ",
      }).success,
    ).toBe(false);
    expect(
      confirmRecentContactOverrideRequestSchema.safeParse({
        ...request,
        bypassSuppression: true,
      }).success,
    ).toBe(false);
  });

  it("keeps enrichment state, server price and request answers closed", () => {
    const request = {
      available: true,
      generation: 2 as const,
      priceMilliCredits: 1_000,
      reason: "available" as const,
      scoringReservationMilliUsd: 176,
    };
    const notRequested = {
      devPlatformState: null,
      enrichedProfile: null,
      generation: null,
      request,
      source: null,
      stage2FailureSubCode: null,
      stage2Status: "not_registered" as const,
      state: "not_requested" as const,
    };
    expect(
      sourcingRunResultEnrichmentSchema.safeParse(notRequested).success,
    ).toBe(true);
    const loaded = {
      ...notRequested,
      generation: 1,
      request: { ...request, available: false, reason: "already_enriched" },
      source: "automatic",
      state: "loaded",
    };
    expect(
      sourcingRunResultEnrichmentSchema.safeParse({
        ...loaded,
        stage2FailureSubCode: "sourcing_scoring_evidence_claim_invalid",
        stage2Status: "failed",
      }).success,
    ).toBe(true);
    expect(
      sourcingRunResultEnrichmentSchema.safeParse({
        ...loaded,
        stage2FailureSubCode: "provider_http_server_error",
        stage2Status: "succeeded",
      }).success,
    ).toBe(false);
    expect(
      sourcingRunResultEnrichmentSchema.safeParse({
        ...loaded,
        stage2FailureSubCode: "an_open_code",
        stage2Status: "failed",
      }).success,
    ).toBe(false);
    expect(
      sourcingRunResultEnrichmentSchema.safeParse({
        ...notRequested,
        request: { ...request, priceMilliCredits: null },
      }).success,
    ).toBe(false);
    expect(
      sourcingRunResultEnrichmentSchema.safeParse({
        ...notRequested,
        request: { ...request, reason: "run_active" },
      }).success,
    ).toBe(false);
    expect(
      sourcingRunResultEnrichmentSchema.safeParse({
        ...notRequested,
        state: "pending",
      }).success,
    ).toBe(false);
    expect(
      sourcingRunResultEnrichmentSchema.safeParse({
        ...notRequested,
        generation: 1,
        request: { ...request, available: false, reason: "in_progress" },
        source: "manual",
        stage2Status: "not_registered",
        state: "calling",
      }).success,
    ).toBe(true);
    expect(
      sourcingRunResultEnrichmentSchema.safeParse({
        ...notRequested,
        state: "invented",
      }).success,
    ).toBe(false);

    const form = {
      expectedPriceMilliCredits: 3_000,
      expectedScoringReservationMilliUsd: 176,
      idempotencyKey: id("30"),
      resultId: id("31"),
      roleId: id("32"),
      runId: id("33"),
    };
    expect(
      requestCandidateEnrichmentRequestSchema.safeParse(form).success,
    ).toBe(true);
    expect(
      requestCandidateEnrichmentRequestSchema.safeParse({
        ...form,
        expectedPriceMilliCredits: 0,
      }).success,
    ).toBe(false);
    expect(
      requestCandidateEnrichmentRequestSchema.safeParse({
        ...form,
        skipSuppression: true,
      }).success,
    ).toBe(false);
    expect(
      requestCandidateEnrichmentResultSchema.safeParse({
        completionRevision: 2,
        enrichmentWorkItemId: id("34"),
        generation: 1,
        outcome: "requested",
        schemaVersion: 1,
      }).success,
    ).toBe(true);
    expect(
      requestCandidateEnrichmentResultSchema.safeParse({
        outcome: "price_changed",
        schemaVersion: 1,
      }).success,
    ).toBe(true);
    expect(
      requestCandidateEnrichmentResultSchema.safeParse({
        outcome: "bypassed",
        schemaVersion: 1,
      }).success,
    ).toBe(false);
  });
});
