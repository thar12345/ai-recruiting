import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import { v2ChatRoleLabel } from "@/features/v2/chat/parts/shared-labels";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import type { V2ChatTarget } from "@/features/v2/chat/parts/shared-schemas";

import { sampleOutreachTemplates } from "../outreach";
import { sampleSourcingByRole, type SampleSourcingResult } from "../sourcing";
import { v2ChatReply } from "./helpers";

const lead = "Here's exactly what will change.";

const foundingRole = v2ChatRoleLabel("fe");
const productRole = v2ChatRoleLabel("pe");

const sourcingQueue: V2ChatTarget = {
  screen: "sourcing",
  company: "string",
  role: "fe",
  view: "queue",
};
const foundingSettings: V2ChatTarget = { ...sourcingQueue, view: "settings" };
const productSettings: V2ChatTarget = {
  screen: "sourcing",
  company: "string",
  role: "pe",
  view: "settings",
};
const northwindOutreach: V2ChatTarget = {
  screen: "outreach",
  company: "northwind",
  role: "ae",
};
const foundingCandidates: V2ChatTarget = {
  screen: "candidates",
  company: "string",
  role: "fe",
};

const verdictWords = {
  strong: "strong",
  maybe: "maybe",
  secondLook: "second look",
} as const;

function queued(name: string): SampleSourcingResult {
  const found = sampleSourcingByRole.fe.queue.find(
    (result) => result.name === name,
  );

  if (found === undefined) throw new Error(`No queued candidate ${name}`);

  return found;
}

/** "Tom Okafor, Product Engineer at Quillpay · strong, 3 of 3 must-haves met". */
function candidateLine(name: string): string {
  const { checks, company, title, verdict } = queued(name);
  const met = checks.filter(({ reading }) => reading === "met").length;

  return `${title} at ${company} · ${verdictWords[verdict]}, ${met} of ${checks.length} must-haves met`;
}

const northwindTemplate = sampleOutreachTemplates.find(({ id }) => id === "ae");
const templateRole = v2ChatRoleLabel("ae");

if (northwindTemplate === undefined) throw new Error("No Northwind template");

/** The pitch paragraph of step 1, filled in as a candidate would read it. */
const templatePitch = (northwindTemplate.steps[0]?.body[2] ?? "")
  .replaceAll("{company}", "Northwind")
  .replaceAll("{role}", "Senior Account Executive");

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

const strongNames = sampleSourcingByRole.fe.queue
  .filter(({ verdict }) => verdict === "strong")
  .map(({ name }) => name);

const approveStrong = proposal(
  "confirmation.approve-strong",
  {
    title: `Approve ${strongNames.length} strong candidates`,
    changes: strongNames.map(
      (name) => `Approve ${name}, ${candidateLine(name)}`,
    ),
  },
  [
    {
      status: "done",
      summary: `Approved ${strongNames.length} candidates. They join the Ready pool.`,
      openIn: foundingCandidates,
    },
  ],
);

const approveTomAiko = proposal(
  "confirmation.approve-tom-aiko",
  {
    title: "Approve Tom Okafor and Aiko Tanaka",
    changes: ["Tom Okafor", "Aiko Tanaka"].map(
      (name) => `Approve ${name}, ${candidateLine(name)}`,
    ),
  },
  [
    {
      status: "done",
      summary: "Approved Tom Okafor and Aiko Tanaka. They join the Ready pool.",
      openIn: foundingCandidates,
    },
  ],
);

const rejectGrace = proposal(
  "confirmation.reject-grace",
  {
    title: "Reject Grace Liu",
    changes: [
      `Reject Grace Liu, ${candidateLine("Grace Liu")}`,
      "Reason: wrong background",
    ],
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
    changes: [`Approve Rahul Mehta, ${candidateLine("Rahul Mehta")}`],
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
      openIn: foundingCandidates,
    },
  ],
);

const pauseSourcing = proposal(
  "confirmation.pause-sourcing",
  {
    title: "Pause sourcing for Founding Engineer",
    changes: [
      `Pause autonomous sourcing for ${foundingRole}`,
      "No new cycles start until you resume",
      "The review queue and approved candidates stay as they are",
    ],
  },
  [
    {
      status: "done",
      summary: `Sourcing is paused for ${foundingRole}. No new cycles start until you resume.`,
      openIn: foundingSettings,
    },
  ],
);

