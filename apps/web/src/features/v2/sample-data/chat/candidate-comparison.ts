import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import type { V2ChatTarget } from "@/features/v2/chat/parts/shared-schemas";
import { sampleSourcingByRole } from "@/features/v2/sample-data/sourcing";

import { v2ChatReply } from "./helpers";

type Compared = Extract<
  V2ChatPartData<"candidate-comparison">,
  { state: "compared" }
>;

/** What the judge says where the profile has no line to quote. */
const judgeNotes: Readonly<Record<string, string>> = {
  "c3:Worked at a seed or Series A startup":
    "Profile does not show the company stage when he joined",
  "c4:3+ years building user-facing product":
    "Her roles are backend services and internal tools",
};

const queue = sampleSourcingByRole.fe.queue;

/**
 * The comparison table for candidates in the Founding Engineer review queue:
 * names, companies, verdicts, must-haves and quotes come from the Sourcing
 * sample, and a missing quote becomes the judge's own note.
 */
function compareCandidates(ids: readonly string[]): Compared {
  const people = ids.map((id) => {
    const person = queue.find((result) => result.id === id);

    if (person === undefined) throw new Error(`No queue candidate ${id}`);

    return person;
  });
  const [first] = people;

  if (first === undefined) throw new Error("No candidates to compare");

  return {
    state: "compared",
    roleId: "fe",
    candidates: people.map(({ company, id, name, verdict }) => ({
      id,
      name,
      verdict,
      company,
    })),
    rows: first.checks.map(({ mustHave }) => ({
      mustHave,
      cells: people.map((person) => {
        const check = person.checks.find((item) => item.mustHave === mustHave);

        if (check === undefined) {
          throw new Error(`${person.name} has no check for ${mustHave}`);
        }

        if (check.evidence !== null) {
          return { status: check.reading, quote: check.evidence };
        }

        const note = judgeNotes[`${person.id}:${mustHave}`];

        if (note === undefined) {
          throw new Error(`No judge note for ${person.name}: ${mustHave}`);
        }

        return {
          status: check.reading,
          quote: note,
          evidence: "note" as const,
        };
      }),
    })),
  };
}

export const candidateComparisonSample: V2ChatPartData<"candidate-comparison"> =
  compareCandidates(["c1", "c3"]);

const tomAndAiko = compareCandidates(["c1", "c2"]);
const aikoRahulGrace = compareCandidates(["c2", "c3", "c4"]);

const differentRoles: V2ChatPartData<"candidate-comparison"> = {
  state: "differentRoles",
  candidates: [
    { id: "c1", name: "Tom Okafor", roleId: "fe" },
    { id: "a2", name: "Chris Adeyemi", roleId: "ae" },
  ],
};

const sourcingQueue: V2ChatTarget = { screen: "sourcing", view: "queue" };

const approveTom: V2ScriptedProposal = {
  id: "candidate-comparison.approve-tom",
  lead: "Here's what approving Tom will change:",
  confirmation: {
    proposalId: "candidate-comparison.approve-tom",
    title: "Approve Tom Okafor",
    changes: [
      "Tom Okafor moves to Approved for Founding Engineer at String",
      "He leaves the review queue",
    ],
  },
  outcomes: [
    {
      status: "done",
      summary: "Tom Okafor is approved for Founding Engineer at String.",
      openIn: sourcingQueue,
    },
  ],
};

export const candidateComparisonProposals: readonly V2ScriptedProposal[] = [
  approveTom,
];

export const candidateComparisonTurns: readonly V2ScriptedTurn[] = [
  {
    id: "candidate-comparison.different-roles",
    examples: ["Compare Tom and Chris"],
    patterns: [/\bcompare\b.*\bchris\b/iu],
    reply: v2ChatReply({
      checked: ["Clients"],
      text: "Tom and Chris are on different roles, so there's no shared set of must-haves to compare them against.",
      parts: [chatPart("candidate-comparison", differentRoles)],
      followUps: ["Compare Tom and Rahul"],
    }),
  },
  {
    id: "candidate-comparison.three-way",
    examples: ["Compare Aiko, Rahul and Grace"],
    patterns: [/^(?=.*\bcompare\b)(?=.*\bgrace\b)(?!.*\bchris\b)/iu],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Sourcing › Review queue", "Role Brain"],
      text: "Here's how Aiko, Rahul and Grace line up against the must-haves:",
      parts: [chatPart("candidate-comparison", aikoRahulGrace)],
      openIn: [sourcingQueue],
      followUps: [
        "Approve the strong candidates",
        "Reject Grace, wrong background",
      ],
    }),
  },
  {
    id: "candidate-comparison.tom-aiko",
    examples: ["Compare Tom and Aiko"],
    patterns: [
      /^(?=.*\bcompare\b)(?=.*\btom\b)(?=.*\baiko\b)(?!.*\b(?:chris|grace|rahul)\b)/iu,
      /\btom\b.*\b(?:vs|versus)\b.*\baiko\b/iu,
    ],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Sourcing › Review queue", "Role Brain"],
      text: "Both meet every must-have. Here's how Tom and Aiko line up:",
      parts: [chatPart("candidate-comparison", tomAndAiko)],
      openIn: [sourcingQueue],
      followUps: ["Approve Tom and Aiko"],
    }),
  },
  {
    id: "candidate-comparison.tom-rahul",
    examples: ["Compare Tom and Rahul", "Compare Tom Okafor and Rahul Mehta"],
    patterns: [
      /^(?=.*\bcompare\b)(?=.*\b(?:tom|rahul)\b)(?!.*\b(?:aiko|grace|chris)\b)/iu,
    ],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Sourcing › Review queue", "Role Brain"],
      text: "Here's how Tom and Rahul line up against the must-haves:",
      parts: [chatPart("candidate-comparison", candidateComparisonSample)],
      openIn: [sourcingQueue],
      followUps: ["Approve Tom", "Show Rahul's profile"],
    }),
  },
  {
    id: approveTom.id,
    examples: ["Approve Tom"],
    patterns: [],
    reply: v2ChatReply({
      checked: ["Sourcing › Review queue"],
      text: approveTom.lead,
      parts: [chatPart("confirmation", approveTom.confirmation)],
      openIn: [sourcingQueue],
    }),
  },
];
