import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const replyDraftSample: V2ChatPartData<"reply-draft"> = {
  proposalId: "reply-draft.held-priya",
  candidateName: "Priya Raman",
  draft:
    "Hi Priya,\n\nThanks for the reply. The process is a 20-minute intro call, then a technical conversation with the founders, and an offer decision within a week.\n\nWould Thursday or Friday suit for the intro call?\n\nYour Name",
};

export const replyDraftProposals: readonly V2ScriptedProposal[] = [
  {
    id: "reply-draft.held-priya",
    lead: "Here is the reply I would send. Nothing is sent until you confirm.",
    confirmation: {
      proposalId: "reply-draft.held-priya",
      title: "Send the reply to Priya Raman",
      changes: ["Send the drafted reply", "Mark Priya Raman as interested"],
    },
    outcomes: [
      {
        status: "done",
        summary: "Reply sent to Priya Raman, and her held message is cleared.",
        openIn: {
          screen: "triage",
          company: "string",
          role: "fe",
          view: "answered",
        },
      },
    ],
  },
];

export const replyDraftTurns: readonly V2ScriptedTurn[] = [
  {
    id: "reply-draft.held-priya",
    examples: ["Reply to the held message"],
    patterns: [/reply to (the )?held/iu, /held (message|reply)/iu],
    reply: v2ChatReply({
      checked: ["Held replies", "Role Brain"],
      text: "Priya asked about the interview process. I drafted a reply from the Role Brain.",
      parts: [chatPart("reply-draft", replyDraftSample)],
      openIn: [
        { screen: "triage", company: "string", role: "fe", view: "held" },
      ],
    }),
  },
];
