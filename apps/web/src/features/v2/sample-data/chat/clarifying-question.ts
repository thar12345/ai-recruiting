import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const clarifyingQuestionSample: V2ChatPartData<"clarifying-question"> = {
  question: "Which numbers would you like to see?",
  options: [
    {
      label: "Pipeline",
      sub: "How many people are at each stage",
      prompt: "Show the pipeline for this role",
    },
    {
      label: "Approval rate trend",
      sub: "Week by week",
      prompt: "Show the approval rate trend",
    },
  ],
};

export const clarifyingQuestionTurns: readonly V2ScriptedTurn[] = [
  {
    id: "clarifying-question.numbers",
    examples: ["Show me the numbers"],
    patterns: [/the numbers/iu, /show me (some )?figures/iu],
    reply: v2ChatReply({
      text: "I can show a few things. Pick one.",
      parts: [chatPart("clarifying-question", clarifyingQuestionSample)],
    }),
  },
];

export const clarifyingQuestionProposals: readonly V2ScriptedProposal[] = [];
