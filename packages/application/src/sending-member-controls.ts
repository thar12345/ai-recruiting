const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export type StopEnrollmentCommand = Readonly<{
  actorMemberId: string;
  actorAuthUserId: string;
  roleId: string;
  enrollmentId: string;
  correlationId: string;
}>;
export type StopEnrollmentResult =
  | Readonly<{
      outcome: "stop_requested";
      enrollmentId: string;
      transitionId: string;
    }>
  | Readonly<{ outcome: "not_stoppable" | "not_found" | "unavailable" }>;
export interface StopEnrollmentPort {
  stopEnrollment(command: StopEnrollmentCommand): Promise<StopEnrollmentResult>;
}
export type ResumeEnrollmentResult =
  | Readonly<{
      outcome: "resume_requested";
      enrollmentId: string;
      transitionId: string;
    }>
  | Readonly<{
      outcome:
        | "mailbox_not_releasable"
        | "held"
        | "not_paused"
        | "not_found"
        | "unavailable";
    }>;
export interface ResumeEnrollmentPort {
  resumeEnrollment(
    command: StopEnrollmentCommand,
  ): Promise<ResumeEnrollmentResult>;
}
export type ReassignEnrollmentCommand = Omit<StopEnrollmentCommand, "roleId"> &
  Readonly<{ targetInboxId: string; acknowledged: boolean }>;
export type ReassignEnrollmentResult = Readonly<{
  outcome:
    | "reassign_requested"
    | "acknowledgement_required"
    | "mailbox_not_releasable"
    | "not_paused_unusable"
    | "capability_unavailable"
    | "not_found"
    | "unavailable";
}>;
export interface ReassignEnrollmentPort {
  reassignEnrollment(
    command: ReassignEnrollmentCommand,
  ): Promise<ReassignEnrollmentResult>;
}
export type ResumeMailboxSendsCommand = Readonly<{
  actorMemberId: string;
  actorAuthUserId: string;
  sendingInboxId: string;
  correlationId: string;
}>;
export type ResumeMailboxSendsResult =
  | Readonly<{
      outcome: "resume_requested";
      sendingInboxId: string;
      transitionId: string | null;
      resumeTransitionCount: number;
      waitingCandidateCount: number;
    }>
  | Readonly<{ outcome: "not_halted" | "not_found" | "unavailable" }>;
export interface ResumeMailboxSendsPort {
  resumeMailboxSends(
    command: ResumeMailboxSendsCommand,
  ): Promise<ResumeMailboxSendsResult>;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}
