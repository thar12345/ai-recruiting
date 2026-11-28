import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const trendChartSample: V2ChatPartData<"trend-chart"> = {
  chart: "line",
  title: "Approval rate by week",
  unit: "percent",
  labels: ["Week 45", "Week 46", "Week 47", "Week 48"],
  series: [{ label: "Approval rate", values: [52, null, 58, 61] }],
};

export const trendChartTurns: readonly V2ScriptedTurn[] = [
  {
    id: "trend-chart.approvals",
    examples: ["Show the approval rate trend"],
    patterns: [/approval rate trend/iu, /trend/iu],
    reply: v2ChatReply({
      checked: ["Metrics"],
      text: "The approval rate has risen over the last four weeks. One week had too few decisions to show a rate.",
      parts: [chatPart("trend-chart", trendChartSample)],
      openIn: [{ screen: "metrics", company: "string", role: "fe" }],
    }),
  },
];

export const trendChartProposals: readonly V2ScriptedProposal[] = [];
