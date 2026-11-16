export const rolePublishChecklistIds = Object.freeze([
  "job_description",
  "slack_channel",
  "warmed_inbox",
] as const);

export const roleBrainApprovalStates = Object.freeze([
  "absent",
  "not_approved",
  "approved",
  "changed_since_approval",
] as const);

export type RoleBrainApprovalState = (typeof roleBrainApprovalStates)[number];

/**
 * The approval state of a Role Brain from its current and latest approved
 * version ids. It mirrors the case expression of the agent Role brief read, so
 * the Sourcing tab and the chat tools agree on what "approved" means.
 */
export function classifyRoleBrainApproval(
  currentVersionId: string | null,
  latestApprovedVersionId: string | null,
): RoleBrainApprovalState {
  if (currentVersionId === null) return "absent";
  if (latestApprovedVersionId === null) return "not_approved";
  return latestApprovedVersionId === currentVersionId
    ? "approved"
    : "changed_since_approval";
}

export const sourcingLockReasons = Object.freeze([
  "role_brain_not_extracted",
  "role_brain_not_approved",
  "role_brain_changed_since_approval",
] as const);

export type SourcingLockReason = (typeof sourcingLockReasons)[number];

export type SourcingUnlockGate =
  | Readonly<{ state: "unlocked" }>
  | Readonly<{ missing: SourcingLockReason; state: "locked" }>;

const sourcingLockReasonByState = Object.freeze({
  absent: "role_brain_not_extracted",
  changed_since_approval: "role_brain_changed_since_approval",
  not_approved: "role_brain_not_approved",
} as const satisfies Record<
  Exclude<RoleBrainApprovalState, "approved">,
  SourcingLockReason
>);

/**
 * Sourcing is unlocked only while the Role's current Role Brain is approved:
 * the same requirement that unlocks the Sourcing tab.
 */
export function projectSourcingUnlock(
  state: RoleBrainApprovalState,
): SourcingUnlockGate {
  return state === "approved"
    ? Object.freeze({ state: "unlocked" })
    : Object.freeze({
        missing: sourcingLockReasonByState[state],
        state: "locked",
      });
}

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

  const unlock = projectSourcingUnlock(
    classifyRoleBrainApproval(
      brainApproval.currentVersionId,
      brainApproval.latestApprovedVersionId,
    ),
  );

  return unlock.state === "unlocked"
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
