import { describe, expect, it } from "vitest";

import {
  applicationOutcomeAcrossView,
  applicationOutcomeEmptyView,
  applicationOutcomeRoleView,
  noConversation,
  outcomeRoleOne,
  outcomeRoleThree,
  outcomeRoleTwo,
  zeroEngine,
} from "./autonomous-sourcing-outcome-metrics-test-fixtures";
import {
  metricsRoleId,
  metricsRoleTwoId,
} from "./autonomous-sourcing-metrics-test-fixtures";
import {
  isUnderOneCent,
  toAutonomousSourcingCostPerApprovedView,
  toAutonomousSourcingOutcomeMetricsView,
  toAutonomousSourcingOutcomeRateView,
} from "./autonomous-sourcing-outcome-metrics-view-model";

describe("toAutonomousSourcingOutcomeRateView", () => {
  it("shows counts only below ten and a share from ten", () => {
    expect(toAutonomousSourcingOutcomeRateView(4, 9)).toEqual({
      denominator: 9,
      kind: "too_few",
      needed: 10,
      numerator: 4,
    });
    expect(toAutonomousSourcingOutcomeRateView(4, 10)).toEqual({
      denominator: 10,
      fraction: 0.4,
      kind: "rate",
      numerator: 4,
    });
  });
});

describe("isUnderOneCent", () => {
  it("is an amount above nothing and under one cent", () => {
    expect(isUnderOneCent(0)).toBe(false);
    expect(isUnderOneCent(0.000001)).toBe(true);
    expect(isUnderOneCent(0.0099)).toBe(true);
    expect(isUnderOneCent(0.01)).toBe(false);
    expect(isUnderOneCent(2.5)).toBe(false);
  });
});

describe("toAutonomousSourcingCostPerApprovedView", () => {
  it("is never zero dollars when nothing is known and something is unknown", () => {
    expect(
      toAutonomousSourcingCostPerApprovedView(
        { chargedMicroUsd: 90_000, knownMicroUsd: 0, unknownCount: 3 },
        12,
      ),
    ).toEqual({ approved: 12, kind: "unknown", unknownCount: 3 });
  });

  it("writes the amount in dollars with the unknown count and the few approvals note", () => {
    expect(
      toAutonomousSourcingCostPerApprovedView(
        { chargedMicroUsd: 50_000, knownMicroUsd: 50_000, unknownCount: 2 },
        4,
      ),
    ).toEqual({
      approved: 4,
      fewApprovals: true,
      kind: "amount",
      knownUsd: 0.05,
      perApprovedUsd: 0.0125,
      unknownCount: 2,
    });
  });

  it("has no figure at no approvals", () => {
    expect(
      toAutonomousSourcingCostPerApprovedView(
        { chargedMicroUsd: 50_000, knownMicroUsd: 50_000, unknownCount: 2 },
        0,
      ),
    ).toEqual({ kind: "no_approvals" });
  });
});

