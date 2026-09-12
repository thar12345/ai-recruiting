import "server-only";

import { randomUUID } from "node:crypto";

import {
  loadSourcingRunHardExclusions,
  loadSourcingRunProgress,
  loadSourcingRunResultsPage,
  type LoadSourcingRunHardExclusionsResult,
  type LoadSourcingRunProgressResult,
  type LoadSourcingRunResultsPageResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import type {
  SourcingResultsSlotState,
  SourcingResultsSort,
} from "@/features/roles/sourcing-results/sourcing-results-state";
import {
  emptySourcingResultsPanel,
  projectSourcingResultsPanel,
} from "@/features/roles/sourcing-results/sourcing-results-view";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

export type SourcingResultsSelection = Readonly<{
  explicit: boolean;
  page: number;
  runId: string | null;
  sort: SourcingResultsSort;
}>;

type ResultInputs = Readonly<{
  hardExclusions: LoadSourcingRunHardExclusionsResult | null;
  page: LoadSourcingRunResultsPageResult;
  progress: LoadSourcingRunProgressResult | null;
}>;

function projectLoaded(
  roleId: string,
  inputs: ResultInputs,
  correlationId: string,
): SourcingResultsSlotState {
  if (
    inputs.page.outcome === "forbidden" ||
    inputs.progress?.outcome === "forbidden" ||
    inputs.hardExclusions?.outcome === "forbidden"
  ) {
    redirect("/not-authorized");
  }
  if (inputs.page.outcome === "not_found") {
    return Object.freeze({ status: "selection_not_found" as const });
  }
  if (inputs.page.outcome === "no_runs") {
    return Object.freeze({
      panel: emptySourcingResultsPanel(roleId),
      status: "loaded" as const,
    });
  }
  if (inputs.page.outcome !== "ready") {
    return Object.freeze({ correlationId, status: "unavailable" as const });
  }
  const progress =
    inputs.progress?.outcome === "available" ? inputs.progress.progress : null;
  const hardExclusions =
    inputs.hardExclusions?.outcome === "ready"
      ? Object.freeze({
          enforcement: inputs.hardExclusions.check.enforcement,
          exclusions: inputs.hardExclusions.check.hardExclusions,
          manualConfirmationRequired:
            inputs.hardExclusions.check.manualConfirmationRequired,
          status: "loaded" as const,
        })
      : Object.freeze({ status: "unavailable" as const });
  return Object.freeze({
    panel: projectSourcingResultsPanel(
      inputs.page.page,
      progress,
      hardExclusions,
    ),
    status: "loaded" as const,
  });
}

/** Load one exact page and its durable totals; null Run means latest in SQL. */
export async function loadSourcingResultsPanelData(
  roleId: string,
  selection: SourcingResultsSelection = Object.freeze({
    explicit: false,
    page: 1,
    runId: null,
    sort: "fit",
  }),
): Promise<SourcingResultsSlotState> {
  const actor = await requireActiveMember();
  if (selection.explicit && selection.runId === null) {
    return Object.freeze({ status: "selection_not_found" as const });
  }
  const correlationId = randomUUID();
  let database: Database | undefined;
  let inputs: ResultInputs;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const actorCommand = Object.freeze({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    const page = await loadSourcingRunResultsPage(database, {
      ...actorCommand,
      page: selection.page,
      roleId,
      runId: selection.runId,
      sort: selection.sort,
    });
    const [progress, hardExclusions] =
      page.outcome === "ready"
        ? await Promise.all([
            loadSourcingRunProgress(database, {
              ...actorCommand,
              sourcingRunId: page.page.run.id,
            }),
            loadSourcingRunHardExclusions(database, {
              ...actorCommand,
              sourcingRunId: page.page.run.id,
            }),
          ])
        : [null, null];
    inputs = { hardExclusions, page, progress };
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
