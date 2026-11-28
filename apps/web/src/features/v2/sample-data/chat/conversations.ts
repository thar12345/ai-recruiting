import type {
  SampleCompanyId,
  SampleRoleId,
} from "@/features/v2/sample-data/shared";

export type V2ChatSampleMessage =
  | Readonly<{ role: "user"; text: string }>
  | Readonly<{ role: "assistant"; turnId: string }>;

/** A past chat in the history. Its time is a label, not a date. */
export type V2ChatSampleConversation = Readonly<{
  id: string;
  title: string;
  at: Readonly<{ day: "today" | "yesterday" | "earlier"; time: string }>;
  focus: Readonly<{ company: SampleCompanyId; role: SampleRoleId }>;
  messages: readonly [V2ChatSampleMessage, ...V2ChatSampleMessage[]];
}>;

/**
 * The chats the history starts with. An assistant message names a scripted
 * turn, so the chat renders it through the registry as a live answer would,
 * and a confirmation in it opens still pending.
 */
export const v2ChatSampleConversations: readonly V2ChatSampleConversation[] = [
  {
    id: "what-needs-me",
    title: "What needs me today",
    at: { day: "today", time: "09:20" },
    focus: { company: "string", role: "fe" },
    messages: [
      { role: "user", text: "What needs my attention today?" },
      { role: "assistant", turnId: "needs-you-digest.today" },
      { role: "user", text: "Approve Tom and Aiko" },
      { role: "assistant", turnId: "confirmation.approve-tom-aiko" },
    ],
  },
  {
    id: "northwind-template",
    title: "Northwind outreach template",
    at: { day: "today", time: "08:45" },
    focus: { company: "northwind", role: "ae" },
    messages: [
      {
        role: "user",
        text: "Is the Northwind outreach template ready to go?",
      },
      { role: "assistant", turnId: "confirmation.approve-template" },
    ],
  },
  {
    id: "talent-signals",
    title: "Talent signals this week",
    at: { day: "yesterday", time: "16:10" },
    focus: { company: "string", role: "fe" },
    messages: [
      {
        role: "user",
        text: "Which tracked companies picked up new signals?",
      },
      { role: "assistant", turnId: "result-list.talent-updates" },
    ],
  },
];
