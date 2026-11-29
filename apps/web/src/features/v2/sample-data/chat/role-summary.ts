import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type { RoleSummaryDraftData } from "@/features/v2/chat/parts/role-summary/schema";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { sampleActiveRoles, sampleDraftRoles } from "../roles";
import { sampleCompanies, type SampleRoleId } from "../shared";
import { sampleSourcingByRole, type SamplePause } from "../sourcing";
import { v2ChatReply } from "./helpers";

type RoleSummaryPayload = V2ChatPartData<"role-summary">;
type LiveRoleSummary = Extract<
  RoleSummaryPayload,
  { status: "active" | "paused" }
>;

/** Home's `previousRoundReviewedShare`: the next cycle starts at 80% reviewed. */
const nextCycleReviewedPercent = 80;

function nextStepFor(
  pause: SamplePause | null,
  templateAwaitingApproval: boolean,
  cycle: number,
): LiveRoleSummary["next"] {
  if (templateAwaitingApproval) return { kind: "approveTemplate" };
  if (pause === null) {
    return { kind: "cycleReviewed", cycle, percent: nextCycleReviewedPercent };
  }
  if (pause.reason === "targets_exhausted") return { kind: "addCompanies" };

  return { kind: "checkBrief" };
}

/** The sourcing sample stores no cycle count for a low-approval pause, so it is the completed cycles. */
function pauseFor(
  pause: SamplePause,
  completedCycles: number,
): Extract<LiveRoleSummary["sourcing"], { state: "paused" }>["pause"] {
  switch (pause.reason) {
    case "low_approval":
      return { reason: "low_approval", cycles: completedCycles };
    case "queue_full":
    case "monthly_cap_reached":
      return pause;
    case "targets_exhausted":
    case "role_inactive":
    case "role_brain_not_approved":
      return { reason: pause.reason };
  }
}

/**
 * The summary of an active or paused sample role, read from the Roles and
 * Sourcing sample data so its numbers match those screens.
 */
export function roleSummaryOf(roleId: SampleRoleId): LiveRoleSummary {
  const role = sampleActiveRoles.find((row) => row.roleId === roleId);
  const sourcing = sampleSourcingByRole[roleId];
  const company = sampleCompanies.find(({ id }) => id === role?.companyId);

  if (role === undefined || company === undefined) {
    throw new Error(`No sample role for ${roleId}`);
  }

  const cycleNumber = Math.max(...sourcing.cycles.map(({ number }) => number));
  const latest = sourcing.cycles.find(({ number }) => number === cycleNumber);
  const completedCycles = sourcing.cycles.filter(
    ({ status }) => status === "completed",
  ).length;
  const sending = role.outreach.kind === "sending" ? role.outreach : null;
  const pause = sourcing.pause;

  return {
    status: role.stage.kind === "paused" ? "paused" : "active",
    title: role.title,
    companyName: company.name,
    roleId,
    companyId: company.id,
    cycle: { number: cycleNumber, state: latest?.status ?? "completed" },
    counts: {
      awaitingReview: sourcing.queue.length,
      contacted: sending?.contacted ?? 0,
      replied: sending?.replied ?? 0,
      withClient: role.withClient.pending,
    },
    approvedThisWeek: sourcing.approvedThisWeek,
    weeklyTarget: sourcing.weeklyApprovalTarget,
    sourcing:
      pause === null
        ? { state: "running" }
        : { state: "paused", pause: pauseFor(pause, completedCycles) },
    next: nextStepFor(
      pause,
      role.outreach.kind === "templateAwaitingApproval",
      cycleNumber,
    ),
  };
}

/** The summary of a sample Draft role, which has no cycle, counts or approvals. */
export function roleSummaryOfDraft(id: string): RoleSummaryDraftData {
  const draft = sampleDraftRoles.find((row) => row.id === id);
  const [firstMissing, ...otherMissing] = draft?.missing ?? [];

  if (draft === undefined || firstMissing === undefined) {
    throw new Error(`No sample draft role for ${id}`);
  }

  return {
    status: "draft",
    title: draft.title,
    companyName: draft.companyName,
    companyId: draft.companyId,
    setup: draft.setup,
    missing: [firstMissing, ...otherMissing],
  };
}

export const roleSummarySample: V2ChatPartData<"role-summary"> =
  roleSummaryOf("fe");

const checked = ["Clients", "Sourcing", "Metrics"];
const attentionPrompt = "What needs my attention today?";
const pipelinePrompt = "Show the pipeline";

/** Phrases that say "this role" or "the role", leaving the role to the focus. */
const currentRolePatterns = [
  /\bsummar(?:y|ise|ize)\b.*\b(?:this|the) role\b(?!\s+brain)/iu,
  /\bstatus of (?:this|the) role\b(?!\s+brain)/iu,
  /\bwhere does (?:this|the) role stand\b/iu,
];

export const roleSummaryTurns: readonly V2ScriptedTurn[] = [
  {
    id: "role-summary.fe",
    examples: ["Give me a summary of this role"],
    patterns: [
      ...currentRolePatterns,
      /\b(?:status|summary) of the founding engineer role\b/iu,
    ],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked,
      parts: [chatPart("role-summary", roleSummaryOf("fe"))],
      followUps: [attentionPrompt, pipelinePrompt],
    }),
  },
  {
    id: "role-summary.pe",
    examples: ["Status of the Product Engineer role"],
    patterns: [
      ...currentRolePatterns,
      /\b(?:status|summary) of the product engineer role\b/iu,
    ],
    focus: { company: "string", role: "pe" },
    reply: v2ChatReply({
      checked,
      parts: [chatPart("role-summary", roleSummaryOf("pe"))],
      followUps: ["Resume sourcing for this role", attentionPrompt],
    }),
  },
  {
    id: "role-summary.hod",
    examples: ["Status of the Head of Design role"],
    patterns: [
      ...currentRolePatterns,
      /\b(?:status|summary) of the head of design role\b/iu,
    ],
    focus: { company: "lumen", role: "hod" },
    reply: v2ChatReply({
      checked,
      parts: [chatPart("role-summary", roleSummaryOf("hod"))],
      followUps: [attentionPrompt, pipelinePrompt],
    }),
  },
  {
    id: "role-summary.ae",
    examples: ["Status of the Senior Account Executive role"],
    patterns: [
      ...currentRolePatterns,
      /\b(?:status|summary) of the (?:senior )?account executive role\b/iu,
    ],
    focus: { company: "northwind", role: "ae" },
    reply: v2ChatReply({
      checked,
      parts: [chatPart("role-summary", roleSummaryOf("ae"))],
      followUps: [
        "Is the Northwind outreach template ready to go?",
        attentionPrompt,
      ],
    }),
  },
  {
    id: "role-summary.growth-marketer",
    examples: ["Status of the Growth Marketer role"],
    patterns: [/\b(?:status|summary) of the growth marketer role\b/iu],
    reply: v2ChatReply({
      checked: ["Clients"],
      parts: [
        chatPart("role-summary", roleSummaryOfDraft("draft-growth-marketer")),
      ],
      followUps: [attentionPrompt],
    }),
  },
];

export const roleSummaryProposals: readonly V2ScriptedProposal[] = [];
