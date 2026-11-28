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

export const resultListSample: V2ChatPartData<"result-list"> = {
  title: "Tracked companies with new signals",
  items: [
    {
      title: "Ledgerline",
      sub: "Leadership exits and a down round, both this week.",
      target: { screen: "database", view: "signals" },
      ask: "What are the signals at Ledgerline?",
    },
    {
      title: "Quillpay",
      sub: "Hiring slowed after a product pivot.",
      target: { screen: "database", view: "signals" },
    },
    {
      title: "Tessellate",
      sub: "Two senior engineers left in the last month.",
      target: { screen: "database", view: "companies" },
    },
  ],
};

export const resultListTurns: readonly V2ScriptedTurn[] = [
  {
    id: "result-list.talent-updates",
    examples: ["Which tracked companies picked up new signals?"],
    patterns: [/tracked companies/iu, /new signals/iu],
    reply: v2ChatReply({
      checked: ["Talent intelligence", "Tracked companies"],
      text: "Three tracked companies picked up new signals this week.",
      parts: [chatPart("result-list", resultListSample)],
      openIn: [{ screen: "database", view: "signals" }],
    }),
  },
];

export const resultListProposals: readonly V2ScriptedProposal[] = [];

const fallbackExamples = [
  ["What needs my attention today?", "What is waiting for you today"],
  ["Who's waiting for review?", "Candidates in the review queue"],
  ["Reply to the held message", "Answer the reply held in Triage"],
  ["How is this role doing?", "Approval and reply rates for the role"],
  [
    "Which tracked companies picked up new signals?",
    "Talent intelligence updates",
  ],
  ["Create a role called Founding Designer at Harbor", "Start a Draft role"],
  ["Approve the strong candidates", "Approve the best matches in the queue"],
  ["Pause sourcing for this role", "Stop new sourcing cycles"],
] as const;

/** The answer to a prompt no scripted turn matches. */
export const resultListFallbackReply: V2ChatAssistantMessage = v2ChatReply({
  text: "This preview answers a fixed set of sample questions. Try one of these.",
  parts: [
    chatPart("result-list", {
      title: "Things to try",
      items: fallbackExamples.map(([prompt, sub]) => ({
        title: prompt,
        sub,
        ask: prompt,
      })),
    }),
  ],
});
