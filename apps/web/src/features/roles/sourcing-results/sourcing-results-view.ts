import type { SourcingRunProgress } from "@provena/application";
import {
  candidateResultsSorts,
  type SourcingRunResultsCandidate,
  type SourcingRunResultsPage,
} from "@provena/contracts/browser";

import type {
  SourcingResultsPanelState,
  SourcingRunHardExclusionsView,
  SourcingResultsProgressView,
  SourcingResultsSort,
  SourcingEnrichmentView,
  SourcingSurfaceResultView,
} from "@/features/roles/sourcing-results/sourcing-results-state";

/** An absent, repeated or unknown sort falls back to the fit order. */
export function parseSourcingResultsSort(
  value: string | string[] | undefined,
): SourcingResultsSort {
  return candidateResultsSorts.find((sort) => sort === value) ?? "fit";
}

export function parseSourcingResultsPage(
  value: string | string[] | undefined,
): number {
  if (Array.isArray(value) || !/^[1-9]\d{0,5}$/u.test(value ?? "")) return 1;
  const page = Number(value);
  return Number.isSafeInteger(page) && page <= 1_000_000 ? page : 1;
}

export function parseExplicitRunId(
  value: string | string[] | undefined,
): Readonly<{ explicit: boolean; runId: string | null }> {
  if (value === undefined)
    return Object.freeze({ explicit: false, runId: null });
  if (
    Array.isArray(value) ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      value,
    )
  ) {
    return Object.freeze({ explicit: true, runId: null });
  }
  return Object.freeze({ explicit: true, runId: value });
}

/**
 * The persisted enrichment state plus the exact server quote. A request is
 * offered only on the latest Run's eligible, currently unsuppressed result.
 */
function projectEnrichment(
  page: SourcingRunResultsPage,
  result: SourcingRunResultsCandidate,
): SourcingEnrichmentView | null {
  const enrichment = result.enrichment;
  if (enrichment === null) return null;
  const quote = enrichment.request;
  const offered =
    quote.available &&
    page.run.isLatest &&
    result.eligibility === "eligible" &&
    result.currentSuppression === null &&
    quote.generation !== null &&
    quote.priceMilliCredits !== null &&
    quote.scoringReservationMilliUsd !== null;
  return Object.freeze({
    devPlatformState: enrichment.devPlatformState,
    enrichedProfile: enrichment.enrichedProfile,
    generation: enrichment.generation,
    request:
      offered &&
      quote.generation !== null &&
      quote.priceMilliCredits !== null &&
      quote.scoringReservationMilliUsd !== null
        ? Object.freeze({
            generation: quote.generation,
            priceMilliCredits: quote.priceMilliCredits,
            scoringReservationMilliUsd: quote.scoringReservationMilliUsd,
          })
        : null,
    requestReason: quote.reason,
    source: enrichment.source,
    stage2FailureSubCode: enrichment.stage2FailureSubCode,
    stage2Status: enrichment.stage2Status,
    state: enrichment.state,
  });
}

