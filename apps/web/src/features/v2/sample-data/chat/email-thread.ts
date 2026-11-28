import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

type EmailThread = V2ChatPartData<"email-thread">;

const asOf = Date.UTC(2026, 10, 27, 12);

const heldThread: EmailThread = {
  candidateName: "Priya Raman",
  roleId: "fe",
  label: "interested",
  asOf,
  messages: [
    {
      sender: "us",
      step: 1,
      source: "approvedTemplate",
      sentAt: Date.UTC(2026, 10, 24, 10, 0),
      body: "Hi Priya,\n\nYour work on Corvid Labs' TypeScript SDK is close to what String's team ships every week.\n\nString builds AI agents for operations teams. As an early engineer you'd own a whole product area from day one, starting with the agent builder.\n\nOpen to a 20-minute chat?\n\nYour Name",
    },
    {
      sender: "candidate",
      sentAt: Date.UTC(2026, 10, 27, 9, 14),
      body: "Thanks for reaching out, this sounds interesting. Before a call: is the role open to a 4-day week, and does String sponsor visas for family members?",
    },
  ],
  outcome: {
    status: "held",
    reason:
      "Priya asked two things the Role Brain and Company Brain don't answer, so the AI won't guess.",
    missingTopics: ["4-day week", "Visa sponsorship for family"],
  },
};

const heldReplyOnlyThread: EmailThread = {
  ...heldThread,
  messages: heldThread.messages.filter(({ sender }) => sender !== "us"),
};

const answeredThread: EmailThread = {
  candidateName: "Nina Park",
  roleId: "ae",
  label: "question",
  asOf,
  messages: [
    {
      sender: "candidate",
      sentAt: Date.UTC(2026, 10, 26, 16, 40),
      body: "Is the role remote, or would I need to be in the office?",
    },
    {
      sender: "ai",
      sentAt: Date.UTC(2026, 10, 26, 16, 41),
      body: "Hi Nina,\n\nIt's hybrid: three days a week in Northwind's New York office. Happy to share more on a quick call.\n\nYour Name",
    },
  ],
  outcome: {
    status: "answered",
    usedItems: [
      { brain: "company", item: "Location" },
      { brain: "role", item: "Working pattern" },
    ],
  },
};

const suppressedThread: EmailThread = {
  candidateName: "Marcus Hill",
  roleId: "ae",
  label: "other",
  asOf,
  messages: [
    {
      sender: "us",
      step: 2,
      source: "ai",
      sentAt: Date.UTC(2026, 10, 24, 10, 0),
      body: "Hi Marcus,\n\nNorthwind is hiring a Senior Account Executive to own mid-market deals, with uncapped commission.\n\nWould you be open to a quick call?\n\nYour Name",
    },
    {
      sender: "candidate",
      sentAt: Date.UTC(2026, 10, 24, 16, 58),
      body: "Please remove me from your list.",
    },
    {
      sender: "ai",
      sentAt: Date.UTC(2026, 10, 24, 17, 5),
      body: "Hi Marcus,\n\nDone. You won't hear from us again.\n\nYour Name",
    },
  ],
  outcome: { status: "suppressed" },
};

export const emailThreadSamples = {
  held: heldThread,
  heldReplyOnly: heldReplyOnlyThread,
  answered: answeredThread,
  suppressed: suppressedThread,
} as const satisfies Record<string, EmailThread>;

export const emailThreadSample: V2ChatPartData<"email-thread"> =
  emailThreadSamples.held;

export const emailThreadTurns: readonly V2ScriptedTurn[] = [
  {
    id: "email-thread.priya",
    examples: ["Show the thread with Priya Raman", "Show Priya's thread"],
    patterns: [
      /thread with priya/iu,
      /priya('s)? (reply|thread)/iu,
      /\bpriya\b.*\bthread\b/iu,
    ],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Triage"],
      parts: [chatPart("email-thread", emailThreadSamples.held)],
      openIn: [
        { screen: "triage", company: "string", role: "fe", view: "held" },
      ],
      followUps: ["Reply to the held message"],
    }),
  },
  {
    id: "email-thread.nina-answered",
    examples: ["Show Nina's thread"],
    patterns: [/\bnina\b.*\b(thread|emails?)\b/iu],
    focus: { company: "northwind", role: "ae" },
    reply: v2ChatReply({
      checked: ["Triage"],
      parts: [chatPart("email-thread", emailThreadSamples.answered)],
      openIn: [
        {
          screen: "triage",
          company: "northwind",
          role: "ae",
          view: "answered",
        },
      ],
    }),
  },
  {
    id: "email-thread.marcus-suppressed",
    examples: ["Show Marcus's thread"],
    patterns: [/\bmarcus\b.*\b(thread|emails?)\b/iu],
    focus: { company: "northwind", role: "ae" },
    reply: v2ChatReply({
      checked: ["Triage"],
      parts: [chatPart("email-thread", emailThreadSamples.suppressed)],
      openIn: [
        {
          screen: "triage",
          company: "northwind",
          role: "ae",
          view: "answered",
        },
      ],
    }),
  },
];

export const emailThreadProposals: readonly V2ScriptedProposal[] = [];
