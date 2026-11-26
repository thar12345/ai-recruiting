import { describe, expect, it } from "vitest";

import {
  applicationActivityView,
  emptyApplicationActivityView,
  activityFixtureIds,
  activityRoleId,
} from "./autonomous-sourcing-activity-test-fixtures";
import {
  toAutonomousSourcingActivityView,
  toAutonomousSourcingCostView,
} from "./autonomous-sourcing-activity-view-model";

describe("toAutonomousSourcingCostView", () => {
  it("shows nothing spent, an exact amount, a known amount beside unknown costs, and only unknown ones", () => {
    expect(
      toAutonomousSourcingCostView({
        chargedMicroUsd: 0,
        knownMicroUsd: 0,
        unknownCount: 0,
      }),
    ).toEqual({ kind: "none" });
    expect(
      toAutonomousSourcingCostView({
        chargedMicroUsd: 1_250_000,
        knownMicroUsd: 1_250_000,
        unknownCount: 0,
      }),
    ).toEqual({ amountUsd: 1.25, kind: "exact" });
    expect(
      toAutonomousSourcingCostView({
        chargedMicroUsd: 400_000,
        knownMicroUsd: 150_000,
        unknownCount: 2,
      }),
    ).toEqual({
      countedUsd: 0.4,
      kind: "partly_unknown",
      knownUsd: 0.15,
      unknownCount: 2,
    });
    expect(
      toAutonomousSourcingCostView({
        chargedMicroUsd: 0,
        knownMicroUsd: 0,
        unknownCount: 1,
      }),
    ).toEqual({ countedUsd: 0, kind: "unknown", unknownCount: 1 });
  });

  it("never turns a cost with an unknown part into nothing or an exact amount", () => {
    for (const charged of [0, 1, 250_000]) {
      for (const known of [0, 1]) {
        if (known > charged) continue;
        const cost = toAutonomousSourcingCostView({
          chargedMicroUsd: charged,
          knownMicroUsd: known,
          unknownCount: 1,
        });
        expect(["partly_unknown", "unknown"]).toContain(cost.kind);
      }
    }
  });
});

