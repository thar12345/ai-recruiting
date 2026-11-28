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

/** Lena Vogt's booked interview, with the time zone the booking was made in. */
export const interviewSample: V2ChatPartData<"interview"> = {
  status: "booked",
  candidateName: "Lena Vogt",
  roleId: "hod",
  startsAt: Date.UTC(2026, 11, 2, 13, 0),
  endsAt: Date.UTC(2026, 11, 2, 13, 45),
  timeZone: "Europe/Berlin",
  interviewer: { name: "Mira Hale", title: "VP Product" },
  bookingUrl: "https://cal.example/provena-sample/lena-vogt",
};

/** Clara Jensen has her booking link and has not picked a time. */
export const interviewWaitingSample: V2ChatPartData<"interview"> = {
  status: "waiting",
  candidateName: "Clara Jensen",
  roleId: "hod",
  linkSentAt: Date.UTC(2026, 10, 25, 9, 0),
  note: "Lumen approved her; she hasn't picked a time",
  bookingUrl: "https://cal.example/provena-sample/clara-jensen",
  reminderProposalId: "interview.remind-clara",
};

const aikoWaitingSample: V2ChatPartData<"interview"> = {
  status: "waiting",
  candidateName: "Aiko Tanaka",
  roleId: "fe",
  linkSentAt: Date.UTC(2026, 10, 24, 9, 0),
  note: "She has been introduced and hasn't picked a time",
  bookingUrl: "https://cal.example/provena-sample/aiko-tanaka",
  reminderProposalId: "interview.remind-aiko",
};

export const interviewTurns: readonly V2ScriptedTurn[] = [
  {
    id: "interview.aiko",
    examples: ["Is Aiko's interview booked?"],
    patterns: [/aiko('s)? interview/iu, /interview.*aiko/iu],
    reply: v2ChatReply({
      checked: ["Candidates"],
      text: "Not yet. Aiko has been introduced and has not picked a time.",
      parts: [chatPart("interview", aikoWaitingSample)],
      openIn: [{ screen: "candidates", company: "string", role: "fe" }],
    }),
  },
  {
    id: "interview.upcoming",
    examples: ["When are the interviews?"],
    patterns: [/\binterviews?\b/iu],
    reply: v2ChatReply({
      checked: ["Candidates", "cal.com"],
      text: "Two Head of Design candidates are at the interview stage:",
      parts: [
        chatPart("interview", interviewSample),
        chatPart("interview", interviewWaitingSample),
      ],
    }),
  },
];

function reminderProposal(
  id: string,
  candidate: string,
  roleTitle: string,
  openIn: V2ChatTarget,
): V2ScriptedProposal {
  const firstName = candidate.split(" ")[0];

  return {
    id,
    lead: `A reminder is an email to ${firstName}, so nothing is sent until you confirm.`,
    confirmation: {
      proposalId: id,
      title: `Send ${candidate} a booking reminder`,
      changes: [
        `Email ${candidate} her ${roleTitle} booking link again`,
        "Checked against the do-not-contact list before sending",
      ],
    },
    outcomes: [
      {
        status: "done",
        summary: `Reminder sent to ${candidate} with her booking link.`,
        openIn,
        toast: `Reminder sent to ${candidate}`,
      },
    ],
  };
}

export const interviewProposals: readonly V2ScriptedProposal[] = [
  reminderProposal("interview.remind-clara", "Clara Jensen", "Head of Design", {
    screen: "outreach",
    company: "lumen",
    role: "hod",
  }),
  reminderProposal(
    "interview.remind-aiko",
    "Aiko Tanaka",
    "Founding Engineer",
    {
      screen: "outreach",
      company: "string",
      role: "fe",
    },
  ),
];
