import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const roleSummarySample: V2ChatPartData<"role-summary"> = {
  roleId: "fe",
  status: "active",
  approvedThisWeek: 6,
  weeklyTarget: 10,
};

export const roleSummaryTurns: readonly V2ScriptedTurn[] = [
  {
    id: "role-summary.fe",
    examples: ["Give me a summary of this role"],
    patterns: [
      /summary of (this|the) role/iu,
      /summari[sz]e (this|the) role/iu,
    ],
    reply: v2ChatReply({
      checked: ["Role", "Approvals this week"],
      text: "Founding Engineer is active and 4 approvals short of this week's target.",
      parts: [chatPart("role-summary", roleSummarySample)],
      openIn: [{ screen: "roles", company: "string", role: "fe" }],
    }),
  },
];

export const roleSummaryProposals: readonly V2ScriptedProposal[] = [];
