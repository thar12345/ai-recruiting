import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type { V2ChatAssistantMessage } from "@/features/v2/chat/parts/message";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

/** Tracked companies that changed in today's refresh, each with an Open link. */
export const resultListSample: V2ChatPartData<"result-list"> = {
  title: "Tracked companies with new signals",
  items: [
    {
      title: "Quillpay · signal gained",
      sub: "Layoffs (high) · news research, 27 Nov",
      target: { screen: "database", view: "signals" },
    },
    {
      title: "Halcyon Pay · company added",
      sub: "Layoffs (medium) · news research",
      target: { screen: "database", view: "companies" },
    },
    {
      title: "Corvid Labs · signal gained",
      sub: "Leadership exits (medium) · news research",
      target: { screen: "database", view: "signals" },
    },
  ],
};

/** Untitled rows that only ask: the "Suggested prompts" state. */
export const resultListSuggestedSample: V2ChatPartData<"result-list"> = {
  items: [
    {
      title: "What needs my attention today?",
      ask: "What needs my attention today?",
    },
    { title: "Who's waiting for review?", ask: "Who's waiting for review?" },
    { title: "How is this role doing?", ask: "How is this role doing?" },
  ],
};

export const resultListTurns: readonly V2ScriptedTurn[] = [
  {
    id: "result-list.talent-updates",
    examples: [
      "Which tracked companies picked up new signals?",
      "What changed in talent intelligence today?",
    ],
    patterns: [
      /\bnew signals?\b/iu,
      /\btracked compan(?:y|ies)\b.*\b(?:changed|signals?)\b/iu,
    ],
    reply: v2ChatReply({
      checked: ["Tracked companies", "Signals", "Today's refresh"],
      text: "Three tracked companies changed in today's refresh. Quillpay's layoffs are the strongest signal.",
      parts: [chatPart("result-list", resultListSample)],
      openIn: [{ screen: "database", view: "signals" }],
    }),
  },
  {
    id: "result-list.suggestions",
    examples: ["Show me suggested prompts", "Suggest some prompts"],
    patterns: [/\bsuggested prompts?\b/iu],
    reply: v2ChatReply({
      text: "Here are a few things to start with.",
      parts: [chatPart("result-list", resultListSuggestedSample)],
    }),
  },
];

export const resultListProposals: readonly V2ScriptedProposal[] = [];

/** The prompts the fallback offers, each one routes to a scripted turn. */
export const resultListFallbackPrompts = [
  "What needs my attention today?",
  "Who's waiting for review?",
  "Approve the strong candidates",
  "Reply to the held message",
  "How is this role doing?",
  "Pause sourcing for this role",
  "Which tracked companies picked up new signals?",
  "Create a role called Founding Designer at Harbor",
] as const;

/** The answer to a prompt no scripted turn matches. */
export const resultListFallbackReply: V2ChatAssistantMessage = v2ChatReply({
  text: "I don't have an answer for that in this preview yet. Try one of these:",
  parts: [
    chatPart("result-list", {
      title: "Things to try",
      items: resultListFallbackPrompts.map((prompt) => ({
        title: prompt,
        ask: prompt,
      })),
    }),
  ],
});
