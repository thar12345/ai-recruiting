import type {
  AutonomousSourcingActivityView as ApplicationActivityView,
  AutonomousSourcingMonthPart,
} from "@provena/application";
import {
  addAutonomousSourcingCostParts,
  autonomousSourcingCostPerApproved,
  describeAutonomousSourcingCost,
  emptyAutonomousSourcingCostPart,
  type AutonomousSourcingCostDescription,
  type AutonomousSourcingCostPart,
} from "@provena/domain";

import type {
  AutonomousSourcingActivityView,
  AutonomousSourcingCostView,
  AutonomousSourcingMonthPartView,
} from "./autonomous-sourcing-activity-state";

const microUsdPerUsd = 1_000_000;

function usd(microUsd: number): number {
  return microUsd / microUsdPerUsd;
}

/** A cost as the page draws it. A cost with an unknown part is never an exact amount or nothing. */
export function toAutonomousSourcingCostView(
  part: AutonomousSourcingCostPart,
): AutonomousSourcingCostView {
  const description: AutonomousSourcingCostDescription =
    describeAutonomousSourcingCost(part);
  switch (description.kind) {
    case "none":
      return Object.freeze({ kind: "none" });
    case "exact":
      return Object.freeze({
        amountUsd: usd(description.amountMicroUsd),
        kind: "exact",
      });
    case "partly_unknown":
      return Object.freeze({
        countedUsd: usd(description.countedMicroUsd),
        kind: "partly_unknown",
        knownUsd: usd(description.knownMicroUsd),
        unknownCount: description.unknownCount,
      });
    case "unknown":
      return Object.freeze({
        countedUsd: usd(description.countedMicroUsd),
        kind: "unknown",
        unknownCount: description.unknownCount,
      });
  }
}

function sumOf(
  ...parts: readonly (AutonomousSourcingCostPart | null)[]
): AutonomousSourcingCostPart {
  return parts.reduce<AutonomousSourcingCostPart>(
    (sum, part) =>
      part === null ? sum : addAutonomousSourcingCostParts(sum, part),
    emptyAutonomousSourcingCostPart,
  );
}

function toMonthPartView(
  source: AutonomousSourcingMonthPartView["source"],
  part: AutonomousSourcingMonthPart,
): AutonomousSourcingMonthPartView {
  return Object.freeze({
    count: part.count,
    source,
    total: toAutonomousSourcingCostView(sumOf(part.exa, part.ai)),
  });
}

/**
 * Projects the activity into what the page draws: dollars instead of micro-dollars, a
 * cost description for every amount, and the month's total taken from the number the paid
 * doors read and never summed here. The unknown count and the known amount of the month
 * are the parts' together, because only counts and known amounts add up across sources.
 */
export function toAutonomousSourcingActivityView(
  roleId: string,
  view: ApplicationActivityView,
): AutonomousSourcingActivityView {
  const { month, settings } = view;
  const parts = [
    toMonthPartView("cycles", month.parts.cycles),
    toMonthPartView("target_list_builds", month.parts.targetListBuilds),
    toMonthPartView("company_checks", month.parts.companyChecks),
    toMonthPartView("learning_runs", month.parts.learningRuns),
  ];
  const monthSum = sumOf(
    month.parts.cycles.exa,
    month.parts.cycles.ai,
    month.parts.targetListBuilds.exa,
    month.parts.targetListBuilds.ai,
    month.parts.companyChecks.exa,
    month.parts.learningRuns.ai,
  );
  return Object.freeze({
    cap: Object.freeze({
      effectiveCapUsd: usd(settings.effectiveCapMicroUsd),
      enabled: settings.enabled,
      hasSettings: settings.hasSettings,
      lockVersion: String(settings.lockVersion),
      monthlyCapUsd:
        settings.monthlyCapMicroUsd === null
          ? null
          : usd(settings.monthlyCapMicroUsd),
      pauseReason: settings.pauseReason,
      policyCapUsd: usd(settings.policyMonthlyCapMicroUsd),
    }),
    cycles: Object.freeze(
      view.cycles.map((cycle) => {
        const total = sumOf(cycle.spend.exa, cycle.spend.ai);
        const counted: AutonomousSourcingCostPart = Object.freeze({
          ...total,
          chargedMicroUsd: cycle.spend.chargedMicroUsd,
        });
        const perApproved = autonomousSourcingCostPerApproved(
          counted,
          cycle.counts.approved,
        );
        return Object.freeze({
          ai: toAutonomousSourcingCostView(cycle.spend.ai),
          callsInFlight: cycle.spend.callsInFlight,
          counts: Object.freeze({
            approved: cycle.counts.approved,
            companiesPlanned: cycle.counts.companiesPlanned,
            judged: cycle.counts.judged,
            profilesFound: cycle.counts.profilesFound,
            queued: cycle.counts.queued,
            rejectSamples: cycle.counts.rejectSamples,
            rejected: cycle.counts.rejected,
            searched: cycle.counts.searched,
            shown: cycle.counts.queued + cycle.counts.rejectSamples,
            waiting: cycle.counts.waiting,
          }),
          createdAt: cycle.createdAt.toISOString(),
          cycleId: cycle.cycleId,
          cycleNumber: cycle.cycleNumber,
          exa: toAutonomousSourcingCostView(cycle.spend.exa),
          failureReason: cycle.failureReason,
          perApproved:
            perApproved.kind === "none"
              ? Object.freeze({ kind: "none" as const })
              : Object.freeze({
                  amountUsd: usd(perApproved.amountMicroUsd),
                  includesUnknown: perApproved.includesUnknown,
                  kind: "per_approved" as const,
                }),
          status: cycle.status,
          stopReason: cycle.stopReason,
          total: toAutonomousSourcingCostView(counted),
          trigger: cycle.trigger,
        });
      }),
    ),
    cyclesTruncated: view.cyclesTruncated,
    month: Object.freeze({
      capReached: month.capReached,
      inFlightUsd: usd(month.inFlightMicroUsd),
      parts: Object.freeze(parts),
      remainingUsd: usd(
        Math.max(
          0,
          settings.effectiveCapMicroUsd -
            month.spentMicroUsd -
            month.inFlightMicroUsd,
        ),
      ),
      resetsAt: month.resetsAt.toISOString(),
      spentUsd: usd(month.spentMicroUsd),
      startsAt: month.startsAt.toISOString(),
      total: toAutonomousSourcingCostView(
        Object.freeze({
          ...monthSum,
          chargedMicroUsd: month.spentMicroUsd,
        }),
      ),
    }),
    other: Object.freeze(
      view.other.map((row) =>
        Object.freeze({
          ai: row.ai === null ? null : toAutonomousSourcingCostView(row.ai),
          createdAt: row.createdAt.toISOString(),
          exa: row.exa === null ? null : toAutonomousSourcingCostView(row.exa),
          id: row.id,
          kind: row.kind,
          status: row.status,
          total: toAutonomousSourcingCostView(sumOf(row.exa, row.ai)),
        }),
      ),
    ),
    otherTruncated: view.otherTruncated,
    roleId,
  });
}
