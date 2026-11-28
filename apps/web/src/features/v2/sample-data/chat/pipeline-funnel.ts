import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const pipelineFunnelSample: V2ChatPartData<"pipeline-funnel"> = {
  roleId: "fe",
  windowDays: 30,
  stages: [
    { stage: "approved", count: 24 },
    { stage: "contacted", count: 21 },
    { stage: "replied", count: 8 },
    { stage: "withClient", count: 3 },
    { stage: "interviewing", count: 1 },
  ],
};

export const pipelineFunnelTurns: readonly V2ScriptedTurn[] = [
  {
    id: "pipeline-funnel.fe",
    examples: ["Show the pipeline for this role"],
    patterns: [/pipeline/iu, /funnel/iu],
    reply: v2ChatReply({
      checked: ["Candidates", "Outreach"],
      text: "Of 24 approved in the last 30 days, 8 replied and 1 is interviewing.",
      parts: [chatPart("pipeline-funnel", pipelineFunnelSample)],
      openIn: [{ screen: "candidates", company: "string", role: "fe" }],
    }),
  },
];

export const pipelineFunnelProposals: readonly V2ScriptedProposal[] = [];
