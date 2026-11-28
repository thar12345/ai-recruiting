import type { SampleRoleId } from "./shared";

export const sampleHeldReplyIds = ["r1", "r2"] as const;

export type SampleHeldReplyId = (typeof sampleHeldReplyIds)[number];

export type SampleReplyLabel = "interested" | "notInterested" | "other";

export type SampleReplyTime = {
  day: "today" | "yesterday" | "earlier";
  /** Shown when `day` is `earlier`. */
  date?: string;
  time: string;
};

export type SampleReplyCandidate = {
  company: string;
  firstName: string;
  name: string;
  title: string;
};

export type SampleReplyOutbound = {
  body: string;
  sentOn: string;
  source: "approvedTemplate" | "ai";
  step: number;
};

export type SampleHeldReply = {
  candidate: SampleReplyCandidate;
  draft: string;
  holdReason: string;
  id: SampleHeldReplyId;
  label: SampleReplyLabel;
  missingFacts: readonly string[];
  outbound: SampleReplyOutbound;
  receivedAt: SampleReplyTime;
  reply: string;
  roleId: SampleRoleId;
};

export type SampleAnsweredOutcome =
  "markedInterested" | "sequenceStopped" | "addedToDoNotContact";

export type SampleAnsweredReply = {
  answer: string;
  answeredAt: SampleReplyTime;
  candidate: SampleReplyCandidate;
  id: string;
  label: SampleReplyLabel;
  outbound: SampleReplyOutbound;
  outcome: SampleAnsweredOutcome;
  reply: string;
  repliedAt: SampleReplyTime;
  roleId: SampleRoleId;
  usedFacts: readonly { brain: "role" | "company"; fact: string }[];
};

/**
 * An own reply that is exactly this text fails in the preview, so the send
 * error can be reached without a backend.
 */
export const sampleTriageSendFailureText = "fail";

export const sampleHeldReplies: readonly SampleHeldReply[] = [
  {
    id: "r1",
    roleId: "fe",
    candidate: {
      name: "Priya Raman",
      firstName: "Priya",
      title: "Senior Software Engineer",
      company: "Corvid Labs",
    },
    label: "interested",
    receivedAt: { day: "today", time: "09:14" },
    outbound: {
      step: 1,
      source: "approvedTemplate",
      sentOn: "24 Nov",
      body: "Hi Priya,\n\nYour work on Corvid Labs' TypeScript SDK is close to what String's team ships every week.\n\nString builds AI agents for operations teams. As an early engineer you'd own a whole product area from day one, starting with the agent builder.\n\nOpen to a 20-minute chat?\n\nYour Name",
    },
    reply:
      "Thanks for reaching out, this sounds interesting. Before a call: is the role open to a 4-day week, and does String sponsor visas for family members?",
    holdReason:
      "Priya asked two things the Role Brain and Company Brain don't answer, so the AI won't guess.",
    missingFacts: ["4-day week", "Visa sponsorship for family"],
    draft:
      "Hi Priya,\n\nThanks for the quick reply. Good questions. Let me confirm the working pattern and visa sponsorship with the team and come back to you.\n\nIn the meantime, would a 20-minute call later this week work?\n\nYour Name",
  },
  {
    id: "r2",
    roleId: "ae",
    candidate: {
      name: "Daniel Reyes",
      firstName: "Daniel",
      title: "Senior Account Executive",
      company: "Quillpay",
    },
    label: "other",
    receivedAt: { day: "today", time: "08:02" },
    outbound: {
      step: 1,
      source: "approvedTemplate",
      sentOn: "25 Nov",
      body: "Hi Daniel,\n\nSaw you've been closing mid-market fintech accounts at Quillpay since 2023, which is exactly the motion Northwind runs.\n\nNorthwind builds sales analytics for B2B revenue teams. They're hiring a Senior Account Executive with uncapped commission and a fast promotion track.\n\nWould you be open to a quick call this week?\n\nYour Name",
    },
    reply:
      "Maybe. What's the base and on-target earnings split, and is the territory East Coast only?",
    holdReason:
      "The Role Brain says commission is uncapped but has no base, OTE split or territory.",
    missingFacts: ["Base and OTE split", "Territory"],
    draft:
      "Hi Daniel,\n\nThanks for getting back to me. I'm confirming the base, OTE split and territory with Northwind and will send them over shortly.\n\nWould a short call help in the meantime?\n\nYour Name",
  },
];

