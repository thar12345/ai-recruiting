import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const candidateComparisonSample: V2ChatPartData<"candidate-comparison"> =
  {
    roleId: "fe",
    candidates: [
      { id: "c1", name: "Tom Okafor" },
      { id: "c2", name: "Aiko Tanaka" },
    ],
    rows: [
      {
        mustHave: "Shipped a customer-facing product end to end",
        cells: [
          { status: "met", quote: "Led the checkout SDK to general release." },
          {
            status: "met",
            quote: "Built the self-serve onboarding flow alone.",
          },
        ],
      },
      {
        mustHave: "Open to a hybrid role in London",
        cells: [
          {
            status: "unclear",
            quote: "Lives in London; preference not stated.",
          },
          { status: "met", quote: "Says she wants two office days a week." },
        ],
      },
    ],
  };

export const candidateComparisonTurns: readonly V2ScriptedTurn[] = [
  {
    id: "candidate-comparison.tom-aiko",
    examples: ["Compare Tom and Aiko"],
    patterns: [/compare tom/iu, /tom (vs|versus) aiko/iu],
    reply: v2ChatReply({
      checked: ["Must-haves"],
      text: "Both meet the main must-haves. Aiko has also confirmed the hybrid pattern.",
      parts: [chatPart("candidate-comparison", candidateComparisonSample)],
      openIn: [{ screen: "candidates", company: "string", role: "fe" }],
    }),
  },
];

export const candidateComparisonProposals: readonly V2ScriptedProposal[] = [];
