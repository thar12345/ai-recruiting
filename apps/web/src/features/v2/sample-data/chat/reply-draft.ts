import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { sampleHeldReplies, type SampleHeldReplyId } from "../triage";
import { emailThreadSample } from "./email-thread";
import { v2ChatReply } from "./helpers";

function replyDraftOf(
  replyId: SampleHeldReplyId,
  proposalId: string,
): V2ChatPartData<"reply-draft"> {
  const held = sampleHeldReplies.find(({ id }) => id === replyId);

  if (held === undefined) {
    throw new Error(`The triage sample has no held reply ${replyId}.`);
  }

  return {
    proposalId,
    candidateName: held.candidate.name,
    roleId: held.roleId,
    draft: held.draft,
  };
}

export const replyDraftSample = replyDraftOf("r1", "reply-draft.held-priya");

export const replyDraftDanielSample = replyDraftOf(
  "r2",
  "reply-draft.held-daniel",
);

/**
 * The reply card is itself the proposal, so each `confirmation` is the record
 * the engine requires and is never shown as a card.
 */
export const replyDraftProposals: readonly V2ScriptedProposal[] = [
  {
    id: "reply-draft.held-priya",
    lead: "Here is the reply I would send. Nothing is sent until you confirm.",
    confirmation: {
      proposalId: "reply-draft.held-priya",
      title: "Send the reply to Priya Raman",
      changes: [
        "Send the reply to Priya Raman",
        "Mark the reply as sent by you",
      ],
    },
    outcomes: [
      {
        status: "done",
        summary:
          "Sent to Priya. It's under Triage › Answered by AI, marked as sent by you.",
      },
    ],
  },
  {
    id: "reply-draft.held-daniel",
    lead: "Here is the reply I would send. Nothing is sent until you confirm.",
    confirmation: {
      proposalId: "reply-draft.held-daniel",
      title: "Send the reply to Daniel Reyes",
      changes: [
        "Send the reply to Daniel Reyes",
        "Mark the reply as sent by you",
      ],
    },
    outcomes: [
      {
        status: "failed",
        reason: "The reply wasn't sent. Nothing was changed.",
      },
      {
        status: "done",
        summary:
          "Sent to Daniel. It's under Triage › Answered by AI, marked as sent by you.",
      },
    ],
  },
];

/** Daniel's turn is listed first; the two turns' patterns do not overlap. */
export const replyDraftTurns: readonly V2ScriptedTurn[] = [
  {
    id: "reply-draft.held-daniel",
    examples: ["Reply to the next held message", "Reply to Daniel Reyes"],
    patterns: [/\breply\b.*\bnext held\b/iu, /\breply\b.*\bdaniel\b/iu],
    focus: { company: "northwind", role: "ae" },
    reply: v2ChatReply({
      checked: ["Triage", "Role Brain"],
      text: "The Role Brain says commission is uncapped but has no base, OTE split or territory, so the AI held Daniel's reply and drafted this. Edit it if you like, then send.",
      parts: [chatPart("reply-draft", replyDraftDanielSample)],
      note: "No other replies are held.",
      openIn: [
        { screen: "triage", company: "northwind", role: "ae", view: "held" },
      ],
    }),
  },
  {
    id: "reply-draft.held-priya",
    examples: ["Reply to the held message", "Reply to Priya"],
    patterns: [
      /^(?!.*\bnext\b).*\breply to the held (message|reply)\b/iu,
      /\breply\b.*\bpriya\b/iu,
    ],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Triage", "Role Brain", "Company Brain"],
      text: "Priya asked two things the Role Brain and Company Brain don't answer, so the AI held her reply and drafted this one without guessing. Edit it if you like, then send.",
      parts: [
        chatPart("email-thread", emailThreadSample),
        chatPart("reply-draft", replyDraftSample),
      ],
      note: "1 more reply is held. Ask me about the next one when you're ready.",
      openIn: [
        { screen: "triage", company: "string", role: "fe", view: "held" },
      ],
    }),
  },
];
