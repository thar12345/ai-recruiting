import type {
  CampaignSendingState,
  ProviderCampaignLaunchProgress,
} from "@provena/application";
import type { OutreachInboxView } from "./sending-view-model";

export type CampaignMailboxProgress =
  | Readonly<{ kind: "provider"; value: ProviderCampaignLaunchProgress }>
  | Readonly<{ kind: "setup"; value: OutreachInboxView }>;

export type CampaignSendingAggregateState =
  | "not_launched"
  | "launching"
  | "approval_required"
  | "scheduled"
  | "live"
  | "partially_live"
  | "pausing"
  | "paused"
  | "resuming"
  | "stopped"
  | "not_sending"
  | "failed"
  | "missing"
  | "waiting_for_evidence"
  | "unknown";

export type CampaignSendingStateView = Readonly<{
  roleId: string;
  campaignId: string | null;
  campaignStatus: CampaignSendingState["campaignStatus"];
  currentVersionId: string | null;
  launchedVersionId: string | null;
  observedAt: string;
  sendingApprovalRecorded: boolean;
  aggregateState: CampaignSendingAggregateState;
  providerCampaigns: CampaignSendingState["providerCampaigns"];
  mailboxes: readonly CampaignMailboxProgress[];
}>;

function known(
  value:
    { kind: "known"; value: string } | { kind: "unknown"; raw: string } | null,
) {
  return value?.kind === "known" ? value.value : null;
}
export function providerCampaignIsLive(row: ProviderCampaignLaunchProgress) {
  return (
    known(row.launchState) === "live" &&
    known(row.desiredState) === "active" &&
    known(row.observedState) === "active" &&
    known(row.authorization.state) === "confirmed" &&
    row.currentEvidence.generation &&
    row.currentEvidence.serializedVersion &&
    row.currentEvidence.authorizationWindow
  );
}

// A provider campaign exists and no activation is in flight. A failed launch
// is excluded: recovery stops reading it back, so its observation goes stale.
const stopObservableLaunchStates = new Set([
  "created",
  "live",
  "pausing",
  "paused",
  "stopped",
]);
const stopDirectionTransitionKinds = new Set(["pause", "stop", "halt"]);

/**
 * Archiving a Role makes no provider call, so only Instantly's readback can
 * show that a mailbox's campaign cannot send: Paused, or Completed (stored as
 * `stopped`). `currentEvidence.generation` means the provider confirmed
 * Provena's newest intent; recovery readbacks refresh `observedState` and
 * `lastReconciledAt` without moving that generation. A row whose newest intent
 * is an unconfirmed pause therefore counts only when it was read back after
 * that intent was recorded. Returns the observed stop, or null.
 */
export function observedProviderCampaignStop(
  row: ProviderCampaignLaunchProgress,
): "paused" | "stopped" | null {
  const observedState = known(row.observedState);
  if (observedState !== "paused" && observedState !== "stopped") return null;
  if (!stopObservableLaunchStates.has(known(row.launchState) ?? ""))
    return null;
  const transition = row.latestTransition;
  if (transition === null)
    return row.currentEvidence.generation ? observedState : null;
  const kind = known(transition.kind);
  const state = known(transition.state);
  if (kind === null || state === null || state === "ambiguous") return null;
  const stopping = stopDirectionTransitionKinds.has(kind);
  if (!stopping && (state === "pending" || state === "running")) return null;
  if (row.currentEvidence.generation) return observedState;
  return stopping &&
    row.lastReconciledAt !== null &&
    Date.parse(row.lastReconciledAt) >= Date.parse(transition.createdAt)
    ? observedState
    : null;
}

