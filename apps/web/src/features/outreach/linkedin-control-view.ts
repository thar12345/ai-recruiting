import type {
  LinkedInControlExecutionState,
  LinkedInControlExecutionView,
  LinkedInControlOperation,
  LinkedInControlOperatorReason,
  LinkedInControlUnknownReason,
} from "@provena/application";
import type { LinkedInSequenceData } from "./linkedin-sequence-view";

/**
 * What the screen may claim about one HeyReach control. None of these states
 * says queued provider contact was cancelled: the processor only records an
 * acknowledgement or a readback, and quiescence is always unproven.
 */
export type LinkedInControlProgress =
  | "requested"
  | "retrying"
  | "sent"
  | "acknowledged"
  | "observed_paused"
  | "observed_inactive"
  | "contradiction"
  | "unknown"
  | "no_remote_resource"
  | "needs_review";

export type LinkedInControlExecutionItem = Readonly<{
  executionId: string;
  operation: LinkedInControlOperation;
  /** Null only for stop work whose original stage was never resolved. */
  stageId: string | null;
  enrollmentId: string | null;
  progress: LinkedInControlProgress;
  unknownReason: LinkedInControlUnknownReason | null;
  operatorReason: LinkedInControlOperatorReason | null;
}>;

/** Stop executions the door counts instead of listing. Not cancellation
 * proof. */
export type LinkedInSummarizedStops = Readonly<{
  observedPaused: number;
  observedInactive: number;
  noRemoteResource: number;
}>;

export type LinkedInControlExecutionsView =
  | Readonly<{
      status: "ready";
      items: readonly LinkedInControlExecutionItem[];
      pendingPauseIntentCount: number;
      summarizedStops: LinkedInSummarizedStops;
      reviewFingerprint: string;
    }>
  | Readonly<{ status: "unavailable" }>;

/** What activation must echo: the reviewed sequence version and sender the
 * page showed. Null while the sequence has no current client review. */
export type LinkedInActivationContext = Readonly<{
  versionId: string;
  senderContextId: string;
  lockVersion: string;
}>;

export function linkedInActivationContext(
  sequence: LinkedInSequenceData,
): LinkedInActivationContext | null {
  if (sequence.status !== "ready") return null;
  const { currentVersionId, reviewedVersionId, lockVersion, sender } =
    sequence.view;
  if (
    currentVersionId === null ||
    currentVersionId !== reviewedVersionId ||
    lockVersion === null ||
    sender === null
  )
    return null;
  return {
    versionId: currentVersionId,
    senderContextId: sender.id,
    lockVersion,
  };
}

export type LinkedInControlData =
  | Readonly<{
      status: "ready";
      view: Readonly<{
        generation: number | null;
        enabled: boolean;
        pauseKind: "manual_pause" | "role_archived" | null;
        pausedAt: string | null;
        executions: LinkedInControlExecutionsView;
      }>;
    }>
  | Readonly<{ status: "unavailable" | "not_found" }>;

const progressByState: Readonly<
  Record<LinkedInControlExecutionState, LinkedInControlProgress>
> = {
  requested: "requested",
  claimed: "requested",
  dispatching: "sent",
  acknowledged: "acknowledged",
  observed_paused: "observed_paused",
  observed_inactive: "observed_inactive",
  observed_contradiction: "contradiction",
  unknown: "unknown",
  no_remote_resource: "no_remote_resource",
  operator_required: "needs_review",
};
const unknownReasons = new Set<string>([
  "mutation_unresolved",
  "read_unavailable",
  "scope_mismatch",
  "lead_not_visible",
  "member_unresolved",
] satisfies LinkedInControlUnknownReason[]);
const operatorReasons = new Set<string>([
  "participation_unresolved",
  "stage_resource_unknown",
  "provider_not_found",
  "provider_rejected",
  "unauthorized_exhausted",
  "spec_unbuildable",
  "contradiction_exhausted",
  "unknown_exhausted",
] satisfies LinkedInControlOperatorReason[]);

/**
 * A re-claim after an acknowledgement, an expired lease or a retryable
 * failure returns to requested/claimed with dispatch evidence kept; such work
 * may already have reached HeyReach and is never described as unsent.
 */
function progressOf(
  execution: LinkedInControlExecutionView,
): LinkedInControlProgress | undefined {
  if (!Object.hasOwn(progressByState, execution.state)) return undefined;
  const progress = progressByState[execution.state];
  return progress === "requested" &&
    (execution.possibleDispatchAt !== null || execution.acknowledgedAt !== null)
    ? "retrying"
    : progress;
}
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Projects the database read model. Any state, operation, reason or count
 * this build does not recognize makes the whole read unavailable rather than
 * guessing a reassuring label, so Resume is never offered against an unread
 * state.
 */
