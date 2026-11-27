import type { SampleRoleId } from "./shared";

/**
 * Synthetic sourcing figures for the /v2 Metrics screen. Weekly rows are the
 * only source of every count; each window's summary adds them up, so a split
 * (verdict, group, signal, cycle) can never disagree with its total. Nothing
 * here is read from, or written to, the database.
 */

export type SamplePair = Readonly<{ decided: number; approved: number }>;

export type SampleMetricsTotals = Readonly<{
  found: number;
  shown: number;
  decided: number;
  approved: number;
  secondLookDecided: number;
  secondLookApproved: number;
  contacted: number;
  replied: number;
  interested: number;
  sentToClient: number;
  clientApproved: number;
  interviewing: number;
  hired: number;
  aiAnswered: number;
  aiHeld: number;
  spendCents: number;
}>;

export type SampleMetricsWeek = SampleMetricsTotals &
  Readonly<{ weekStartMs: number }>;

export const sampleMetricGroups = [
  "mentioned",
  "member",
  "recommended",
  "market",
] as const;
export type SampleMetricGroup = (typeof sampleMetricGroups)[number];

export const sampleMetricSignals = [
  "layoffs",
  "headcount_shrinking",
  "down_round",
  "leadership_exits",
  "none",
] as const;
export type SampleMetricSignal = (typeof sampleMetricSignals)[number];

export type SampleMetricsWindow = "30" | "90" | "365";

export type SampleMetricsSummary = SampleMetricsTotals &
  Readonly<{
    verdict: Readonly<{ strong: SamplePair; maybe: SamplePair }>;
    groups: Readonly<Record<SampleMetricGroup, SamplePair>>;
    signals: Readonly<Record<SampleMetricSignal, SamplePair>>;
    cycles: readonly (Readonly<{ number: number }> & SamplePair)[];
    dwellSeconds: readonly number[];
  }>;

const dayMs = 86_400_000;

/** The Monday the sample history starts on, 1 June. */
const firstWeekMs = Date.UTC(2026, 5, 1);
const weekCount = 26;

/** The day the figures are as of. The last week is the one that contains it. */
export const sampleMetricsAsOfMs = Date.UTC(2026, 10, 27);

export const sampleMetricsWeekStarts: readonly number[] = Array.from(
  { length: weekCount },
  (_, index) => firstWeekMs + index * 7 * dayMs,
);

/** Weeks inside each window. History is shorter than a year, so 365 holds all. */
export const sampleMetricsWindowWeeks = {
  "30": 4,
  "90": 13,
  "365": weekCount,
} as const satisfies Record<SampleMetricsWindow, number>;

type RoleProfile = Readonly<{
  startWeek: number;
  base: number;
  spread: number;
  salt: number;
  approvalStart: number;
  approvalSlope: number;
  contactRate: number;
  replyRate: number;
  interestedRate: number;
  sentRate: number;
  clientApprovedRate: number;
  interviewingRate: number;
  hiredRate: number;
  aiAnsweredRate: number;
  aiHeldRate: number;
  spendCentsPerDecision: number;
  medianDwellSeconds: number;
  slowestTenthSeconds: number;
  strongShare: number;
  cycleEnds: readonly number[];
  groupShares: Readonly<Record<SampleMetricGroup, number>>;
  signalShares: Readonly<Record<SampleMetricSignal, number>>;
}>;

const noGroups = { mentioned: 0, member: 0, recommended: 0, market: 0 };
const noSignals = {
  layoffs: 0,
  headcount_shrinking: 0,
  down_round: 0,
  leadership_exits: 0,
  none: 0,
};

