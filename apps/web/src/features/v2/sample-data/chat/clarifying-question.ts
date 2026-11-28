import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import type { V2ChatTarget } from "@/features/v2/chat/parts/shared-schemas";

import { v2ChatReply } from "./helpers";

const sourcingQueue: V2ChatTarget = {
  screen: "sourcing",
  company: "string",
  role: "fe",
  view: "queue",
};

const rejectGraceFocus = { company: "string", role: "fe" } as const;

/** The reasons the review queue offers, in its order. `wrong-background` is the confirmation kind's own turn. */
const rejectReasons = [
  { slug: "wrong-level", label: "Wrong level" },
  { slug: "wrong-background", label: "Wrong background" },
  { slug: "wrong-company-type", label: "Wrong company type" },
  { slug: "company-too-strong", label: "Company too strong" },
  { slug: "job-hopper", label: "Job hopper" },
  { slug: "location", label: "Location" },
] as const;

const rejectGraceQuestion: V2ChatPartData<"clarifying-question"> = {
  question: "Why are you rejecting Grace? The reason feeds the learning loop.",
  options: [
    ...rejectReasons.map(({ label }) => ({
      label,
      prompt: `Reject Grace, ${label.toLowerCase()}`,
    })),
    {
      label: "Other",
      sub: "Record it without a reason",
      prompt: "Reject Grace without a reason",
    },
  ],
};

export const clarifyingQuestionSample: V2ChatPartData<"clarifying-question"> = {
  question: "Which numbers would you like to see?",
  options: [
    {
      label: "Pipeline",
      sub: "How many people are at each stage",
      prompt: "Show the pipeline for this role",
    },
    {
      label: "Approval rate trend",
      sub: "Week by week",
      prompt: "Show the approval rate trend",
    },
  ],
};

function rejectGraceProposal(
  slug: string,
  reason: string | null,
): V2ScriptedProposal {
  const id = `clarifying-question.reject-grace-${slug}`;
  const recorded =
    reason === null ? "no reason given" : `reason: ${reason.toLowerCase()}`;

  return {
    id,
    lead: "Here is what I will record. Nothing happens until you confirm.",
    confirmation: {
      proposalId: id,
      title: "Reject 1 candidate for Founding Engineer · String",
      changes: [`Grace Liu, Senior Engineer at Ledgerline · ${recorded}`],
    },
    outcomes: [
      {
        status: "done",
        summary:
          reason === null
            ? "Rejected Grace Liu. No reason was recorded."
            : `Rejected Grace Liu. The reason is saved as ${reason.toLowerCase()}.`,
        openIn: sourcingQueue,
      },
    ],
  };
}

const answerReasons = rejectReasons.filter(
  ({ slug }) => slug !== "wrong-background",
);

const rejectGraceAnswers: readonly {
  proposal: V2ScriptedProposal;
  prompt: string;
}[] = [
  ...answerReasons.map(({ label, slug }) => ({
    proposal: rejectGraceProposal(slug, label),
    prompt: `Reject Grace, ${label.toLowerCase()}`,
  })),
  {
    proposal: rejectGraceProposal("no-reason", null),
    prompt: "Reject Grace without a reason",
  },
];

export const clarifyingQuestionTurns: readonly V2ScriptedTurn[] = [
  {
    id: "clarifying-question.reject-grace",
    examples: ["Reject Grace", "Reject Grace Liu"],
    patterns: [],
    focus: rejectGraceFocus,
    reply: v2ChatReply({
      checked: ["Sourcing › Review queue"],
      parts: [chatPart("clarifying-question", rejectGraceQuestion)],
    }),
  },
  {
    id: "clarifying-question.numbers",
    examples: ["Show me the numbers"],
    patterns: [/\bshow me (?:the|some) (?:numbers|figures)\b/iu],
    reply: v2ChatReply({
      text: "I can show a few things. Pick one.",
      parts: [chatPart("clarifying-question", clarifyingQuestionSample)],
    }),
  },
  ...rejectGraceAnswers.map(({ proposal, prompt }): V2ScriptedTurn => ({
    id: proposal.id,
    examples: [prompt],
    patterns: [],
    focus: rejectGraceFocus,
    reply: v2ChatReply({
      checked: ["Sourcing › Review queue"],
      text: "Here's what I'll record. The reason feeds the learning loop.",
      parts: [chatPart("confirmation", proposal.confirmation)],
      openIn: [sourcingQueue],
      followUps: ["Who's waiting for review?"],
    }),
  })),
];

export const clarifyingQuestionProposals: readonly V2ScriptedProposal[] =
  rejectGraceAnswers.map(({ proposal }) => proposal);
