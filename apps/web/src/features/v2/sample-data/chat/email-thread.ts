import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const emailThreadSample: V2ChatPartData<"email-thread"> = {
  candidateName: "Priya Raman",
  label: "question",
  messages: [
    {
      sender: "ai",
      body: "Hi Priya,\n\nYour work on the editor at Corvid Labs caught our eye. Open to a 20-minute chat?",
      sentAt: Date.UTC(2026, 10, 22, 9, 30),
    },
    {
      sender: "candidate",
      body: "Sounds interesting. What does the interview process look like?",
      sentAt: Date.UTC(2026, 10, 26, 16, 5),
    },
  ],
};

export const emailThreadTurns: readonly V2ScriptedTurn[] = [
  {
    id: "email-thread.priya",
    examples: ["Show the thread with Priya Raman"],
    patterns: [/thread with priya/iu, /priya('s)? (reply|thread)/iu],
    reply: v2ChatReply({
      checked: ["Triage"],
      text: "Priya replied with a question about the interview process.",
      parts: [chatPart("email-thread", emailThreadSample)],
      openIn: [
        { screen: "triage", company: "string", role: "fe", view: "held" },
      ],
    }),
  },
];

export const emailThreadProposals: readonly V2ScriptedProposal[] = [];
