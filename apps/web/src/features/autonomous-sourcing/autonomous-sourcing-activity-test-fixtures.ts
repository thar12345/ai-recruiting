import type { AutonomousSourcingActivityView as ApplicationActivityView } from "@provena/application";

import type { AutonomousSourcingActivityView } from "./autonomous-sourcing-activity-state";
import { toAutonomousSourcingActivityView } from "./autonomous-sourcing-activity-view-model";

export const activityRoleId = "00000000-0000-4000-8000-000000000201";
export const activityFixtureIds = {
  buildRow: "00000000-0000-4000-8000-000000000501",
  checkRow: "00000000-0000-4000-8000-000000000502",
  cycleOne: "00000000-0000-4000-8000-000000000301",
  cycleTwo: "00000000-0000-4000-8000-000000000302",
  learningRow: "00000000-0000-4000-8000-000000000503",
} as const;

const cost = (
  chargedMicroUsd: number,
  knownMicroUsd = chargedMicroUsd,
  unknownCount = 0,
) => ({ chargedMicroUsd, knownMicroUsd, unknownCount });

/**
 * A Role with a cycle under review whose costs are partly unknown, an older completed
 * cycle that cost nothing, and this month's builds, company checks and learning runs.
 * The month adds up: 324,000 + 68,000 + 17,000 + 90,000 is 499,000.
 */
export const applicationActivityView: ApplicationActivityView = Object.freeze({
  cycles: Object.freeze([
    Object.freeze({
      completedAt: null,
      counts: Object.freeze({
        approved: 3,
        companiesPlanned: 7,
        judged: 23,
        profilesFound: 60,
        queued: 20,
        rejectSamples: 3,
        rejected: 6,
        searched: 4,
        waiting: 14,
      }),
      createdAt: new Date("2026-11-22T13:05:05.000Z"),
      cycleId: activityFixtureIds.cycleTwo,
      cycleNumber: 2,
      failureReason: null,
      spend: Object.freeze({
        ai: cost(245_000, 105_000, 4),
        callsInFlight: 3,
        chargedMicroUsd: 324_000,
        exa: cost(79_000, 25_000, 5),
      }),
      startedAt: new Date("2026-11-22T13:05:06.000Z"),
      status: "reviewing",
      stopReason: null,
      trigger: "threshold",
    }),
    Object.freeze({
      completedAt: new Date("2026-11-20T10:00:00.000Z"),
      counts: Object.freeze({
        approved: 0,
        companiesPlanned: 5,
        judged: 0,
        profilesFound: 0,
        queued: 0,
        rejectSamples: 0,
        rejected: 0,
        searched: 0,
        waiting: 0,
      }),
      createdAt: new Date("2026-11-20T09:00:00.000Z"),
      cycleId: activityFixtureIds.cycleOne,
      cycleNumber: 1,
      failureReason: null,
      spend: Object.freeze({
        ai: cost(0),
        callsInFlight: 0,
        chargedMicroUsd: 0,
        exa: cost(0),
      }),
      startedAt: new Date("2026-11-20T09:00:05.000Z"),
      status: "completed",
      stopReason: "monthly_cap_reached",
      trigger: "switch_on",
    }),
  ]),
  cyclesTruncated: false,
  month: Object.freeze({
    capReached: false,
    inFlightMicroUsd: 64_000,
    parts: Object.freeze({
      companyChecks: Object.freeze({
        ai: null,
        count: 2,
        exa: cost(17_000, 9_000, 1),
      }),
      cycles: Object.freeze({
        ai: cost(245_000, 105_000, 4),
        count: 2,
        exa: cost(79_000, 25_000, 5),
      }),
      learningRuns: Object.freeze({
        ai: cost(90_000, 40_000, 1),
        count: 1,
        exa: null,
      }),
      targetListBuilds: Object.freeze({
        ai: cost(55_000, 25_000, 1),
        count: 2,
        exa: cost(13_000, 7_000, 1),
      }),
    }),
    resetsAt: new Date("2026-12-01T00:00:00.000Z"),
    spentMicroUsd: 499_000,
    startsAt: new Date("2026-11-01T00:00:00.000Z"),
  }),
  other: Object.freeze([
    Object.freeze({
      ai: cost(25_000),
      createdAt: new Date("2026-11-22T13:00:00.000Z"),
      exa: cost(13_000, 7_000, 1),
      id: activityFixtureIds.buildRow,
      kind: "target_list_build",
      status: "completed",
    }),
    Object.freeze({
      ai: null,
      createdAt: new Date("2026-11-22T12:00:00.000Z"),
      exa: cost(9_000),
      id: activityFixtureIds.checkRow,
      kind: "company_check",
      status: "resolved",
    }),
    Object.freeze({
      ai: cost(90_000, 40_000, 1),
      createdAt: new Date("2026-11-22T11:00:00.000Z"),
      exa: null,
      id: activityFixtureIds.learningRow,
      kind: "learning_run",
      status: "failed",
    }),
  ]),
  otherTruncated: false,
  settings: Object.freeze({
    effectiveCapMicroUsd: 500_000_000,
    enabled: true,
    hasSettings: true,
    lockVersion: 3,
    monthlyCapMicroUsd: null,
    pauseReason: null,
    policyMonthlyCapMicroUsd: 500_000_000,
  }),
});

export const screenActivityView: AutonomousSourcingActivityView =
  toAutonomousSourcingActivityView(activityRoleId, applicationActivityView);

/** A Role with no cycles and no spend, as a never switched Role reads. */
export const emptyApplicationActivityView: ApplicationActivityView =
  Object.freeze({
    ...applicationActivityView,
    cycles: Object.freeze([]),
    month: Object.freeze({
      ...applicationActivityView.month,
      inFlightMicroUsd: 0,
      parts: Object.freeze({
        companyChecks: Object.freeze({ ai: null, count: 0, exa: cost(0) }),
        cycles: Object.freeze({ ai: cost(0), count: 0, exa: cost(0) }),
        learningRuns: Object.freeze({ ai: cost(0), count: 0, exa: null }),
        targetListBuilds: Object.freeze({
          ai: cost(0),
          count: 0,
          exa: cost(0),
        }),
      }),
      spentMicroUsd: 0,
    }),
    other: Object.freeze([]),
    settings: Object.freeze({
      ...applicationActivityView.settings,
      enabled: false,
      hasSettings: false,
      lockVersion: 0,
    }),
  });

export const emptyScreenActivityView: AutonomousSourcingActivityView =
  toAutonomousSourcingActivityView(
    activityRoleId,
    emptyApplicationActivityView,
  );
