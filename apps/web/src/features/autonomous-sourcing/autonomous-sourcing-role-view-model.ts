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
  judging: "judging",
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
 * Projects the application view into what the Role header and cycle panel draw.
 * The company list is a page of its own and is read separately.
 */
export function toAutonomousSourcingRoleView(
  view: ApplicationRoleView,
): AutonomousSourcingRoleView {
  return Object.freeze({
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
