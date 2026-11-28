import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const inlineFormSample: V2ChatPartData<"inline-form"> = {
  title: "New role",
  fields: [
    {
      key: "title",
      label: "Role title",
      required: true,
      placeholder: "Founding Designer",
    },
    { key: "company", label: "Company", required: true, value: "Harbor" },
    {
      key: "location",
      label: "Location",
      required: false,
      placeholder: "London, UK",
    },
  ],
  submitLabel: "Create role",
};

export const inlineFormTurns: readonly V2ScriptedTurn[] = [
  {
    id: "inline-form.new-role",
    examples: ["Show me the new role form"],
    patterns: [/new role form/iu],
    reply: v2ChatReply({
      checked: ["Companies"],
      text: "Fill in these details and I will propose the role for you to confirm.",
      parts: [chatPart("inline-form", inlineFormSample)],
      openIn: [{ screen: "roles", view: "draft" }],
    }),
  },
];

export const inlineFormProposals: readonly V2ScriptedProposal[] = [];
