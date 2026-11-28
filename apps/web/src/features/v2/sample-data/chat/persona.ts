import { v2ChatRoleLabel } from "@/features/v2/chat/parts/shared-labels";
import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import {
  sampleSourcingByRole,
  type SamplePersona,
} from "@/features/v2/sample-data/sourcing";

import { v2ChatReply } from "./helpers";

type PersonaPayload = V2ChatPartData<"persona">;
type PersonaFieldList = PersonaPayload["fields"];

const personas = sampleSourcingByRole.fe.personas;
const corvidLabs = personas[0];
const quillpay = personas[1];

if (corvidLabs === undefined || quillpay === undefined) {
  throw new Error("The sourcing sample no longer has the personas this uses");
}

function personaFields(persona: SamplePersona): PersonaFieldList {
  return [
    { label: "titles", value: persona.titles.join(", ") },
    {
      label: "employment",
      value: persona.employment === "current" ? "Current" : "Current or former",
    },
    {
      label: "experience",
      value: `${persona.experience.minYears}–${persona.experience.maxYears} years`,
    },
    {
      label: "tenure",
      value:
        persona.minTenureMonths === 1
          ? "1 month"
          : `${persona.minTenureMonths} months`,
    },
    { label: "locations", value: persona.locations.join(", ") },
  ];
}

function agentOrigin(persona: SamplePersona): PersonaPayload["origin"] {
  if (persona.origin.kind !== "agent") {
    throw new Error("The persona was not written by the agent");
  }
  return {
    kind: "agent",
    cycle: persona.origin.cycle,
    roleBrainVersion: persona.origin.roleBrainVersion,
  };
}

/**
 * The stored earlier version of the Corvid Labs persona. The sourcing sample
 * keeps only the current version, so the chat sample owns the one before it.
 */
export const corvidLabsVersion1: SamplePersona = {
  ...corvidLabs,
  version: 1,
  titles: ["Software Engineer"],
  experience: { minYears: 2, maxYears: 6 },
  origin: { kind: "agent", cycle: 1, roleBrainVersion: null },
};

const corvidLabsFields = personaFields(corvidLabs);
const corvidLabsPreviousFields = personaFields(corvidLabsVersion1);

function fieldValue(fields: PersonaFieldList, label: string): string {
  return fields.find((field) => field.label === label)?.value ?? "";
}

/** Corvid Labs at version 2: what moved since version 1, in the order a reader scans it. */
export const personaSample: PersonaPayload = {
  name: corvidLabs.company,
  version: corvidLabs.version,
  fields: corvidLabsFields,
  rationale: corvidLabs.rationale,
  origin: agentOrigin(corvidLabs),
  changes: (["experience", "titles"] as const).map((field) => ({
    field,
    before: fieldValue(corvidLabsPreviousFields, field),
    after: fieldValue(corvidLabsFields, field),
  })),
};

const quillpaySample: PersonaPayload = {
  name: quillpay.company,
  version: quillpay.version,
  fields: personaFields(quillpay),
  rationale: quillpay.rationale,
  origin: agentOrigin(quillpay),
  changes: [],
};

const personasTarget = {
  screen: "sourcing",
  company: "string",
  role: "fe",
  view: "personas",
} as const;

const focus = { company: "string", role: "fe" } as const;

export const personaTurns: readonly V2ScriptedTurn[] = [
  {
    id: "persona.fe",
    examples: ["Show me the persona for this role"],
    patterns: [/\bpersona\b.*\bthis role\b/iu],
    focus,
    reply: v2ChatReply({
      checked: ["Sourcing › Personas"],
      text: "The persona ranked first for this role is Corvid Labs, now on version 2:",
      parts: [chatPart("persona", personaSample)],
      openIn: [personasTarget],
    }),
  },
  {
    id: "persona.ranked-first",
    examples: ["Show the personas"],
    patterns: [/\bpersonas\b/iu],
    focus,
    reply: v2ChatReply({
      checked: ["Sourcing › Personas"],
      text: `${personas.length} personas for ${v2ChatRoleLabel("fe")}. Here's the one ranked first:`,
      parts: [chatPart("persona", personaSample)],
      openIn: [personasTarget],
    }),
  },
  {
    id: "persona.first-version",
    examples: ["Show the Quillpay persona"],
    patterns: [/\bquillpay\b.*\bpersona\b/iu],
    focus,
    reply: v2ChatReply({
      checked: ["Sourcing › Personas"],
      text: "Quillpay's persona is still on its first version:",
      parts: [chatPart("persona", quillpaySample)],
      openIn: [personasTarget],
    }),
  },
];

export const personaProposals: readonly V2ScriptedProposal[] = [];
