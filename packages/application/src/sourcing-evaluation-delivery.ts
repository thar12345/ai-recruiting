const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function recordWithExactKeys(
  value: unknown,
  expectedKeys: readonly string[],
): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const keys = Object.keys(value).sort();
  return (
    keys.length === expectedKeys.length &&
    [...expectedKeys]
      .sort()
      .every((expected, index) => keys[index] === expected)
  );
}

function natural(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

function positiveNatural(value: unknown): value is number {
  return natural(value) && value > 0;
}

export type SourcingEvaluationDeliveryTarget = Readonly<{
  correlationId: string;
  deliveryOrdinal: number;
  generation: number;
  roleId: string;
  sourcingRunId: string;
  workItemId: string;
}>;

export function parseSourcingEvaluationDeliveryTarget(
  value: unknown,
): SourcingEvaluationDeliveryTarget | null {
  if (
    !recordWithExactKeys(value, [
      "correlationId",
      "deliveryOrdinal",
      "generation",
      "roleId",
      "sourcingRunId",
      "workItemId",
    ]) ||
    !uuidPattern.test(String(value.correlationId)) ||
    !natural(value.deliveryOrdinal) ||
    !positiveNatural(value.generation) ||
    !uuidPattern.test(String(value.roleId)) ||
    !uuidPattern.test(String(value.sourcingRunId)) ||
    !uuidPattern.test(String(value.workItemId))
  )
    return null;
  return {
    correlationId: String(value.correlationId),
    deliveryOrdinal: value.deliveryOrdinal,
    generation: value.generation,
    roleId: String(value.roleId),
    sourcingRunId: String(value.sourcingRunId),
    workItemId: String(value.workItemId),
  };
}

/** Stable across transport replay; an authorized redelivery gets a new ordinal. */
export function sourcingEvaluationDeliveryId(
  value: SourcingEvaluationDeliveryTarget,
): string | null {
  const target = parseSourcingEvaluationDeliveryTarget(value);
  return target === null
    ? null
    : `sourcing-evaluation:${target.workItemId}:${target.generation}:${target.deliveryOrdinal}`;
}

export type LoadSourcingEvaluationDeliveryPageCommand = Readonly<{
  afterWorkItemId: string | null;
  correlationId: string;
  expectedCompletionRevision: number;
  maximumRows: 50;
  sourcingRunId: string;
}>;

export type LoadSourcingEvaluationDeliveryPageResult =
  | Readonly<{
      completionRevision: number;
      deliveries: readonly SourcingEvaluationDeliveryTarget[];
      nextWorkItemId: string | null;
      outcome: "ready";
    }>
  | Readonly<{ outcome: "stale" | "terminal" | "unavailable" }>;

export type ReserveSourcingEvaluationDeliveryResult =
  | Readonly<{
      outcome: "reserved";
      reservation: SourcingEvaluationDeliveryTarget;
    }>
  | Readonly<{
      outcome: "accepted" | "stale" | "terminal" | "unavailable";
    }>;

export type AcknowledgeSourcingEvaluationDeliveryResult = Readonly<{
  outcome: "acknowledged" | "replayed" | "stale";
}>;

export type MarkSourcingEvaluationDeliveryFailedResult = Readonly<{
  outcome: "accepted" | "dead_lettered" | "reconciliation_required" | "stale";
}>;

export interface SourcingEvaluationDeliveryStore {
  readonly acknowledgeSourcingEvaluationDelivery: (
    target: SourcingEvaluationDeliveryTarget,
  ) => Promise<AcknowledgeSourcingEvaluationDeliveryResult>;
  readonly loadSourcingEvaluationDeliveryPage: (
    command: LoadSourcingEvaluationDeliveryPageCommand,
  ) => Promise<LoadSourcingEvaluationDeliveryPageResult>;
  readonly markSourcingEvaluationDeliveryFailed: (
    target: SourcingEvaluationDeliveryTarget,
  ) => Promise<MarkSourcingEvaluationDeliveryFailedResult>;
  readonly reserveSourcingEvaluationDelivery: (
    target: SourcingEvaluationDeliveryTarget,
  ) => Promise<ReserveSourcingEvaluationDeliveryResult>;
}

export function parseLoadSourcingEvaluationDeliveryPageResult(
  value: unknown,
): LoadSourcingEvaluationDeliveryPageResult | null {
  if (
    recordWithExactKeys(value, ["outcome"]) &&
    (value.outcome === "stale" ||
      value.outcome === "terminal" ||
      value.outcome === "unavailable")
  )
    return { outcome: value.outcome };
  if (
    !recordWithExactKeys(value, [
      "completionRevision",
      "deliveries",
      "nextWorkItemId",
      "outcome",
    ]) ||
    value.outcome !== "ready" ||
    !positiveNatural(value.completionRevision) ||
    !Array.isArray(value.deliveries) ||
    value.deliveries.length > 50 ||
    !(
      value.nextWorkItemId === null ||
      uuidPattern.test(String(value.nextWorkItemId))
    )
  )
    return null;
  const deliveries: SourcingEvaluationDeliveryTarget[] = [];
  const workIds = new Set<string>();
  for (const item of value.deliveries) {
    const parsed = parseSourcingEvaluationDeliveryTarget(item);
    if (parsed === null || workIds.has(parsed.workItemId)) return null;
    workIds.add(parsed.workItemId);
    deliveries.push(parsed);
  }
  return {
    completionRevision: value.completionRevision,
    deliveries,
    nextWorkItemId:
      value.nextWorkItemId === null ? null : String(value.nextWorkItemId),
    outcome: "ready",
  };
}

export function parseReserveSourcingEvaluationDeliveryResult(
  value: unknown,
): ReserveSourcingEvaluationDeliveryResult | null {
  if (
    recordWithExactKeys(value, ["outcome"]) &&
    (value.outcome === "accepted" ||
      value.outcome === "stale" ||
      value.outcome === "terminal" ||
      value.outcome === "unavailable")
  )
    return { outcome: value.outcome };
  if (
    !recordWithExactKeys(value, ["outcome", "reservation"]) ||
    value.outcome !== "reserved"
  )
    return null;
  const reservation = parseSourcingEvaluationDeliveryTarget(value.reservation);
  return reservation === null ? null : { outcome: "reserved", reservation };
}

export function parseAcknowledgeSourcingEvaluationDeliveryResult(
  value: unknown,
): AcknowledgeSourcingEvaluationDeliveryResult | null {
  return recordWithExactKeys(value, ["outcome"]) &&
    (value.outcome === "acknowledged" ||
      value.outcome === "replayed" ||
      value.outcome === "stale")
    ? { outcome: value.outcome }
    : null;
}

export function parseMarkSourcingEvaluationDeliveryFailedResult(
  value: unknown,
): MarkSourcingEvaluationDeliveryFailedResult | null {
  return recordWithExactKeys(value, ["outcome"]) &&
    (value.outcome === "accepted" ||
      value.outcome === "dead_lettered" ||
      value.outcome === "reconciliation_required" ||
      value.outcome === "stale")
    ? { outcome: value.outcome }
    : null;
}
