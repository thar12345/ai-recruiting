import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import {
  sampleActiveRoleCount,
  sampleCompanyCards,
} from "@/features/v2/sample-data/companies";
import { sampleCompanies } from "@/features/v2/sample-data/shared";

import { v2ChatReply } from "./helpers";

const kickoffCall = Date.UTC(2026, 8, 2);

const [string, , , harbor] = sampleCompanies;
const stringHeadcount = sampleCompanyCards.find(({ key }) => key === "string")
  ?.size?.headcount;

export const companyCardSample: Extract<
  V2ChatPartData<"company-card">,
  { state: "ready" }
> = {
  state: "ready",
  companyId: string.id,
  name: string.name,
  domain: string.domain,
  roleCount: sampleActiveRoleCount(string.id),
  facts: [
    { field: "industry", value: "AI agents for operations teams" },
    { field: "stage", value: "Seed · $6M · Jun 2026" },
    { field: "headcount", value: String(stringHeadcount ?? 0) },
    { field: "location", value: "London, hybrid 3 days" },
  ],
  brainItems: [
    {
      topic: "pitch",
      text: "Own a whole product area from day one",
      source: "Kickoff call",
      addedAt: kickoffCall,
    },
    {
      topic: "benefits",
      text: "EMI options, 30 days holiday",
      source: "Client deck",
      addedAt: null,
    },
    {
      topic: "process",
      text: "3 stages over 2 weeks",
      source: "Kickoff call",
      addedAt: kickoffCall,
    },
  ],
};

export const companyCardSettingUpSample: Extract<
  V2ChatPartData<"company-card">,
  { state: "settingUp" }
> = {
  state: "settingUp",
  companyId: harbor.id,
  name: harbor.name,
  domain: harbor.domain,
  roleCount: sampleActiveRoleCount(harbor.id),
  facts: [],
};

export const companyCardTurns: readonly V2ScriptedTurn[] = [
  {
    id: "company-card.string",
    examples: ["Tell me about String", "What do we know about String?"],
    patterns: [/\b(?:tell me about|what do we know about)\s+string\b/iu],
    reply: v2ChatReply({
      checked: ["Companies", "Company Brain"],
      parts: [chatPart("company-card", companyCardSample)],
    }),
  },
  {
    id: "company-card.harbor-new",
    examples: ["What do we know about Harbor?", "Tell me about Harbor"],
    patterns: [/\b(?:tell me about|what do we know about)\s+harbor\b/iu],
    reply: v2ChatReply({
      checked: ["Companies", "Company Brain"],
      parts: [chatPart("company-card", companyCardSettingUpSample)],
      followUps: ["Create a role called Founding Designer at Harbor"],
    }),
  },
];

export const companyCardProposals: readonly V2ScriptedProposal[] = [];
