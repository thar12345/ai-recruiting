import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

const unavailable = {
  tone: "unavailable",
  title: "Not available from chat",
  text: "Deleting or archiving a company can only be done by an admin in Settings.",
  action: { target: { screen: "settings" } },
} as const satisfies V2ChatPartData<"notice">;

const warning = {
  tone: "warning",
  title: "Suppressed for Northwind",
  text: "Marcus Hill asked to be removed on 24 Nov. He's on Northwind's do-not-contact list, so I won't draft or send anything to him.",
} as const satisfies V2ChatPartData<"notice">;

const info = {
  tone: "info",
  title: "Showing String only",
  text: "Your focus is set to String › Founding Engineer. Change it below the message box to ask about other roles.",
} as const satisfies V2ChatPartData<"notice">;

const error = {
  tone: "error",
  title: "Couldn't load the review queue",
  text: "Provena didn't respond in time. Nothing was changed.",
  retry: { prompt: "Who's waiting for review?" },
} as const satisfies V2ChatPartData<"notice">;

const sendingSwitchedOff = {
  tone: "unavailable",
  title: "Sending is switched off",
  text: "This preview never sends anything. Sending is configured in Settings.",
  action: { target: { screen: "settings", view: "sending" } },
} as const satisfies V2ChatPartData<"notice">;

export const noticeSample: V2ChatPartData<"notice"> = unavailable;

/** One payload per tone, for this kind's tests. */
export const noticeSamples = { error, warning, info, unavailable } as const;

export const noticeTurns: readonly V2ScriptedTurn[] = [
  {
    id: "notice.sending-off",
    examples: ["Is anything not working?"],
    patterns: [/not working/iu, /\bsending (is )?(off|switched off)\b/iu],
    reply: v2ChatReply({
      checked: ["Connections"],
      text: "One thing is switched off.",
      parts: [chatPart("notice", sendingSwitchedOff)],
    }),
  },
  {
    id: "notice.delete-harbor",
    examples: ["Delete the company Harbor"],
    patterns: [/\b(delete|archive|remove) (the )?company\b/iu],
    reply: v2ChatReply({
      text: "I can't do that one.",
      parts: [chatPart("notice", unavailable)],
    }),
  },
  {
    id: "notice.marcus-suppressed",
    examples: ["Can we contact Marcus?"],
    patterns: [/\bcan (we|i) (contact|email|reach( out to)?) marcus\b/iu],
    reply: v2ChatReply({
      checked: ["Candidates", "Do-not-contact list"],
      parts: [chatPart("notice", warning)],
    }),
  },
  {
    id: "notice.focus-scope",
    examples: ["What's happening across all companies?"],
    patterns: [/\bacross all (companies|clients)\b/iu],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      text: "I can only answer for your current focus.",
      parts: [chatPart("notice", info)],
      followUps: ["What needs my attention today?", "How is this role doing?"],
    }),
  },
  {
    id: "notice.review-load-failed",
    examples: ["Load the review queue"],
    patterns: [],
    reply: v2ChatReply({ parts: [chatPart("notice", error)] }),
  },
];

export const noticeProposals: readonly V2ScriptedProposal[] = [];
