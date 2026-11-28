import { v2ChatRoleLabel } from "@/features/v2/chat/parts/shared-labels";
import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import {
  reviewBatchProposalId,
  type ReviewBatchDecision,
} from "@/features/v2/chat/parts/review-batch/proposal-id";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import type { V2ChatTarget } from "@/features/v2/chat/parts/shared-schemas";
import { sampleSourcingByRole } from "@/features/v2/sample-data/sourcing";

import { v2ChatReply } from "./helpers";

type ReviewBatchData = V2ChatPartData<"review-batch">;
type Candidate = ReviewBatchData["candidates"][number];

const verdictRank = { strong: 0, maybe: 1, secondLook: 2 } as const;
const verdictWord = {
  strong: "strong",
  maybe: "maybe",
  secondLook: "second look",
} as const;

/** The queue as the Sourcing screen holds it, strongest first. */
const foundingQueue = [...sampleSourcingByRole.fe.queue]
  .map((result) => ({
    sourceId: result.id,
    candidate: {
      id: result.name.split(" ")[0]?.toLowerCase() ?? result.id,
      name: result.name,
      headline: `${result.title} at ${result.company}`,
      mustHavesMet: result.checks.filter(({ reading }) => reading === "met")
        .length,
      mustHavesTotal: result.checks.length,
      verdict: result.verdict,
    } satisfies Candidate,
  }))
  .sort(
    (a, b) =>
      verdictRank[a.candidate.verdict] - verdictRank[b.candidate.verdict] ||
      b.candidate.mustHavesMet - a.candidate.mustHavesMet ||
      a.sourceId.localeCompare(b.sourceId),
  )
  .map(({ candidate }) => candidate);

export const reviewBatchSample: ReviewBatchData = {
  roleId: "fe",
  candidates: foundingQueue,
};

/** Product Engineer's real queue is empty. */
export const reviewBatchEmptySample: ReviewBatchData = {
  roleId: "pe",
  candidates: [],
};

const sourcingQueue: V2ChatTarget = {
  screen: "sourcing",
  company: "string",
  role: "fe",
  view: "queue",
};

export const reviewBatchTurns: readonly V2ScriptedTurn[] = [
  {
    id: "review-batch.product-engineer-empty",
    examples: ["Who's waiting for review on Product Engineer?"],
    patterns: [
      /waiting for (?:my |your )?review\b.*\bproduct engineer\b/iu,
      /\bproduct engineer\b.*\b(?:waiting for (?:my |your )?review|review queue)\b/iu,
    ],
    focus: { company: "string", role: "pe" },
    reply: v2ChatReply({
      checked: ["Sourcing › Review queue"],
      text: `Nobody is waiting for review on ${v2ChatRoleLabel("pe")}.`,
      parts: [chatPart("review-batch", reviewBatchEmptySample)],
      openIn: [{ ...sourcingQueue, role: "pe" }],
      followUps: ["Who's waiting for review?"],
    }),
  },
  {
    id: "review-batch.waiting",
    examples: ["Who's waiting for review?"],
    patterns: [
      /^(?!.*\bproduct engineer\b).*waiting for (?:my |your )?review/iu,
      /^(?!.*\bproduct engineer\b).*review queue/iu,
    ],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Sourcing › Review queue"],
      text: `${reviewBatchSample.candidates.length} candidates are waiting for review on ${v2ChatRoleLabel("fe")}, strongest first:`,
      parts: [chatPart("review-batch", reviewBatchSample)],
      openIn: [sourcingQueue],
      followUps: ["Approve the strong candidates"],
    }),
  },
];

function joinNames(names: readonly string[]): string {
  const last = names.at(-1);

  if (names.length < 2 || last === undefined) return names.join("");

  return `${names.slice(0, -1).join(", ")} and ${last}`;
}

function approveLead(selected: readonly Candidate[]): string {
  const allMet = selected.every(
    ({ mustHavesMet, mustHavesTotal }) => mustHavesMet === mustHavesTotal,
  );

  if (!allMet) {
    return selected.length === 1
      ? "This candidate misses a must-have, so check the list before you confirm."
      : "Not everyone selected meets every must-have, so check the list before you confirm.";
  }
  if (selected.length === 1) {
    return "This candidate meets every must-have, with quoted evidence from their profile.";
  }

  return `${selected.length === 2 ? "Both" : `All ${selected.length}`} meet every must-have, with quoted evidence from their profiles.`;
}

function proposalFor(
  decision: ReviewBatchDecision,
  selected: readonly Candidate[],
): V2ScriptedProposal {
  const id = reviewBatchProposalId(
    reviewBatchSample.roleId,
    decision,
    selected.map(({ id: candidateId }) => candidateId),
  );
  const names = joinNames(selected.map(({ name }) => name));
  const verb = decision === "approve" ? "Approve" : "Reject";
  const count = `${selected.length} ${selected.length === 1 ? "candidate" : "candidates"}`;
  const changes = selected.map(
    ({ headline, mustHavesMet, mustHavesTotal, name, verdict }) =>
      `${name}, ${headline} · ${verdictWord[verdict]}, ${mustHavesMet} of ${mustHavesTotal} must-haves met`,
  );

  return {
    id,
    lead:
      decision === "approve"
        ? approveLead(selected)
        : "Rejected candidates leave the review queue, and sourcing learns from the decision.",
    confirmation: {
      proposalId: id,
      title: `${verb} ${count} for ${v2ChatRoleLabel(reviewBatchSample.roleId)}`,
      changes,
    },
    outcomes: [
      decision === "approve"
        ? {
            status: "done",
            summary: `Approved ${names}. They are queued for outreach.`,
            openIn: { screen: "candidates", company: "string", role: "fe" },
          }
        : {
            status: "done",
            summary: `Rejected ${names}. They leave the review queue.`,
            openIn: sourcingQueue,
          },
    ],
  };
}

/** One approve and one reject proposal for every non-empty selection. */
export const reviewBatchProposals: readonly V2ScriptedProposal[] = Array.from(
  { length: 2 ** reviewBatchSample.candidates.length - 1 },
  (_, index) => index + 1,
).flatMap((mask) => {
  const selected = reviewBatchSample.candidates.filter(
    (_candidate, position) => (mask >> position) % 2 === 1,
  );

  return [proposalFor("approve", selected), proposalFor("reject", selected)];
});
