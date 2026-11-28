import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import type { V2ChatTarget } from "@/features/v2/chat/parts/shared-schemas";

import { v2ChatReply } from "./helpers";

const lead = "Here is what I would change. Nothing happens until you confirm.";

const sourcingQueue: V2ChatTarget = {
  screen: "sourcing",
  company: "string",
  role: "fe",
  view: "queue",
};

function proposal(
  id: string,
  confirmation: Omit<V2ChatPartData<"confirmation">, "proposalId">,
  outcomes: V2ScriptedProposal["outcomes"],
): V2ScriptedProposal {
  return {
    id,
    lead,
    confirmation: { proposalId: id, ...confirmation },
    outcomes,
  };
}

const approveStrong = proposal(
  "confirmation.approve-strong",
  {
    title: "Approve 2 strong candidates",
    changes: [
      "Approve Tom Okafor, Product Engineer at Quillpay",
      "Approve Aiko Tanaka, Full-stack Engineer at Corvid Labs",
    ],
  },
  [
    {
      status: "done",
      summary: "Approved 2 candidates. They are queued for outreach.",
      openIn: { screen: "candidates", company: "string", role: "fe" },
    },
  ],
);

const approveTomAiko = proposal(
  "confirmation.approve-tom-aiko",
  {
    title: "Approve Tom Okafor and Aiko Tanaka",
    changes: [
      "Approve Tom Okafor for Founding Engineer",
      "Approve Aiko Tanaka for Founding Engineer",
    ],
  },
  [
    {
      status: "done",
      summary: "Approved Tom Okafor and Aiko Tanaka.",
      openIn: { screen: "candidates", company: "string", role: "fe" },
    },
  ],
);

const rejectGrace = proposal(
  "confirmation.reject-grace",
  {
    title: "Reject Grace Liu",
    changes: ["Reject Grace Liu, Senior Engineer at Ledgerline"],
    quote: "Wrong background",
  },
  [
    {
      status: "done",
      summary: "Rejected Grace Liu. The reason is saved as wrong background.",
      openIn: sourcingQueue,
    },
  ],
);

const approveRahulStale = proposal(
  "confirmation.approve-rahul-stale",
  {
    title: "Approve Rahul Mehta",
    changes: ["Approve Rahul Mehta, Software Engineer at Tessellate"],
  },
  [
    {
      status: "failed",
      reason:
        "Rahul Mehta's review state changed after this was proposed. Try again to use the latest state.",
    },
    {
      status: "done",
      summary: "Approved Rahul Mehta.",
      openIn: { screen: "candidates", company: "string", role: "fe" },
    },
  ],
);

const pauseSourcing = proposal(
  "confirmation.pause-sourcing",
  {
    title: "Pause sourcing for Founding Engineer",
    changes: [
      "Stop new sourcing cycles for this role",
      "Keep the review queue and approved candidates as they are",
    ],
  },
  [
    {
      status: "done",
      summary: "Sourcing is paused for Founding Engineer.",
      openIn: { ...sourcingQueue, view: "settings" },
    },
  ],
);

const resumeSourcing = proposal(
  "confirmation.resume-sourcing",
  {
    title: "Resume sourcing for Founding Engineer",
    changes: ["Start new sourcing cycles for this role again"],
  },
  [
    {
      status: "done",
      summary: "Sourcing is running again for Founding Engineer.",
      openIn: { ...sourcingQueue, view: "settings" },
    },
  ],
);

const approveTemplate = proposal(
  "confirmation.approve-template",
  {
    title: "Approve the Northwind outreach template",
    changes: [
      "Approve the 3-step sequence for Senior Account Executive",
      "Outreach for this role can start once candidates are approved",
    ],
  },
  [
    {
      status: "done",
      summary: "Template approved. Outreach for Northwind can start.",
      openIn: { screen: "outreach", company: "northwind", role: "ae" },
    },
  ],
);

