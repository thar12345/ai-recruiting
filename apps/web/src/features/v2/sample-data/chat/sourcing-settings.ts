import { v2ChatRoleLabel } from "@/features/v2/chat/parts/shared-labels";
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

const checked = ["Sourcing › Settings"];
const proposalLead =
  "Here is the change I would make. Nothing changes until you confirm.";
const takesEffect = "Takes effect from the next cycle";
const currentApprovalsPerCycle = 10;
const currentWeeklySpendCapUsd = 60;

const foundingEngineer = v2ChatRoleLabel("fe");
const productEngineer = v2ChatRoleLabel("pe");

const foundingSettings: V2ChatTarget = {
  screen: "sourcing",
  company: "string",
  role: "fe",
  view: "settings",
};
const productSettings: V2ChatTarget = { ...foundingSettings, role: "pe" };

const changeApprovalsPrompt = "Change approvals per cycle";
const changeSpendCapPrompt = "Change the weekly spend cap";

export const sourcingSettingsSample: V2ChatPartData<"sourcing-settings"> = {
  roleId: "fe",
  enabled: true,
  approvalsPerCycle: currentApprovalsPerCycle,
  weeklySpendCapUsd: currentWeeklySpendCapUsd,
  schedule: { status: "scheduled", cycle: 3, reviewedPercent: 80 },
  proposalId: "sourcing-settings.pause-fe",
  changePrompts: {
    approvalsPerCycle: changeApprovalsPrompt,
    weeklySpendCap: changeSpendCapPrompt,
  },
};

export const sourcingSettingsPausedSample: V2ChatPartData<"sourcing-settings"> =
  {
    roleId: "pe",
    enabled: false,
    approvalsPerCycle: 8,
    weeklySpendCapUsd: 40,
    schedule: { status: "paused", reason: "Approvals stayed low in cycle 2" },
    proposalId: "sourcing-settings.resume-pe",
  };

const approvalChoices = [
  { name: "eight", value: 8, sub: "A lighter review load" },
  { name: "twelve", value: 12, sub: "A bit more to review" },
  { name: "sixteen", value: 16, sub: "The most to review" },
] as const;

const spendCapChoices = [
  { name: "forty", proposal: "lower-spend-cap", value: 40, sub: "Spend less" },
  { name: "sixty", proposal: null, value: 60, sub: "The current cap" },
  {
    name: "eighty",
    proposal: "raise-spend-cap",
    value: 80,
    sub: "Room to search wider",
  },
] as const;

function setApprovalsPrompt(value: number): string {
  return `Set approvals per cycle to ${value}`;
}

function setSpendCapPrompt(value: number): string {
  return `Set the weekly spend cap to $${value}`;
}

export const sourcingSettingsApprovalsQuestion: V2ChatPartData<"clarifying-question"> =
  {
    question: "How many approvals should each cycle aim for?",
    options: approvalChoices.map(({ sub, value }) => ({
      label: `${value} approvals`,
      sub,
      prompt: setApprovalsPrompt(value),
    })),
  };

export const sourcingSettingsSpendCapQuestion: V2ChatPartData<"clarifying-question"> =
  {
    question: "What should the weekly spend cap be?",
    options: spendCapChoices.map(({ sub, value }) => ({
      label: `$${value} a week`,
      sub,
      prompt: setSpendCapPrompt(value),
    })),
  };

function changeProposal(
  id: string,
  title: string,
  change: string,
  summary: string,
): V2ScriptedProposal {
  return {
    id,
    lead: proposalLead,
    confirmation: {
      proposalId: id,
      title,
      changes: [change, takesEffect],
    },
    outcomes: [{ status: "done", summary, openIn: foundingSettings }],
  };
}

const approvalProposals = approvalChoices.map(({ name, value }) =>
  changeProposal(
    `sourcing-settings.approvals-${name}`,
    `Change approvals per cycle for ${foundingEngineer}`,
    `Approvals per cycle: ${currentApprovalsPerCycle} → ${value}`,
    `Approvals per cycle is now ${value} for ${foundingEngineer}, from the next cycle.`,
  ),
);

const spendCapProposals = spendCapChoices.flatMap(({ proposal, value }) =>
  proposal === null
    ? []
    : [
        changeProposal(
          `sourcing-settings.${proposal}`,
          `Change the weekly spend cap for ${foundingEngineer}`,
          `Weekly spend cap: $${currentWeeklySpendCapUsd} → $${value}`,
          `The weekly spend cap is now $${value} for ${foundingEngineer}, from the next cycle.`,
        ),
      ],
);