function exact(value: Record<string, unknown>, keys: readonly string[]) {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
function uuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

export function parseStopEnrollmentCommand(
  value: unknown,
): StopEnrollmentCommand | null {
  const item = record(value);
  if (
    item === null ||
    !exact(item, [
      "actorMemberId",
      "actorAuthUserId",
      "roleId",
      "enrollmentId",
      "correlationId",
    ]) ||
    !uuid(item.actorMemberId) ||
    !uuid(item.actorAuthUserId) ||
    !uuid(item.roleId) ||
    !uuid(item.enrollmentId) ||
    !uuid(item.correlationId)
  )
    return null;
  return Object.freeze({
    actorMemberId: item.actorMemberId,
    actorAuthUserId: item.actorAuthUserId,
    roleId: item.roleId,
    enrollmentId: item.enrollmentId,
    correlationId: item.correlationId,
  });
}

export function parseStopEnrollmentResult(
  value: unknown,
): StopEnrollmentResult | null {
  const item = record(value);
  if (item === null || typeof item.outcome !== "string") return null;
  if (
    item.outcome === "not_stoppable" ||
    item.outcome === "not_found" ||
    item.outcome === "unavailable"
  )
    return exact(item, ["outcome"])
      ? Object.freeze({ outcome: item.outcome })
      : null;
  return item.outcome === "stop_requested" &&
    exact(item, ["outcome", "enrollmentId", "transitionId"]) &&
    uuid(item.enrollmentId) &&
    uuid(item.transitionId)
    ? Object.freeze({
        outcome: item.outcome,
        enrollmentId: item.enrollmentId,
        transitionId: item.transitionId,
      })
    : null;
}

export function parseResumeEnrollmentResult(
  value: unknown,
): ResumeEnrollmentResult | null {
  const item = record(value);
  if (item === null || typeof item.outcome !== "string") return null;
  if (
    [
      "mailbox_not_releasable",
      "held",
      "not_paused",
      "not_found",
      "unavailable",
    ].includes(item.outcome)
  )
    return exact(item, ["outcome"])
      ? (Object.freeze({ outcome: item.outcome }) as ResumeEnrollmentResult)
      : null;
  return item.outcome === "resume_requested" &&
    exact(item, ["outcome", "enrollmentId", "transitionId"]) &&
    uuid(item.enrollmentId) &&
    uuid(item.transitionId)
    ? Object.freeze({
        outcome: "resume_requested" as const,
        enrollmentId: item.enrollmentId,
        transitionId: item.transitionId,
      })
    : null;
}

export function parseReassignEnrollmentCommand(
  value: unknown,
): ReassignEnrollmentCommand | null {
  const item = record(value);
  if (
    item === null ||
    !exact(item, [
      "actorMemberId",
      "actorAuthUserId",
      "enrollmentId",
      "correlationId",
      "targetInboxId",
      "acknowledged",
    ]) ||
    !uuid(item.actorMemberId) ||
    !uuid(item.actorAuthUserId) ||
    !uuid(item.enrollmentId) ||
    !uuid(item.correlationId) ||
    !uuid(item.targetInboxId) ||
    typeof item.acknowledged !== "boolean"
  )
    return null;
  return Object.freeze({
    actorMemberId: item.actorMemberId,
    actorAuthUserId: item.actorAuthUserId,
    enrollmentId: item.enrollmentId,
    correlationId: item.correlationId,
    targetInboxId: item.targetInboxId,
    acknowledged: item.acknowledged,
  });
}

export function parseReassignEnrollmentResult(
  value: unknown,
): ReassignEnrollmentResult | null {
  const item = record(value);
  const outcomes = [
    "reassign_requested",
    "acknowledgement_required",
    "mailbox_not_releasable",
    "not_paused_unusable",
    "capability_unavailable",
    "not_found",
    "unavailable",
  ];
  return item !== null &&
    exact(item, ["outcome"]) &&
    typeof item.outcome === "string" &&
    outcomes.includes(item.outcome)
    ? (Object.freeze({ outcome: item.outcome }) as ReassignEnrollmentResult)
    : null;
}

export function parseResumeMailboxSendsCommand(
  value: unknown,
): ResumeMailboxSendsCommand | null {
  const item = record(value);
  if (
    item === null ||
    !exact(item, [
      "actorMemberId",
      "actorAuthUserId",
      "sendingInboxId",
      "correlationId",
    ]) ||
    !uuid(item.actorMemberId) ||
    !uuid(item.actorAuthUserId) ||
    !uuid(item.sendingInboxId) ||
    !uuid(item.correlationId)
  )
    return null;
  return Object.freeze({
    actorMemberId: item.actorMemberId,
    actorAuthUserId: item.actorAuthUserId,
    sendingInboxId: item.sendingInboxId,
    correlationId: item.correlationId,
  });
}

export function parseResumeMailboxSendsResult(
  value: unknown,
): ResumeMailboxSendsResult | null {
  const item = record(value);
  if (item === null || typeof item.outcome !== "string") return null;
  if (["not_halted", "not_found", "unavailable"].includes(item.outcome))
    return exact(item, ["outcome"])
      ? (Object.freeze({ outcome: item.outcome }) as ResumeMailboxSendsResult)
      : null;
  return item.outcome === "resume_requested" &&
    exact(item, [
      "outcome",
      "sendingInboxId",
      "transitionId",
      "resumeTransitionCount",
      "waitingCandidateCount",
    ]) &&
    uuid(item.sendingInboxId) &&
    (item.transitionId === null || uuid(item.transitionId)) &&
    typeof item.resumeTransitionCount === "number" &&
    Number.isSafeInteger(item.resumeTransitionCount) &&
    item.resumeTransitionCount >= 0 &&
    typeof item.waitingCandidateCount === "number" &&
    Number.isSafeInteger(item.waitingCandidateCount) &&
    item.waitingCandidateCount >= 0
    ? Object.freeze({
        outcome: "resume_requested" as const,
        sendingInboxId: item.sendingInboxId,
        transitionId: item.transitionId as string | null,
        resumeTransitionCount: item.resumeTransitionCount,
        waitingCandidateCount: item.waitingCandidateCount,
      })
    : null;
}
