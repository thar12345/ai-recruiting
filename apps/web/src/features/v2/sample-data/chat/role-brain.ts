import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const roleBrainSample: V2ChatPartData<"role-brain"> = {
  roleId: "fe",
  version: 3,
  sections: [
    {
      title: "Must-haves",
      items: [
        {
          text: "Has shipped a customer-facing product end to end.",
          citation: "Kickoff call",
        },
        { text: "Strong TypeScript.", citation: "Job description" },
      ],
    },
    {
      title: "Location",
      items: [
        {
          text: "Hybrid: two days a week in the London office.",
          citation: "Job description",
        },
      ],
    },
  ],
};

export const roleBrainTurns: readonly V2ScriptedTurn[] = [
  {
    id: "role-brain.fe",
    examples: ["Show the Role Brain for this role"],
    patterns: [/role brain/iu],
    reply: v2ChatReply({
      checked: ["Role Brain"],
      text: "This is version 3 of the Role Brain for Founding Engineer.",
      parts: [chatPart("role-brain", roleBrainSample)],
      openIn: [{ screen: "roles", company: "string", role: "fe" }],
    }),
  },
];

export const roleBrainProposals: readonly V2ScriptedProposal[] = [];