function projectResult(
  page: SourcingRunResultsPage,
  result: SourcingRunResultsCandidate,
): SourcingSurfaceResultView {
  const contact = result.recentContact;
  const runAcceptsOverride =
    page.run.status === "evaluating" || page.run.status === "completed";
  const mayRequestOverride =
    page.run.isLatest &&
    runAcceptsOverride &&
    result.eligibility === "recent_contact" &&
    result.exclusionReason === "recent_contact_other_role" &&
    result.currentSuppression === null &&
    contact !== null;
  return Object.freeze({
    candidacyId: result.candidacyId,
    companyId: page.company.id,
    currentCompany: result.display.currentCompanyName,
    currentReviewability: result.currentReviewability,
    currentSuppressed: result.currentSuppression !== null,
    currentTitle: result.display.currentTitle,
    displayName: result.display.fullName,
    enrichment: projectEnrichment(page, result),
    evaluation: result.evaluation,
    exclusionReason: result.exclusionReason,
    headline: result.display.headline,
    immutableEligibility: result.eligibility,
    location: result.display.location,
    override:
      contact !== null && mayRequestOverride
        ? Object.freeze({
            contactSafetyCheckId: contact.contactSafetyCheckId,
            expectedStateToken: contact.expectedStateToken,
            recentMessageId: contact.messageId,
          })
        : null,
    personId: result.personId,
    profile: result.profile,
    providerRank: result.providerRank,
    quadrant: result.quadrant,
    retrievalFit: result.retrievalFit,
    recentContact:
      contact === null
        ? null
        : Object.freeze({
            channel: contact.channel,
            checkedAt: contact.checkedAt,
            contactSafetyCheckId: contact.contactSafetyCheckId,
            messageId: contact.messageId,
            otherRoleId: contact.otherRoleId,
            sentAt: contact.sentAt,
            windowDays: contact.windowDays,
          }),
    resultId: result.id,
    reviewDisposition: result.reviewDisposition,
    roleId: page.role.id,
    runId: page.run.id,
    signals: result.signals,
  });
}

function projectProgress(
  progress: SourcingRunProgress | null,
): SourcingResultsProgressView | null {
  if (progress === null) return null;
  return Object.freeze({
    completion:
      progress.historicalCompletion === null
        ? null
        : Object.freeze({
            completedAt: progress.historicalCompletion.completedAt,
            kind: progress.historicalCompletion.kind,
            revision: progress.historicalCompletion.completionRevision,
          }),
    cost: progress.costs,
    counts: progress.counts,
    countsProvisional: progress.countsProvisional,
    currentReviewability: progress.currentReviewable,
  });
}

/** Project only browser-safe display, evidence and exact confirmation bindings. */
export function projectSourcingResultsPanel(
  page: SourcingRunResultsPage,
  progress: SourcingRunProgress | null,
  hardExclusions: SourcingRunHardExclusionsView = Object.freeze({
    status: "unavailable" as const,
  }),
): SourcingResultsPanelState {
  const identityConflicts = Object.freeze(
    page.rows
      .filter((row) => row.kind === "identity_conflict")
      .map((conflict) =>
        Object.freeze({
          displayName: conflict.displayName,
          id: conflict.id,
          providerOrdinal: conflict.providerOrdinal,
        }),
      ),
  );
  const results = Object.freeze(
    page.rows
      .filter((row) => row.kind === "candidate")
      .map((result) => projectResult(page, result)),
  );
  return Object.freeze({
    companyName: page.company.name,
    hardExclusions,
    identityConflicts,
    page: Object.freeze({
      number: page.page.number,
      totalPages: page.page.totalPages,
      totalRows: page.page.totalRows,
    }),
    progress: projectProgress(progress),
    results,
    roleId: page.role.id,
    roleTitle: page.role.title,
    run: Object.freeze({
      companyBrainVersionId: page.run.companyBrainVersionId,
      completedAt: page.run.completedAt,
      completionRevision: page.run.completionRevision,
      createdAt: page.run.createdAt,
      failureCode: page.run.failureCode,
      id: page.run.id,
      isLatest: page.run.isLatest,
      number: page.run.runNumber,
      provenance: page.run.provenance,
      requestedBatchSize: page.run.requestedBatchSize,
      roleBrainVersionId: page.run.roleBrainVersionId,
      source: page.run.source,
      startedAt: page.run.startedAt,
      status: page.run.status,
      strategyVersionId: page.run.strategyVersionId,
    }),
    sort: page.sort,
    summary: page.summary,
  });
}

export function emptySourcingResultsPanel(
  roleId: string,
): SourcingResultsPanelState {
  return Object.freeze({
    companyName: null,
    hardExclusions: null,
    identityConflicts: Object.freeze([]),
    page: Object.freeze({ number: 1, totalPages: 0, totalRows: 0 }),
    progress: null,
    results: Object.freeze([]),
    roleId,
    roleTitle: null,
    run: null,
    sort: "fit",
    summary: null,
  });
}
