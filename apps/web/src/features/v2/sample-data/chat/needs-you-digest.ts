import type {
  NeedsYouDigestData,
  NeedsYouDigestItem,
} from "@/features/v2/chat/parts/needs-you-digest/schema";
import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type { V2ChatAssistantMessage } from "@/features/v2/chat/parts/message";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { sampleCandidates } from "../candidates";
import { sampleHomeDashboard } from "../home";
import { sampleOutreachTemplates } from "../outreach";
import { sampleCompanies, sampleRoles, type SampleRoleId } from "../shared";
import { sampleSourcingByRole, type SourcingVerdict } from "../sourcing";
import { sampleHeldReplies } from "../triage";
import { v2ChatReply } from "./helpers";

function companyOf(roleId: SampleRoleId) {
  const role = sampleRoles.find(({ id }) => id === roleId);
  const company = sampleCompanies.find(({ id }) => id === role?.companyId);

  if (role === undefined || company === undefined) {
    throw new Error(`No sample role ${roleId}`);
  }

  return company;
}

function plural(count: number, one: string, other: string): string {
  return count === 1 ? one : other;
}

function reviewItems(roleId: SampleRoleId): NeedsYouDigestItem[] {
  const { queue } = sampleSourcingByRole[roleId];
  const tally = (verdict: SourcingVerdict) =>
    queue.filter((result) => result.verdict === verdict).length;
  const breakdown = (
    [
      [tally("strong"), "strong"],
      [tally("maybe"), "maybe"],
      [tally("secondLook"), "second look"],
    ] as const
  )
    .filter(([count]) => count !== 0)
    .map(([count, label]) => `${count} ${label}`);

  if (queue.length === 0) return [];

  return [
    {
      kind: "review",
      title: `${queue.length} ${plural(queue.length, "candidate", "candidates")} to review`,
      reason: breakdown.join(" · "),
      urgent: false,
      target: {
        screen: "sourcing",
        company: companyOf(roleId).id,
        role: roleId,
        view: "queue",
      },
    },
  ];
}

const heldReplyReasons: Readonly<Record<string, string>> = {
  r1: "Asked about a 4-day week and visa sponsorship for family",
  r2: "Asked about the base and OTE split and the territory",
};

function replyItems(roleId: SampleRoleId): NeedsYouDigestItem[] {
  return sampleHeldReplies
    .filter((reply) => reply.roleId === roleId)
    .map((reply) => ({
      kind: "reply",
      title: `Reply held: ${reply.candidate.name}`,
      reason: heldReplyReasons[reply.id] ?? reply.holdReason,
      urgent: true,
      target: {
        screen: "triage",
        company: companyOf(roleId).id,
        role: roleId,
        view: "held",
      },
    }));
}

function briefItems(roleId: SampleRoleId): NeedsYouDigestItem[] {
  const { suggestion } = sampleSourcingByRole[roleId];

  if (suggestion === null) return [];

  return [
    {
      kind: "brief",
      title: "Brief change suggested",
      reason: suggestion.evidence,
      urgent: false,
      target: {
        screen: "sourcing",
        company: companyOf(roleId).id,
        role: roleId,
        view: "learnings",
      },
    },
  ];
}

function clientItems(roleId: SampleRoleId): NeedsYouDigestItem[] {
  const overdue = sampleHomeDashboard.dueToday.find(
    (item) =>
      item.kind === "chaseDecision" &&
      item.due === "overdue" &&
      item.roleId === roleId,
  );
  const candidate = sampleCandidates.find(
    (person) => person.roleId === roleId && person.stage === "withClient",
  );

  if (overdue?.kind !== "chaseDecision" || candidate === undefined) return [];

  const company = companyOf(roleId);

  return [
    {
      kind: "client",
      title: `Client decision overdue: ${candidate.name}`,
      reason: `Submitted to ${company.name} ${overdue.businessDays} business days ago`,
      urgent: true,
      target: { screen: "candidates", company: company.id, role: roleId },
    },
  ];
}

function templateItems(roleId: SampleRoleId): NeedsYouDigestItem[] {
  const template = sampleOutreachTemplates.find(
    ({ id, status }) => id === roleId && status === "awaiting",
  );
  const company = companyOf(roleId);

  if (template === undefined) return [];

  return [
    {
      kind: "template",
      title: "Outreach template awaiting approval",
      reason: `Version ${template.version} of the ${company.name} sequence is ready for your review`,
      urgent: false,
      target: { screen: "outreach", company: company.id, role: roleId },
    },
  ];
}

/** Founding Engineer · String: review, a held reply, a brief change, a client. */
export const needsYouDigestSample: V2ChatPartData<"needs-you-digest"> = {
  state: "items",
  roleId: "fe",
  items: [
    ...reviewItems("fe"),
    ...replyItems("fe"),
    ...briefItems("fe"),
    ...clientItems("fe"),
  ],
};

/** Product Engineer · String: sourcing is paused and no reply is held. */
export const needsYouDigestClearSample: V2ChatPartData<"needs-you-digest"> = {
  state: "clear",
  roleId: "pe",
  sourcing: sampleSourcingByRole.pe.pause === null ? "running" : "paused",
};

/** The same sentence without the pause; no scripted turn reaches it. */
export const needsYouDigestClearRunningSample: V2ChatPartData<"needs-you-digest"> =
  { state: "clear", roleId: "pe", sourcing: "running" };

/** Senior Account Executive · Northwind: review, a held reply, a template. */
export const needsYouDigestAccountExecutiveSample: V2ChatPartData<"needs-you-digest"> =
  {
    state: "items",
    roleId: "ae",
    items: [...reviewItems("ae"), ...replyItems("ae"), ...templateItems("ae")],
  };

const checked = ["Sourcing", "Triage", "Outreach", "Candidates"];

function digestReply(
  data: NeedsYouDigestData,
  openIn: V2ChatAssistantMessage["openIn"] = [],
) {
  return v2ChatReply({
    checked,
    parts: [chatPart("needs-you-digest", data)],
    openIn,
  });
}

export const needsYouDigestTurns: readonly V2ScriptedTurn[] = [
  {
    id: "needs-you-digest.today",
    examples: [
      "What needs my attention today?",
      "Anything I should look at on Founding Engineer?",
      "What needs me today?",
    ],
    patterns: [
      /\bneeds? (?:my attention|me)\b/iu,
      /\blook at on founding engineer\b/iu,
    ],
    focus: { company: "string", role: "fe" },
    // chat-screen.test.tsx reads this Open in Home link to prove an answer's
    // links keep the focus they landed under.
    reply: digestReply(needsYouDigestSample, [{ screen: "home" }]),
  },
  {
    id: "needs-you-digest.product-engineer-clear",
    examples: ["Anything I should look at on Product Engineer?"],
    patterns: [/\blook at on product engineer\b/iu],
    focus: { company: "string", role: "pe" },
    reply: digestReply(needsYouDigestClearSample),
  },
  {
    id: "needs-you-digest.account-executive",
    examples: ["Anything I should look at on Senior Account Executive?"],
    patterns: [/\blook at on senior account executive\b/iu],
    focus: { company: "northwind", role: "ae" },
    reply: digestReply(needsYouDigestAccountExecutiveSample),
  },
];

export const needsYouDigestProposals: readonly V2ScriptedProposal[] = [];
