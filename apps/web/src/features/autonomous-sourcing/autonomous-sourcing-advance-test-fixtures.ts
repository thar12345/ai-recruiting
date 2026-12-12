import type { AutonomousSourcingAdvanceView as ApplicationAdvanceView } from "@provena/application";

import type { AutonomousSourcingAdvanceView } from "./autonomous-sourcing-role-state";

/** The page's advance view for a Role that is on, not paused and ready to start. */
export function advanceView(
  overrides: Partial<AutonomousSourcingAdvanceView> = {},
): AutonomousSourcingAdvanceView {
  return Object.freeze({
    decisionBatchMin: 10,
    decisionsSinceCycle: null,
    latestCycle: null,
    lockVersion: 1,
    monthResetsAt: "2026-12-01T00:00:00.000Z",
    overridable: false,
    pauseReason: null,
    queueLimit: 150,
    runNowBlocker: null,
    state: "starting",
    undecidedTotal: 0,
    weekResetsAt: "2026-12-07T06:00:00.000Z",
    weekTimeZone: "America/Chicago",
    ...overrides,
  });
}

/** The application's advance view for the same Role. */
export function applicationAdvanceView(
  overrides: Partial<ApplicationAdvanceView> = {},
): ApplicationAdvanceView {
  return Object.freeze({
    decisionBatchMin: 10,
    decisionsSinceCycle: null,
    enabled: true,
    latestCycle: null,
    lockVersion: 1,
    monthResetsAt: new Date("2026-12-01T00:00:00.000Z"),
    overridable: false,
    pauseReason: null,
    pausedAt: null,
    queueLimit: 150,
    runNowBlocker: null,
    state: "starting",
    undecidedTotal: 0,
    weekResetsAt: new Date("2026-12-07T06:00:00.000Z"),
    weekTimeZone: "America/Chicago",
    ...overrides,
  });
}
