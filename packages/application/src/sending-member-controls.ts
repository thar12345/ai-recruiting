const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export type StopEnrollmentCommand = Readonly<{
  actorMemberId: string;
  actorAuthUserId: string;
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
      "enrollmentId",
      "correlationId",
    ]) ||
    !uuid(item.actorMemberId) ||
    !uuid(item.actorAuthUserId) ||
    !uuid(item.enrollmentId) ||
    !uuid(item.correlationId)
  )
    return null;
  return Object.freeze({
    actorMemberId: item.actorMemberId,
    actorAuthUserId: item.actorAuthUserId,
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