export const sampleAnsweredReplies: readonly SampleAnsweredReply[] = [
  {
    id: "s1",
    roleId: "fe",
    candidate: {
      name: "Aiko Tanaka",
      firstName: "Aiko",
      title: "Full-stack Engineer",
      company: "Corvid Labs",
    },
    label: "interested",
    repliedAt: { day: "yesterday", time: "15:48" },
    answeredAt: { day: "yesterday", time: "16:02" },
    outbound: {
      step: 1,
      source: "ai",
      sentOn: "21 Nov",
      body: "Hi Aiko,\n\nLeading the TypeScript SDK dashboard at Corvid Labs is close to what String's team ships every week.\n\nString builds AI agents for operations teams. As an early engineer you'd own a whole product area from day one.\n\nOpen to a 20-minute chat?\n\nYour Name",
    },
    reply: "Hi! What's the salary range, and how many days in the office?",
    answer:
      "Hi Aiko,\n\nThe base is £110k–£140k plus equity, and the team is in the London office two days a week.\n\nWould Thursday or Friday work for a 20-minute call?\n\nYour Name",
    usedFacts: [
      { brain: "role", fact: "Salary band" },
      { brain: "role", fact: "Location rule" },
    ],
    outcome: "markedInterested",
  },
  {
    id: "s2",
    roleId: "fe",
    candidate: {
      name: "Tom Okafor",
      firstName: "Tom",
      title: "Product Engineer",
      company: "Quillpay",
    },
    label: "interested",
    repliedAt: { day: "yesterday", time: "11:21" },
    answeredAt: { day: "yesterday", time: "11:30" },
    outbound: {
      step: 1,
      source: "ai",
      sentOn: "22 Nov",
      body: "Hi Tom,\n\nThe checkout SDK you shipped at Quillpay is the kind of end-to-end ownership this role needs.\n\nString builds AI agents for operations teams.\n\nOpen to a 20-minute chat?\n\nYour Name",
    },
    reply: "Is this remote?",
    answer:
      "Hi Tom,\n\nIt's hybrid: two days a week in the London office, the rest from wherever you like.\n\nHappy to tell you more on a quick call. Does early next week suit?\n\nYour Name",
    usedFacts: [{ brain: "role", fact: "Location rule" }],
    outcome: "markedInterested",
  },
  {
    id: "s3",
    roleId: "hod",
    candidate: {
      name: "Lena Vogt",
      firstName: "Lena",
      title: "Design Lead",
      company: "Tessellate",
    },
    label: "interested",
    repliedAt: { day: "earlier", date: "25 Nov", time: "13:55" },
    answeredAt: { day: "earlier", date: "25 Nov", time: "14:10" },
    outbound: {
      step: 1,
      source: "ai",
      sentOn: "20 Nov",
      body: "Hi Lena,\n\nLeading Tessellate's design team through two major launches stood out.\n\nAt Lumen, design reports to the CEO and owns the roadmap with product.\n\nWould you be up for a short call?\n\nYour Name",
    },
    reply: "Who would this role report to?",
    answer:
      "Hi Lena,\n\nThe Head of Design reports directly to the CEO and sets the roadmap together with product.\n\nWould you like to set up a call?\n\nYour Name",
    usedFacts: [{ brain: "company", fact: "Selling point" }],
    outcome: "markedInterested",
  },
  {
    id: "s4",
    roleId: "ae",
    candidate: {
      name: "Maya Brooks",
      firstName: "Maya",
      title: "Account Executive",
      company: "Ledgerline",
    },
    label: "notInterested",
    repliedAt: { day: "earlier", date: "25 Nov", time: "10:30" },
    answeredAt: { day: "earlier", date: "25 Nov", time: "10:42" },
    outbound: {
      step: 1,
      source: "ai",
      sentOn: "21 Nov",
      body: "Hi Maya,\n\nYour move from SMB into mid-market deals at Ledgerline caught my eye.\n\nNorthwind is hiring a Senior Account Executive to own mid-market deals.\n\nWould you be open to a quick call this week?\n\nYour Name",
    },
    reply: "Not looking right now, thanks.",
    answer:
      "Hi Maya,\n\nUnderstood, thanks for letting me know. I won't follow up on this role.\n\nYour Name",
    usedFacts: [],
    outcome: "sequenceStopped",
  },
  {
    id: "s5",
    roleId: "ae",
    candidate: {
      name: "Marcus Hill",
      firstName: "Marcus",
      title: "Account Executive",
      company: "Ledgerline",
    },
    label: "notInterested",
    repliedAt: { day: "earlier", date: "24 Nov", time: "16:58" },
    answeredAt: { day: "earlier", date: "24 Nov", time: "17:05" },
    outbound: {
      step: 2,
      source: "ai",
      sentOn: "24 Nov",
      body: "Hi Marcus,\n\nNorthwind is hiring a Senior Account Executive to own mid-market deals, with uncapped commission.\n\nWould you be open to a quick call?\n\nYour Name",
    },
    reply: "Please remove me from your list.",
    answer: "Hi Marcus,\n\nDone. You won't hear from us again.\n\nYour Name",
    usedFacts: [],
    outcome: "addedToDoNotContact",
  },
];