export function aggregateCampaignSendingState(
  state: CampaignSendingState,
): CampaignSendingAggregateState {
  if (state.campaignId === null) return "not_launched";
  const campaignStatus = known(state.campaignStatus);
  if (campaignStatus === null) return "unknown";
  const rows = state.providerCampaigns;
  if (["draft", "ready"].includes(campaignStatus))
    return rows.length === 0 ? "not_launched" : "unknown";
  if (rows.length === 0)
    return campaignStatus === "archived" ? "stopped" : "missing";
  if (
    rows.some(
      (row) =>
        row.launchState.kind === "unknown" ||
        row.desiredState.kind === "unknown" ||
        row.observedState?.kind === "unknown" ||
        row.authorization.state.kind === "unknown" ||
        row.latestTransition?.kind.kind === "unknown" ||
        row.latestTransition?.step.kind === "unknown" ||
        row.latestTransition?.state.kind === "unknown",
    )
  )
    return "unknown";
  if (
    rows.some(
      (row) => known(row.latestTransition?.state ?? null) === "ambiguous",
    )
  )
    return "waiting_for_evidence";
  if (campaignStatus === "paused") {
    return rows.every(
      (row) =>
        known(row.launchState) === "paused" &&
        known(row.observedState) === "paused" &&
        row.currentEvidence.generation,
    )
      ? "paused"
      : "pausing";
  }
  if (campaignStatus === "archived")
    return rows.every((row) => observedProviderCampaignStop(row) !== null)
      ? "stopped"
      : "pausing";
  const liveCount = rows.filter(providerCampaignIsLive).length;
  if (liveCount === rows.length) return "live";
  if (liveCount > 0) return "partially_live";
  if (!state.sendingApprovalRecorded) return "approval_required";
  if (
    rows.some(
      (row) =>
        known(row.launchState) === "missing" ||
        known(row.observedState) === "missing",
    )
  )
    return "missing";
  if (
    rows.some(
      (row) =>
        known(row.launchState) === "failed" ||
        known(row.latestTransition?.state ?? null) === "failed",
    )
  )
    return "failed";
  if (rows.some((row) => known(row.launchState) === "pausing"))
    return "pausing";
  if (rows.some((row) => known(row.launchState) === "resuming"))
    return "resuming";
  if (
    rows.every(
      (row) =>
        known(row.launchState) === "paused" &&
        known(row.observedState) === "paused",
    )
  )
    return "not_sending";
  if (rows.every((row) => known(row.launchState) === "stopped"))
    return "stopped";
  if (
    rows.every(
      (row) =>
        ["created", "paused"].includes(known(row.launchState) ?? "") &&
        ["waiting_window", "confirmed", "expired"].includes(
          known(row.authorization.state) ?? "",
        ),
    )
  )
    return "scheduled";
  return "launching";
}

export function toCampaignSendingStateView(
  state: CampaignSendingState,
  setupInboxes: readonly OutreachInboxView[] = [],
): CampaignSendingStateView {
  const providerInboxIds = new Set(
    state.providerCampaigns.map((provider) => provider.sendingInboxId),
  );
  return Object.freeze({
    ...state,
    aggregateState: aggregateCampaignSendingState(state),
    mailboxes: Object.freeze([
      ...state.providerCampaigns.map((value) =>
        Object.freeze({ kind: "provider" as const, value }),
      ),
      ...setupInboxes
        .filter((inbox) => !providerInboxIds.has(inbox.id))
        .map((value) => Object.freeze({ kind: "setup" as const, value })),
    ]),
  });
}

export function withSendingSetupMailboxes(
  view: CampaignSendingStateView,
  setupInboxes: readonly OutreachInboxView[],
): CampaignSendingStateView {
  const providerInboxIds = new Set(
    view.providerCampaigns.map((provider) => provider.sendingInboxId),
  );
  return Object.freeze({
    ...view,
    mailboxes: Object.freeze([
      ...view.providerCampaigns.map((value) =>
        Object.freeze({ kind: "provider" as const, value }),
      ),
      ...setupInboxes
        .filter((inbox) => !providerInboxIds.has(inbox.id))
        .map((value) => Object.freeze({ kind: "setup" as const, value })),
    ]),
  });
}
