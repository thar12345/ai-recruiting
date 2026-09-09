import type { SourcingSurfaceSnapshot } from "@provena/contracts";

import type {
  SourcingResultsPanelState,
  SourcingSurfaceResultView,
} from "@/features/roles/sourcing-results/sourcing-results-state";

function projectResult(
  snapshot: SourcingSurfaceSnapshot,
  result: SourcingSurfaceSnapshot["results"][number],
): SourcingSurfaceResultView {
  const contact = result.recentContact;
  const runAcceptsOverride =
    snapshot.run.status === "evaluating" || snapshot.run.status === "completed";
  const mayRequestOverride =
    snapshot.run.isLatest &&
    runAcceptsOverride &&
    result.eligibility === "recent_contact" &&
    result.exclusionReason === "recent_contact_other_role" &&
    result.currentSuppression === null &&
    contact !== null;
  return Object.freeze({
    candidacyId: result.candidacyId,
    companyId: snapshot.companyId,
    currentCompany: result.display.currentCompanyName,
    currentReviewability: result.currentReviewability,
    currentSuppressed: result.currentSuppression !== null,
    currentTitle: result.display.currentTitle,
    displayName: result.display.fullName,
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
    roleId: snapshot.roleId,
    runId: snapshot.run.id,
  });
}

/** Project only browser-safe display and exact confirmation bindings. */
export function projectSourcingResultsPanel(
  snapshot: SourcingSurfaceSnapshot,
): SourcingResultsPanelState {
  const identityConflicts = Object.freeze(
    snapshot.identityConflicts.map((conflict) =>
      Object.freeze({
        displayName: conflict.displayName,
        id: conflict.id,
        providerOrdinal: conflict.providerOrdinal,
      }),
    ),
  );
  const results = Object.freeze(
    snapshot.results.map((result) => projectResult(snapshot, result)),
  );
  return Object.freeze({
    counts: Object.freeze({
      excluded:
        identityConflicts.length +
        results.filter((result) => result.immutableEligibility !== "eligible")
          .length,
      reviewable: results.filter(
        (result) => result.currentReviewability === "reviewable",
      ).length,
      total: identityConflicts.length + results.length,
    }),
    identityConflicts,
    results,
    roleId: snapshot.roleId,
    run: Object.freeze({
      id: snapshot.run.id,
      isLatest: snapshot.run.isLatest,
      number: snapshot.run.runNumber,
      status: snapshot.run.status,
    }),
  });
}

export function emptySourcingResultsPanel(
  roleId: string,
): SourcingResultsPanelState {
  return Object.freeze({
    counts: Object.freeze({ excluded: 0, reviewable: 0, total: 0 }),
    identityConflicts: Object.freeze([]),
    results: Object.freeze([]),
    roleId,
    run: null,
  });
}
