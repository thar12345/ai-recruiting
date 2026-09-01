export const rolePublishChecklistIds = Object.freeze([
  "job_description",
  "slack_channel",
  "warmed_inbox",
] as const);

export type RolePublishChecklistId = (typeof rolePublishChecklistIds)[number];

export type RoleReadinessOperand =
  | Readonly<{ availability: "available"; met: boolean }>
  | Readonly<{ availability: "unavailable" }>;

export type RoleBrainApprovalOperand =
  | Readonly<{
      availability: "available";
      currentVersionId: string | null;
      latestApprovedVersionId: string | null;
    }>
  | Readonly<{ availability: "unavailable" }>;

export type RoleReadinessInput = Readonly<{
  brainApproval: RoleBrainApprovalOperand;
  jobDescription: RoleReadinessOperand;
  slackChannel: RoleReadinessOperand;
  warmedInbox: RoleReadinessOperand;
}>;

export type RolePublishChecklistState = "met" | "unavailable" | "unmet";

export type RolePublishChecklistItem = Readonly<{
  id: RolePublishChecklistId;
  state: RolePublishChecklistState;
}>;

export type RoleWorkspaceTabGate =
  | Readonly<{ state: "unlocked" }>
  | Readonly<{
      reason: "brain_not_approved" | "brain_unavailable";
      state: "locked";
    }>;

export type RoleReadinessProjection = Readonly<{
  checklist: readonly RolePublishChecklistItem[];
  tabGate: RoleWorkspaceTabGate;
}>;

function projectChecklistItem(
  id: RolePublishChecklistId,
  operand: RoleReadinessOperand,
): RolePublishChecklistItem {
  return Object.freeze({
    id,
    state:
      operand.availability === "unavailable"
        ? "unavailable"
        : operand.met
          ? "met"
          : "unmet",
  });
}

function projectTabGate(
  brainApproval: RoleBrainApprovalOperand,
): RoleWorkspaceTabGate {
  if (brainApproval.availability === "unavailable") {
    return Object.freeze({
      reason: "brain_unavailable",
      state: "locked",
    });
  }

  const isCurrentVersionApproved =
    brainApproval.currentVersionId !== null &&
    brainApproval.latestApprovedVersionId !== null &&
    brainApproval.currentVersionId === brainApproval.latestApprovedVersionId;

  return isCurrentVersionApproved
    ? Object.freeze({ state: "unlocked" })
    : Object.freeze({
        reason: "brain_not_approved",
        state: "locked",
      });
}

/** Project the publish checklist and downstream tab gate from trusted facts. */
export function projectRoleReadiness(
  input: RoleReadinessInput,
): RoleReadinessProjection {
  const checklist = Object.freeze([
    projectChecklistItem("job_description", input.jobDescription),
    projectChecklistItem("slack_channel", input.slackChannel),
    projectChecklistItem("warmed_inbox", input.warmedInbox),
  ]);

  return Object.freeze({
    checklist,
    tabGate: projectTabGate(input.brainApproval),
  });
}
