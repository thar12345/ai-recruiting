import type {
  AutonomousSourcingAdvanceView as ApplicationAdvanceView,
  AutonomousSourcingCycleSummary,
  AutonomousSourcingRoleView as ApplicationRoleView,
} from "@provena/application";
import type { AutonomousSourcingPersonaMode } from "@provena/domain";

import type {
  AutonomousSourcingAdvanceView,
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

export function toAutonomousSourcingAdvanceView(
  advance: ApplicationAdvanceView,
): AutonomousSourcingAdvanceView {
  return Object.freeze({
    decisionBatchMin: advance.decisionBatchMin,
    decisionsSinceCycle: advance.decisionsSinceCycle,
    latestCycle:
      advance.latestCycle === null
        ? null
        : Object.freeze({
            cycleNumber: advance.latestCycle.cycleNumber,
            decided: advance.latestCycle.decided,
            requiredPercent: advance.latestCycle.requiredPercent,
            shown: advance.latestCycle.decided + advance.latestCycle.waiting,
          }),
    lockVersion: advance.lockVersion,
    monthResetsAt: advance.monthResetsAt.toISOString(),
    overridable: advance.overridable,
    pauseReason: advance.pauseReason,
    queueLimit: advance.queueLimit,
    runNowBlocker: advance.runNowBlocker,
    state: advance.state,
    undecidedTotal: advance.undecidedTotal,
    weekResetsAt: advance.weekResetsAt.toISOString(),
    weekTimeZone: advance.weekTimeZone,
  });
}

/**
 * Projects the application views into what the Role header, the pause banner and
 * the cycle panel draw. The company list is a page of its own and is read
 * separately.
 */
export function toAutonomousSourcingRoleView(
  view: ApplicationRoleView,
  advance: ApplicationAdvanceView,
  personaMode: AutonomousSourcingPersonaMode,
): AutonomousSourcingRoleView {
  return Object.freeze({
    advance: toAutonomousSourcingAdvanceView(advance),
    companyName: view.role.companyName,
    cycle: view.cycle === null ? null : toCycleView(view.cycle),
    enabled: view.role.enabled,
    personaMode,
    roleId: view.role.roleId,
    roleTitle: view.role.roleTitle,
    spend: Object.freeze({
      monthUsd: microUsdToUsd(view.spend.monthSpendMicroUsd),
      monthlyCapUsd: microUsdToUsd(view.spend.monthlyCapMicroUsd),
    }),
  });
}
