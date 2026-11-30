/**
 * What started a context request. `refresh` is a Member asking for fresh
 * context. `follow_up` asks for what a Brain still lacks, and has two origins:
 * a build that found gaps (`queued_by` `brain_build`) and a Member's own
 * question (`member`). The database checks the same four values.
 */
export const contextRequestKinds = Object.freeze([
  "company_initial",
  "role_initial",
  "refresh",
  "follow_up",
] as const);

export type ContextRequestKind = (typeof contextRequestKinds)[number];

/**
 * Where a request is: queued until a connection reports, in_progress after the
 * first result or item, fulfilled once every ask has a result from some
 * connection, expired after its lifetime, cancelled when its Role or Company
 * was archived. The database checks the same five values.
 */
export const contextRequestStatuses = Object.freeze([
  "queued",
  "in_progress",
  "fulfilled",
  "expired",
  "cancelled",
] as const);

export type ContextRequestStatus = (typeof contextRequestStatuses)[number];

/** The statuses in which a request is still being worked on. */
export const contextRequestOpenStatuses = Object.freeze([
  "queued",
  "in_progress",
] as const);

/** What one connection reports about one ask. The database checks the same four values. */
export const contextAskOutcomes = Object.freeze([
  "found",
  "nothing_found",
  "source_unavailable",
  "declined",
] as const);

export type ContextAskOutcome = (typeof contextAskOutcomes)[number];

/** What queued a request. The database checks the same four values. */
export const contextRequestQueuedBy = Object.freeze([
  "client_connect",
  "member",
  "sweep",
  "brain_build",
] as const);

export type ContextRequestQueuedBy = (typeof contextRequestQueuedBy)[number];

export const contextRequestCancelReasons = Object.freeze([
  "role_archived",
  "company_archived",
] as const);

export type ContextRequestCancelReason =
  (typeof contextRequestCancelReasons)[number];

/** An open request expires this long after it was queued. */
export const contextRequestLifetimeDays = 14;
/** A fulfilled request can still be answered by connections that have not reported this long after. */
export const contextRequestAnswerableAfterFulfilledDays = 7;
/** Asks one report may carry. */
export const contextRequestResultsMaximum = 50;
/** Open asks one read returns. */
export const contextOpenAsksMaximum = 200;

const millisecondsPerDay = 86_400_000;

export function isContextRequestStatus(
  value: unknown,
): value is ContextRequestStatus {
  return (
    typeof value === "string" &&
    (contextRequestStatuses as readonly string[]).includes(value)
  );
}

export function contextRequestExpiresAt(queuedAt: Date): Date {
  return new Date(
    queuedAt.getTime() + contextRequestLifetimeDays * millisecondsPerDay,
  );
}

export type ContextRequestAnswerability = Readonly<{
  status: ContextRequestStatus;
  expiresAt: Date;
  fulfilledAt: Date | null;
}>;

/**
 * The first instant at which a request can no longer be answered, or null when
 * it never can. Time decides, not the stored status: a request past this is
 * closed whether or not anything has recorded it.
 */
export function contextRequestAnswerableUntil(
  request: ContextRequestAnswerability,
): Date | null {
  if (request.status === "queued" || request.status === "in_progress") {
    return request.expiresAt;
  }
  if (request.status === "fulfilled") {
    if (request.fulfilledAt === null) return null;
    return new Date(
      request.fulfilledAt.getTime() +
        contextRequestAnswerableAfterFulfilledDays * millisecondsPerDay,
    );
  }
  return null;
}

/** The end of the window is exclusive. */
export function isContextRequestAnswerable(
  request: ContextRequestAnswerability,
  now: Date,
): boolean {
  const until = contextRequestAnswerableUntil(request);
  return until !== null && now.getTime() < until.getTime();
}

export type ContextAskResultReport = Readonly<{
  askId: string;
  outcome: ContextAskOutcome;
}>;

export type NormalizedContextAskResults =
  | Readonly<{ ok: true; value: readonly ContextAskResultReport[] }>
  | Readonly<{ ok: false }>;

const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;

function isContextAskOutcome(value: unknown): value is ContextAskOutcome {
  return (
    typeof value === "string" &&
    (contextAskOutcomes as readonly string[]).includes(value)
  );
}

/**
 * One report of 1 to 50 results, each with exactly an ask id and an outcome,
 * and no ask twice. Anything else is refused whole, so a half-valid report
 * never writes.
 */
export function normalizeContextAskResults(
  raw: unknown,
): NormalizedContextAskResults {
  if (
    !Array.isArray(raw) ||
    raw.length < 1 ||
    raw.length > contextRequestResultsMaximum
  ) {
    return { ok: false };
  }
  const seen = new Set<string>();
  const value: ContextAskResultReport[] = [];
  for (const entry of raw as unknown[]) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return { ok: false };
    }
    const keys = Object.keys(entry);
    if (
      keys.length !== 2 ||
      !keys.includes("askId") ||
      !keys.includes("outcome")
    ) {
      return { ok: false };
    }
    const { askId, outcome } = entry as Record<string, unknown>;
    if (
      typeof askId !== "string" ||
      !uuidPattern.test(askId) ||
      !isContextAskOutcome(outcome) ||
      seen.has(askId)
    ) {
      return { ok: false };
    }
    seen.add(askId);
    value.push({ askId, outcome });
  }
  return { ok: true, value };
}
