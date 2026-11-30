import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import {
  sampleOutreachTemplates,
  type OutreachTemplate,
  type OutreachVariable,
} from "@/features/v2/sample-data/outreach";
import {
  sampleAccount,
  sampleCompanies,
  sampleRoles,
  type SampleRoleId,
} from "@/features/v2/sample-data/shared";

import { v2ChatReply } from "./helpers";

/** What a placeholder reads as in a chat card, which has no chips. */
const placeholderText: Readonly<Record<OutreachVariable, string>> = {
  first: "{first_name}",
  full: "{full_name}",
  candidateCompany: "{candidate_company}",
  role: "{role}",
  company: "{company}",
  sender: sampleAccount.name,
  ai: "{personalised line}",
};

function templateFor(roleId: SampleRoleId): OutreachTemplate {
  const template = sampleOutreachTemplates.find(({ id }) => id === roleId);

  if (template === undefined) {
    throw new Error(`No sample outreach template for role ${roleId}`);
  }

  return template;
}

/** Fills the role and company the way the outreach screen does; the rest stay as placeholders. */
function chatTemplateText(roleId: SampleRoleId, text: string): string {
  const role = sampleRoles.find(({ id }) => id === roleId);
  const company = sampleCompanies.find(({ id }) => id === role?.companyId);

  return text.replace(/\{([A-Za-z]+)\}/gu, (token, name: string) => {
    if (name === "role") return role?.title ?? token;
    if (name === "company") return company?.name ?? token;

    return placeholderText[name as OutreachVariable] ?? token;
  });
}

function steps(roleId: SampleRoleId) {
  return templateFor(roleId).steps.map((step) => ({
    subject: chatTemplateText(roleId, step.subject),
    body: step.body.map((line) => chatTemplateText(roleId, line)).join("\n\n"),
    delayDays: step.waitDays,
  }));
}

export const outreachSequenceSample: V2ChatPartData<"outreach-sequence"> = {
  roleId: "fe",
  status: "approved",
  version: templateFor("fe").version,
  steps: steps("fe"),
};

const approveNorthwindId = "outreach-sequence.approve-northwind";

export const outreachSequenceAwaitingSample: V2ChatPartData<"outreach-sequence"> =
  {
    roleId: "ae",
    status: "awaitingApproval",
    version: templateFor("ae").version,
    steps: steps("ae"),
    proposalId: approveNorthwindId,
  };

const approveNorthwind: V2ScriptedProposal = {
  id: approveNorthwindId,
  lead: "Here is what I would change. Nothing sends until you confirm.",
  confirmation: {
    proposalId: approveNorthwindId,
    title: "Approve the Senior Account Executive · Northwind sequence",
    changes: [
      "Version 1 is frozen; later edits make a new version",
      "Sending starts for approved candidates",
    ],
  },
  outcomes: [
    {
      status: "done",
      summary: "Approved. Version 1 is frozen and sending has started.",
      openIn: { screen: "outreach", company: "northwind", role: "ae" },
    },
  ],
};

const heldCount = templateFor("fe").held.length;

/** The word "template" is left to `confirmation.approve-template`. */
const sequenceWords = String.raw`\b(?:outreach|email) (?:sequence|steps)\b`;

export const outreachSequenceTurns: readonly V2ScriptedTurn[] = [
  {
    id: "outreach-sequence.fe",
    examples: [
      "Show the String outreach sequence",
      "Is the String outreach sequence approved?",
    ],
    patterns: [
      new RegExp(
        `^(?!.*\\b(?:northwind|lumen|harbor)\\b).*${sequenceWords}`,
        "iu",
      ),
    ],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Outreach"],
      text: `The Founding Engineer · String sequence (Version 2) is approved and sending on its own. ${heldCount} message is held for you.`,
      parts: [chatPart("outreach-sequence", outreachSequenceSample)],
      openIn: [{ screen: "outreach", company: "string", role: "fe" }],
    }),
  },
  {
    id: "outreach-sequence.ae",
    examples: [
      "Show the outreach sequence for this role",
      "Show the Northwind outreach sequence",
      "What is in the Northwind outreach sequence?",
    ],
    patterns: [
      new RegExp(
        `^(?!.*\\b(?:string|lumen|harbor)\\b).*${sequenceWords}`,
        "iu",
      ),
    ],
    focus: { company: "northwind", role: "ae" },
    reply: v2ChatReply({
      checked: ["Outreach"],
      text: "The Senior Account Executive · Northwind sequence (Version 1) is waiting for your approval. Nothing sends until you approve it.",
      parts: [
        chatPart("outreach-sequence", outreachSequenceAwaitingSample),
        chatPart("confirmation", approveNorthwind.confirmation),
      ],
      openIn: [{ screen: "outreach", company: "northwind", role: "ae" }],
    }),
  },
];

export const outreachSequenceProposals: readonly V2ScriptedProposal[] = [
  approveNorthwind,
];
