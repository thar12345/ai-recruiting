import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";
import { trendChartSample } from "./trend-chart";

/** Founding Engineer over 90 days, as the Metrics screen reads it. */
export const metricTilesSample: V2ChatPartData<"metric-tiles"> = {
  roleId: "fe",
  windowDays: 90,
  approval: { approved: 88, decided: 164 },
  reply: { replied: 19, contacted: 70 },
  cost: { spentCents: 80_059, approvals: 90 },
  decisionTime: { medianSeconds: 41, p90Seconds: 130 },
};

/** Product Engineer over 30 days: too few decided or contacted for a rate. */
export const metricTilesTooFewSample: V2ChatPartData<"metric-tiles"> = {
  roleId: "pe",
  windowDays: 30,
  approval: { approved: 2, decided: 8 },
  reply: { replied: 0, contacted: 2 },
};

export const metricTilesTurns: readonly V2ScriptedTurn[] = [
  {
    id: "metric-tiles.role-health",
    examples: ["How is this role doing?", "How's this role doing?"],
    patterns: [
      /\bhow(?:['’]?s| is) (?:this|the|my) role (?:doing|going|performing)\b/iu,
      /\brole health\b/iu,
    ],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Metrics"],
      text: "Here's Founding Engineer · String over the last 90 days.",
      parts: [
        chatPart("metric-tiles", metricTilesSample),
        chatPart("trend-chart", trendChartSample),
      ],
      note: "Approval rate is rising, so the learning loop is working.",
      openIn: [{ screen: "metrics", company: "string", role: "fe" }],
      followUps: ["Show approval and reply rate by week", "Show the pipeline"],
    }),
  },
  {
    id: "metric-tiles.too-few",
    examples: ["How is the Product Engineer role doing?"],
    patterns: [
      /\bhow(?:['’]?s| is) (?:the )?product engineer(?: role)? (?:doing|going|performing)\b/iu,
    ],
    focus: { company: "string", role: "pe" },
    reply: v2ChatReply({
      checked: ["Metrics"],
      text: "Here's Product Engineer · String over the last 30 days. Too few people have been decided or contacted for rates yet, so these are the counts.",
      parts: [chatPart("metric-tiles", metricTilesTooFewSample)],
      openIn: [{ screen: "metrics", company: "string", role: "pe" }],
      followUps: ["Who's waiting for review?", "Show the pipeline"],
    }),
  },
];

export const metricTilesProposals: readonly V2ScriptedProposal[] = [];
