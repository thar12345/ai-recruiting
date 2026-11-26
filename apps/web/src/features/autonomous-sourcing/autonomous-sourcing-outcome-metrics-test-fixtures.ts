import type {
  AutonomousSourcingOutcomeFigures,
  AutonomousSourcingOutcomeMetricsView,
} from "@provena/application";
import type {
  AutonomousSourcingChatComparability,
  AutonomousSourcingCostPart,
  AutonomousSourcingOutcomeCounts,
} from "@provena/domain";

import {
  metricsAsOf,
  metricsRoleId,
  metricsRoleThreeId,
  metricsRoleTwoId,
} from "./autonomous-sourcing-metrics-test-fixtures";
import { toAutonomousSourcingOutcomeMetricsView } from "./autonomous-sourcing-outcome-metrics-view-model";

const part = (
  chargedMicroUsd: number,
  knownMicroUsd: number,
  unknownCount: number,
): AutonomousSourcingCostPart => ({
  chargedMicroUsd,
  knownMicroUsd,
  unknownCount,
});
const known = (knownMicroUsd: number, unknownCount: number) => ({
  knownMicroUsd,
  unknownCount,
});
const stored = (storedMicroUsd: number) => ({ storedMicroUsd });
export const noOutcomeCounts: AutonomousSourcingOutcomeCounts = {
  approved: 0,
  contacted: 0,
  interested: 0,
  interestedByAi: 0,
  interestedByMember: 0,
  labelledByAi: 0,
  labelledByMember: 0,
  replied: 0,
  unlabelled: 0,
};
const roleCountsOf = (
  comparability: AutonomousSourcingChatComparability,
): Record<AutonomousSourcingChatComparability, number> => ({
  crustdata_only: comparability === "crustdata_only" ? 1 : 0,
  exa_only: comparability === "exa_only" ? 1 : 0,
  no_chat_runs: comparability === "no_chat_runs" ? 1 : 0,
  partly_crustdata: comparability === "partly_crustdata" ? 1 : 0,
});
export const zeroEngine = (
  cycles = 0,
  approved = 0,
): AutonomousSourcingOutcomeFigures["engine"] => ({
  cycles: {
    ai: part(0, 0, 0),
    approved,
    callsInFlight: 0,
    count: cycles,
    exa: part(0, 0, 0),
  },
  outsideCycles: {
    companyChecks: { count: 0, exa: part(0, 0, 0) },
    learningRuns: { ai: part(0, 0, 0), count: 0 },
    targetListBuilds: { ai: part(0, 0, 0), count: 0, exa: part(0, 0, 0) },
  },
  replay: { ai: part(0, 0, 0), count: 0 },
});
export const noConversation: AutonomousSourcingOutcomeFigures["chat"]["conversation"] =
  {
    agentTurns: 0,
    ai: known(0, 0),
    approved: 0,
    includedRoles: 0,
    judge: known(0, 0),
    legacyTurns: 0,
    providerLookups: known(0, 0),
    search: stored(0),
    unattributedAgentTurns: 0,
  };

