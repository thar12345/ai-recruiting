import { describe, expect, it } from "vitest";

import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { trendChartSchema } from "@/features/v2/chat/parts/trend-chart/schema";
import {
  describeRate,
  minimumSample,
  summarise,
} from "@/features/v2/metrics/metrics-figures";

import { sampleMetricsWeeks } from "../metrics";
import {
  trendChartProposals,
  trendChartSample,
  trendChartTurns,
  trendChartWeeklySample,
} from "./trend-chart";

const [approvalWeekly, replyWeekly] = trendChartWeeklySample.series;
const [approvalCycle] = trendChartSample.series;

function percent(ratio: number | null | undefined): number | null {
  return ratio === null || ratio === undefined ? null : Math.round(ratio * 100);
}

describe("the trend chart sample data", () => {
  it("passes the part schema", () => {
    expect(trendChartSchema.safeParse(trendChartSample).success).toBe(true);
    expect(trendChartSchema.safeParse(trendChartWeeklySample).success).toBe(
      true,
    );
  });

  it("makes the cycle chart the one Metrics shows for the Founding Engineer", () => {
    const cycles = summarise(["fe"], "365").cycles;

    expect(trendChartSample.title).toBe("Approval rate by cycle");
    expect(trendChartSample.chart).toBe("bar");
    expect(trendChartSample.labels).toEqual(
      cycles.map(({ number }) => `Cycle ${number}`),
    );
    expect(approvalCycle?.values).toEqual(
      cycles.map(({ approved, decided }) => approved / decided),
    );
    expect(percent(approvalCycle?.values[0])).toBe(38);
    expect(percent(approvalCycle?.values.at(-1))).toBe(56);
  });

  it("raises the approval rate every cycle", () => {
    const values = approvalCycle?.values ?? [];

    values.forEach((value, index) => {
      if (index > 0) {
        expect(value).toBeGreaterThan(values[index - 1] ?? Infinity);
      }
    });
  });

  it("rebuilds the weekly rates as running totals of the last eight weeks", () => {
    const weeks = sampleMetricsWeeks.fe.slice(-8);
    const running = (
      pick: (week: (typeof weeks)[number]) => readonly [number, number],
    ) =>
      weeks.map((_, index) => {
        const included = weeks.slice(0, index + 1).map(pick);
        const numerator = included.reduce((sum, [n]) => sum + n, 0);
        const denominator = included.reduce((sum, [, d]) => sum + d, 0);
        const rate = describeRate(numerator, denominator);

        return rate.kind === "rate" ? rate.ratio : null;
      });

    expect(trendChartWeeklySample.labels).toEqual([
      "5 Oct",
      "12 Oct",
      "19 Oct",
      "26 Oct",
      "2 Nov",
      "9 Nov",
      "16 Nov",
      "23 Nov",
    ]);
    expect(approvalWeekly?.values).toEqual(
      running((week) => [week.approved, week.decided]),
    );
    expect(replyWeekly?.values).toEqual(
      running((week) => [week.replied, week.contacted]),
    );
  });

  it("shows a rate only when ten or more people stand behind it", () => {
    const weeks = sampleMetricsWeeks.fe.slice(-8);
    let decided = 0;
    let contacted = 0;

    weeks.forEach((week, index) => {
      decided += week.decided;
      contacted += week.contacted;
      expect(approvalWeekly?.values[index] === null).toBe(
        decided < minimumSample,
      );
      expect(replyWeekly?.values[index] === null).toBe(
        contacted < minimumSample,
      );
    });
    expect(approvalWeekly?.values[0]).not.toBeNull();
    expect(replyWeekly?.values[0]).toBeNull();
  });

  it("keeps the prose figures equal to the chart values", () => {
    const [weekly, byCycle] = trendChartTurns;
    const weeklyText = weekly?.reply.text ?? "";
    const cycleText = byCycle?.reply.text ?? "";
    const lastApproval = percent(approvalWeekly?.values.at(-1));
    const firstCycle = percent(approvalCycle?.values[0]);
    const lastCycle = percent(approvalCycle?.values.at(-1));

    expect(weeklyText).toContain(`${lastApproval}%`);
    expect(cycleText).toContain(`from ${firstCycle}% in cycle 1`);
    expect(cycleText).toContain(`to ${lastCycle}% in cycle 3`);
  });

  it("carries a chart, a Metrics link and no proposal on both turns", () => {
    expect(trendChartProposals).toEqual([]);
    expect(trendChartTurns.map(({ id }) => id)).toEqual([
      "trend-chart.approvals",
      "trend-chart.approval-by-cycle",
    ]);
    for (const turn of trendChartTurns) {
      expect(turn.reply.checked).toEqual(["Metrics"]);
      expect(turn.reply.parts.map(({ kind }) => kind)).toEqual(["trend-chart"]);
      expect(turn.reply.openIn).toEqual([
        { screen: "metrics", company: "string", role: "fe" },
      ]);
      expect(turn.focus).toEqual({ company: "string", role: "fe" });
    }
  });

  it("routes every example to its own turn through the real matcher", () => {
    for (const turn of trendChartTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
  });

  it("routes natural variants to the right chart and nothing else", () => {
    expect(matchV2ChatTurn("Show me the weekly reply rate")?.id).toBe(
      "trend-chart.approvals",
    );
    expect(matchV2ChatTurn("approval rate per cycle please")?.id).toBe(
      "trend-chart.approval-by-cycle",
    );
    expect(matchV2ChatTurn("How is this role doing?")?.id).toBe(
      "metric-tiles.role-health",
    );
  });

  it("offers a follow-up that routes to the weekly turn", () => {
    const followUp = trendChartTurns[1]?.reply.followUps[0] ?? "";

    expect(matchV2ChatTurn(followUp)?.id).toBe("trend-chart.approvals");
  });
});
