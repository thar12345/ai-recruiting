import type {
  AutonomousSourcingExclusionsView,
  AutonomousSourcingTargetListCompany,
  AutonomousSourcingTargetListView,
} from "@provena/application";

import type {
  AutonomousSourcingAddedCompanyOutcomeKey,
  AutonomousSourcingCompaniesEmptyKey,
  AutonomousSourcingCompaniesView,
  AutonomousSourcingCompanyStatusView,
  AutonomousSourcingListedCompanyView,
} from "./autonomous-sourcing-companies-state";
import type { AutonomousSourcingCompanyExclusionView } from "./autonomous-sourcing-exclusions-state";
import {
  exclusionsByCompany,
  toAutonomousSourcingExclusionSectionView,
} from "./autonomous-sourcing-exclusions-view-model";

function statusOf(
  company: AutonomousSourcingTargetListCompany,
  excludedBy: AutonomousSourcingCompanyExclusionView | null,
): AutonomousSourcingCompanyStatusView {
  const base = {
    cycleNumber: null,
    profilesFound: null,
    reason: null,
  } as const;
  if (company.excluded) return Object.freeze({ ...base, key: "removed" });
  if (excludedBy !== null) {
    return Object.freeze({ ...base, key: "excludedByRule" });
  }
  if (company.status === "not_found" || company.status === "dropped") {
    return Object.freeze({
      ...base,
      key: "notIdentified",
      reason: company.statusReason,
    });
  }
  if (company.status === "pending_lookup") {
    return Object.freeze({ ...base, key: "awaitingLookup" });
  }
  const search = company.lastSearch;
  // A search that was never sent spent nothing and found no one, so it reads as
  // not searched.
  if (search === null || search.status === "not_sent") {
    return Object.freeze({ ...base, key: "notSearched" });
  }
  if (search.status === "planned" || search.status === "dispatched") {
    return Object.freeze({
      ...base,
      cycleNumber: search.cycleNumber,
      key: "searching",
    });
  }
  if (search.status === "persisted") {
    return Object.freeze({
      ...base,
      cycleNumber: search.cycleNumber,
      key: "searched",
      profilesFound: search.profilesFound,
    });
  }
  return Object.freeze({
    ...base,
    cycleNumber: search.cycleNumber,
    key: "searchFailed",
  });
}

function toCompanyView(
  company: AutonomousSourcingTargetListCompany,
  excludedBy: AutonomousSourcingCompanyExclusionView | null,
): AutonomousSourcingListedCompanyView {
  return Object.freeze({
    addedByMember: company.sources.some((source) => source.group === "member"),
    domain: company.domain,
    excludedBy,
    lockVersion: company.lockVersion,
    name: company.name,
    pinned: company.pinned,
    position: company.position,
    removed: company.excluded,
    sources: Object.freeze(
      company.sources.map((source) =>
        Object.freeze({ group: source.group, reason: source.reason }),
      ),
    ),
    status: statusOf(company, excludedBy),
    targetCompanyId: company.targetCompanyId,
  });
}

/**
 * What became of a company a Member added, as the dialog words it. A company the
 * list does not hold yet is still pending. A company a Member removed or an
 * exclusion covers is said so, whatever its check found, because neither will be
 * searched.
 */
export function addedCompanyOutcomeOf(
  company: AutonomousSourcingListedCompanyView | undefined,
): AutonomousSourcingAddedCompanyOutcomeKey {
  if (company === undefined) return "pending";
  if (company.removed) return "removed";
  if (company.excludedBy !== null) return "excluded";
  switch (company.status.key) {
    case "awaitingLookup":
      return "pending";
    case "notIdentified":
      switch (company.status.reason) {
        case "no_match":
          return "notFound";
        case "lookup_interrupted":
          return "uncertain";
        case "lookup_ambiguous":
          return "ambiguous";
        case "query_refused":
          return "refused";
        case "duplicate_company":
          return "duplicate";
        default:
          return "couldntCheck";
      }
    default:
      return "confirmed";
  }
}

function emptyKeyOf(
  view: AutonomousSourcingTargetListView,
): AutonomousSourcingCompaniesEmptyKey | null {
  if (view.companies.length > 0) return null;
  if (!view.enabled) return "off";
  return view.cycleNumber === null ? "none" : "noCompanies";
}

/**
 * Projects the application views into what the page draws. The order is the
 * database's, the same one the cycle planner takes its companies in, with removed
 * and excluded companies last, so nothing here sorts. Each company's status is one
 * sentence the screen words in text.
 */
export function toAutonomousSourcingCompaniesView(
  view: AutonomousSourcingTargetListView,
  exclusions: AutonomousSourcingExclusionsView,
): AutonomousSourcingCompaniesView {
  const excludedBy = exclusionsByCompany(exclusions);
  return Object.freeze({
    companies: Object.freeze(
      view.companies.map((company) =>
        toCompanyView(company, excludedBy.get(company.targetCompanyId) ?? null),
      ),
    ),
    cycleNumber: view.cycleNumber,
    emptyKey: emptyKeyOf(view),
    enabled: view.enabled,
    exclusions: toAutonomousSourcingExclusionSectionView(exclusions),
    truncated: view.truncated,
  });
}
