import type {
  AutonomousSourcingCycleSummary,
  AutonomousSourcingRoleView as ApplicationRoleView,
} from "@provena/application";

import type {
  AutonomousSourcingCycleStateKey,
  AutonomousSourcingCycleView,
  AutonomousSourcingRoleView,
} from "./autonomous-sourcing-role-state";

const microUsdPerUsd = 1_000_000;

export function microUsdToUsd(microUsd: number): number {
  return microUsd / microUsdPerUsd;
}

const stateKeys: Readonly<
  Record<
    AutonomousSourcingCycleSummary["status"],
    AutonomousSourcingCycleStateKey
  >
> = Object.freeze({
  completed: "completed",
  failed: "failed",
  judging: "working",
  planning: "planning",
  queued: "queued",
  reviewing: "working",
  searching: "searching",
});

function toCycleView(
  cycle: AutonomousSourcingCycleSummary,
): AutonomousSourcingCycleView {
  return Object.freeze({
    active: cycle.status !== "completed" && cycle.status !== "failed",
    costUsd: microUsdToUsd(cycle.costMicroUsd),
    cycleNumber: cycle.cycleNumber,
    stateKey: stateKeys[cycle.status],
    stopReason: cycle.stopReason,
  });
}

/**
 * Projects the application view into what the page draws. A company is
 * identified once it has a provider id (queued onward), not identified when the
 * lookup found none, and waiting while its lookup has not run.
 */
export function toAutonomousSourcingRoleView(
  view: ApplicationRoleView,
): AutonomousSourcingRoleView {
  const identified = [];
  const unidentified = [];
  const pending = [];
  for (const target of view.targets) {
    if (target.status === "pending_lookup") {
      pending.push(
        Object.freeze({
          sourceText: target.sourceText,
          targetCompanyId: target.targetCompanyId,
        }),
      );
    } else if (target.status === "not_found" || target.status === "dropped") {
      unidentified.push(
        Object.freeze({
          reason: target.statusReason,
          sourceText: target.sourceText,
          targetCompanyId: target.targetCompanyId,
        }),
      );
    } else {
      identified.push(
        Object.freeze({
          domain: target.domain,
          name: target.name,
          sourceText: target.sourceText,
          targetCompanyId: target.targetCompanyId,
        }),
      );
    }
  }
  return Object.freeze({
    companies: Object.freeze({
      identified: Object.freeze(identified),
      pending: Object.freeze(pending),
      truncated: view.targetsTruncated,
      unidentified: Object.freeze(unidentified),
    }),
    companyName: view.role.companyName,
    cycle: view.cycle === null ? null : toCycleView(view.cycle),
    enabled: view.role.enabled,
    roleId: view.role.roleId,
    roleTitle: view.role.roleTitle,
    spend: Object.freeze({
      monthUsd: microUsdToUsd(view.spend.monthSpendMicroUsd),
      monthlyCapUsd: microUsdToUsd(view.spend.monthlyCapMicroUsd),
    }),
    startBlocker: view.role.startBlocker,
  });
}