describe("toAutonomousSourcingOutcomeMetricsView for one Role", () => {
  const view = toAutonomousSourcingOutcomeMetricsView(
    90,
    applicationOutcomeRoleView,
    null,
  );

  it("divides the known search and judging of the cycles by the approvals, and counts calls in flight as unknown", () => {
    // 55000 + 115000 known, and 2 + 2 unknown costs plus 2 calls in flight.
    expect(view.engine.searchAndJudging).toEqual({
      approved: 4,
      fewApprovals: true,
      kind: "amount",
      knownUsd: 0.17,
      perApprovedUsd: 0.0425,
      unknownCount: 6,
    });
    // 235000 counted against the cap over four approvals.
    expect(view.engine.countedAgainstCapUsd).toBe(0.05875);
  });

  it("adds the spend outside cycles to the set-up figure and nothing else", () => {
    // 170000 + 25000 + 0 + 9000 + 40000 known; unknown 6 + 0 + 1 + 0 + 1 more.
    expect(view.engine.includingSetUp).toEqual({
      approved: 4,
      fewApprovals: true,
      kind: "amount",
      knownUsd: 0.244,
      perApprovedUsd: 0.061,
      unknownCount: 8,
    });
  });

  it("keeps replay on its own line, in neither figure", () => {
    const withReplay = toAutonomousSourcingOutcomeMetricsView(
      90,
      {
        ...applicationOutcomeRoleView,
        engine: {
          ...outcomeRoleOne.engine,
          replay: {
            ai: {
              chargedMicroUsd: 9_000,
              knownMicroUsd: 6_000,
              unknownCount: 1,
            },
            count: 3,
          },
        },
      },
      null,
    );
    expect(withReplay.engine.replay).toEqual({
      count: 3,
      knownUsd: 0.006,
      unknownCount: 1,
    });
    expect(withReplay.engine.searchAndJudging).toEqual(
      view.engine.searchAndJudging,
    );
    expect(withReplay.engine.includingSetUp).toEqual(
      view.engine.includingSetUp,
    );
  });

  it("divides the search and the judge of the Exa runs by their approvals, and the conversation by the Exa-only approvals", () => {
    expect(view.chat.searchAndJudging).toEqual({
      approved: 2,
      fewApprovals: true,
      kind: "amount",
      knownUsd: 0.13,
      perApprovedUsd: 0.065,
      unknownCount: 4,
    });
    // 100000 + 30000 + 13000 + 5000 known; 4 + 2 + 1 unknown.
    expect(view.chat.includingConversation).toEqual({
      approved: 2,
      fewApprovals: true,
      kind: "amount",
      knownUsd: 0.148,
      perApprovedUsd: 0.074,
      unknownCount: 7,
    });
    expect(view.chat.unattributedAgentTurns).toBe(1);
    expect(view.chat.conversationApproved).toBe(2);
  });

  it("splits the outcomes by origin and shows rates from ten", () => {
    expect(view.origins.map((origin) => origin.origin)).toEqual([
      "sourcing",
      "autonomous_sourcing",
    ]);
    const sourcing = view.origins[0]!;
    expect(sourcing.contacted).toEqual({
      denominator: 12,
      fraction: 10 / 12,
      kind: "rate",
      numerator: 10,
    });
    expect(sourcing.replied).toEqual({
      denominator: 10,
      fraction: 0.7,
      kind: "rate",
      numerator: 7,
    });
    expect(sourcing.interested).toEqual({
      denominator: 10,
      fraction: 0.3,
      kind: "rate",
      numerator: 3,
    });
    const autonomous = view.origins[1]!;
    expect(autonomous.contacted.kind).toBe("too_few");
    expect(autonomous.replied).toEqual({
      denominator: 1,
      kind: "too_few",
      needed: 10,
      numerator: 1,
    });
    expect(autonomous.interested.kind).toBe("too_few");
  });

  it("has no Role rows for one Role", () => {
    expect(view.perRole).toBeNull();
    expect(view.perRoleTruncated).toBe(false);
    expect(view.roleId).toBe(metricsRoleId);
    expect(view.asOf).toBe("2026-11-20T12:00:00.000Z");
    expect(view.window).toBe(90);
  });
});

describe("a chat side that cannot be compared", () => {
  const show = (role: typeof outcomeRoleOne) =>
    toAutonomousSourcingOutcomeMetricsView(
      90,
      {
        ...applicationOutcomeRoleView,
        ...role,
      },
      null,
    ).chat;

  it("is not comparable on a Role that ran Crustdata only, in both figures", () => {
    const chat = show(outcomeRoleTwo);
    expect(chat.searchAndJudging).toEqual({
      kind: "not_comparable",
      reason: "crustdata",
    });
    expect(chat.includingConversation).toEqual({
      kind: "not_comparable",
      reason: "crustdata",
    });
    expect(chat.approvedOnCrustdataRuns).toBe(1);
  });

  it("compares only the Exa runs of a Role that ran both and leaves the conversation out", () => {
    const chat = show(outcomeRoleThree);
    expect(chat.searchAndJudging).toEqual({
      approved: 1,
      fewApprovals: true,
      kind: "amount",
      knownUsd: 0.05,
      perApprovedUsd: 0.05,
      unknownCount: 0,
    });
    expect(chat.includingConversation).toEqual({
      kind: "not_comparable",
      reason: "mixed",
    });
  });

  it("says there is no chat-driven search when there is none", () => {
    const chat = toAutonomousSourcingOutcomeMetricsView(
      90,
      applicationOutcomeEmptyView,
      null,
    ).chat;
    expect(chat.searchAndJudging).toEqual({ kind: "no_chat_runs" });
    expect(chat.includingConversation).toEqual({ kind: "no_chat_runs" });
  });

  it("has no approvals to divide by on a Role that chatted on Exa but approved nothing there", () => {
    const chat = show({
      ...outcomeRoleOne,
      chat: {
        ...outcomeRoleOne.chat,
        approved: 0,
        conversation: { ...outcomeRoleOne.chat.conversation, approved: 0 },
      },
    });
    expect(chat.searchAndJudging).toEqual({ kind: "no_approvals" });
    expect(chat.includingConversation).toEqual({ kind: "no_approvals" });
  });
});

