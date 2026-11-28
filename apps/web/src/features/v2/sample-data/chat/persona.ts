import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const personaSample: V2ChatPartData<"persona"> = {
  name: "Product-minded engineer at a payments company",
  fields: [
    { label: "Company type", value: "Payments and fintech" },
    { label: "Experience", value: "4 to 8 years" },
    { label: "Location", value: "London, UK" },
  ],
  changes: [
    { field: "Experience", before: "4 to 8 years", after: "3 to 8 years" },
  ],
};

export const personaTurns: readonly V2ScriptedTurn[] = [
  {
    id: "persona.fe",
    examples: ["Show me the persona for this role"],
    patterns: [/persona/iu],
    reply: v2ChatReply({
      checked: ["Personas"],
      text: "One persona is active. I would widen its experience range by a year.",
      parts: [chatPart("persona", personaSample)],
      openIn: [
        { screen: "sourcing", company: "string", role: "fe", view: "personas" },
      ],
    }),
  },
];

export const personaProposals: readonly V2ScriptedProposal[] = [];