export function linkedInControlExecutionsView(
  read: Readonly<{
    executions: readonly LinkedInControlExecutionView[];
    pendingPauseIntentCount: number;
    summarizedStops: LinkedInSummarizedStops;
    reviewFingerprint: string;
  }>,
): LinkedInControlExecutionsView {
  const { executions, pendingPauseIntentCount, summarizedStops } = read;
  if (
    !isCount(pendingPauseIntentCount) ||
    !isCount(summarizedStops.observedPaused) ||
    !isCount(summarizedStops.observedInactive) ||
    !isCount(summarizedStops.noRemoteResource)
  )
    return { status: "unavailable" };
  const items: LinkedInControlExecutionItem[] = [];
  for (const execution of executions) {
    const progress = progressOf(execution);
    if (
      progress === undefined ||
      (execution.operation !== "pause_campaign" &&
        execution.operation !== "stop_lead") ||
      (execution.operation === "stop_lead") !==
        (execution.enrollmentId !== null) ||
      (execution.operation === "pause_campaign" &&
        execution.stageId === null) ||
      (execution.stageId === null && progress !== "needs_review") ||
      (execution.unknownReason !== null &&
        !unknownReasons.has(execution.unknownReason)) ||
      (execution.operatorReason !== null &&
        !operatorReasons.has(execution.operatorReason)) ||
      (progress === "unknown" && execution.unknownReason === null) ||
      (progress === "needs_review" && execution.operatorReason === null)
    )
      return { status: "unavailable" };
    items.push({
      executionId: execution.executionId,
      operation: execution.operation,
      stageId: execution.stageId,
      enrollmentId: execution.enrollmentId,
      progress,
      unknownReason: progress === "unknown" ? execution.unknownReason : null,
      operatorReason:
        progress === "needs_review" ? execution.operatorReason : null,
    });
  }
  return {
    status: "ready",
    items,
    pendingPauseIntentCount,
    summarizedStops: {
      observedPaused: summarizedStops.observedPaused,
      observedInactive: summarizedStops.observedInactive,
      noRemoteResource: summarizedStops.noRemoteResource,
    },
    reviewFingerprint: read.reviewFingerprint,
  };
}

/** Listed items a Member reviews before Resume: everything HeyReach has not
 * shown as paused and that was not proven to have no HeyReach resource. */
export function linkedInControlReviewItems(
  items: readonly LinkedInControlExecutionItem[],
): readonly LinkedInControlExecutionItem[] {
  return items.filter(
    (item) =>
      item.progress !== "observed_paused" &&
      item.progress !== "no_remote_resource",
  );
}

export type LinkedInResumeAvailability =
  | Readonly<{ kind: "hidden" }>
  | Readonly<{
      kind: "blocked";
      reason: "pending_intents" | "in_flight" | "review_unavailable";
    }>
  | Readonly<{
      kind: "available";
      generation: number;
      reviewFingerprint: string;
      reviewItems: readonly LinkedInControlExecutionItem[];
      summarizedInactiveStops: number;
    }>;

/**
 * Resume exists only for a Member's manual pause; archived roles never offer
 * it. It mirrors the Resume door's refusals: pause intents not yet
 * materialized, and open pause executions that are requested, claimed,
 * dispatching, acknowledged, unknown or contradicted.
 */
export function linkedInResumeAvailability(
  data: LinkedInControlData,
): LinkedInResumeAvailability {
  if (
    data.status !== "ready" ||
    data.view.generation === null ||
    data.view.pauseKind !== "manual_pause"
  )
    return { kind: "hidden" };
  const executions = data.view.executions;
  if (executions.status !== "ready")
    return { kind: "blocked", reason: "review_unavailable" };
  if (executions.pendingPauseIntentCount > 0)
    return { kind: "blocked", reason: "pending_intents" };
  if (
    executions.items.some(
      (item) =>
        item.operation === "pause_campaign" &&
        (item.progress === "requested" ||
          item.progress === "retrying" ||
          item.progress === "sent" ||
          item.progress === "acknowledged" ||
          item.progress === "unknown" ||
          item.progress === "contradiction"),
    )
  )
    return { kind: "blocked", reason: "in_flight" };
  return {
    kind: "available",
    generation: data.view.generation,
    reviewFingerprint: executions.reviewFingerprint,
    reviewItems: linkedInControlReviewItems(executions.items),
    summarizedInactiveStops: executions.summarizedStops.observedInactive,
  };
}

export function linkedInEnrollmentControlItems(
  data: LinkedInControlData,
): readonly LinkedInControlExecutionItem[] {
  return data.status === "ready" && data.view.executions.status === "ready"
    ? data.view.executions.items.filter((item) => item.enrollmentId !== null)
    : [];
}
