import "server-only";

import { randomUUID } from "node:crypto";

import {
  loadSourcingRunSummary,
  loadSourcingSurfaceSnapshot,
  type LoadSourcingRunSummaryResult,
  type LoadSourcingSurfaceSnapshotResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import type { SourcingResultsSlotState } from "@/features/roles/sourcing-results/sourcing-results-state";
import {
  emptySourcingResultsPanel,
  projectSourcingResultsPanel,
} from "@/features/roles/sourcing-results/sourcing-results-view";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

type SurfaceInputs = Readonly<{
  summary: LoadSourcingRunSummaryResult;
  surface: LoadSourcingSurfaceSnapshotResult | null;
}>;

function projectLoaded(
  roleId: string,
  inputs: SurfaceInputs,
  correlationId: string,
): SourcingResultsSlotState {
  const { summary, surface } = inputs;
  if (summary.outcome === "forbidden" || surface?.outcome === "forbidden") {
    redirect("/not-authorized");
  }
  if (summary.outcome === "not_found") {
    return Object.freeze({ status: "not_found" as const });
  }
  if (summary.outcome !== "ready") {
    return Object.freeze({ correlationId, status: "unavailable" as const });
  }
  if (summary.latestRun === null) {
    return Object.freeze({
      panel: emptySourcingResultsPanel(roleId),
      status: "loaded" as const,
    });
  }
  if (surface?.outcome !== "ready") {
    return Object.freeze({ correlationId, status: "unavailable" as const });
  }
  return Object.freeze({
    panel: projectSourcingResultsPanel(surface.snapshot),
    status: "loaded" as const,
  });
}

/** Load the latest Run identity first, then its independent safety projection. */
export async function loadSourcingResultsPanelData(
  roleId: string,
): Promise<SourcingResultsSlotState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  let database: Database | undefined;
  let inputs: SurfaceInputs;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const actorCommand = Object.freeze({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    const summary = await loadSourcingRunSummary(database, actorCommand);
    const surface =
      summary.outcome === "ready" && summary.latestRun !== null
        ? await loadSourcingSurfaceSnapshot(database, {
            ...actorCommand,
            runId: summary.latestRun.id,
          })
        : null;
    inputs = { summary, surface };
  } catch {
    webLogger.error(
      { correlation_id: correlationId },
      "sourcing_results_panel_load_failed",
    );
    return Object.freeze({ correlationId, status: "unavailable" as const });
  } finally {
    await database?.close().catch(() => undefined);
  }
  return projectLoaded(roleId, inputs, correlationId);
}
