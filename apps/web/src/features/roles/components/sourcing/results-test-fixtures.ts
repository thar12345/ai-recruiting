import type { CandidateReviewProfile } from "@provena/application";

import type { SourcingResultsData } from "@/features/roles/sourcing-results-data";
import type { SourcingResultsReviewData } from "@/features/roles/sourcing-results-data";
import {
  focusSelection,
  type SourcingResultsPageQuery,
  type SourcingResultsReviewRowView,
  type SourcingResultsRowView,
  type SourcingResultsReviewRunView,
} from "@/features/roles/sourcing-results-view-model";

/** Shared fixtures for the Review step's list, detail, cards, filters, evidence and shell tests. */

export const roleId = "11111111-1111-4111-8111-111111111111";
export const runId = "33333333-3333-4333-8333-333333333333";
export const idsOtherRun = "44444444-4444-4444-8444-444444444444";
export const query: SourcingResultsPageQuery = Object.freeze({
  page: 1,
  pageSize: 25,
  company: null,
  tier: "all",
  score: "all",
  band: "all",
  review: "all",
  view: "focus",
});
export const signalScores = Object.freeze({
  tenure: Object.freeze({ averageMonths: 35, currentMonths: 35, employers: 1 }),
  trajectory: Object.freeze({
    label: "steady" as const,
    promotions: 1,
    spanMonths: 47,
  }),
});
export const row = Object.freeze({
  alsoIn: null,
  resultId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  candidacyId: "22222222-2222-4222-8222-222222222222",
  currentCompanyName: "Ramp",
  currentTitle: "Founding AE",
  eligibility: "eligible" as const,
  evaluationKind: "judgement" as const,
  evaluatedScore: 79.9999,
  fullName: "Jane Doe",
  fullyScored: true,
  headline: "Sales leader",
  judgementPending: 1,
  linkedinUrl: "https://www.linkedin.com/in/jane-doe",
  matchRank: 1,
  matchScore: 83.2,
  providerRank: 1,
  rankingReason: "Strong match",
  tier: 2,
  band: null,
  checklistEvidence: null,
  displayedScore: 83.2,
  scoringState: null,
  notFullyScored: false,
  review: null,
  ...signalScores,
});
export const threadId = "99999999-9999-4999-8999-999999999999";
export const run = Object.freeze({
  batchSize: 300,
  eligibleCount: 1,
  scoredCount: 1,
  missingCount: 0,
  evaluationJobId: null,
  completedAt: "2026-09-18T09:12:00.000Z",
  createdAt: "2026-09-18T09:10:00.000Z",
  failureCode: null,
  id: runId,
  judgementCriteriaCount: 1,
  netNewCount: 5,
  returnedCount: 30,
  runNumber: 2,
  status: "completed",
  kind: "legacy" as const,
  matchCount: 0,
  nearMissCount: 0,
  hiddenCount: 0,
  pendingJudgementCount: 0,
  requestedByName: null,
  source: "crust_search" as const,
});
export function data(
  overrides: Partial<
    NonNullable<Extract<SourcingResultsData, { status: "ready" }>["view"]>
  > = {},
  requirementLabels: Readonly<Record<string, string>> = {},
  review: SourcingResultsReviewData = reviewReady(),
): SourcingResultsData {
  const rows = (overrides as { rows?: readonly SourcingResultsRowView[] })
    .rows ?? [row];
  // What the loader hands a Focus page: the profile of the candidate it opens
  // on, from the rows' own facets here.
  const opensOn = focusSelection(rows, null).selectedId;
  const opensOnProfile = rows.find((item) => item.resultId === opensOn)?.review
    ?.profile;
  return {
    status: "ready",
    requirementLabels,
    review,
    threadId,
    asOfUtc: "2026-01-15",
    selectedProfile:
      opensOn === null ||
      opensOnProfile === null ||
      opensOnProfile === undefined
        ? null
        : { profile: opensOnProfile, resultId: opensOn },
    view: {
      outcome: "loaded",
      rows: [row],
      run,
      companyOptions: [
        { value: "name:Ramp", label: "Ramp" },
        { value: "unknown", label: "Company not recorded" },
      ],
      pagination: {
        page: 1,
        pageSize: 25,
        totalCount: 1,
        totalPages: 1,
        rangeStart: 1,
        rangeEnd: 1,
        hasPrevious: false,
        hasNext: false,
      },
      ...overrides,
    },
  };
}

