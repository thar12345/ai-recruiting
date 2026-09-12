import {
  parseSourcingEvaluationDeliveryTarget,
  type SourcingEvaluationDeliveryTarget,
} from "./sourcing-evaluation-delivery.ts";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function exactRecord(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const actual = Object.keys(value).sort();
  return (
    actual.length === keys.length &&
    [...keys].sort().every((key, index) => actual[index] === key)
  );
}

function natural(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

export type SourcingReceiptRecoveryTarget = Readonly<{
  correlationId: string;
  generation: number;
  /** Routes whose selected receipt still awaits ingestion, in route order. */
  routeOrdinals: readonly number[];
  sourcingRunId: string;
}>;

export type RecoverSourcingWorkCommand = Readonly<{
  correlationId: string;
  runLimit: number;
  workItemLimit: number;
}>;

export type RecoverSourcingWorkResult = Readonly<{
  deliveryReservations: readonly SourcingEvaluationDeliveryTarget[];
  receiptRuns: readonly SourcingReceiptRecoveryTarget[];
  runsExamined: number;
  workItemsExamined: number;
}>;

export interface SourcingRecoveryStore {
  readonly recoverSourcingWork: (
    command: RecoverSourcingWorkCommand,
  ) => Promise<RecoverSourcingWorkResult>;
}

export type ReconcileSourcingRunCommand = Readonly<{
  correlationId: string;
  sourcingRunId: string;
}>;

export type ReconcileSourcingRunResult =
  | Readonly<{
      completionRevision: number;
      countsChecksum: string | null;
      outcome: "reconciled";
      status:
        | "cancelled"
        | "completed"
        | "evaluating"
        | "failed"
        | "partially_completed";
    }>
  | Readonly<{ outcome: "not_found" | "stale" | "unavailable" }>;

export interface SourcingRunReconciliationStore {
  readonly reconcileSourcingRun: (
    command: ReconcileSourcingRunCommand,
  ) => Promise<ReconcileSourcingRunResult>;
}

/** Reconcile only committed work; the database owns status and completion revision. */
export async function reconcileSourcingRun(
  store: SourcingRunReconciliationStore,
  command: ReconcileSourcingRunCommand,
): Promise<ReconcileSourcingRunResult> {
  if (
    !exactRecord(command, ["correlationId", "sourcingRunId"]) ||
    !uuidPattern.test(command.correlationId) ||
    !uuidPattern.test(command.sourcingRunId)
  )
    return { outcome: "unavailable" };
  try {
    const result = await store.reconcileSourcingRun(command);
    if (
      exactRecord(result, ["outcome"]) &&
      (result.outcome === "not_found" ||
        result.outcome === "stale" ||
        result.outcome === "unavailable")
    )
      return { outcome: result.outcome };
    if (
      !exactRecord(result, [
        "completionRevision",
        "countsChecksum",
        "outcome",
        "status",
      ]) ||
      result.outcome !== "reconciled" ||
      !natural(result.completionRevision) ||
      result.completionRevision < 1 ||
      !(
        result.countsChecksum === null ||
        /^[0-9a-f]{64}$/u.test(result.countsChecksum)
      ) ||
      ![
        "cancelled",
        "completed",
        "evaluating",
        "failed",
        "partially_completed",
      ].includes(result.status)
    )
      return { outcome: "unavailable" };
    return result;
  } catch {
    return { outcome: "unavailable" };
  }
}

export function parseRecoverSourcingWorkResult(
  value: unknown,
): RecoverSourcingWorkResult | null {
  if (
    !exactRecord(value, [
      "deliveryReservations",
      "receiptRuns",
      "runsExamined",
      "workItemsExamined",
    ]) ||
    !natural(value.runsExamined) ||
    value.runsExamined > 100 ||
    !natural(value.workItemsExamined) ||
    value.workItemsExamined > 100 ||
    !Array.isArray(value.receiptRuns) ||
    value.receiptRuns.length > value.runsExamined ||
    !Array.isArray(value.deliveryReservations) ||
    value.deliveryReservations.length > value.workItemsExamined
  )
    return null;

  const receiptRuns: SourcingReceiptRecoveryTarget[] = [];
  const runIds = new Set<string>();
  for (const item of value.receiptRuns) {
    if (
      !exactRecord(item, [
        "correlationId",
        "generation",
        "routeOrdinals",
        "sourcingRunId",
      ]) ||
      !uuidPattern.test(String(item.correlationId)) ||
      !natural(item.generation) ||
      item.generation < 1 ||
      !Array.isArray(item.routeOrdinals) ||
      item.routeOrdinals.length > 4 ||
      !item.routeOrdinals.every(
        (ordinal, index, ordinals) =>
          natural(ordinal) &&
          ordinal < 4 &&
          (index === 0 || ordinal > Number(ordinals[index - 1])),
      ) ||
      !uuidPattern.test(String(item.sourcingRunId)) ||
      runIds.has(String(item.sourcingRunId))
    )
      return null;
    runIds.add(String(item.sourcingRunId));
    receiptRuns.push({
      correlationId: String(item.correlationId),
      generation: item.generation,
      routeOrdinals: Object.freeze([...(item.routeOrdinals as number[])]),
      sourcingRunId: String(item.sourcingRunId),
    });
  }

  const deliveryReservations: SourcingEvaluationDeliveryTarget[] = [];
  const workIds = new Set<string>();
  for (const item of value.deliveryReservations) {
    const parsed = parseSourcingEvaluationDeliveryTarget(item);
    if (parsed === null || workIds.has(parsed.workItemId)) return null;
    workIds.add(parsed.workItemId);
    deliveryReservations.push(parsed);
  }

  return {
    deliveryReservations,
    receiptRuns,
    runsExamined: value.runsExamined,
    workItemsExamined: value.workItemsExamined,
  };
}
