import type { V2ChatPartData } from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const followUpSuggestionsSample: V2ChatPartData<"follow-up-suggestions"> =
  {
    prompts: [
      "What needs my attention today?",
      "Who's waiting for review?",
      "How is this role doing?",
    ],
  };

export const followUpSuggestionsTurns: readonly V2ScriptedTurn[] = [
  {
    id: "follow-up-suggestions.more",
    examples: ["What else can I ask?"],
    patterns: [/what else (can|could) i ask/iu, /what can you do/iu],
    reply: v2ChatReply({
      text: "Here are a few places to start.",
      followUps: followUpSuggestionsSample.prompts,
    }),
  },
];

export const followUpSuggestionsProposals: readonly V2ScriptedProposal[] = [];