export const idsReviewRow = Object.freeze({
  candidacy: "22222222-2222-4222-8222-222222222222",
  profileSnapshot: "55555555-5555-4555-8555-555555555555",
  strategyVersion: "66666666-6666-4666-8666-666666666666",
});

/** The run-level review facet of a run whose Role is active and Brain approved. */
export const reviewRun: SourcingResultsReviewRunView = Object.freeze({
  runId,
  runSuperseded: false,
  roleActive: true,
  roleBrainApproved: true,
  undecidedCount: 2,
  approvedCount: 1,
  rejectedCount: 1,
  unavailableCount: 0,
  readyCount: 1,
  rejectionReasons: Object.freeze({
    standardCatalogVersion: 1,
    standards: Object.freeze([
      "too_senior",
      "too_junior",
      "wrong_industry",
      "tenure_too_long",
      "already_done_exact_role",
    ] as const),
    brainVersionId: null,
    brain: Object.freeze([]),
  }),
});

export function reviewReady(
  overrides: Partial<SourcingResultsReviewRunView> = {},
): SourcingResultsReviewData {
  return { status: "ready", run: { ...reviewRun, ...overrides } };
}

/** A row's review facet: reviewable and undecided unless overridden. */
export function reviewRow(
  resultId: string,
  overrides: Partial<SourcingResultsReviewRowView> = {},
): SourcingResultsReviewRowView {
  return {
    resultId,
    candidacyId: idsReviewRow.candidacy,
    profileSnapshotId: idsReviewRow.profileSnapshot,
    strategyVersionId: idsReviewRow.strategyVersion,
    candidacyLockVersion: "0",
    reviewDisposition: "pending",
    reviewable: true,
    unavailableReason: null,
    decision: null,
    profile: null,
    criteria: [],
    ...overrides,
  };
}

/** A saved candidate profile with every section filled. */
export const noEvidence = {
  invalidWithinLimitCount: 0,
  omittedByLimitCount: 0,
  receivedCount: 0,
};
export const riverProfile: CandidateReviewProfile = {
  collectionEvidence: {
    currentEmployment: noEvidence,
    pastEmployment: noEvidence,
    schools: noEvidence,
  },
  currentCompanyName: "Rippling",
  currentEmployment: [
    {
      employerDomain: "rippling.example",
      employerName: "Rippling",
      endDate: null,
      startDate: { precision: "month", value: "2025-10" },
      title: "Senior Sales Development Representative",
    },
  ],
  currentTitle: "Senior Sales Development Representative",
  fullName: "River Bista",
  headline: "Senior SDR",
  linkedinUrl: "https://www.linkedin.com/in/river-bista",
  location: "New York, New York, United States",
  pastEmployment: [
    {
      employerDomain: "rippling.example",
      employerName: "Rippling",
      endDate: { precision: "month", value: "2025-10" },
      startDate: { precision: "month", value: "2024-07" },
      title: "Sales Development Representative",
    },
    {
      employerDomain: null,
      employerName: "Ping Identity",
      endDate: { precision: "month", value: "2023-11" },
      startDate: { precision: "month", value: "2022-04" },
      title: "Associate Account Manager",
    },
    {
      employerDomain: null,
      employerName: "Ping Identity",
      endDate: { precision: "month", value: "2022-04" },
      startDate: { precision: "month", value: "2021-09" },
      title: "Outbound Sales Development Representative",
    },
    {
      employerDomain: null,
      employerName: "Ping Identity",
      endDate: { precision: "month", value: "2021-09" },
      startDate: { precision: "month", value: "2021-06" },
      title: "Inbound Sales Development Representative",
    },
  ],
  photoUrl: "https://images.example.test/river.jpg",
  richerDetailsSaved: true,
  schools: [
    {
      degree: "Bachelor of Arts - BA",
      degreeTruncated: false,
      description: null,
      descriptionTruncated: false,
      endDate: { precision: "year", value: "2021" },
      location: "New York",
      locationTruncated: false,
      name: "Baruch College",
      startDate: { precision: "year", value: "2017" },
    },
  ],
};

/** A loaded, run-pinned profile snapshot as the facet read returns it. */
export function loaded(profile: CandidateReviewProfile = riverProfile) {
  return { profile, schemaVersion: 4, status: "loaded" as const };
}
