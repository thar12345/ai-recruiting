import "server-only";

import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

import { randomUUID } from "node:crypto";

import {
  loadSourcingRunProgress,
  loadSourcingRunRetryQuote,
  loadSourcingRunRoutes,
  loadSourcingRunSummary,
  strategyCompanyCohortRouteLimits,
  type LoadSourcingRunPreparationResult,
  type LoadSourcingRunProgressResult,
  type LoadSourcingRunRetryQuoteResult,
  type LoadSourcingRunRoutesResult,
  type LoadSourcingRunSummaryResult,
  type SourcingRunProgress,
  type SourcingRunSummary,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  companyCohortPersonProbeRunMilliCredits,
  sourcingRunPolicyV1,
  strategyCompanyCohortPolicyV1,
  strategyFiltersV3Schema,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import type {
  SourcingRunControlView,
  SourcingRunLifecycleControlView,
  SourcingRunRoutesView,
  SourcingRunSlotState,
  SourcingRunSummaryView,
} from "@/features/roles/sourcing-run/sourcing-run-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

function summaryView(
  summary: NonNullable<SourcingRunSummary["latestRun"]>,
  progress: SourcingRunProgress,
): SourcingRunSummaryView {
  const counts = progress.counts;
  return Object.freeze({
    completedAt: summary.completedAt?.toISOString() ?? null,
    completion:
      progress.historicalCompletion === null
        ? null
        : Object.freeze({
            completedAt: progress.historicalCompletion.completedAt,
            countsChecksum: progress.historicalCompletion.countsChecksum,
            kind: progress.historicalCompletion.kind,
            revision: progress.historicalCompletion.completionRevision,
          }),
    cost: progress.costs,
    countsProvisional: progress.countsProvisional,
    createdAt: summary.createdAt.toISOString(),
    currentReviewability: progress.currentReviewable,
    // Progress is authoritative for lifecycle; summary failure detail only
    // explains that persisted status.
    failed:
      progress.status === "failed" ||
      progress.status === "cancelled" ||
      summary.failureCode !== null,
    failureCode: summary.failureCode,
    netNewCount: summary.netNewCount,
    progress: counts,
    progressChecksum: progress.progressChecksum,
    qualifiedCount: summary.qualifiedCount,
    requestedBatchSize: summary.requestedBatchSize,
    returnedCount: summary.returnedCount,
    runId: summary.id,
    runNumber: summary.runNumber,
    startedAt: summary.startedAt?.toISOString() ?? null,
    status: progress.status,
    workGeneration: progress.generation,
  });
}

function ineligibleRetryReason(progress: SourcingRunProgress) {
  if (
    progress.status === "completed" ||
    progress.status === "failed" ||
    progress.status === "cancelled"
  ) {
    return "run_terminal" as const;
  }
  if (progress.status !== "partially_completed") {
    return "no_missing_work" as const;
  }
  return "unavailable" as const;
}

function lifecycleView(
  progress: SourcingRunProgress,
  quote: LoadSourcingRunRetryQuoteResult | null,
): SourcingRunLifecycleControlView {
  const retryMissing =
    quote?.outcome === "available"
      ? Object.freeze({
          quote: Object.freeze({
            additionalScoringMilliUsd: quote.quote.additionalScoringMilliUsd,
            additionalSearchMilliCredits:
              quote.quote.additionalSearchMilliCredits,
            evaluationReplacementCount: quote.quote.evaluationReplacementCount,
            quoteChecksum: quote.quote.quoteChecksum,
            retainedUnknownScoringMilliUsd:
              quote.quote.retainedUnknownScoringMilliUsd,
            retainedUnknownSearchMilliCredits:
              quote.quote.retainedUnknownSearchMilliCredits,
            searchReplacementRequired: quote.quote.searchReplacementRequired,
          }),
          status: "eligible" as const,
        })
      : Object.freeze({
          eligibility:
            quote?.outcome === "not_retryable"
              ? "unavailable"
              : ineligibleRetryReason(progress),
          status: "ineligible" as const,
        });
  return Object.freeze({
    canCancel:
      progress.status === "queued" ||
      progress.status === "running" ||
      progress.status === "evaluating" ||
      progress.status === "partially_completed",
    canCloseWithFailures: progress.status === "partially_completed",
    expectedCompletionRevision: progress.completionRevision,
    expectedGeneration: progress.generation,
    expectedProgressChecksum: progress.progressChecksum,
    retryMissing,
  });
}

/**
 * The company cohort ceilings a Run pins for the exact Strategy's company
 * cohort routes, matching the database reservation: each route's Company
 * Search (`companyLimit × 30`) and its narrowed person-pool count (30).
 */
function cohortCompanySearchMilliCredits(content: unknown): number {
  const filters =
    typeof content === "object" && content !== null
      ? (content as { filters?: unknown }).filters
      : undefined;
  const parsed = strategyFiltersV3Schema.safeParse(filters);
  if (!parsed.success) return 0;
  const companyLimits = strategyCompanyCohortRouteLimits(parsed.data);
  return (
    companyLimits.reduce(
      (total, companyLimit) =>
        total +
        companyLimit * strategyCompanyCohortPolicyV1.milliCreditsPerCompany,
      0,
    ) + companyCohortPersonProbeRunMilliCredits(companyLimits.length)
  );
}

function controlView(
  result: LoadSourcingRunPreparationResult,
): SourcingRunControlView {
  if (result.outcome !== "loaded") {
    return Object.freeze({ status: "unavailable" as const });
  }
  return Object.freeze({
    cohortCompanySearchMilliCredits: cohortCompanySearchMilliCredits(
      result.preparation.strategy.content,
    ),
    exactStrategy: result.preparation.strategy.identity,
    executionAvailable:
      result.preparation.executionPolicy.outcome === "available",
    scoringReservationMilliUsdPerCandidate:
      result.preparation.executionPolicy.outcome === "available"
        ? result.preparation.executionPolicy
            .scoringReservationMilliUsdPerCandidate
        : null,
    feedback: result.preparation.feedbackReadiness,
    roleActive: result.preparation.roleActive,
    roleLockVersion: result.preparation.roleLockVersion,
    status: "loaded" as const,
  });
}

function routesView(
  result: LoadSourcingRunRoutesResult | null,
): SourcingRunRoutesView {
  if (result === null) return Object.freeze({ status: "none" as const });
  if (result.outcome !== "available") {
    return Object.freeze({ status: "unavailable" as const });
  }
  return Object.freeze({ routes: result.routes, status: "loaded" as const });
}

/** Load control/read projections independently; neither can hide the other. */
export async function loadSourcingRunPanelData(
  roleId: string,
): Promise<SourcingRunSlotState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  let database: Database | undefined;
  let preparation: LoadSourcingRunPreparationResult;
  let progress: LoadSourcingRunProgressResult | null = null;
  let quote: LoadSourcingRunRetryQuoteResult | null = null;
  let routes: LoadSourcingRunRoutesResult | null = null;
  let summary: LoadSourcingRunSummaryResult;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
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
    if (summary.outcome === "ready" && summary.latestRun !== null) {
      [progress, routes] = await Promise.all([
        loadSourcingRunProgress(database, {
          ...command,
          sourcingRunId: summary.latestRun.id,
        }),
        loadSourcingRunRoutes(database, {
          ...command,
          sourcingRunId: summary.latestRun.id,
        }),
      ]);
      if (
        progress.outcome === "available" &&
        progress.progress.status === "partially_completed"
      ) {
        quote = await loadSourcingRunRetryQuote(database, {
          ...command,
          expectedCompletionRevision: progress.progress.completionRevision,
          expectedGeneration: progress.progress.generation,
          expectedProgressChecksum: progress.progress.progressChecksum,
          sourcingRunId: summary.latestRun.id,
        });
      }
    }
  } catch {
    webLogger.error(
      { correlation_id: correlationId },
      "sourcing_run_panel_load_failed",
    );
    return Object.freeze({ correlationId, status: "unavailable" as const });
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (
    preparation.outcome === "forbidden" ||
    summary.outcome === "forbidden" ||
    progress?.outcome === "forbidden" ||
    quote?.outcome === "forbidden" ||
    routes?.outcome === "forbidden"
  ) {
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
      routes: routesView(routes),
      summary:
        summary.outcome === "ready" &&
        (summary.latestRun === null || progress?.outcome === "available")
          ? Object.freeze({
              controls:
                summary.latestRun === null || progress?.outcome !== "available"
                  ? null
                  : lifecycleView(progress.progress, quote),
              run:
                summary.latestRun === null
                  ? null
                  : progress?.outcome === "available"
                    ? summaryView(summary.latestRun, progress.progress)
                    : null,
              status: "loaded" as const,
            })
          : Object.freeze({ status: "unavailable" as const }),
    }),
    status: "loaded" as const,
  });
}
