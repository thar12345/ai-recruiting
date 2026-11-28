import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const outreachSequenceSample: V2ChatPartData<"outreach-sequence"> = {
  roleId: "ae",
  status: "awaitingApproval",
  steps: [
    {
      subject: "Selling into mid-market finance teams",
      body: "Hi {first name},\n\nNorthwind is hiring its first Senior Account Executive. Open to a short chat?",
      delayDays: 0,
    },
    {
      subject: "Following up",
      body: "Hi {first name},\n\nA quick follow-up in case my first note got buried.",
      delayDays: 3,
    },
    {
      subject: "Last note",
      body: "Hi {first name},\n\nI will leave it here. The door stays open.",
      delayDays: 5,
    },
  ],
};

export const outreachSequenceTurns: readonly V2ScriptedTurn[] = [
  {
    id: "outreach-sequence.ae",
    examples: ["Show the outreach sequence for this role"],
    patterns: [/outreach sequence/iu],
    focus: { company: "northwind", role: "ae" },
    reply: v2ChatReply({
      checked: ["Outreach"],
      text: "The sequence has three steps and is waiting for your approval.",
      parts: [chatPart("outreach-sequence", outreachSequenceSample)],
      openIn: [{ screen: "outreach", company: "northwind", role: "ae" }],
    }),
  },
];

export const outreachSequenceProposals: readonly V2ScriptedProposal[] = [];
