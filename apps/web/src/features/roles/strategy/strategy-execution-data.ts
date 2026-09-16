import "server-only";

import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

import { randomUUID } from "node:crypto";

import {
  planStrategyCompatibilityReview,
  type LoadStrategyCompatibilityReviewBaseResult,
  type StrategyCompatibilityReviewStore,
  type StrategyExecutionReadiness,
  type StrategyLocationRuleCoverageStore,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  createDatabase,
  type Database,
  type LoadStrategyExecutionReadinessResult,
  type StrategyExecutionReadinessStore,
} from "@provena/database";
import {
  renderStrategyCriteriaV1,
  renderStrategyFiltersV1,
  renderStrategyFiltersV2,
  renderStrategyFiltersV3,
} from "@provena/domain";
import { redirect } from "next/navigation";

import type {
  StrategyCompatibilityChangeView,
  StrategyCompatibilityReviewView,
  StrategyExecutionPanelState,
  StrategyExecutionView,
  StrategyLocationRuleCoverageView,
} from "@/features/roles/strategy/strategy-execution-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

type StrategyExecutionActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
  roleId: string;
}>;

export interface StrategyExecutionPanelReadStore {
  readonly loadCompatibilityReviewBase: StrategyCompatibilityReviewStore["loadCompatibilityReviewBase"];
  readonly loadStrategyExecutionReadiness: StrategyExecutionReadinessStore["loadStrategyExecutionReadiness"];
  readonly loadStrategyLocationRuleCoverage: StrategyLocationRuleCoverageStore["loadStrategyLocationRuleCoverage"];
}

/** Coverage fails independently so readiness stays visible without it. */
async function loadLocationRuleCoverage(
  store: StrategyExecutionPanelReadStore,
  command: StrategyExecutionActor,
): Promise<StrategyLocationRuleCoverageView> {
  try {
    const coverage = await store.loadStrategyLocationRuleCoverage(command);
    return coverage.outcome === "loaded"
      ? Object.freeze({
          locationRuleCovered: coverage.locationRuleCovered,
          strategyVersionId: coverage.strategyVersionId,
        })
      : null;
  } catch {
    return null;
  }
}

function projectReadiness(
  readiness: StrategyExecutionReadiness,
): StrategyExecutionView {
  if (readiness.outcome === "supported") {
    return Object.freeze({
      exactVersionId: readiness.exactVersionId,
      expectedMissingCandidateEvidence:
        readiness.expectedMissingCandidateEvidence,
      outcome: readiness.outcome,
    });
  }
  return readiness;
}

function isStrategyExecutionReadiness(
  result: LoadStrategyExecutionReadinessResult,
): result is StrategyExecutionReadiness {
  return result.outcome !== "forbidden" && result.outcome !== "not_found";
}

function projectChange(
  block: "criteria" | "filters",
  base: Extract<
    LoadStrategyCompatibilityReviewBaseResult,
    { outcome: "loaded" }
  >["base"],
  after: Extract<
    Awaited<ReturnType<typeof planStrategyCompatibilityReview>>,
    { outcome: "proposed" }
  >["afterState"],
): StrategyCompatibilityChangeView {
  if (block === "filters") {
    return Object.freeze({
      after: renderStrategyFiltersV3(after.filters),
      before:
        base.filtersSchemaVersion === 1
          ? renderStrategyFiltersV1(base.content.filters)
          : renderStrategyFiltersV2(base.content.filters),
      block,
    });
  }
  return Object.freeze({
    after: renderStrategyCriteriaV1(after.criteria),
    before: renderStrategyCriteriaV1(base.content.criteria),
    block,
  });
}

async function loadCompatibility(
  store: StrategyExecutionPanelReadStore,
  command: StrategyExecutionActor,
  asOfDateUtc: string,
): Promise<
  | Readonly<{ outcome: "forbidden" }>
  | Readonly<{ outcome: "ready"; view: StrategyCompatibilityReviewView }>
> {
  const loaded = await store.loadCompatibilityReviewBase(command);
  if (loaded.outcome !== "loaded") {
    if (loaded.outcome === "forbidden") {
      return Object.freeze({ outcome: "forbidden" });
    }
    return Object.freeze({
      outcome: "ready",
      view: Object.freeze({ outcome: "not_required" }),
    });
  }
  const planned = await planStrategyCompatibilityReview({
    asOfDateUtc,
    baseContent: loaded.base.content,
    baseContentChecksum: loaded.base.contentChecksum,
    baseFiltersSchemaVersion: loaded.base.filtersSchemaVersion,
    baseMappingContractId: loaded.base.mappingContractId,
    baseStrategyVersionId: loaded.base.strategyVersionId,
  });
  if (planned.outcome === "manual_repair_required") {
    return Object.freeze({
      outcome: "ready",
      view: Object.freeze({
        blockers: planned.blockers,
        outcome: planned.outcome,
      }),
    });
  }
  return Object.freeze({
    outcome: "ready",
    view: Object.freeze({
      base: Object.freeze({
        expectedContentChecksum: loaded.base.contentChecksum,
        expectedCurrentVersionId: loaded.base.strategyVersionId,
        expectedFiltersSchemaVersion: loaded.base.filtersSchemaVersion,
        expectedMappingContractId: loaded.base.mappingContractId,
        expectedRootLockVersion: loaded.base.rootLockVersion,
        roleId: command.roleId,
      }),
      changes: Object.freeze(
        planned.diffs.map((diff) =>
          projectChange(diff.block, loaded.base, planned.afterState),
        ),
      ),
      outcome: planned.outcome,
      proposalChecksum: planned.proposalChecksum,
      warnings: planned.warnings,
    }),
  });
}

/**
 * Load A5 readiness independently from the persisted Strategy workspace.
 * Provider values are never checked here; an empty persisted check set remains
 * the explicit value-check-required state produced by application policy.
 */
export async function loadStrategyExecutionPanelData(
  roleId: string,
): Promise<StrategyExecutionPanelState> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result:
    | Readonly<{ outcome: "forbidden" }>
    | Readonly<{ outcome: "ready"; state: StrategyExecutionPanelState }>;
  const correlationId = randomUUID();

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    const store: StrategyExecutionPanelReadStore = database;
    const command = Object.freeze({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    const readiness: LoadStrategyExecutionReadinessResult =
      await store.loadStrategyExecutionReadiness(command);
    if (!isStrategyExecutionReadiness(readiness)) {
      result =
        readiness.outcome === "forbidden"
          ? Object.freeze({ outcome: "forbidden" })
          : Object.freeze({
              outcome: "ready",
              state: Object.freeze({ status: "unavailable" }),
            });
    } else {
      const compatibility = await loadCompatibility(
        store,
        command,
        new Date().toISOString().slice(0, 10),
      );
      const locationRuleCoverage =
        compatibility.outcome === "forbidden"
          ? null
          : await loadLocationRuleCoverage(store, command);
      result =
        compatibility.outcome === "forbidden"
          ? Object.freeze({ outcome: "forbidden" })
          : Object.freeze({
              outcome: "ready",
              state: Object.freeze({
                compatibility: compatibility.view,
                locationRuleCoverage,
                readiness: projectReadiness(readiness),
                status: "ready",
              }),
            });
    }
    await database.close();
  } catch {
    webLogger.error(
      { correlation_id: correlationId },
      "strategy_execution_load_failed",
    );
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }

  if (result.outcome === "forbidden") redirect("/not-authorized");
  return result.state;
}
