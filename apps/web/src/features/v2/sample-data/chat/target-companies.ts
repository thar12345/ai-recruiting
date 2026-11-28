import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import { sampleSourcingByRole } from "@/features/v2/sample-data/sourcing";
import type { SampleRoleId } from "@/features/v2/sample-data/shared";

import { v2ChatReply } from "./helpers";

type TargetCompaniesData = V2ChatPartData<"target-companies">;

/**
 * Openness as the Database screen derives it for these companies. The test
 * pins every value to that derivation, so the chat never shows another number.
 */
const opennessByCompany: Readonly<Record<string, number>> = {
  "Corvid Labs": 50,
  Quillpay: 60,
  Tessellate: 20,
  Ledgerline: 20,
  Brightforge: 0,
  Otterly: 0,
  "Juniper Health": 10,
  "Mosaic Data": 0,
};

function targetsFor(roleId: SampleRoleId): TargetCompaniesData {
  return {
    roleId,
    companies: sampleSourcingByRole[roleId].targets.map((target) => {
      const row = {
        name: target.company,
        why: target.reason,
        openness: opennessByCompany[target.company] ?? 0,
        source: target.source,
      };

      if (target.status === "droppedAboveClient" || target.rank === null) {
        return { ...row, state: "dropped" as const };
      }

      return {
        ...row,
        state: "ranked" as const,
        rank: target.rank,
        status: target.status,
      };
    }),
  };
}

export const targetCompaniesSample: TargetCompaniesData = targetsFor("fe");

export const targetCompaniesProductEngineerSample: TargetCompaniesData =
  targetsFor("pe");

const askingAboutTargets =
  "(?:\\bcompanies (?:are )?we targeting\\b|\\btarget(?:ed)? compan(?:y|ies)\\b|\\bwhere is sourcing (?:looking|searching)\\b)";

/** Any phrasing about targets, unless the prompt names Product Engineer. */
const foundingEngineerPatterns = [
  new RegExp(`^(?!.*\\bproduct engineer\\b).*${askingAboutTargets}`, "iu"),
];

const productEngineerPatterns = [
  /\btargeting for product engineer\b/iu,
  new RegExp(`^(?=.*\\bproduct engineer\\b).*${askingAboutTargets}`, "iu"),
];

export const targetCompaniesTurns: readonly V2ScriptedTurn[] = [
  {
    id: "target-companies.fe",
    examples: [
      "Which companies are we targeting for this role?",
      "Which companies are we targeting?",
      "Which companies are we targeting for Founding Engineer?",
    ],
    patterns: foundingEngineerPatterns,
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked: ["Sourcing › Target companies"],
      text: "Where sourcing is looking for Founding Engineer · String, in order:",
      parts: [chatPart("target-companies", targetCompaniesSample)],
      openIn: [
        { screen: "sourcing", company: "string", role: "fe", view: "targets" },
      ],
    }),
  },
  {
    id: "target-companies.product-engineer",
    examples: ["Which companies are we targeting for Product Engineer?"],
    patterns: productEngineerPatterns,
    focus: { company: "string", role: "pe" },
    reply: v2ChatReply({
      checked: ["Sourcing › Target companies"],
      text: "Where sourcing is looking for Product Engineer · String, in order:",
      parts: [
        chatPart("target-companies", targetCompaniesProductEngineerSample),
      ],
      openIn: [
        { screen: "sourcing", company: "string", role: "pe", view: "targets" },
      ],
    }),
  },
];

export const targetCompaniesProposals: readonly V2ScriptedProposal[] = [];