export const sourcingSettingsProposals: readonly V2ScriptedProposal[] = [
  {
    id: "sourcing-settings.pause-fe",
    lead: "Pausing stops new cycles. Cycle 3 stays open for review.",
    confirmation: {
      proposalId: "sourcing-settings.pause-fe",
      title: `Pause autonomous sourcing for ${foundingEngineer}`,
      changes: [
        "Autonomous sourcing: On → Paused",
        "No new cycle starts until you resume",
      ],
    },
    outcomes: [
      {
        status: "done",
        summary: `Autonomous sourcing is paused for ${foundingEngineer}. Cycle 3 stays open for review.`,
        openIn: foundingSettings,
      },
    ],
  },
  {
    id: "sourcing-settings.resume-pe",
    lead: proposalLead,
    confirmation: {
      proposalId: "sourcing-settings.resume-pe",
      title: `Resume autonomous sourcing for ${productEngineer}`,
      changes: [
        "Autonomous sourcing: Paused → On",
        "Cycle 3 starts right away",
      ],
    },
    outcomes: [
      {
        status: "done",
        summary: `Autonomous sourcing is on again for ${productEngineer}. Cycle 3 starts right away.`,
        openIn: productSettings,
      },
    ],
  },
  ...approvalProposals,
  ...spendCapProposals,
];

function showProposal(id: string): V2ScriptedTurn["reply"] {
  const found = sourcingSettingsProposals.find(
    (proposal) => proposal.id === id,
  );

  if (found === undefined) throw new Error(`Unknown proposal ${id}`);

  return v2ChatReply({
    checked,
    parts: [chatPart("confirmation", found.confirmation)],
    openIn: [foundingSettings],
  });
}

const approvalAnswerTurns = approvalChoices.map(
  ({ name, value }): V2ScriptedTurn => ({
    id: `sourcing-settings.set-approvals-${name}`,
    examples: [setApprovalsPrompt(value)],
    patterns: [
      new RegExp(String.raw`\bapprovals per cycle to ${value}\b`, "iu"),
    ],
    reply: showProposal(`sourcing-settings.approvals-${name}`),
  }),
);

const spendCapAnswerTurns = spendCapChoices.map(
  ({ name, proposal, value }): V2ScriptedTurn => ({
    id: `sourcing-settings.${proposal === null ? "keep" : "set"}-spend-cap-${name}`,
    examples: [setSpendCapPrompt(value)],
    patterns: [
      new RegExp(String.raw`\bweekly spend cap to \$?${value}\b`, "iu"),
    ],
    reply:
      proposal === null
        ? v2ChatReply({
            checked,
            text: `The weekly spend cap is already $${value}, so nothing changes.`,
            openIn: [foundingSettings],
            followUps: ["Show the sourcing settings"],
          })
        : showProposal(`sourcing-settings.${proposal}`),
  }),
);

export const sourcingSettingsTurns: readonly V2ScriptedTurn[] = [
  {
    id: "sourcing-settings.show-paused",
    examples: ["Show the sourcing settings for Product Engineer"],
    patterns: [/\bsourcing settings for (the )?product engineer\b/iu],
    focus: { company: "string", role: "pe" },
    reply: v2ChatReply({
      checked,
      parts: [chatPart("sourcing-settings", sourcingSettingsPausedSample)],
      openIn: [productSettings],
    }),
  },
  {
    id: "sourcing-settings.fe",
    examples: [
      "What are the sourcing settings for this role?",
      "Show the sourcing settings",
    ],
    patterns: [/\bsourcing settings\b(?! for (the )?product engineer)/iu],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked,
      parts: [chatPart("sourcing-settings", sourcingSettingsSample)],
      openIn: [foundingSettings],
    }),
  },
  {
    id: "sourcing-settings.change-approvals",
    examples: [changeApprovalsPrompt],
    patterns: [/\bchange (the )?approvals per cycle\b/iu],
    reply: v2ChatReply({
      parts: [
        chatPart("clarifying-question", sourcingSettingsApprovalsQuestion),
      ],
    }),
  },
  ...approvalAnswerTurns,
  {
    id: "sourcing-settings.change-spend-cap",
    examples: [changeSpendCapPrompt],
    patterns: [/\bchange (the )?weekly spend cap\b/iu],
    reply: v2ChatReply({
      parts: [
        chatPart("clarifying-question", sourcingSettingsSpendCapQuestion),
      ],
    }),
  },
  ...spendCapAnswerTurns,
];
