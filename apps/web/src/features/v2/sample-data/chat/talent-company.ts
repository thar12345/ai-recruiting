import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const talentCompanySample: V2ChatPartData<"talent-company"> = {
  name: "Ledgerline",
  openness: 50,
  signals: [
    {
      title: "Two engineering leaders left",
      strength: "high",
      source: "Company news",
    },
    {
      title: "Down round announced",
      strength: "medium",
      source: "Funding data",
    },
  ],
};

export const talentCompanyTurns: readonly V2ScriptedTurn[] = [
  {
    id: "talent-company.ledgerline",
    examples: ["What are the signals at Ledgerline?"],
    patterns: [/signals (at|for) ledgerline/iu, /ledgerline/iu],
    reply: v2ChatReply({
      checked: ["Talent intelligence"],
      text: "Ledgerline shows two signals that people there may be open to a move.",
      parts: [chatPart("talent-company", talentCompanySample)],
      openIn: [{ screen: "database", view: "signals" }],
    }),
  },
];

export const talentCompanyProposals: readonly V2ScriptedProposal[] = [];
