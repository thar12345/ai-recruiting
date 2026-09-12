import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  parseRecoverSourcingWorkResult,
  reconcileSourcingRun,
  surfaceSourcingRunResults,
  type SourcingEvaluationDeliveryStore,
  type SourcingRecoveryStore,
  type SourcingRunReconciliationStore,
} from "@provena/application";

import {
  deliverSourcingEvaluation,
  type SourcingEvaluationDeliveryOutcome,
  type SourcingEvaluationDeliverySteps,
} from "./sourcing-evaluation-delivery";
import type { SourcingRunExecutionStore } from "./execute-sourcing-run";

const sourcingRecoveryRequestedTrigger = Object.freeze({
  event: "provena/sourcing.reconcile.requested.v1",
});

type ReceiptStore = Pick<
  SourcingRunExecutionStore,
  | "ingestSourcingSearchReceiptChunk"
  | "loadSourcingSearchReceipt"
  | "surfaceSourcingRunResults"
>;

export type A5SourcingRecoveryStore = SourcingRecoveryStore &
  SourcingEvaluationDeliveryStore &
  SourcingRunReconciliationStore &
  ReceiptStore;

export type A5SourcingRecoverySummary = Readonly<{
  accepted: number;
  acceptedAckUnknown: number;
  acknowledged: number;
  outcome: "completed" | "unavailable";
  receiptRunsResumed: number;
  runsExamined: number;
  runsReconciled: number;
  stale: number;
  terminal: number;
  unavailable: number;
  workItemsExamined: number;
}>;

async function resumePersistedReceipt(
  store: ReceiptStore,
  steps: SourcingEvaluationDeliverySteps,
  target: Readonly<{
    correlationId: string;
    generation: number;
    routeOrdinals: readonly number[];
    sourcingRunId: string;
  }>,
  index: number,
): Promise<"resumed" | "stale" | "unavailable"> {
  const command = {
    correlationId: target.correlationId,
    expectedGeneration: target.generation,
    sourcingRunId: target.sourcingRunId,
  };
  for (const routeOrdinal of target.routeOrdinals) {
    const routeCommand = { ...command, routeOrdinal };
    // Route 0 keeps the step names recorded before routes existed.
    const route = routeOrdinal === 0 ? "" : `r${routeOrdinal}-`;
    let receipt: Awaited<
      ReturnType<SourcingRunExecutionStore["loadSourcingSearchReceipt"]>
    >;
    try {
      receipt = (await steps.run(
        `recover-sourcing-receipt-${index}-${route}${target.sourcingRunId}`,
        () => store.loadSourcingSearchReceipt(routeCommand),
      )) as typeof receipt;
    } catch {
      return "unavailable";
    }
    if (receipt.outcome === "stale" || receipt.outcome === "not_found")
      return "stale";
    if (receipt.outcome === "pending" || receipt.outcome === "unavailable")
      return "unavailable";
    if (receipt.outcome !== "ready") continue;

    let completed = false;
    for (let chunk = 0; chunk < 11; chunk += 1) {
      let progress: Awaited<
        ReturnType<
          SourcingRunExecutionStore["ingestSourcingSearchReceiptChunk"]
        >
      >;
      try {
        progress = (await steps.run(
          `recover-sourcing-ingestion-${index}-${route}${chunk}-${target.sourcingRunId}`,
          () =>
            store.ingestSourcingSearchReceiptChunk({
              ...routeCommand,
              maximumRows: 50,
            }),
        )) as typeof progress;
      } catch {
        return "unavailable";
      }
      if (progress.outcome === "completed") {
        completed = true;
        break;
      }
      if (progress.outcome !== "advanced")
        return progress.outcome === "stale" || progress.outcome === "not_found"
          ? "stale"
          : "unavailable";
    }
    if (!completed) return "unavailable";
  }

  for (let chunk = 0; chunk < 11; chunk += 1) {
    let surfaced: Awaited<ReturnType<typeof surfaceSourcingRunResults>>;
    try {
      surfaced = (await steps.run(
        `recover-sourcing-surface-${index}-${chunk}-${target.sourcingRunId}`,
        () =>
          surfaceSourcingRunResults(store, {
            ...command,
            maximumRows: 50,
          }),
      )) as typeof surfaced;
    } catch {
      return "unavailable";
    }
    if (surfaced.outcome === "completed") return "resumed";
    if (surfaced.outcome !== "advanced")
      return surfaced.outcome === "stale" || surfaced.outcome === "not_found"
        ? "stale"
        : "unavailable";
  }
  return "unavailable";
}

