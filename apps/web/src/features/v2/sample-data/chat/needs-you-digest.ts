import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const needsYouDigestSample: V2ChatPartData<"needs-you-digest"> = {
  roleId: "fe",
  items: [
    {
      title: "9 candidates are waiting for your review",
      reason: "The review queue for Founding Engineer has grown since Monday.",
      urgent: false,
      target: {
        screen: "sourcing",
        company: "string",
        role: "fe",
        view: "queue",
      },
    },
    {
      title: "1 held reply needs an answer",
      reason: "Priya Raman asked about the interview process and is waiting.",
      urgent: true,
      target: { screen: "triage", company: "string", role: "fe", view: "held" },
    },
    {
      title: "Northwind's outreach template needs approval",
      reason:
        "No message goes out for Senior Account Executive until it is approved.",
      urgent: false,
      target: { screen: "outreach", company: "northwind", role: "ae" },
    },
  ],
};

export const needsYouDigestTurns: readonly V2ScriptedTurn[] = [
  {
    id: "needs-you-digest.today",
    examples: ["What needs my attention today?"],
    patterns: [/what needs (me|my attention)/iu, /needs my attention/iu],
    reply: v2ChatReply({
      checked: ["Review queue", "Held replies", "Templates"],
      text: "Three things need you today. The held reply is the most urgent.",
      parts: [chatPart("needs-you-digest", needsYouDigestSample)],
      openIn: [{ screen: "home" }],
    }),
  },
];

export const needsYouDigestProposals: readonly V2ScriptedProposal[] = [];