describe("toAutonomousSourcingOutcomeMetricsView across Roles", () => {
  const titles = new Map([
    [metricsRoleId, "Staff Engineer"],
    [metricsRoleTwoId, "Designer"],
  ]);
  const view = toAutonomousSourcingOutcomeMetricsView(
    90,
    applicationOutcomeAcrossView,
    titles,
  );

  it("sums the compared sides over the Roles that have them", () => {
    // Exa runs: 100000 + 30000 known stored and judged from Role One, 50000 from Role Three; 3 approvals.
    expect(view.chat.searchAndJudging).toEqual({
      approved: 3,
      fewApprovals: true,
      kind: "amount",
      knownUsd: 0.18,
      perApprovedUsd: 0.06,
      unknownCount: 4,
    });
    // The conversation is the one Exa-only Role's.
    expect(view.chat.includingConversation).toMatchObject({
      approved: 2,
      kind: "amount",
      perApprovedUsd: 0.074,
    });
    expect(view.chat.roleCounts).toEqual({
      crustdata_only: 1,
      exa_only: 1,
      no_chat_runs: 0,
      partly_crustdata: 1,
    });
    expect(view.chat.comparability).toBeNull();
    expect(view.engine.approved).toBe(7);
  });

  it("lists the Roles with their own figures and a title only for a Role the home lists", () => {
    expect(view.perRole?.map((row) => row.roleId)).toHaveLength(3);
    const [one, two, three] = view.perRole!;
    expect(one).toMatchObject({
      approved: 4,
      roleId: metricsRoleId,
      roleTitle: "Staff Engineer",
    });
    expect(one!.engine.kind).toBe("amount");
    expect(one!.chat.kind).toBe("amount");
    expect(two).toMatchObject({ approved: 2, roleTitle: "Designer" });
    // Two approvals and a cycle that cost nothing and has nothing unknown is exactly nothing per approval.
    expect(two!.engine).toEqual({
      approved: 2,
      fewApprovals: true,
      kind: "amount",
      knownUsd: 0,
      perApprovedUsd: 0,
      unknownCount: 0,
    });
    expect(two!.chat).toEqual({ kind: "not_comparable", reason: "crustdata" });
    expect(three!.roleTitle).toBeNull();
    expect(view.perRoleTruncated).toBe(false);
  });

  it("leaves every Role without a title when the titles could not be read", () => {
    const untitled = toAutonomousSourcingOutcomeMetricsView(
      90,
      applicationOutcomeAcrossView,
      null,
    );
    expect(untitled.perRole?.every((row) => row.roleTitle === null)).toBe(true);
  });

  it("sums only the Roles whose approvals exist and never builds a figure from none", () => {
    const none = toAutonomousSourcingOutcomeMetricsView(
      90,
      {
        ...applicationOutcomeAcrossView,
        chat: {
          ...applicationOutcomeAcrossView.chat,
          roleCounts: {
            crustdata_only: 2,
            exa_only: 0,
            no_chat_runs: 1,
            partly_crustdata: 0,
          },
        },
      },
      null,
    );
    expect(none.chat.searchAndJudging).toEqual({
      kind: "not_comparable",
      reason: "crustdata",
    });
    expect(zeroEngine().cycles.count).toBe(0);
    expect(noConversation.includedRoles).toBe(0);
  });
});