const resumeSourcing = proposal(
  "confirmation.resume-sourcing",
  {
    title: "Resume sourcing for Product Engineer",
    changes: [
      `Resume autonomous sourcing for ${productRole}`,
      "Starts a new cycle once the queue has room",
    ],
  },
  [
    {
      status: "done",
      summary: `Sourcing is running again for ${productRole}. The next cycle starts shortly.`,
      openIn: productSettings,
    },
  ],
);

const approveTemplate = proposal(
  "confirmation.approve-template",
  {
    title: "Approve the Northwind outreach template",
    changes: [
      `Approve version ${northwindTemplate.version} of the ${northwindTemplate.steps.length}-step sequence for ${templateRole}`,
      "Outreach can start once candidates are approved",
    ],
    quote: templatePitch,
  },
  [
    {
      status: "done",
      summary: `Approved version ${northwindTemplate.version} of the ${templateRole} template. Outreach for Northwind can start.`,
      openIn: northwindOutreach,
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
      openIn: { screen: "clients", company: "harbor", view: "draft" },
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
  approveTomAiko.confirmation;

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

const reviewChecked = ["Sourcing › Review queue", "Role Brain"];

export const confirmationTurns: readonly V2ScriptedTurn[] = [
  turn(approveStrong, {
    examples: ["Approve the strong candidates"],
    patterns: [/\bapprove\b.*\bstrong\b/iu],
    focus: { company: "string", role: "fe" },
    checked: reviewChecked,
    text: "Two candidates in the review queue are strong matches on every must-have. Confirm to approve them.",
    openIn: [sourcingQueue],
  }),
  turn(approveTomAiko, {
    examples: ["Approve Tom and Aiko"],
    patterns: [/\bapprove\b.*\btom\b.*\baiko\b/iu],
    focus: { company: "string", role: "fe" },
    checked: reviewChecked,
    text: "Both meet every must-have. Confirm to approve them.",
    openIn: [sourcingQueue],
  }),
  turn(rejectGrace, {
    examples: ["Reject Grace, wrong background"],
    patterns: [/\breject\b.*\bgrace\b.*\bwrong background\b/iu],
    focus: { company: "string", role: "fe" },
    checked: ["Sourcing › Review queue"],
    text: "Grace Liu meets two of three must-haves. Confirm to reject her and save your reason.",
    openIn: [sourcingQueue],
  }),
  turn(approveRahulStale, {
    examples: ["Approve Rahul Mehta"],
    patterns: [/\bapprove\b.*\brahul\b/iu],
    focus: { company: "string", role: "fe" },
    checked: ["Sourcing › Review queue"],
    text: "Rahul Mehta is a maybe, with two of three must-haves met. Confirm to approve him.",
    openIn: [sourcingQueue],
  }),
  turn(pauseSourcing, {
    examples: ["Pause sourcing for this role"],
    patterns: [/\bpause\b.*\bsourcing\b/iu],
    focus: { company: "string", role: "fe" },
    checked: ["Sourcing › Settings"],
    text: "Autonomous sourcing is running for Founding Engineer. Confirm to pause it.",
    openIn: [foundingSettings],
  }),
  turn(resumeSourcing, {
    examples: ["Resume sourcing for this role"],
    patterns: [/\b(?:resume|unpause)\b.*\bsourcing\b/iu],
    focus: { company: "string", role: "pe" },
    checked: ["Sourcing › Settings"],
    text: "Sourcing is paused for Product Engineer because approvals were low. Confirm to start it again.",
    openIn: [productSettings],
  }),
  turn(approveTemplate, {
    examples: ["Is the Northwind outreach template ready to go?"],
    patterns: [
      /\bnorthwind\b.*\btemplate\b/iu,
      /\boutreach template\b/iu,
      /\bapprove\b.*\btemplate\b/iu,
    ],
    focus: { company: "northwind", role: "ae" },
    checked: ["Outreach › Template", "Role Brain"],
    text: "The template matches the Role Brain and is waiting for your approval.",
    openIn: [northwindOutreach],
  }),
  turn(createDraftRole, {
    examples: ["Create a role called Founding Designer at Harbor"],
    patterns: [
      /\b(?:create|add)\b.*\brole\b.*\bfounding designer\b/iu,
      /\b(?:create|add)\b.*\bfounding designer\b.*\brole\b/iu,
    ],
    focus: { company: "harbor" },
    checked: ["Clients"],
    text: "I can create it as a Draft. Nothing is sourced until you activate it.",
    openIn: [{ screen: "clients", company: "harbor", view: "draft" }],
  }),
];
