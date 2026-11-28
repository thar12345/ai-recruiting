import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import {
  contactKinds,
  sampleCandidates,
  type ContactKind,
  type SampleCandidate,
} from "@/features/v2/sample-data/candidates";

import { v2ChatReply } from "./helpers";

type ContactDetails = V2ChatPartData<"contact-details">;
type VisibleRow = Extract<
  ContactDetails,
  { doNotContact: false }
>["rows"][number];
type HiddenRow = Extract<
  ContactDetails,
  { doNotContact: true }
>["rows"][number];

function candidate(id: SampleCandidate["id"]): SampleCandidate {
  const found = sampleCandidates.find((person) => person.id === id);

  if (found === undefined) throw new Error(`Missing sample candidate ${id}`);
  return found;
}

/** A sample date as epoch milliseconds, or null while nothing was looked up. */
function checkedAt(person: SampleCandidate, kind: ContactKind): number | null {
  const { checkedOn } = person.contacts[kind];

  return checkedOn === null ? null : Date.parse(checkedOn);
}

function visibleRow(person: SampleCandidate, channel: ContactKind): VisibleRow {
  const { status, value } = person.contacts[channel];
  const at = checkedAt(person, channel);

  if (status === "pending") return { channel, status };
  if (at === null) throw new Error(`${person.name} ${channel} has no date`);
  if (status === "notFound") return { channel, status, checkedAt: at };
  if (value === null) throw new Error(`${person.name} ${channel} has no value`);
  return { channel, status, value, checkedAt: at };
}

/** The part's payload for a sample candidate, read from the Candidates sample. */
function toContactDetails(
  person: SampleCandidate,
  enrichProposalId?: string,
): ContactDetails {
  const { name, headline, suppressedOn } = person;

  if (suppressedOn !== null) {
    const rows: HiddenRow[] = contactKinds.map((channel) => ({
      channel,
      status: person.contacts[channel].status,
      checkedAt: checkedAt(person, channel),
    }));

    return {
      name,
      headline,
      doNotContact: true,
      listedSince: Date.parse(suppressedOn),
      rows,
    };
  }

  return {
    name,
    headline,
    doNotContact: false,
    rows: contactKinds.map((channel) => visibleRow(person, channel)),
    ...(enrichProposalId === undefined ? {} : { enrichProposalId }),
  };
}

const enrichOliverId = "contact-details.enrich-oliver";

/** Ben Carter: every channel looked up. */
export const contactDetailsSample: ContactDetails = toContactDetails(
  candidate("c3"),
);

/** Oliver Grant: only LinkedIn looked up, so enrichment can be requested. */
export const contactDetailsPendingSample: ContactDetails = toContactDetails(
  candidate("c4"),
  enrichOliverId,
);

/** Marcus Hill: on the do-not-contact list, so no value is carried at all. */
export const contactDetailsSuppressedSample: ContactDetails = toContactDetails(
  candidate("c8"),
);

/** Priya Raman: every channel found. */
export const contactDetailsPriyaSample: ContactDetails = toContactDetails(
  candidate("c1"),
);

const checked = ["Candidates › Contact enrichment"];

/** Contact wording tied to a person: "contact details for Ben", "Ben's email address". */
function aboutPerson(firstName: string): readonly RegExp[] {
  const ask =
    "(?:contact (?:details|info(?:rmation)?)|phone number|email address)";

  return [
    new RegExp(`\\b${ask}\\b.*\\b${firstName}\\b`, "iu"),
    new RegExp(`\\b${firstName}\\b.*\\b${ask}\\b`, "iu"),
  ];
}

export const contactDetailsTurns: readonly V2ScriptedTurn[] = [
  {
    id: "contact-details.priya",
    examples: ["What are Priya Raman's contact details?"],
    patterns: [
      ...aboutPerson("priya"),
      /how (do|can) i (reach|contact) priya/iu,
    ],
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked,
      text: "Priya's email and LinkedIn are verified. Her phone number and X handle were found.",
      parts: [chatPart("contact-details", contactDetailsPriyaSample)],
      openIn: [{ screen: "candidates", company: "string", role: "fe" }],
    }),
  },
  {
    id: "contact-details.ben",
    examples: ["What contact details do we have for Ben?"],
    patterns: aboutPerson("ben"),
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked,
      parts: [chatPart("contact-details", contactDetailsSample)],
      openIn: [{ screen: "candidates", company: "string", role: "fe" }],
    }),
  },
  {
    id: "contact-details.oliver",
    examples: ["What contact details do we have for Oliver?"],
    patterns: aboutPerson("oliver"),
    focus: { company: "string", role: "fe" },
    reply: v2ChatReply({
      checked,
      text: "Oliver's LinkedIn is verified. Email, phone and X haven't been looked up yet.",
      parts: [chatPart("contact-details", contactDetailsPendingSample)],
      openIn: [{ screen: "candidates", company: "string", role: "fe" }],
    }),
  },
  {
    id: "contact-details.marcus",
    examples: ["What contact details do we have for Marcus?"],
    patterns: aboutPerson("marcus"),
    focus: { company: "northwind", role: "ae" },
    reply: v2ChatReply({
      checked,
      text: "Marcus asked to be removed, so his details are hidden.",
      parts: [chatPart("contact-details", contactDetailsSuppressedSample)],
      openIn: [{ screen: "candidates", company: "northwind", role: "ae" }],
    }),
  },
];

export const contactDetailsProposals: readonly V2ScriptedProposal[] = [
  {
    id: enrichOliverId,
    lead: "Enrichment costs money, so it only runs once you confirm.",
    confirmation: {
      proposalId: enrichOliverId,
      title: "Enrich Oliver Grant's contact details",
      changes: [
        "Look up email, phone and X for Oliver Grant",
        "Uses enrichment credit from String's budget",
      ],
    },
    outcomes: [
      {
        status: "done",
        summary:
          "Enrichment finished for Oliver Grant. Email verified; phone and X not found.",
        openIn: { screen: "candidates", company: "string", role: "fe" },
        toast: "Enrichment finished for Oliver Grant",
      },
    ],
  },
];
