import type { V2ChatPartData } from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

/**
 * The first two are the first examples of the pipeline-funnel and trend-chart
 * turns, so they route once the whole stack is combined; the third is the
 * review-batch turn's example.
 */
export const followUpSuggestionsSample: V2ChatPartData<"follow-up-suggestions"> =
  {
    prompts: [
      "Show approval and reply rate by week",
      "Show the pipeline",
      "Who's waiting for review?",
    ],
  };

export const followUpSuggestionsTurns: readonly V2ScriptedTurn[] = [
  {
    id: "follow-up-suggestions.more",
    examples: ["What else can I ask?"],
    patterns: [/what else (can|could) i ask/iu],
    reply: v2ChatReply({
      text: "Here are a few places to start.",
      followUps: followUpSuggestionsSample.prompts,
    }),
  },
  {
    id: "follow-up-suggestions.what-next",
    examples: [
      "What should I ask next?",
      "What should I ask next about this role?",
    ],
    patterns: [/\bwhat should i (?:ask|look at) next\b/iu],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Metrics"],
      text: "For Founding Engineer · String, these are good next questions after the metrics.",
      openIn: [{ screen: "metrics", company: "string", role: "fe" }],
      followUps: followUpSuggestionsSample.prompts,
    }),
  },
];

export const followUpSuggestionsProposals: readonly V2ScriptedProposal[] = [];
