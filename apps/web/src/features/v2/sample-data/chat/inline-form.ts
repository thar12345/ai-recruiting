import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

const createRoleProposalId = "inline-form.create-role";
const addCompanyProposalId = "inline-form.add-company";

function draftRoleForm(company: string): V2ChatPartData<"inline-form"> {
  return {
    intent: "draftRole",
    title: "New role",
    fields: [
      {
        key: "roleTitle",
        label: "Role title",
        required: true,
        placeholder: "Founding Designer",
      },
      { key: "company", label: "Company", required: true, value: company },
      {
        key: "hiringManager",
        label: "Hiring manager",
        required: false,
        placeholder: "Optional",
      },
      {
        key: "location",
        label: "Location",
        required: false,
        placeholder: "Optional",
      },
    ],
    submitLabel: "Create role",
    proposalId: createRoleProposalId,
  };
}

export const inlineFormSample: V2ChatPartData<"inline-form"> =
  draftRoleForm("String");

export const inlineFormHarborSample: V2ChatPartData<"inline-form"> =
  draftRoleForm("Harbor");

export const inlineFormCompanySample: V2ChatPartData<"inline-form"> = {
  intent: "company",
  title: "New company",
  fields: [
    {
      key: "name",
      label: "Company name",
      required: true,
      placeholder: "Juniper Labs",
    },
    {
      key: "domain",
      label: "Website",
      required: false,
      placeholder: "Optional",
    },
  ],
  submitLabel: "Add company",
  proposalId: addCompanyProposalId,
};

const createRoleText =
  "A few details and I'll create it as a Draft. You can add the job description later.";

export const inlineFormTurns: readonly V2ScriptedTurn[] = [
  {
    id: "inline-form.new-role",
    examples: ["Show me the new role form"],
    patterns: [/new role form/iu],
    reply: v2ChatReply({
      text: createRoleText,
      parts: [chatPart("inline-form", inlineFormSample)],
    }),
  },
  {
    id: "inline-form.create-role",
    examples: ["Create a role", "Create a new role", "Add a role"],
    patterns: [/^\s*(?:create|add|start) (?:a )?(?:new )?role[?.!\s]*$/iu],
    reply: v2ChatReply({
      text: createRoleText,
      parts: [chatPart("inline-form", inlineFormSample)],
    }),
  },
  {
    id: "inline-form.create-role-harbor",
    examples: ["Create a role at Harbor"],
    patterns: [
      /^\s*(?:create|add|start) (?:a )?new role (?:at|for) harbor[?.!\s]*$/iu,
      /^\s*(?:add|start) (?:a )?role (?:at|for) harbor[?.!\s]*$/iu,
    ],
    reply: v2ChatReply({
      text: createRoleText,
      parts: [chatPart("inline-form", inlineFormHarborSample)],
    }),
  },
  {
    id: "inline-form.add-company",
    examples: ["Add a company", "Add a new company"],
    patterns: [/^\s*(?:add|create) (?:a )?(?:new )?company[?.!\s]*$/iu],
    reply: v2ChatReply({
      text: "A couple of details and I'll add it. You can connect its sources later.",
      parts: [chatPart("inline-form", inlineFormCompanySample)],
    }),
  },
];

/**
 * The forms carry their own confirmation: a valid submit confirms the
 * proposal, so `confirmation` is never displayed.
 */
export const inlineFormProposals: readonly V2ScriptedProposal[] = [
  {
    id: createRoleProposalId,
    lead: "Here is what I would create.",
    confirmation: {
      proposalId: createRoleProposalId,
      title: "Create a Draft role",
      changes: ["Create the role as a Draft"],
    },
    outcomes: [{ status: "done", summary: "The role was created as a Draft." }],
  },
  {
    id: addCompanyProposalId,
    lead: "Here is what I would add.",
    confirmation: {
      proposalId: addCompanyProposalId,
      title: "Add a company",
      changes: ["Add the company"],
    },
    outcomes: [{ status: "done", summary: "The company was added." }],
  },
];