const createDraftRole = proposal(
  "confirmation.create-draft-role",
  {
    title: "Create a Draft role",
    changes: [
      "Role: Founding Designer",
      "Company: Harbor",
      "Status: Draft, with no sourcing until you activate it",
    ],
  },
  [
    {
      status: "done",
      summary: "Created Founding Designer at Harbor as a Draft role.",
      openIn: { screen: "roles", company: "harbor", view: "draft" },
      toast: "Draft role created",
    },
  ],
);

export const confirmationProposals: readonly V2ScriptedProposal[] = [
  approveStrong,
  approveTomAiko,
  rejectGrace,
  approveRahulStale,
  pauseSourcing,
  resumeSourcing,
  approveTemplate,
  createDraftRole,
];

export const confirmationSample: V2ChatPartData<"confirmation"> =
  approveStrong.confirmation;

function turn(
  proposalToShow: V2ScriptedProposal,
  details: Pick<V2ScriptedTurn, "examples" | "patterns"> &
    Partial<Pick<V2ScriptedTurn, "focus">> & {
      checked: readonly string[];
      text: string;
      openIn: readonly V2ChatTarget[];
    },
): V2ScriptedTurn {
  const { checked, examples, focus, openIn, patterns, text } = details;

  return {
    id: proposalToShow.id,
    examples,
    patterns,
    ...(focus === undefined ? {} : { focus }),
    reply: v2ChatReply({
      checked,
      text,
      parts: [chatPart("confirmation", proposalToShow.confirmation)],
      openIn,
    }),
  };
}

export const confirmationTurns: readonly V2ScriptedTurn[] = [
  turn(approveStrong, {
    examples: ["Approve the strong candidates"],
    patterns: [/approve (all |the )?strong/iu],
    checked: ["Review queue", "Must-haves"],
    text: "Two candidates are strong matches. Confirm to approve them.",
    openIn: [sourcingQueue],
  }),
  turn(approveTomAiko, {
    examples: ["Approve Tom and Aiko"],
    patterns: [/approve tom( and|,) aiko/iu],
    checked: ["Review queue"],
    text: "I can approve both. Confirm to go ahead.",
    openIn: [sourcingQueue],
  }),
  turn(rejectGrace, {
    examples: ["Reject Grace, wrong background"],
    patterns: [/reject grace/iu],
    checked: ["Review queue"],
    text: "I can reject Grace and save your reason. Confirm to go ahead.",
    openIn: [sourcingQueue],
  }),
  turn(approveRahulStale, {
    examples: ["Approve Rahul Mehta"],
    patterns: [/approve rahul/iu],
    checked: ["Review queue"],
    text: "Rahul is a maybe. Confirm to approve him.",
    openIn: [sourcingQueue],
  }),
  turn(pauseSourcing, {
    examples: ["Pause sourcing for this role"],
    patterns: [/pause sourcing/iu],
    checked: ["Sourcing settings"],
    text: "Sourcing is running for Founding Engineer. Confirm to pause it.",
    openIn: [{ ...sourcingQueue, view: "settings" }],
  }),
  turn(resumeSourcing, {
    examples: ["Resume sourcing for this role"],
    patterns: [/resume sourcing/iu],
    checked: ["Sourcing settings"],
    text: "Confirm to start sourcing for Founding Engineer again.",
    openIn: [{ ...sourcingQueue, view: "settings" }],
  }),
  turn(approveTemplate, {
    examples: ["Is the Northwind outreach template ready to go?"],
    patterns: [/northwind.*template/iu, /outreach template/iu],
    focus: { company: "northwind", role: "ae" },
    checked: ["Outreach", "Role Brain"],
    text: "The template matches the Role Brain and has three steps. It is ready for your approval.",
    openIn: [{ screen: "outreach", company: "northwind", role: "ae" }],
  }),
  turn(createDraftRole, {
    examples: ["Create a role called Founding Designer at Harbor"],
    patterns: [/create a (draft )?role/iu],
    focus: { company: "harbor" },
    checked: ["Companies"],
    text: "I can create it as a Draft. Nothing is sourced until you activate it.",
    openIn: [{ screen: "roles", company: "harbor", view: "draft" }],
  }),
];
