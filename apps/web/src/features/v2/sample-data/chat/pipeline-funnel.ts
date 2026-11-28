import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import {
  pipelineFunnelStages,
  type PipelineFunnelStage,
} from "@/features/v2/chat/parts/pipeline-funnel/schema";
import { sampleMetricsSummaries } from "@/features/v2/sample-data/metrics";
import type { SampleRoleId } from "@/features/v2/sample-data/shared";

import { v2ChatReply } from "./helpers";

type FunnelData = V2ChatPartData<"pipeline-funnel">;

const stageFields = {
  approved: "approved",
  contacted: "contacted",
  replied: "replied",
  interested: "interested",
  withClient: "sentToClient",
  interviewing: "interviewing",
} as const satisfies Record<
  PipelineFunnelStage,
  keyof (typeof sampleMetricsSummaries)["fe"]["90"]
>;

/** The counts the Metrics screen shows for a role over 90 days. */
function funnelFor(roleId: SampleRoleId): FunnelData {
  const summary = sampleMetricsSummaries[roleId]["90"];

  return {
    roleId,
    windowDays: 90,
    stages: pipelineFunnelStages.map((stage) => ({
      stage,
      count: summary[stageFields[stage]],
    })),
  };
}

export const pipelineFunnelSample: FunnelData = funnelFor("fe");

export const pipelineFunnelEarlyRoleSample: FunnelData = funnelFor("pe");

export const pipelineFunnelTurns: readonly V2ScriptedTurn[] = [
  {
    id: "pipeline-funnel.fe",
    examples: [
      "Show the pipeline for this role",
      "Show the pipeline",
      "What's our conversion?",
    ],
    patterns: [/\bpipeline\b/iu, /\bfunnel\b/iu, /\bconversion\b/iu],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Metrics"],
      parts: [chatPart("pipeline-funnel", pipelineFunnelSample)],
      openIn: [{ screen: "metrics", company: "string", role: "fe" }],
      followUps: ["Show approval and reply rate by week"],
    }),
  },
  {
    id: "pipeline-funnel.early-role",
    examples: ["Show the pipeline for Product Engineer"],
    patterns: [],
    focus: { company: "string", role: "pe" },
    reply: v2ChatReply({
      checked: ["Metrics"],
      text: "Product Engineer started recently, so there aren't enough contacts for conversion rates yet.",
      parts: [chatPart("pipeline-funnel", pipelineFunnelEarlyRoleSample)],
      openIn: [{ screen: "metrics", company: "string", role: "pe" }],
      followUps: ["Who's waiting for review?"],
    }),
  },
];

export const pipelineFunnelProposals: readonly V2ScriptedProposal[] = [];
