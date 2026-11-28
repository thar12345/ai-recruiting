import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const sourcingSettingsSample: V2ChatPartData<"sourcing-settings"> = {
  roleId: "fe",
  enabled: true,
  approvalsPerCycle: 10,
  weeklySpendCapUsd: 150,
  proposalId: "sourcing-settings.raise-spend-cap",
};

export const sourcingSettingsProposals: readonly V2ScriptedProposal[] = [
  {
    id: "sourcing-settings.raise-spend-cap",
    lead: "Here is the change I would make. Nothing changes until you confirm.",
    confirmation: {
      proposalId: "sourcing-settings.raise-spend-cap",
      title: "Raise the weekly spend cap",
      changes: ["Weekly spend cap: $150 to $200"],
    },
    outcomes: [
      {
        status: "done",
        summary: "The weekly spend cap is now $200.",
        openIn: {
          screen: "sourcing",
          company: "string",
          role: "fe",
          view: "settings",
        },
      },
    ],
  },
];

export const sourcingSettingsTurns: readonly V2ScriptedTurn[] = [
  {
    id: "sourcing-settings.fe",
    examples: ["What are the sourcing settings for this role?"],
    patterns: [/sourcing settings/iu, /spend cap/iu],
    reply: v2ChatReply({
      checked: ["Sourcing settings"],
      text: "Sourcing is on, with a weekly spend cap of $150.",
      parts: [chatPart("sourcing-settings", sourcingSettingsSample)],
      openIn: [
        { screen: "sourcing", company: "string", role: "fe", view: "settings" },
      ],
    }),
  },
];