const profiles = {
  fe: {
    startWeek: 0,
    base: 11,
    spread: 4,
    salt: 0,
    approvalStart: 0.33,
    approvalSlope: 0.011,
    contactRate: 0.8,
    replyRate: 0.27,
    interestedRate: 0.66,
    sentRate: 0.25,
    clientApprovedRate: 0.55,
    interviewingRate: 0.5,
    hiredRate: 0.3,
    aiAnsweredRate: 0.55,
    aiHeldRate: 0.3,
    spendCentsPerDecision: 480,
    medianDwellSeconds: 41,
    slowestTenthSeconds: 130,
    strongShare: 0.42,
    cycleEnds: [9, 17, 25],
    groupShares: { mentioned: 30, member: 2, recommended: 24, market: 30 },
    signalShares: {
      layoffs: 0.22,
      headcount_shrinking: 0.3,
      down_round: 0.14,
      leadership_exits: 0.2,
      none: 0.28,
    },
  },
  pe: {
    startWeek: 18,
    base: 1,
    spread: 3,
    salt: 1,
    approvalStart: 0.3,
    approvalSlope: -0.012,
    contactRate: 0.8,
    replyRate: 0,
    interestedRate: 0,
    sentRate: 0,
    clientApprovedRate: 0,
    interviewingRate: 0,
    hiredRate: 0,
    aiAnsweredRate: 0,
    aiHeldRate: 0,
    spendCentsPerDecision: 590,
    medianDwellSeconds: 58,
    slowestTenthSeconds: 190,
    strongShare: 0.35,
    cycleEnds: [21, 25],
    groupShares: { ...noGroups, recommended: 8, market: 4 },
    signalShares: { ...noSignals, none: 1 },
  },
  ae: {
    startWeek: 9,
    base: 6,
    spread: 3,
    salt: 2,
    approvalStart: 0.4,
    approvalSlope: -0.004,
    contactRate: 0.8,
    replyRate: 0.25,
    interestedRate: 0.5,
    sentRate: 0.15,
    clientApprovedRate: 0.5,
    interviewingRate: 0.5,
    hiredRate: 0,
    aiAnsweredRate: 0.5,
    aiHeldRate: 0.3,
    spendCentsPerDecision: 420,
    medianDwellSeconds: 52,
    slowestTenthSeconds: 180,
    strongShare: 0.4,
    cycleEnds: [25],
    groupShares: { ...noGroups, recommended: 8, market: 19 },
    signalShares: {
      ...noSignals,
      layoffs: 0.35,
      headcount_shrinking: 0.6,
      none: 0.25,
    },
  },
  hod: {
    startWeek: 5,
    base: 7,
    spread: 3,
    salt: 3,
    approvalStart: 0.38,
    approvalSlope: 0.006,
    contactRate: 0.8,
    replyRate: 0.45,
    interestedRate: 0.8,
    sentRate: 0.4,
    clientApprovedRate: 0.75,
    interviewingRate: 0.5,
    hiredRate: 0,
    aiAnsweredRate: 0.5,
    aiHeldRate: 0.3,
    spendCentsPerDecision: 350,
    medianDwellSeconds: 64,
    slowestTenthSeconds: 210,
    strongShare: 0.33,
    cycleEnds: [15, 25],
    groupShares: { ...noGroups, recommended: 27 },
    signalShares: { ...noSignals, leadership_exits: 0.6, none: 0.4 },
  },
} as const satisfies Record<SampleRoleId, RoleProfile>;

const groupApprovalWeights: Readonly<Record<SampleMetricGroup, number>> = {
  mentioned: 0.55,
  member: 0.5,
  recommended: 0.38,
  market: 0.43,
};

const signalApprovalWeights: Readonly<Record<SampleMetricSignal, number>> = {
  layoffs: 0.9,
  headcount_shrinking: 0.85,
  down_round: 1.1,
  leadership_exits: 1,
  none: 1.05,
};

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function total(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0);
}

/**
 * Splits a whole number across weights by the largest remainder, never giving
 * a part more than its cap. What a cap refuses goes to the parts with room.
 */
function apportion(
  count: number,
  weights: readonly number[],
  caps: readonly number[],
): readonly number[] {
  const parts = weights.map(() => 0);
  let remaining = count;
  let open = weights.flatMap((weight, index) =>
    weight > 0 && (caps[index] ?? 0) > 0 ? [index] : [],
  );

  while (remaining > 0 && open.length > 0) {
    const weightSum = total(open.map((index) => weights[index] ?? 0));
    const quotas = open.map((index) => ({
      index,
      quota: (remaining * (weights[index] ?? 0)) / weightSum,
    }));
    const floors = quotas.map(({ index, quota }) => ({
      index,
      whole: Math.floor(quota),
      fraction: quota - Math.floor(quota),
    }));
    let leftover = remaining - total(floors.map(({ whole }) => whole));
    const byFraction = [...floors].sort(
      (left, right) =>
        right.fraction - left.fraction || left.index - right.index,
    );
    const extra = new Set<number>();
    for (const { index } of byFraction) {
      if (leftover === 0) break;
      extra.add(index);
      leftover -= 1;
    }

    let placed = 0;
    for (const { index, whole } of floors) {
      const room = (caps[index] ?? 0) - (parts[index] ?? 0);
      const give = Math.min(whole + (extra.has(index) ? 1 : 0), room);
      parts[index] = (parts[index] ?? 0) + give;
      placed += give;
    }
    remaining -= placed;
    open = open.filter((index) => (parts[index] ?? 0) < (caps[index] ?? 0));
    if (placed === 0) break;
  }

  return parts;
}

/**
 * Decision times that read back as the given median and slowest tenth through
 * `percentile_disc`. Built once, in order, so every run draws the same ones.
 */
