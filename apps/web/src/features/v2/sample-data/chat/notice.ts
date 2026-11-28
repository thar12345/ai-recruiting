import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const noticeSample: V2ChatPartData<"notice"> = {
  tone: "unavailable",
  title: "Sending is switched off",
  text: "This preview never sends anything. Sending is configured in Settings.",
  action: { target: { screen: "settings", view: "sending" } },
};

export const noticeTurns: readonly V2ScriptedTurn[] = [
  {
    id: "notice.sending-off",
    examples: ["Is anything not working?"],
    patterns: [/not working/iu, /why (can't|cannot|isn't)/iu],
    reply: v2ChatReply({
      checked: ["Connections"],
      text: "One thing is switched off.",
      parts: [chatPart("notice", noticeSample)],
    }),
  },
];

export const noticeProposals: readonly V2ScriptedProposal[] = [];
