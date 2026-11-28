import type { SampleRoleId } from "./shared";

export type HomeStage =
  { kind: "sourcing" | "outreach"; round: number } | { kind: "interviewing" };

export type HomeNextStep =
  | { kind: "review"; count: number }
  | { kind: "approveTemplate" }
  | { kind: "chaseBooking" };

export type HomeActiveRole = {
  roleId: SampleRoleId;
  stage: HomeStage;
  approvedThisWeek: number;
  weeklyApprovalTarget: number;
  nextStep: HomeNextStep;
};

export type HomeDueItem = { id: string } & (
  | { kind: "overdueChase"; roleId: SampleRoleId; businessDays: number }
  | { kind: "noBooking"; roleId: SampleRoleId; daysSinceIntro: number }
  | { kind: "briefChange"; roleId: SampleRoleId; decisionCount: number }
  | {
      kind: "roundReady";
      roleId: SampleRoleId;
      round: number;
      previousRoundReviewedShare: number;
    }
);

export type HomeDashboard = {
  candidatesToReview: { strong: number; maybe: number; secondLooks: number };
  clientDecisions: { awaiting: number; pastChaseDate: number };
  approvals: { templates: number; heldMessages: number; briefChanges: number };
  activeRoles: readonly HomeActiveRole[];
  dueToday: readonly HomeDueItem[];
};

/** What the sample Home dashboard shows. The held-reply count lives in the shell. */
export const sampleHomeDashboard: HomeDashboard = {
  candidatesToReview: { strong: 14, maybe: 7, secondLooks: 3 },
  clientDecisions: { awaiting: 3, pastChaseDate: 1 },
  approvals: { templates: 1, heldMessages: 1, briefChanges: 1 },
  activeRoles: [
    {
      roleId: "fe",
      stage: { kind: "sourcing", round: 3 },
      approvedThisWeek: 2,
      weeklyApprovalTarget: 3,
      nextStep: { kind: "review", count: 9 },
    },
    {
      roleId: "ae",
      stage: { kind: "outreach", round: 1 },
      approvedThisWeek: 1,
      weeklyApprovalTarget: 3,
      nextStep: { kind: "approveTemplate" },
    },
    {
      roleId: "hod",
      stage: { kind: "interviewing" },
      approvedThisWeek: 3,
      weeklyApprovalTarget: 3,
      nextStep: { kind: "chaseBooking" },
    },
  ],
  dueToday: [
    { id: "d1", kind: "overdueChase", roleId: "fe", businessDays: 4 },
    { id: "d2", kind: "noBooking", roleId: "hod", daysSinceIntro: 3 },
    { id: "d3", kind: "briefChange", roleId: "fe", decisionCount: 6 },
    {
      id: "d4",
      kind: "roundReady",
      roleId: "fe",
      round: 4,
      previousRoundReviewedShare: 0.8,
    },
  ],
};

/** The same dashboard with nothing waiting, for the `?state=empty` preview. */
export const sampleHomeEmptyDashboard: HomeDashboard = {
  candidatesToReview: { strong: 0, maybe: 0, secondLooks: 0 },
  clientDecisions: { awaiting: 0, pastChaseDate: 0 },
  approvals: { templates: 0, heldMessages: 0, briefChanges: 0 },
  activeRoles: [],
  dueToday: [],
};