function dwellSample(
  count: number,
  median: number,
  slowestTenth: number,
): readonly number[] {
  return Object.freeze(
    Array.from({ length: count }, (_, index) => {
      const quantile = (index + 0.5) / count;
      if (quantile <= 0.5) {
        return Math.max(2, Math.round(median * (0.3 + 1.4 * quantile)));
      }
      if (quantile <= 0.9) {
        return Math.round(
          median + ((slowestTenth - median) * (quantile - 0.5)) / 0.4,
        );
      }
      return Math.round(
        slowestTenth + (slowestTenth * 0.8 * (quantile - 0.9)) / 0.1,
      );
    }),
  );
}

function weeksOf(profile: RoleProfile): readonly SampleMetricsWeek[] {
  const carries = {
    contacted: 0,
    replied: 0,
    interested: 0,
    sentToClient: 0,
    clientApproved: 0,
    interviewing: 0,
    hired: 0,
    aiAnswered: 0,
    aiHeld: 0,
  };

  // A rate of a small count rounds to nothing every week, so the fraction is
  // carried into the next week and the window totals stay close to the rate.
  function take(
    stage: keyof typeof carries,
    available: number,
    rate: number,
  ): number {
    carries[stage] += available * rate;
    const value = Math.min(available, Math.floor(carries[stage] + 1e-9));
    carries[stage] -= value;

    return value;
  }

  return sampleMetricsWeekStarts.flatMap((weekStartMs, week) => {
    if (week < profile.startWeek) return [];

    const age = week - profile.startWeek;
    const decided =
      profile.base + ((week * 7 + profile.salt * 3) % profile.spread);
    const shown = decided + Math.ceil(decided * 0.1);
    const approvalRate = clamp(
      profile.approvalStart + profile.approvalSlope * age,
      0.15,
      0.75,
    );
    const approved = Math.round(decided * approvalRate);
    const secondLookDecided = (week + profile.salt) % 3;
    const secondLookApproved = secondLookDecided > 0 && week % 4 === 0 ? 1 : 0;
    const contacted = take("contacted", approved, profile.contactRate);
    const replied = take("replied", contacted, profile.replyRate);
    const interested = take("interested", replied, profile.interestedRate);
    const sentToClient = take("sentToClient", interested, profile.sentRate);
    const clientApproved = take(
      "clientApproved",
      sentToClient,
      profile.clientApprovedRate,
    );
    const interviewing = take(
      "interviewing",
      clientApproved,
      profile.interviewingRate,
    );
    const hired = take("hired", interviewing, profile.hiredRate);

    return [
      {
        weekStartMs,
        found: shown * 11 + ((week * 13) % 17),
        shown,
        decided,
        approved,
        secondLookDecided,
        secondLookApproved,
        contacted,
        replied,
        interested,
        sentToClient,
        clientApproved,
        interviewing,
        hired,
        aiAnswered: take("aiAnswered", replied, profile.aiAnsweredRate),
        aiHeld: take("aiHeld", replied, profile.aiHeldRate),
        spendCents:
          decided * profile.spendCentsPerDecision + ((week * 37) % 200),
      },
    ];
  });
}

function sumOf(
  weeks: readonly SampleMetricsWeek[],
  pick: (week: SampleMetricsWeek) => number,
): number {
  return total(weeks.map(pick));
}

function totalsOf(weeks: readonly SampleMetricsWeek[]): SampleMetricsTotals {
  return {
    found: sumOf(weeks, (week) => week.found),
    shown: sumOf(weeks, (week) => week.shown),
    decided: sumOf(weeks, (week) => week.decided),
    approved: sumOf(weeks, (week) => week.approved),
    secondLookDecided: sumOf(weeks, (week) => week.secondLookDecided),
    secondLookApproved: sumOf(weeks, (week) => week.secondLookApproved),
    contacted: sumOf(weeks, (week) => week.contacted),
    replied: sumOf(weeks, (week) => week.replied),
    interested: sumOf(weeks, (week) => week.interested),
    sentToClient: sumOf(weeks, (week) => week.sentToClient),
    clientApproved: sumOf(weeks, (week) => week.clientApproved),
    interviewing: sumOf(weeks, (week) => week.interviewing),
    hired: sumOf(weeks, (week) => week.hired),
    aiAnswered: sumOf(weeks, (week) => week.aiAnswered),
    aiHeld: sumOf(weeks, (week) => week.aiHeld),
    spendCents: sumOf(weeks, (week) => week.spendCents),
  };
}

