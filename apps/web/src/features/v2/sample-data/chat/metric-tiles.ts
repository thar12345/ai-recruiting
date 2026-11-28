import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const metricTilesSample: V2ChatPartData<"metric-tiles"> = {
  roleId: "fe",
  approval: { approved: 24, decided: 40 },
  reply: { replied: 8, contacted: 21 },
};

export const metricTilesTurns: readonly V2ScriptedTurn[] = [
  {
    id: "metric-tiles.role-health",
    examples: ["How is this role doing?"],
    patterns: [/how is (this|the) role (doing|going)/iu, /role health/iu],
    reply: v2ChatReply({
      checked: ["Metrics", "Outreach"],
      text: "Founding Engineer approves 60% of the people you decide on, and 38% of those contacted reply.",
      parts: [chatPart("metric-tiles", metricTilesSample)],
      openIn: [{ screen: "metrics", company: "string", role: "fe" }],
    }),
  },
];

export const metricTilesProposals: readonly V2ScriptedProposal[] = [];
