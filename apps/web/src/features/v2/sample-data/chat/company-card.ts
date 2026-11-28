import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const companyCardSample: V2ChatPartData<"company-card"> = {
  companyId: "string",
  brainItems: [
    {
      text: "String builds AI agents for operations teams.",
      source: "Company website",
    },
    {
      text: "The team is hybrid: two days a week in the London office.",
      source: "Kickoff call",
    },
  ],
};

const settingUp: V2ChatPartData<"company-card"> = {
  companyId: "harbor",
  brainItems: [],
};

export const companyCardTurns: readonly V2ScriptedTurn[] = [
  {
    id: "company-card.string",
    examples: ["Tell me about String"],
    patterns: [/tell me about string/iu, /what do we know about string/iu],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Company Brain"],
      text: "Here is what the Company Brain holds for String.",
      parts: [chatPart("company-card", companyCardSample)],
      openIn: [{ screen: "companies" }],
    }),
  },
  {
    id: "company-card.harbor-new",
    examples: ["What do we know about Harbor?"],
    patterns: [/tell me about harbor/iu, /what do we know about harbor/iu],
    reply: v2ChatReply({
      checked: ["Company Brain"],
      text: "Harbor is new, so its Company Brain is still being set up.",
      parts: [chatPart("company-card", settingUp)],
      openIn: [{ screen: "companies" }],
    }),
  },
];

export const companyCardProposals: readonly V2ScriptedProposal[] = [];
