import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const contactDetailsSample: V2ChatPartData<"contact-details"> = {
  name: "Priya Raman",
  doNotContact: false,
  rows: [
    { channel: "email", value: "priya.raman@example.com", status: "verified" },
    { channel: "phone", value: "+44 7700 900123", status: "found" },
    {
      channel: "linkedin",
      value: "linkedin.com/in/provena-sample-priya-raman",
      status: "verified",
    },
    { channel: "x", value: null, status: "notFound" },
  ],
};

export const contactDetailsTurns: readonly V2ScriptedTurn[] = [
  {
    id: "contact-details.priya",
    examples: ["What are Priya Raman's contact details?"],
    patterns: [/contact details/iu, /how (do|can) i (reach|contact) priya/iu],
    reply: v2ChatReply({
      checked: ["Contact details"],
      text: "Priya's email is verified. Her phone number was found but not checked.",
      parts: [chatPart("contact-details", contactDetailsSample)],
      openIn: [{ screen: "candidates", company: "string", role: "fe" }],
    }),
  },
];

export const contactDetailsProposals: readonly V2ScriptedProposal[] = [];
