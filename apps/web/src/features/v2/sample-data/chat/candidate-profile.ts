import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const candidateProfileSample: V2ChatPartData<"candidate-profile"> = {
  name: "Tom Okafor",
  headline: "Product Engineer at Quillpay · TypeScript, payments",
  verdict: "strong",
  mustHaves: [
    {
      label: "Shipped a customer-facing product end to end",
      status: "met",
      quote: "Led the checkout SDK from first prototype to general release.",
    },
    {
      label: "Strong TypeScript",
      status: "met",
      quote: "Six years of TypeScript across web and Node services.",
    },
    {
      label: "Open to a hybrid role in London",
      status: "unclear",
      quote:
        "Lives in London. His profile does not say what he wants from the role.",
    },
  ],
};

export const candidateProfileTurns: readonly V2ScriptedTurn[] = [
  {
    id: "candidate-profile.tom",
    examples: ["Tell me about Tom Okafor"],
    patterns: [/tell me about tom/iu, /who is tom okafor/iu],
    reply: v2ChatReply({
      checked: ["Profile", "Must-haves"],
      text: "Tom is a strong match, with one must-have still to check.",
      parts: [chatPart("candidate-profile", candidateProfileSample)],
      openIn: [
        { screen: "sourcing", company: "string", role: "fe", view: "queue" },
      ],
    }),
  },
];

export const candidateProfileProposals: readonly V2ScriptedProposal[] = [];