function increment(
  counts: Record<SourcingEvaluationDeliveryOutcome, number>,
  outcome: SourcingEvaluationDeliveryOutcome,
) {
  counts[outcome] += 1;
}

/** Bounded recovery of already persisted A5 intent; it never enters Search. */
export async function recoverA5SourcingWork(
  store: A5SourcingRecoveryStore,
  steps: SourcingEvaluationDeliverySteps,
  correlationId: string,
): Promise<A5SourcingRecoverySummary> {
  const unavailable = {
    accepted: 0,
    acceptedAckUnknown: 0,
    acknowledged: 0,
    outcome: "unavailable",
    receiptRunsResumed: 0,
    runsExamined: 0,
    runsReconciled: 0,
    stale: 0,
    terminal: 0,
    unavailable: 1,
    workItemsExamined: 0,
  } as const;
  try {
    const recovered = parseRecoverSourcingWorkResult(
      await steps.run("recover-a5-sourcing-work", async () => {
        try {
          return await store.recoverSourcingWork({
            correlationId,
            runLimit: 100,
            workItemLimit: 100,
          });
        } catch {
          return null;
        }
      }),
    );
    if (recovered === null) return unavailable;

    let receiptRunsResumed = 0;
    for (let index = 0; index < recovered.receiptRuns.length; index += 1) {
      const receipt = recovered.receiptRuns[index];
      if (
        receipt !== undefined &&
        (await resumePersistedReceipt(store, steps, receipt, index)) ===
          "resumed"
      )
        receiptRunsResumed += 1;
    }

    const counts: Record<SourcingEvaluationDeliveryOutcome, number> = {
      accepted: 0,
      accepted_ack_unknown: 0,
      acknowledged: 0,
      stale: 0,
      terminal: 0,
      unavailable: 0,
    };
    for (const reservation of recovered.deliveryReservations) {
      increment(
        counts,
        await deliverSourcingEvaluation(store, steps, reservation),
      );
    }
    const runs = new Map<string, string>();
    for (const receipt of recovered.receiptRuns)
      runs.set(receipt.sourcingRunId, receipt.correlationId);
    for (const reservation of recovered.deliveryReservations)
      runs.set(reservation.sourcingRunId, reservation.correlationId);
    let runsReconciled = 0;
    let reconciliationIndex = 0;
    for (const [sourcingRunId, runCorrelationId] of runs) {
      const state = await steps.run(
        `reconcile-recovered-sourcing-run-${reconciliationIndex}`,
        () =>
          reconcileSourcingRun(store, {
            correlationId: runCorrelationId,
            sourcingRunId,
          }),
      );
      if (
        typeof state === "object" &&
        state !== null &&
        "outcome" in state &&
        state.outcome !== "unavailable"
      )
        runsReconciled += 1;
      reconciliationIndex += 1;
    }
    return {
      accepted: counts.accepted,
      acceptedAckUnknown: counts.accepted_ack_unknown,
      acknowledged: counts.acknowledged,
      outcome: "completed",
      receiptRunsResumed,
      runsExamined: recovered.runsExamined,
      runsReconciled,
      stale: counts.stale,
      terminal: counts.terminal,
      unavailable: counts.unavailable,
      workItemsExamined: recovered.workItemsExamined,
    };
  } catch {
    return unavailable;
  }
}

export function createRecoverA5Sourcing(
  inngest: Inngest,
  store: A5SourcingRecoveryStore,
  dependencies: Readonly<{ correlationId: () => string }> = {
    correlationId: randomUUID,
  },
) {
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "recover-a5-sourcing-v1",
      name: "Recover persisted A5 sourcing work",
      retries: 8,
      triggers: [sourcingRecoveryRequestedTrigger, cron("*/2 * * * *")],
    },
    async ({ step }) =>
      recoverA5SourcingWork(store, step, dependencies.correlationId()),
  );
}
