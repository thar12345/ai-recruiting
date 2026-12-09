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

function hasUnknownVocabulary(row: ProviderCampaignLaunchProgress) {
  return (
    row.launchState.kind === "unknown" ||
    row.desiredState.kind === "unknown" ||
    row.observedState?.kind === "unknown" ||
    row.authorization.state.kind === "unknown" ||
    row.latestTransition?.kind.kind === "unknown" ||
    row.latestTransition?.step.kind === "unknown" ||
    row.latestTransition?.state.kind === "unknown"
  );
}

// A provider campaign exists, recovery still reads it back, and no activation
// is in flight. Recovery stops reading failed and stopped launches back.
const stopObservableLaunchStates = new Set([
  "created",
  "live",
  "pausing",
  "paused",
]);
const stopDirectionTransitionKinds = new Set(["pause", "stop", "halt"]);

/**
 * Archiving a Role makes no provider call, so only Instantly's readback can
 * show that a mailbox's campaign cannot send: Paused, or Completed (stored as
 * `stopped`). `currentEvidence.statusReadback` means recovery recorded that
 * status from a read fetched after the current desired generation was in force,
 * and its newest mapped read is at most an hour old, so a stop lapses back to
 * waiting once Instantly cannot be read. It is required even when
 * `currentEvidence.generation` is current, because
 * recovery can also confirm a generation from a readback. A stale generation
 * still needs a pause, stop or halt as its newest intent. Returns the observed
 * stop, or null.
 */
export function observedProviderCampaignStop(
  row: ProviderCampaignLaunchProgress,
): "paused" | "stopped" | null {
  if (hasUnknownVocabulary(row)) return null;
  const observedState = known(row.observedState);
  if (observedState !== "paused" && observedState !== "stopped") return null;
  if (!stopObservableLaunchStates.has(known(row.launchState) ?? ""))
    return null;
  if (!row.currentEvidence.statusReadback) return null;
  const transition = row.latestTransition;
  if (transition === null)
    return row.currentEvidence.generation ? observedState : null;
  const kind = known(transition.kind) ?? "";
  const state = known(transition.state);
  if (state === "ambiguous") return null;
  const stopping = stopDirectionTransitionKinds.has(kind);
  if (!stopping && (state === "pending" || state === "running")) return null;
  return row.currentEvidence.generation || stopping ? observedState : null;
}

/** How long `private.load_campaign_sending_state_v3` counts an Instantly readback. */
const statusReadbackLifetimeMilliseconds = 3_600_000;

/**
 * Milliseconds after this read until its oldest current Instantly readback is
 * an hour old, when a confirmed stop lapses. The read time is capped at the
 * database clock and `observedAt` is the database's, so the browser's clock
 * plays no part. Null when no provider campaign has current readback evidence.
 */
export function statusReadbackLapseMilliseconds(
  view: Pick<CampaignSendingStateView, "observedAt" | "providerCampaigns">,
): number | null {
  const reads = view.providerCampaigns.flatMap((row) =>
    row.currentEvidence.statusReadback && row.lastStatusReadAt !== null
      ? [Date.parse(row.lastStatusReadAt)]
      : [],
  );
  if (reads.length === 0) return null;
  return Math.max(
    0,
    Math.min(...reads) +
      statusReadbackLifetimeMilliseconds -
      Date.parse(view.observedAt),
  );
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
  if (rows.some(hasUnknownVocabulary)) return "unknown";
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