describe("toAutonomousSourcingActivityView", () => {
  const view = toAutonomousSourcingActivityView(
    activityRoleId,
    applicationActivityView,
  );

  it("turns the cap into whole dollars and the lock version into digits", () => {
    expect(view.roleId).toBe(activityRoleId);
    expect(view.cap).toEqual({
      effectiveCapUsd: 500,
      enabled: true,
      hasSettings: true,
      lockVersion: "3",
      monthlyCapUsd: null,
      pauseReason: null,
      policyCapUsd: 500,
    });
    const own = toAutonomousSourcingActivityView(activityRoleId, {
      ...applicationActivityView,
      settings: {
        ...applicationActivityView.settings,
        effectiveCapMicroUsd: 50_000_000,
        monthlyCapMicroUsd: 50_000_000,
        pauseReason: "monthly_cap_reached",
      },
    });
    expect(own.cap.monthlyCapUsd).toBe(50);
    expect(own.cap.effectiveCapUsd).toBe(50);
    expect(own.cap.pauseReason).toBe("monthly_cap_reached");
  });

  it("takes the month's total from the number the paid doors read, not from the parts", () => {
    expect(view.month.spentUsd).toBe(0.499);
    expect(view.month.total).toEqual({
      countedUsd: 0.499,
      kind: "partly_unknown",
      knownUsd: 0.211,
      unknownCount: 13,
    });
    const other = toAutonomousSourcingActivityView(activityRoleId, {
      ...applicationActivityView,
      month: { ...applicationActivityView.month, spentMicroUsd: 1_000_000 },
    });
    expect(other.month.spentUsd).toBe(1);
    expect(other.month.total).toMatchObject({ countedUsd: 1 });
  });

  it("lists the four sources in order with each one's own total", () => {
    expect(view.month.parts).toEqual([
      {
        count: 2,
        source: "cycles",
        total: {
          countedUsd: 0.324,
          kind: "partly_unknown",
          knownUsd: 0.13,
          unknownCount: 9,
        },
      },
      {
        count: 2,
        source: "target_list_builds",
        total: {
          countedUsd: 0.068,
          kind: "partly_unknown",
          knownUsd: 0.032,
          unknownCount: 2,
        },
      },
      {
        count: 2,
        source: "company_checks",
        total: {
          countedUsd: 0.017,
          kind: "partly_unknown",
          knownUsd: 0.009,
          unknownCount: 1,
        },
      },
      {
        count: 1,
        source: "learning_runs",
        total: {
          countedUsd: 0.09,
          kind: "partly_unknown",
          knownUsd: 0.04,
          unknownCount: 1,
        },
      },
    ]);
  });

  it("works out what is left under the cap after the spend and what is held in flight", () => {
    expect(view.month.inFlightUsd).toBe(0.064);
    expect(view.month.remainingUsd).toBe(499.437);
    const over = toAutonomousSourcingActivityView(activityRoleId, {
      ...applicationActivityView,
      settings: {
        ...applicationActivityView.settings,
        effectiveCapMicroUsd: 400_000,
        monthlyCapMicroUsd: 400_000,
      },
    });
    expect(over.month.remainingUsd).toBe(0);
  });

  it("keeps the month's bounds as ISO times", () => {
    expect(view.month.startsAt).toBe("2026-11-01T00:00:00.000Z");
    expect(view.month.resetsAt).toBe("2026-12-01T00:00:00.000Z");
  });

  it("projects each cycle with its counts, what it showed and what each approval cost", () => {
    expect(view.cycles).toHaveLength(2);
    expect(view.cycles[0]).toEqual({
      ai: {
        countedUsd: 0.245,
        kind: "partly_unknown",
        knownUsd: 0.105,
        unknownCount: 4,
      },
      callsInFlight: 3,
      counts: {
        approved: 3,
        companiesPlanned: 7,
        judged: 23,
        profilesFound: 60,
        queued: 20,
        rejectSamples: 3,
        rejected: 6,
        searched: 4,
        shown: 23,
        waiting: 14,
      },
      createdAt: "2026-11-22T13:05:05.000Z",
      cycleId: activityFixtureIds.cycleTwo,
      cycleNumber: 2,
      exa: {
        countedUsd: 0.079,
        kind: "partly_unknown",
        knownUsd: 0.025,
        unknownCount: 5,
      },
      failureReason: null,
      perApproved: {
        amountUsd: 0.108,
        includesUnknown: true,
        kind: "per_approved",
      },
      status: "reviewing",
      stopReason: null,
      total: {
        countedUsd: 0.324,
        kind: "partly_unknown",
        knownUsd: 0.13,
        unknownCount: 9,
      },
      trigger: "threshold",
    });
  });

  it("has no cost per approval for a cycle nobody approved", () => {
    expect(view.cycles[1]).toMatchObject({
      perApproved: { kind: "none" },
      stopReason: "monthly_cap_reached",
      total: { kind: "none" },
    });
  });

  it("marks the cost per approval as an estimate only when part of the cost is unknown", () => {
    const exact = toAutonomousSourcingActivityView(activityRoleId, {
      ...applicationActivityView,
      cycles: [
        {
          ...applicationActivityView.cycles[0]!,
          spend: {
            ai: {
              chargedMicroUsd: 90_000,
              knownMicroUsd: 90_000,
              unknownCount: 0,
            },
            callsInFlight: 0,
            chargedMicroUsd: 120_000,
            exa: {
              chargedMicroUsd: 30_000,
              knownMicroUsd: 30_000,
              unknownCount: 0,
            },
          },
        },
      ],
    });
    expect(exact.cycles[0]?.perApproved).toEqual({
      amountUsd: 0.04,
      includesUnknown: false,
      kind: "per_approved",
    });
  });

  it("projects the spend outside cycles with the kinds of cost each row has", () => {
    expect(
      view.other.map((row) => [row.kind, row.exa?.kind, row.ai?.kind]),
    ).toEqual([
      ["target_list_build", "partly_unknown", "exact"],
      ["company_check", "exact", undefined],
      ["learning_run", undefined, "partly_unknown"],
    ]);
    expect(view.other[1]).toEqual({
      ai: null,
      createdAt: "2026-11-22T12:00:00.000Z",
      exa: { amountUsd: 0.009, kind: "exact" },
      id: activityFixtureIds.checkRow,
      kind: "company_check",
      status: "resolved",
      total: { amountUsd: 0.009, kind: "exact" },
    });
    expect(view.other[0]?.total).toEqual({
      countedUsd: 0.038,
      kind: "partly_unknown",
      knownUsd: 0.032,
      unknownCount: 1,
    });
  });

  it("carries the truncation flags and reads an empty Role", () => {
    expect(view.cyclesTruncated).toBe(false);
    expect(view.otherTruncated).toBe(false);
    const empty = toAutonomousSourcingActivityView(
      activityRoleId,
      emptyApplicationActivityView,
    );
    expect(empty.cycles).toEqual([]);
    expect(empty.other).toEqual([]);
    expect(empty.month.total).toEqual({ kind: "none" });
    expect(empty.cap.hasSettings).toBe(false);
    expect(empty.month.remainingUsd).toBe(500);
    const truncated = toAutonomousSourcingActivityView(activityRoleId, {
      ...applicationActivityView,
      cyclesTruncated: true,
      otherTruncated: true,
    });
    expect([truncated.cyclesTruncated, truncated.otherTruncated]).toEqual([
      true,
      true,
    ]);
  });
});
