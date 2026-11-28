import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const interviewSample: V2ChatPartData<"interview"> = {
  candidateName: "Aiko Tanaka",
  roleId: "fe",
  status: "waiting",
};

export const interviewTurns: readonly V2ScriptedTurn[] = [
  {
    id: "interview.aiko",
    examples: ["Is Aiko's interview booked?"],
    patterns: [/aiko('s)? interview/iu, /interview.*aiko/iu],
    reply: v2ChatReply({
      checked: ["Candidates"],
      text: "Not yet. Aiko has been introduced and has not picked a time.",
      parts: [chatPart("interview", interviewSample)],
      openIn: [{ screen: "candidates", company: "string", role: "fe" }],
    }),
  },
];

export const interviewProposals: readonly V2ScriptedProposal[] = [];