function groupsOf(
  profile: RoleProfile,
  decided: number,
  approved: number,
): Readonly<Record<SampleMetricGroup, SamplePair>> {
  const shares = sampleMetricGroups.map((group) => profile.groupShares[group]);
  const decidedParts = apportion(
    decided,
    shares,
    shares.map(() => Number.POSITIVE_INFINITY),
  );
  const approvedParts = apportion(
    approved,
    sampleMetricGroups.map(
      (group, index) =>
        (decidedParts[index] ?? 0) * groupApprovalWeights[group],
    ),
    decidedParts,
  );
  const pair = (index: number): SamplePair => ({
    decided: decidedParts[index] ?? 0,
    approved: approvedParts[index] ?? 0,
  });

  return {
    mentioned: pair(0),
    member: pair(1),
    recommended: pair(2),
    market: pair(3),
  };
}

function signalsOf(
  profile: RoleProfile,
  decided: number,
  approved: number,
): Readonly<Record<SampleMetricSignal, SamplePair>> {
  const rate = decided === 0 ? 0 : approved / decided;
  const row = (signal: SampleMetricSignal): SamplePair => {
    const rowDecided = Math.round(decided * profile.signalShares[signal]);

    return {
      decided: rowDecided,
      approved: Math.min(
        rowDecided,
        Math.round(rowDecided * rate * signalApprovalWeights[signal]),
      ),
    };
  };

  return {
    layoffs: row("layoffs"),
    headcount_shrinking: row("headcount_shrinking"),
    down_round: row("down_round"),
    leadership_exits: row("leadership_exits"),
    none: row("none"),
  };
}

function cyclesOf(
  profile: RoleProfile,
  weeks: readonly SampleMetricsWeek[],
): SampleMetricsSummary["cycles"] {
  return profile.cycleEnds.flatMap((endWeek, index) => {
    const inCycle = weeks.filter((week) => {
      const weekIndex = sampleMetricsWeekStarts.indexOf(week.weekStartMs);
      const previousEnd = profile.cycleEnds[index - 1] ?? -1;

      return weekIndex > previousEnd && weekIndex <= endWeek;
    });
    if (inCycle.length === 0) return [];
    const sums = totalsOf(inCycle);

    return [
      { number: index + 1, decided: sums.decided, approved: sums.approved },
    ];
  });
}

function summaryOf(
  profile: RoleProfile,
  weeks: readonly SampleMetricsWeek[],
): SampleMetricsSummary {
  const totals = totalsOf(weeks);
  const strongDecided = Math.round(totals.decided * profile.strongShare);
  const maybeDecided = totals.decided - strongDecided;
  const [strongApproved = 0, maybeApproved = 0] = apportion(
    totals.approved,
    [strongDecided * 0.7, maybeDecided * 0.3],
    [strongDecided, maybeDecided],
  );

  return {
    ...totals,
    verdict: {
      strong: { decided: strongDecided, approved: strongApproved },
      maybe: { decided: maybeDecided, approved: maybeApproved },
    },
    groups: groupsOf(profile, totals.decided, totals.approved),
    signals: signalsOf(profile, totals.decided, totals.approved),
    cycles: cyclesOf(profile, weeks),
    dwellSeconds: dwellSample(
      totals.decided,
      profile.medianDwellSeconds,
      profile.slowestTenthSeconds,
    ),
  };
}

function summariesOf(
  profile: RoleProfile,
  weeks: readonly SampleMetricsWeek[],
): Readonly<Record<SampleMetricsWindow, SampleMetricsSummary>> {
  const inWindow = (window: SampleMetricsWindow) => {
    const earliest =
      sampleMetricsWeekStarts[
        sampleMetricsWeekStarts.length - sampleMetricsWindowWeeks[window]
      ] ?? 0;

    return weeks.filter((week) => week.weekStartMs >= earliest);
  };

  return {
    "30": summaryOf(profile, inWindow("30")),
    "90": summaryOf(profile, inWindow("90")),
    "365": summaryOf(profile, inWindow("365")),
  };
}

export const sampleMetricsWeeks = {
  fe: weeksOf(profiles.fe),
  pe: weeksOf(profiles.pe),
  ae: weeksOf(profiles.ae),
  hod: weeksOf(profiles.hod),
} as const satisfies Record<SampleRoleId, readonly SampleMetricsWeek[]>;

export const sampleMetricsSummaries = {
  fe: summariesOf(profiles.fe, sampleMetricsWeeks.fe),
  pe: summariesOf(profiles.pe, sampleMetricsWeeks.pe),
  ae: summariesOf(profiles.ae, sampleMetricsWeeks.ae),
  hod: summariesOf(profiles.hod, sampleMetricsWeeks.hod),
} as const satisfies Record<
  SampleRoleId,
  Readonly<Record<SampleMetricsWindow, SampleMetricsSummary>>
>;
