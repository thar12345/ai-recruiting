import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import { v2ChatRoleLabel } from "@/features/v2/chat/parts/shared-labels";
import type { V2ChatTarget } from "@/features/v2/chat/parts/shared-schemas";
import { contactKinds, sampleCandidates } from "../candidates";
import { sampleSourcingByRole } from "../sourcing";
import { v2ChatReply } from "./helpers";

type CandidateProfile = V2ChatPartData<"candidate-profile">;

const queue = sampleSourcingByRole.fe.queue;

/** Why the profile cannot back a reading: the sourcing check has no evidence. */
const missingEvidence: Readonly<Record<string, string>> = {
  "Rahul Mehta":
    "Joined Tessellate in 2023; its stage then isn't on the profile",
  "Grace Liu":
    "Four years on backend and internal tools; no customer-facing product on the profile",
};

/** A candidate waiting for review: LinkedIn is checked, the rest is pending. */
const awaitingContacts: CandidateProfile["contacts"] = contactKinds.map(
  (channel) => ({
    channel,
    status: channel === "linkedin" ? "verified" : "pending",
  }),
);

function queued(name: string) {
  const result = queue.find((item) => item.name === name);

  if (result === undefined) throw new Error(`No sourcing result for ${name}`);

  return result;
}

function profileFromQueue(
  name: string,
  rest: Pick<CandidateProfile, "contacts" | "decision">,
): CandidateProfile {
  const result = queued(name);

  return {
    name: result.name,
    headline: `${result.title} at ${result.company}`,
    verdict: result.verdict,
    mustHaves: result.checks.map(({ evidence, mustHave, reading }) => {
      if (evidence !== null) {
        return { label: mustHave, status: reading, quote: evidence };
      }
      const note = missingEvidence[name];

      if (note === undefined) throw new Error(`No note for ${name}`);

      return { label: mustHave, status: reading, note };
    }),
    location: result.location,
    personaCompany: result.personaCompany,
    linkedinUrl: result.linkedinUrl,
    ...rest,
  };
}

function awaiting(name: string, slug: string): CandidateProfile {
  return profileFromQueue(name, {
    contacts: awaitingContacts,
    decision: {
      state: "awaiting",
      approveProposalId: `candidate-profile.approve-${slug}`,
      rejectProposalId: `candidate-profile.reject-${slug}`,
    },
  });
}

const aiko = sampleCandidates.find(({ name }) => name === "Aiko Tanaka");

if (aiko === undefined) throw new Error("No candidate record for Aiko Tanaka");

export const candidateProfileSamples = {
  awaiting: awaiting("Tom Okafor", "tom"),
  approved: profileFromQueue("Aiko Tanaka", {
    contacts: contactKinds.map((channel) => ({
      channel,
      status: aiko.contacts[channel].status,
    })),
    decision: {
      state: "decided",
      stage: aiko.stage,
      detail: "submitted to String on 24 Nov",
    },
  }),
  partlyMet: awaiting("Rahul Mehta", "rahul"),
  secondLook: awaiting("Grace Liu", "grace"),
} as const satisfies Record<string, CandidateProfile>;

export const candidateProfileSample: V2ChatPartData<"candidate-profile"> =
  candidateProfileSamples.awaiting;

const lead = "Here is what I would change. Nothing happens until you confirm.";
const founding = v2ChatRoleLabel("fe");
const withCandidates: V2ChatTarget = {
  screen: "candidates",
  company: "string",
  role: "fe",
};
const sourcingQueue: V2ChatTarget = {
  screen: "sourcing",
  company: "string",
  role: "fe",
  view: "queue",
};

function proposalsFor(name: string, slug: string): V2ScriptedProposal[] {
  const approveId = `candidate-profile.approve-${slug}`;
  const rejectId = `candidate-profile.reject-${slug}`;

  return [
    {
      id: approveId,
      lead,
      confirmation: {
        proposalId: approveId,
        title: `Approve ${name}`,
        changes: [
          `${name} moves to Approved for ${founding}`,
          "Contact enrichment runs before the first outreach step",
        ],
      },
      outcomes: [
        {
          status: "done",
          summary: `${name} is approved.`,
          openIn: withCandidates,
        },
      ],
    },
    {
      id: rejectId,
      lead,
      confirmation: {
        proposalId: rejectId,
        title: `Reject ${name}`,
        changes: [`${name} leaves the review queue`],
      },
      outcomes: [
        {
          status: "done",
          summary: `${name} is rejected.`,
          openIn: sourcingQueue,
        },
      ],
    },
  ];
}

export const candidateProfileProposals: readonly V2ScriptedProposal[] = [
  ...proposalsFor("Tom Okafor", "tom"),
  ...proposalsFor("Rahul Mehta", "rahul"),
  ...proposalsFor("Grace Liu", "grace"),
];

/**
 * The name before or after "profile", never in a phrase another kind owns:
 * approving, rejecting and comparing belong to the confirmation and comparison
 * turns.
 */
function profilePatterns(name: string): readonly RegExp[] {
  const unowned = "^(?!.*\\b(?:approve|reject|compare)\\b)";

  return [
    new RegExp(`${unowned}.*\\b${name}\\b.*\\bprofile\\b`, "iu"),
    new RegExp(`${unowned}.*\\bprofile\\b.*\\b${name}\\b`, "iu"),
  ];
}

const reviewChecked = ["Sourcing › Review queue", "Role Brain"];
const focus = { company: "string", role: "fe" } as const;

export const candidateProfileTurns: readonly V2ScriptedTurn[] = [
  {
    id: "candidate-profile.tom",
    examples: ["Tell me about Tom Okafor", "Show Tom's profile"],
    patterns: [
      /tell me about tom/iu,
      /who is tom okafor/iu,
      ...profilePatterns("tom"),
    ],
    focus,
    reply: v2ChatReply({
      checked: reviewChecked,
      parts: [chatPart("candidate-profile", candidateProfileSamples.awaiting)],
      followUps: ["Compare Tom and Aiko"],
    }),
  },
  {
    id: "candidate-profile.rahul",
    examples: ["Show Rahul's profile"],
    patterns: profilePatterns("rahul"),
    focus,
    reply: v2ChatReply({
      checked: reviewChecked,
      text: "Rahul meets two must-haves. The third stays unclear until we know Tessellate's stage when he joined.",
      parts: [chatPart("candidate-profile", candidateProfileSamples.partlyMet)],
      followUps: ["Who's waiting for review?"],
    }),
  },
  {
    id: "candidate-profile.aiko",
    examples: ["Show Aiko's profile"],
    patterns: profilePatterns("aiko"),
    focus,
    reply: v2ChatReply({
      checked: ["Candidates", "Role Brain"],
      text: "Aiko is already approved and with String.",
      parts: [chatPart("candidate-profile", candidateProfileSamples.approved)],
      followUps: ["Who's waiting for review?"],
    }),
  },
  {
    id: "candidate-profile.grace",
    examples: ["Why is Grace a second look?", "Show Grace's profile"],
    patterns: [
      ...profilePatterns("grace"),
      /^(?!.*\b(?:approve|reject|compare)\b).*\bgrace\b.*\bsecond look\b/iu,
    ],
    focus,
    reply: v2ChatReply({
      checked: reviewChecked,
      text: "The judge said no. Grace is in the 10% sample of turned-away profiles, there to catch good people it missed. She meets two of three must-haves.",
      parts: [
        chatPart("candidate-profile", candidateProfileSamples.secondLook),
      ],
      followUps: ["Reject Grace, wrong background"],
    }),
  },
];
