import "server-only";

import { randomUUID } from "node:crypto";

import {
  loadSourcingRunSummary,
  type LoadSourcingRunPreparationResult,
  type LoadSourcingRunSummaryResult,
  type SourcingRunSummary,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { sourcingRunPolicyV1 } from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import type {
  SourcingRunControlView,
  SourcingRunSlotState,
  SourcingRunSummaryView,
} from "@/features/roles/sourcing-run/sourcing-run-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

function summaryView(
  summary: NonNullable<SourcingRunSummary["latestRun"]>,
): SourcingRunSummaryView {
  return Object.freeze({
    completedAt: summary.completedAt?.toISOString() ?? null,
    createdAt: summary.createdAt.toISOString(),
    failed: summary.failureCode !== null,
    netNewCount: summary.netNewCount,
    qualifiedCount: summary.qualifiedCount,
    requestedBatchSize: summary.requestedBatchSize,
    returnedCount: summary.returnedCount,
    runId: summary.id,
    runNumber: summary.runNumber,
    startedAt: summary.startedAt?.toISOString() ?? null,
    status: summary.status,
  });
}

function controlView(
  result: LoadSourcingRunPreparationResult,
): SourcingRunControlView {
  if (result.outcome !== "loaded") {
    return Object.freeze({ status: "unavailable" as const });
  }
  return Object.freeze({
    exactStrategy: result.preparation.strategy.identity,
    executionAvailable:
      result.preparation.executionPolicy.outcome === "available",
    feedback: result.preparation.feedbackReadiness,
    roleActive: result.preparation.roleActive,
    roleLockVersion: result.preparation.roleLockVersion,
    status: "loaded" as const,
  });
}

/** Load control/read projections independently; neither can hide the other. */
export async function loadSourcingRunPanelData(
  roleId: string,
): Promise<SourcingRunSlotState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  let database: Database | undefined;
  let preparation: LoadSourcingRunPreparationResult;
  let summary: LoadSourcingRunSummaryResult;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const command = Object.freeze({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    [preparation, summary] = await Promise.all([
      database
        .loadSourcingRunPreparation(command)
        .catch(() => Object.freeze({ outcome: "unavailable" as const })),
      loadSourcingRunSummary(database, command),
    ]);
  } catch {
    webLogger.error(
      { correlation_id: correlationId },
      "sourcing_run_panel_load_failed",
    );
    return Object.freeze({ correlationId, status: "unavailable" as const });
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (preparation.outcome === "forbidden" || summary.outcome === "forbidden") {
    redirect("/not-authorized");
  }
  if (preparation.outcome === "not_found" && summary.outcome === "not_found") {
    return Object.freeze({ status: "not_found" as const });
  }

  return Object.freeze({
    panel: Object.freeze({
      controls: controlView(preparation),
      policy: Object.freeze({
        batchSizes: Object.freeze([100, 200, 300, 400, 500]),
        defaultBatchSize: sourcingRunPolicyV1.requestedBatchSize.default,
        searchMilliCreditsPerProfile:
          sourcingRunPolicyV1.searchCost
            .initialReservedMilliCreditsPerRequestedProfile,
      }),
      summary:
        summary.outcome === "ready"
          ? Object.freeze({
              run:
                summary.latestRun === null
                  ? null
                  : summaryView(summary.latestRun),
              status: "loaded" as const,
            })
          : Object.freeze({ status: "unavailable" as const }),
    }),
    status: "loaded" as const,
  });
}
