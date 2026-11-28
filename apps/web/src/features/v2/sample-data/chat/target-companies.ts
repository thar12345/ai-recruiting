import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const targetCompaniesSample: V2ChatPartData<"target-companies"> = {
  roleId: "fe",
  companies: [
    {
      name: "Quillpay",
      why: "Payments product team with a strong TypeScript bench.",
      openness: 70,
    },
    {
      name: "Ledgerline",
      why: "Engineering leadership changed twice this year.",
      openness: 50,
    },
    {
      name: "Tessellate",
      why: "Editor team shrinking after a reorganisation.",
      openness: 20,
    },
  ],
};

export const targetCompaniesTurns: readonly V2ScriptedTurn[] = [
  {
    id: "target-companies.fe",
    examples: ["Which companies are we targeting for this role?"],
    patterns: [/target(ing)? compan/iu, /target companies/iu],
    reply: v2ChatReply({
      checked: ["Targets", "Talent intelligence"],
      text: "Three target companies are in play for Founding Engineer.",
      parts: [chatPart("target-companies", targetCompaniesSample)],
      openIn: [
        { screen: "sourcing", company: "string", role: "fe", view: "targets" },
      ],
    }),
  },
];

export const targetCompaniesProposals: readonly V2ScriptedProposal[] = [];