/** Chats on Exa only, with every kind of cost and of outcome. 4 approvals; 170000 of known cost in cycles. */
export const outcomeRoleOne: AutonomousSourcingOutcomeFigures = {
  chat: {
    approved: 2,
    approvedOnCrustdataRuns: 0,
    comparability: "exa_only",
    conversation: {
      agentTurns: 2,
      ai: known(13_000, 2),
      approved: 2,
      includedRoles: 1,
      judge: known(30_000, 4),
      legacyTurns: 2,
      providerLookups: known(5_000, 1),
      search: stored(100_000),
      unattributedAgentTurns: 1,
    },
    crustRuns: 0,
    exaRuns: 2,
    judge: known(30_000, 4),
    roleCounts: roleCountsOf("exa_only"),
    search: stored(100_000),
  },
  engine: {
    cycles: {
      ai: part(165_000, 115_000, 2),
      approved: 4,
      callsInFlight: 2,
      count: 2,
      exa: part(70_000, 55_000, 2),
    },
    outsideCycles: {
      companyChecks: { count: 1, exa: part(9_000, 9_000, 0) },
      learningRuns: { ai: part(90_000, 40_000, 1), count: 1 },
      targetListBuilds: {
        ai: part(25_000, 25_000, 0),
        count: 1,
        exa: part(7_000, 0, 1),
      },
    },
    replay: { ai: part(0, 0, 0), count: 0 },
  },
  outcomes: {
    autonomous_sourcing: {
      approved: 2,
      contacted: 1,
      interested: 1,
      interestedByAi: 1,
      interestedByMember: 0,
      labelledByAi: 1,
      labelledByMember: 0,
      replied: 1,
      unlabelled: 0,
    },
    sourcing: {
      approved: 12,
      contacted: 10,
      interested: 3,
      interestedByAi: 1,
      interestedByMember: 2,
      labelledByAi: 2,
      labelledByMember: 4,
      replied: 7,
      unlabelled: 1,
    },
  },
};
/** Ran Crustdata only: nothing to compare. */
export const outcomeRoleTwo: AutonomousSourcingOutcomeFigures = {
  chat: {
    approved: 0,
    approvedOnCrustdataRuns: 1,
    comparability: "crustdata_only",
    conversation: noConversation,
    crustRuns: 1,
    exaRuns: 0,
    judge: known(0, 0),
    roleCounts: roleCountsOf("crustdata_only"),
    search: stored(0),
  },
  engine: zeroEngine(1, 2),
  outcomes: {
    autonomous_sourcing: noOutcomeCounts,
    sourcing: {
      ...noOutcomeCounts,
      approved: 1,
      contacted: 1,
      interested: 1,
      interestedByMember: 1,
      labelledByMember: 1,
      replied: 1,
    },
  },
};
/** Ran both kinds: the Exa runs are compared, the conversation is not. */
export const outcomeRoleThree: AutonomousSourcingOutcomeFigures = {
  chat: {
    approved: 1,
    approvedOnCrustdataRuns: 1,
    comparability: "partly_crustdata",
    conversation: noConversation,
    crustRuns: 1,
    exaRuns: 1,
    judge: known(0, 0),
    roleCounts: roleCountsOf("partly_crustdata"),
    search: stored(50_000),
  },
  engine: zeroEngine(1, 1),
  outcomes: {
    autonomous_sourcing: noOutcomeCounts,
    sourcing: { ...noOutcomeCounts, approved: 1 },
  },
};

export const outcomeRoleScope = {
  asOf: metricsAsOf,
  roleId: metricsRoleId,
  rolesIncluded: 1,
  windowStartsAt: new Date("2026-08-22T12:00:00.000Z"),
} as const;

export const applicationOutcomeRoleView: AutonomousSourcingOutcomeMetricsView =
  {
    ...outcomeRoleOne,
    perRole: null,
    perRoleTruncated: null,
    scope: outcomeRoleScope,
  };

type Additive = Record<string, unknown>;
function sum(rows: readonly Additive[]): Additive {
  const out: Additive = {};
  for (const key of Object.keys(rows[0]!)) {
    const value = rows[0]![key];
    if (key === "comparability") out[key] = null;
    else if (typeof value === "number") {
      out[key] = rows.reduce((total, row) => total + (row[key] as number), 0);
    } else out[key] = sum(rows.map((row) => row[key] as Additive));
  }
  return out;
}
const totals = sum([
  outcomeRoleOne,
  outcomeRoleTwo,
  outcomeRoleThree,
]) as unknown as AutonomousSourcingOutcomeFigures;

export const applicationOutcomeAcrossView: AutonomousSourcingOutcomeMetricsView =
  {
    ...totals,
    perRole: [
      { ...outcomeRoleOne, roleId: metricsRoleId },
      { ...outcomeRoleTwo, roleId: metricsRoleTwoId },
      { ...outcomeRoleThree, roleId: metricsRoleThreeId },
    ],
    perRoleTruncated: false,
    scope: { ...outcomeRoleScope, roleId: null, rolesIncluded: 3 },
  };

/** A Role with nothing: no cycle, no chat run and nothing approved. */
export const applicationOutcomeEmptyView: AutonomousSourcingOutcomeMetricsView =
  {
    chat: {
      approved: 0,
      approvedOnCrustdataRuns: 0,
      comparability: "no_chat_runs",
      conversation: noConversation,
      crustRuns: 0,
      exaRuns: 0,
      judge: known(0, 0),
      roleCounts: roleCountsOf("no_chat_runs"),
      search: stored(0),
    },
    engine: zeroEngine(),
    outcomes: {
      autonomous_sourcing: noOutcomeCounts,
      sourcing: noOutcomeCounts,
    },
    perRole: null,
    perRoleTruncated: null,
    scope: outcomeRoleScope,
  };

const titles = new Map<string, string>([
  [metricsRoleId, "Staff Engineer"],
  [metricsRoleTwoId, "Designer"],
]);
export const screenOutcomeRoleView = toAutonomousSourcingOutcomeMetricsView(
  90,
  applicationOutcomeRoleView,
  null,
);
export const screenOutcomeAcrossView = toAutonomousSourcingOutcomeMetricsView(
  90,
  applicationOutcomeAcrossView,
  titles,
);
export const screenOutcomeEmptyView = toAutonomousSourcingOutcomeMetricsView(
  90,
  applicationOutcomeEmptyView,
  null,
);
