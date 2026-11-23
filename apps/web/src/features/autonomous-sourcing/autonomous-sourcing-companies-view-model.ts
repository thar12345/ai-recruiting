import type {
  AutonomousSourcingExclusionsView,
  AutonomousSourcingTargetListBuildView,
  AutonomousSourcingTargetListApprovalRule,
  AutonomousSourcingTargetListCompany,
  AutonomousSourcingTargetListView,
  LoadAutonomousSourcingTargetListBuildPortResult,
  LoadAutonomousSourcingTargetMarketSignalsPortResult,
} from "@provena/application";
import { isAutonomousSourcingCompanyLowApproval } from "@provena/domain";

import type { TargetMarketCellView } from "@/features/market-signals/market-signals-state";
import { toTargetMarketCells } from "@/features/market-signals/market-signals-view-model";

import type {
  AutonomousSourcingAddedCompanyOutcomeKey,
  AutonomousSourcingCompaniesEmptyKey,
  AutonomousSourcingCompaniesView,
  AutonomousSourcingCompanyStatusView,
  AutonomousSourcingListedCompanyView,
  AutonomousSourcingTargetListBuildPanelView,
  AutonomousSourcingTargetListBuildSummaryView,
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
  // The list read refuses this reason on any status but dropped.
  const reason = company.statusReason;
  if (reason === "low_approval") {
    return Object.freeze({ ...base, key: "droppedLowApproval" });
  }
  if (company.status === "not_found" || company.status === "dropped") {
    return Object.freeze({
      ...base,
      key: "notIdentified",
      reason,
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
  rule: AutonomousSourcingTargetListApprovalRule,
  market: TargetMarketCellView,
): AutonomousSourcingListedCompanyView {
  return Object.freeze({
    addedByMember: company.sources.some((source) => source.group === "member"),
    approval: Object.freeze({
      approvedCount: company.approval.approvedCount,
      decidedCount: company.approval.decidedCount,
      // The drop rule with the pin exemption left out: a pinned company this
      // would drop is searched anyway, and the row says so.
      pinnedBelowBar:
        company.pinned &&
        isAutonomousSourcingCompanyLowApproval(
          {
            approved: company.approval.approvedCount,
            decided: company.approval.decidedCount,
          },
          rule,
          false,
        ),
    }),
    domain: company.domain,
    excludedBy,
    lockVersion: company.lockVersion,
    market,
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
    // The company was identified and searched; the engine only stopped searching
    // it, so the Member's check of it succeeded.
    case "droppedLowApproval":
      return "confirmed";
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

function buildSummaryOf(
  build: AutonomousSourcingTargetListBuildView,
): AutonomousSourcingTargetListBuildSummaryView {
  return Object.freeze({
    completedAt:
      build.completedAt === null ? null : build.completedAt.toISOString(),
    counts: Object.freeze({
      added: build.counts.added,
      excluded: build.counts.exclusionsAdded,
      merged: build.counts.merged,
      notChecked: build.counts.notChecked,
      notConfirmed: build.counts.notConfirmed + build.counts.uncertain,
    }),
    cycleStartOutcome: build.cycleStartOutcome,
    errorCode: build.errorCode,
    key:
      build.status === "completed"
        ? "built"
        : build.status === "failed"
          ? "failed"
          : "running",
    requestedAt: build.requestedAt.toISOString(),
  });
}

/**
 * The build panel from the build read. A read that failed is `unavailable`, which
 * the page draws as an alert beside the list. A Member who is not allowed to see
 * the Role was already redirected by the list read, so a refusal here is read as
 * unavailable too.
 */
export function toAutonomousSourcingBuildPanelView(
  read: LoadAutonomousSourcingTargetListBuildPortResult | null,
): AutonomousSourcingTargetListBuildPanelView {
  if (read === null || read.outcome !== "loaded") {
    return Object.freeze({ status: "unavailable" });
  }
  return Object.freeze({
    build: read.build === null ? null : buildSummaryOf(read.build),
    refresh: Object.freeze({
      allowed: read.refresh.allowed,
      blocker: read.refresh.blocker,
    }),
    status: "loaded",
  });
}

function emptyKeyOf(
  view: AutonomousSourcingTargetListView,
  buildPanel: AutonomousSourcingTargetListBuildPanelView,
): AutonomousSourcingCompaniesEmptyKey | null {
  if (view.companies.length > 0) return null;
  if (!view.enabled) return "off";
  if (buildPanel.status === "loaded" && buildPanel.build !== null) {
    if (buildPanel.build.key === "running") return "building";
    if (buildPanel.build.key === "failed") return "buildFailed";
  }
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
  buildRead: LoadAutonomousSourcingTargetListBuildPortResult | null,
  marketRead: LoadAutonomousSourcingTargetMarketSignalsPortResult | null,
): AutonomousSourcingCompaniesView {
  const excludedBy = exclusionsByCompany(exclusions);
  const buildPanel = toAutonomousSourcingBuildPanelView(buildRead);
  const marketOf = toTargetMarketCells(marketRead);
  return Object.freeze({
    approvalRule: Object.freeze({
      maxApprovalPercent: view.approvalRule.maxApprovalPercent,
      minDecisions: view.approvalRule.minDecisions,
    }),
    buildPanel,
    companies: Object.freeze(
      view.companies.map((company) =>
        toCompanyView(
          company,
          excludedBy.get(company.targetCompanyId) ?? null,
          view.approvalRule,
          marketOf(company.targetCompanyId),
        ),
      ),
    ),
    cycleNumber: view.cycleNumber,
    emptyKey: emptyKeyOf(view, buildPanel),
    enabled: view.enabled,
    exclusions: toAutonomousSourcingExclusionSectionView(exclusions),
    marketAvailable: marketRead !== null && marketRead.outcome === "loaded",
    truncated: view.truncated,
  });
}
