import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import { describeRate, summarise } from "@/features/v2/metrics/metrics-figures";

import { sampleMetricsWeeks } from "../metrics";
import { v2ChatReply } from "./helpers";

const weeksShown = 8;

const weekLabel = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

/** A ratio when the base is big enough to show a rate, `null` when it is not. */
function rateOf(numerator: number, denominator: number): number | null {
  const rate = describeRate(numerator, denominator);

  return rate.kind === "rate" ? rate.ratio : null;
}

/** The running share a count is of its base, week by week. */
function runningRates(
  weeks: readonly { numerator: number; denominator: number }[],
): (number | null)[] {
  let numerator = 0;
  let denominator = 0;

  return weeks.map((week) => {
    numerator += week.numerator;
    denominator += week.denominator;

    return rateOf(numerator, denominator);
  });
}

const frontendWeeks = sampleMetricsWeeks.fe.slice(-weeksShown);

/**
 * Both rates are running totals over the last eight weeks of String's
 * Founding Engineer, so a week's figure rests on every decision or contact
 * so far and the reply line starts once ten people have been contacted.
 */
export const trendChartWeeklySample: V2ChatPartData<"trend-chart"> = {
  chart: "line",
  title: "Approval and reply rate to date, by week",
  unit: "percent",
  labels: frontendWeeks.map((week) => weekLabel.format(week.weekStartMs)),
  series: [
    {
      label: "Approval rate",
      values: runningRates(
        frontendWeeks.map((week) => ({
          numerator: week.approved,
          denominator: week.decided,
        })),
      ),
    },
    {
      label: "Reply rate",
      values: runningRates(
        frontendWeeks.map((week) => ({
          numerator: week.replied,
          denominator: week.contacted,
        })),
      ),
    },
  ],
};

const cycles = summarise(["fe"], "365").cycles;

/** The same figures as "Approval rate by cycle" on the Metrics screen. */
export const trendChartSample: V2ChatPartData<"trend-chart"> = {
  chart: "bar",
  title: "Approval rate by cycle",
  unit: "percent",
  labels: cycles.map((cycle) => `Cycle ${cycle.number}`),
  series: [
    {
      label: "Approval rate",
      values: cycles.map((cycle) => rateOf(cycle.approved, cycle.decided)),
    },
  ],
};

function percentOf(ratio: number | null | undefined): number {
  return Math.round((ratio ?? 0) * 100);
}

const weeklyApproval = trendChartWeeklySample.series[0]?.values ?? [];
const cycleApproval = trendChartSample.series[0]?.values ?? [];

const weeklyPrompts = [
  "Show the approval rate trend",
  "Show approval and reply rate by week",
  "Approval and reply rate by week",
] as const;

const cyclePrompt = "Approval rate by cycle";

export const trendChartTurns: readonly V2ScriptedTurn[] = [
  {
    id: "trend-chart.approvals",
    examples: weeklyPrompts,
    patterns: [
      /\bapproval rate trend\b/iu,
      /\b(?:approval|reply) and (?:approval|reply) rates? (?:by|per|each) week\b/iu,
      /\bweekly (?:approval|reply) rates?\b/iu,
      /\b(?:approval|reply) rates? (?:by|per|each) week\b/iu,
    ],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Metrics"],
      text: `Approval rate to date has edged up to ${percentOf(weeklyApproval.at(-1))}% as the learning loop picks up your decisions. Reply rate shows from the week 10 people had been contacted.`,
      parts: [chatPart("trend-chart", trendChartWeeklySample)],
      openIn: [{ screen: "metrics", company: "string", role: "fe" }],
    }),
  },
  {
    id: "trend-chart.approval-by-cycle",
    examples: [cyclePrompt],
    patterns: [
      /\bapproval rates? (?:by|per|each) cycle\b/iu,
      /\bcycle[- ]by[- ]cycle\b/iu,
    ],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Metrics"],
      text: `Approval rate has risen every cycle, from ${percentOf(cycleApproval[0])}% in cycle 1 to ${percentOf(cycleApproval.at(-1))}% in cycle ${cycleApproval.length}.`,
      parts: [chatPart("trend-chart", trendChartSample)],
      openIn: [{ screen: "metrics", company: "string", role: "fe" }],
      followUps: [weeklyPrompts[1]],
    }),
  },
];

export const trendChartProposals: readonly V2ScriptedProposal[] = [];
