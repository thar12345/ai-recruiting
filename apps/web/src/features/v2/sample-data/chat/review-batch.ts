import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const reviewBatchSample: V2ChatPartData<"review-batch"> = {
  roleId: "fe",
  candidates: [
    {
      id: "c1",
      name: "Tom Okafor",
      headline: "Product Engineer at Quillpay",
      mustHavesMet: 4,
      mustHavesTotal: 4,
      verdict: "strong",
    },
    {
      id: "c2",
      name: "Aiko Tanaka",
      headline: "Full-stack Engineer at Corvid Labs",
      mustHavesMet: 4,
      mustHavesTotal: 4,
      verdict: "strong",
    },
    {
      id: "c3",
      name: "Rahul Mehta",
      headline: "Software Engineer at Tessellate",
      mustHavesMet: 3,
      mustHavesTotal: 4,
      verdict: "maybe",
    },
    {
      id: "c4",
      name: "Grace Liu",
      headline: "Senior Engineer at Ledgerline",
      mustHavesMet: 2,
      mustHavesTotal: 4,
      verdict: "secondLook",
    },
  ],
};

export const reviewBatchTurns: readonly V2ScriptedTurn[] = [
  {
    id: "review-batch.waiting",
    examples: ["Who's waiting for review?"],
    patterns: [/waiting for (my |your )?review/iu, /review queue/iu],
    reply: v2ChatReply({
      checked: ["Review queue", "Must-haves"],
      text: "Four candidates are waiting for Founding Engineer. Two are strong matches.",
      parts: [chatPart("review-batch", reviewBatchSample)],
      openIn: [
        { screen: "sourcing", company: "string", role: "fe", view: "queue" },
      ],
      followUps: ["Approve the strong candidates"],
    }),
  },
];

export const reviewBatchProposals: readonly V2ScriptedProposal[] = [];
