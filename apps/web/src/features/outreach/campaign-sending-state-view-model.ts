import type {
  CampaignSendingState,
  ProviderCampaignLaunchProgress,
} from "@provena/application";

export type CampaignSendingAggregateState =
  | "not_launched"
  | "launching"
  | "scheduled"
  | "live"
  | "partially_live"
  | "pausing"
  | "paused"
  | "resuming"
  | "stopped"
  | "failed"
  | "missing"
  | "waiting_for_evidence"
  | "unknown";

export type CampaignSendingStateView = Readonly<{
  roleId: string;
  campaignId: string | null;
  campaignStatus: CampaignSendingState["campaignStatus"];
  observedAt: string;
  aggregateState: CampaignSendingAggregateState;
  providerCampaigns: CampaignSendingState["providerCampaigns"];
}>;

function known(
  value:
    { kind: "known"; value: string } | { kind: "unknown"; raw: string } | null,
) {
  return value?.kind === "known" ? value.value : null;
}
function isLive(row: ProviderCampaignLaunchProgress) {
  return (
    known(row.launchState) === "live" &&
    known(row.desiredState) === "active" &&
    known(row.observedState) === "active" &&
    known(row.authorization.state) === "confirmed"
  );
}

export function aggregateCampaignSendingState(
  state: CampaignSendingState,
): CampaignSendingAggregateState {
  if (state.campaignId === null) return "not_launched";
  const rows = state.providerCampaigns;
  if (rows.length === 0) return "missing";
  if (
    rows.some(
      (row) =>
        row.launchState.kind === "unknown" ||
        row.desiredState.kind === "unknown" ||
        row.observedState?.kind === "unknown" ||
        row.authorization.state.kind === "unknown" ||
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
  const liveCount = rows.filter(isLive).length;
  if (liveCount === rows.length) return "live";
  if (liveCount > 0) return "partially_live";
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
    return "paused";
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
): CampaignSendingStateView {
  return Object.freeze({
    ...state,
    aggregateState: aggregateCampaignSendingState(state),
  });
}
