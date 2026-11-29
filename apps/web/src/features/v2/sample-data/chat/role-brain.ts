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

const kickoffCall = "Kickoff call";

export const roleBrainSample: V2ChatPartData<"role-brain"> = {
  roleId: "fe",
  version: 3,
  updatedAt: Date.UTC(2026, 10, 18),
  updatedVia: "kickoffCall",
  sections: [
    {
      title: "Must-haves",
      items: [
        {
          text: "Shipped production TypeScript in a product team",
          citation: kickoffCall,
          quote:
            "They have to have shipped real TypeScript, not just side projects.",
        },
        {
          text: "3+ years building user-facing product",
          citation: kickoffCall,
          quote: "We want three or more years building things users touch.",
        },
        {
          text: "Worked at a seed or Series A startup",
          citation: kickoffCall,
          quote: "Someone who's been at a seed or Series A company.",
        },
      ],
    },
    {
      title: "Nice-to-haves",
      items: [
        {
          text: "Payments or fintech background",
          citation: kickoffCall,
          quote: "Bonus if they've done payments.",
        },
      ],
    },
    {
      title: "Dealbreakers",
      items: [
        {
          text: "Agency or consulting only",
          citation: kickoffCall,
          quote: "We've had bad luck with agency people.",
        },
      ],
    },
    {
      title: "Compensation",
      items: [
        {
          text: "£90k–£110k base plus EMI options",
          citation: "Client deck, slide 4",
        },
      ],
    },
    {
      title: "Location",
      items: [
        {
          text: "London or remote UK, two office days a week",
          citation: kickoffCall,
          quote: "We're in the London office Tuesdays and Thursdays.",
        },
      ],
    },
  ],
};

/** A short brain: every section fits, so the card has no toggle. */
export const roleBrainMustHavesSample: V2ChatPartData<"role-brain"> = {
  ...roleBrainSample,
  sections: roleBrainSample.sections.slice(0, 1),
};

const roleOverview: V2ChatTarget = {
  screen: "clients",
  company: "string",
  role: "fe",
};

const learnings: V2ChatTarget = {
  screen: "sourcing",
  company: "string",
  role: "fe",
  view: "learnings",
};

const roleBrainQuestion = "What's in the Role Brain?";
const suggestedChange = "Show the suggested brief change";

const typedLanguage: V2ScriptedProposal = {
  id: "role-brain.typed-language",
  lead: "Here's the suggested change to the Role Brain.",
  confirmation: {
    proposalId: "role-brain.typed-language",
    title: "Change a must-have in the Role Brain",
    changes: [
      "“Shipped production TypeScript in a product team” becomes “Shipped production TypeScript or a similar typed language in a product team”",
      "The Role Brain moves to version 4",
    ],
    quote: "6 approvals without the must-have, across cycles 2 and 3",
  },
  outcomes: [
    {
      status: "done",
      summary: "Must-have changed. The Role Brain is now version 4.",
      openIn: learnings,
    },
  ],
};

export const roleBrainTurns: readonly V2ScriptedTurn[] = [
  {
    id: "role-brain.fe",
    examples: [roleBrainQuestion, "Show the Role Brain for this role"],
    patterns: [/\b(?:what(?:'|’)?s in|show(?: me)?|open) the role brain\b/iu],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Role Brain"],
      parts: [chatPart("role-brain", roleBrainSample)],
      openIn: [roleOverview],
      followUps: [suggestedChange],
    }),
  },
  {
    id: "role-brain.must-haves",
    examples: ["What are the must-haves?"],
    patterns: [
      /\bwhat are (?:the|this role(?:'|’)?s) must[- ]haves\b/iu,
      /\blist the must[- ]haves\b/iu,
    ],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Role Brain"],
      parts: [chatPart("role-brain", roleBrainMustHavesSample)],
      openIn: [roleOverview],
      followUps: [roleBrainQuestion, suggestedChange],
    }),
  },
  {
    id: "role-brain.suggested-change",
    examples: [suggestedChange],
    patterns: [/\bsuggested brief change\b/iu, /\bbrief suggestion\b/iu],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Role Brain", "Learnings"],
      text: "Approved candidates often lack the TypeScript must-have. Change it to “TypeScript or a similar typed language”?",
      parts: [chatPart("confirmation", typedLanguage.confirmation)],
      openIn: [learnings],
      followUps: [roleBrainQuestion],
    }),
  },
];

export const roleBrainProposals: readonly V2ScriptedProposal[] = [
  typedLanguage,
];
