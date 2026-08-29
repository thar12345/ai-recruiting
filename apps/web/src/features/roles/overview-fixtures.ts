/**
 * The role's business lifecycle. This is intentionally independent from its
 * intake and Role Brain readiness so paused and archived roles can retain a
 * fully approved setup.
 */
export type RoleLifecycleStatus = "draft" | "active" | "paused" | "archived";

export type RoleTranscriptStatus = "missing" | "available";
export type RoleBrainStatus = "empty" | "draft" | "approved";
export type RolePublishStatus = "blocked" | "published";

export type RoleSetupState = Readonly<{
  transcriptStatus: RoleTranscriptStatus;
  brainStatus: RoleBrainStatus;
  publishStatus: RolePublishStatus;
}>;

export type RoleOverviewModel = Readonly<{
  lifecycleStatus: RoleLifecycleStatus;
  setup: RoleSetupState;
}>;

/**
 * Legacy visual variants retained for route stories and wireframe snapshots.
 * New feature work should pass RoleOverviewModel instead.
 */
export type RoleWorkspaceState = "draft" | "extracted" | "active";

export const roleOverviewModelsByState = {
  draft: {
    lifecycleStatus: "draft",
    setup: {
      transcriptStatus: "missing",
      brainStatus: "empty",
      publishStatus: "blocked",
    },
  },
  extracted: {
    lifecycleStatus: "draft",
    setup: {
      transcriptStatus: "available",
      brainStatus: "draft",
      publishStatus: "blocked",
    },
  },
  active: {
    lifecycleStatus: "active",
    setup: {
      transcriptStatus: "available",
      brainStatus: "approved",
      publishStatus: "published",
    },
  },
} as const satisfies Record<RoleWorkspaceState, RoleOverviewModel>;

export type PipelineStage =
  "introduced" | "scheduled" | "interviewing" | "offer";

export const roleOverviewFixture = {
  role: {
    companyId: "warp",
    company: "Warp",
    title: "Sr SDR",
    hiringManager: "Sarah Chen",
    hiringManagerEmail: "sarah@warp.dev",
    jobDescriptionUrl: "https://warp.dev/careers/sr-sdr",
    jobDescriptionDisplay: "warp.dev/careers/sr-sdr",
    schedulingUrl: "https://calendly.com/sarah-warp",
    schedulingDisplay: "calendly.com/sarah-warp",
    slackChannel: "#warp-recruiting",
    weeklyTarget: 3,
  },
  transcript: {
    source: "Granola",
    pastedAt: "Aug 8",
    wordCount: 6_240,
    excerpt:
      "Sarah: The biggest thing for this seat is hunger — someone who has done outbound at an early-stage company, not inherited inbound…",
    sourceContext: {
      lineStart: 142,
      lineEnd: 146,
      excerpt:
        "Sarah: The biggest thing for this seat is hunger — someone who has done outbound at an early-stage company, not inherited inbound. The team needs someone comfortable building the motion as they go.",
    },
  },
  sending: {
    safeDate: "Sep 4",
    remainingDays: 6,
  },
  brainVersion: 2,
  draftedBrain: {
    mustHaves: [
      "1.5–4 yrs in an SDR seat",
      "outbound-heavy motion",
      "early-stage experience",
    ],
    niceToHaves: ["Fintech domain", "promoted within the SDR seat"],
    antiPatterns: ["Already made it to AE", "too senior"],
    targetBackgrounds: [
      "Series A/B fintech & devtools — Mercury, Ramp, Brex-adjacent",
    ],
    location: "US remote, ET/CT preferred",
    seniority: "Senior IC",
    compBand: null,
    sellPoints: [
      "Path to founding-AE seat",
      "top-decile OTE",
      "selling to devs, warm brand",
    ],
  },
  approvedBrain: {
    mustHaves: [
      "1.5–4 yrs in an SDR seat",
      "outbound-heavy motion, not inbound",
      "early-stage (seed–B) experience",
    ],
    niceToHaves: ["Fintech domain", "promoted within the SDR seat"],
    antiPatterns: [
      "Already made it to AE",
      "too senior",
      "agency-only background",
    ],
    targetBackgrounds: ["Ramp, Brex, Mercury SDR teams"],
    compBand: "$75–95k OTE",
    location: "US remote",
    seniority: "Mid",
    sellPoints: [
      "Path to AE in 12 mo",
      "equity at Series B",
      "PLG + outbound motion",
    ],
  },
  companyBrain: {
    company: "Warp",
  },
  metrics: {
    draft: {
      approved: 0,
      target: 3,
      submitted: 0,
      pending: 0,
    },
    active: {
      approved: 2,
      target: 3,
      submitted: 14,
      pending: 2,
    },
  },
  submissions: [
    {
      id: "dana-fox",
      name: "Dana Fox",
      submitted: { kind: "today", time: "9:02 AM" },
      outcome: { kind: "approved", age: "2h" },
    },
    {
      id: "jordan-reyes",
      name: "Jordan Reyes",
      submitted: { kind: "today", time: "9:03 AM" },
      outcome: { kind: "passed" },
    },
    {
      id: "priya-shah",
      name: "Priya Shah",
      submitted: { kind: "yesterday" },
      outcome: { kind: "pending", age: "1d" },
    },
    {
      id: "m-torres",
      name: "M. Torres",
      submitted: { kind: "date", date: "Aug 24" },
      outcome: { kind: "pending", age: "4d" },
    },
  ],
  pendingNudge: {
    candidate: "M. Torres",
    businessDays: 4,
    message:
      "Hi Sarah — flagging M. Torres for a look when you get a sec. Happy to answer anything on the profile; his onsite availability fills up next week.",
  },
  pipeline: [
    {
      id: "dana-fox",
      name: "Dana Fox",
      stage: "introduced",
      detail: {
        kind: "introduced",
        time: "10:20 AM",
        note: "Thursday slots",
      },
    },
    {
      id: "d-kim",
      name: "D. Kim",
      stage: "scheduled",
      detail: {
        kind: "scheduled",
        time: "Thu 2pm",
        interviewer: "Sarah",
      },
    },
    {
      id: "k-ade",
      name: "K. Ade",
      stage: "interviewing",
      detail: {
        kind: "interviewing",
        round: "onsite",
      },
    },
  ] satisfies ReadonlyArray<{
    id: string;
    name: string;
    stage: PipelineStage;
    detail:
      | { kind: "introduced"; time: string; note: string }
      | { kind: "scheduled"; time: string; interviewer: string }
      | { kind: "interviewing"; round: string };
  }>,
} as const;

export const pipelineStages = [
  "introduced",
  "scheduled",
  "interviewing",
  "offer",
] as const satisfies readonly PipelineStage[];
