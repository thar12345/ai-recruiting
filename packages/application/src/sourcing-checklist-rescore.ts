/**
 * S5a (PRO-303). Re-checks a scanned run's carried people against the
 * Role's current checklist version from stored profile snapshots and the S3
 * company-facts cache, at zero provider cost -- no `search.search()` call
 * and no `ensureCompanyFacts` fetch, only `CompanyFactsStorePort.loadCompanyFacts`'s
 * cache read. "Rescore" already names F13's scoring repair
 * (`request_sourcing_run_rescore`/`requestSourcingRunRescore`/
 * `requestSourcingRunRescoreAction`), so every name here says
 * `checklistRescore` instead; only the worker id (`rescore-sourcing-run-v1`)
 * and the outbox event name (`provena/sourcing-run.rescore.requested.v1`)
 * keep the ticket's own words.
 *
 * `claimSourcingChecklistRescore` and `completeSourcingChecklistRescore` are
 * one door call each and need no wrapper here: the worker's own
 * `begin-rescore` and `complete-rescore` steps call the port directly,
 * exactly as `execute-sourcing-scan-v1` calls `database.deadLetterSourcingScan`
 * directly. Unlike a checklist scan page (which re-claims fresh before every
 * page), a rescore claims once in `begin-rescore` and every `rescore-batch-${i}`
 * step reuses that same `claimToken` -- `persist_sourcing_rescore_chunk`
 * extends its lease on every call, mirroring F13's per-job (not per-batch)
 * claim token. `runSourcingChecklistRescoreBatch` therefore takes the
 * already-claimed `specJson` as its own parameter rather than re-deriving it,
 * unlike `runSourcingScanPage`, which claims for itself.
 */

import {
  isSourcingChecklistAnySpec,
  sourcingSearchSpecSchema,
  type SourcingChecklistBand,
  type SourcingChecklistEvidence,
  type SourcingRunFailureCode,
  type SourcingRunRequirementPassCount,
  type SourcingSignalScores,
} from "@provena/contracts";

import {
  evaluateSourcingChecklist,
  type SourcingChecklistEvaluatorInputRow,
} from "./sourcing-checklist-evaluator.ts";
import {
  collectEmployerCompanyIds,
  type CompanyFactsStorePort,
  type CompanyFactsView,
} from "./sourcing-company-facts.ts";
import { readProfile } from "./sourcing-profile-facts.ts";
import {
  requirementPassCountsForPage,
  sourcingChecklistSpecNeedsCompanyFacts,
} from "./sourcing-run-scan.ts";

// ---------------------------------------------------------------------------
// Port
// ---------------------------------------------------------------------------

export type ClaimSourcingChecklistRescorePortResult =
  | Readonly<{ outcome: "not_found" | "already_settled" | "role_inactive" }>
  | Readonly<{
      batchCount: number;
      claimToken: string;
      companyId: string;
      outcome: "claimed";
      parentRunId: string;
      /** The lineage's own pinned compile date, inherited from the parent --
       * null only for a pre-S5a run, which can never actually reach a
       * rescore claim. `createRescoreSourcingRun` falls back to today when
       * this is null purely for defensive symmetry with the scan worker's
       * own `poolAsOfDate` fallback. */
      poolAsOfDate: string | null;
      roleId: string;
      runId: string;
      specJson: unknown;
    }>;

export type SourcingChecklistRescoreBatchRow = Readonly<{
  personId: string;
  profileJson: unknown;
  profileSnapshotId: string;
  providerRank: number | null;
  redacted: boolean;
  sourcingRunResultId: string;
}>;

/** One evaluated (or, for a redacted snapshot, placeholder) row the chunk
 * door persists -- `band`/`matchScore`/`signalScores`/`checklistEvidence`
 * are read only when the door's own re-derived `redacted` flag is false. */
export type SourcingChecklistRescoreChunkRow = Readonly<{
  band: SourcingChecklistBand | null;
  checklistEvidence: SourcingChecklistEvidence | null;
  matchScore: number | null;
  signalScores: SourcingSignalScores | null;
  sourcingRunResultId: string;
}>;

export type PersistSourcingChecklistRescoreChunkPortResult = Readonly<{
  notRecheckedCount: number | null;
  outcome: "persisted" | "replayed" | "stale";
  persistedCount: number | null;
}>;

export type CompleteSourcingChecklistRescorePortResult = Readonly<{
  hiddenCount: number | null;
  matchCount: number | null;
  nearMissCount: number | null;
  notRecheckedCount: number | null;
  /** S6 (PRO-305): "evaluating" is a rescore of a judgement-bearing version
   * with any code survivor -- the rescore's own job succeeded, exactly like
   * "completed"; a separate evaluate-sourcing-run-v1 job now owns finishing
   * the run. */
  outcome: "completed" | "evaluating" | "replayed" | "stale";
  runId: string | null;
}>;

export interface SourcingChecklistRescorePort {
  readonly claimSourcingChecklistRescore: (
    jobId: string,
  ) => Promise<ClaimSourcingChecklistRescorePortResult>;
  readonly completeSourcingChecklistRescore: (
    command: Readonly<{ claimToken: string; jobId: string }>,
  ) => Promise<CompleteSourcingChecklistRescorePortResult>;
  readonly deadLetterSourcingChecklistRescore: (
    jobId: string,
    failureCode?: SourcingRunFailureCode,
  ) => Promise<
    | Readonly<{ outcome: "busy"; retryAt: string }>
    | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
  >;
  readonly loadSourcingChecklistRescoreBatch: (
    command: Readonly<{
      batchIndex: number;
      claimToken: string;
      jobId: string;
    }>,
  ) => Promise<readonly SourcingChecklistRescoreBatchRow[]>;
  readonly persistSourcingChecklistRescoreChunk: (
    command: Readonly<{
      batchIndex: number;
      claimToken: string;
      jobId: string;
      requirementPassCounts: readonly SourcingRunRequirementPassCount[];
      rows: readonly SourcingChecklistRescoreChunkRow[];
    }>,
  ) => Promise<PersistSourcingChecklistRescoreChunkPortResult>;
}

// ---------------------------------------------------------------------------
// One batch
// ---------------------------------------------------------------------------

export type RunSourcingChecklistRescoreBatchOutcome =
  /** The batch had no parent rows at this index -- never expected, since the
   * claim's own `batchCount` is `ceil(parentRowCount / 100)`, but handled
   * rather than persisting an empty chunk the door would reject. */
  | Readonly<{ outcome: "empty" }>
  | Readonly<{
      notRecheckedCount: number;
      outcome: "persisted" | "replayed";
      persistedCount: number;
    }>
  | Readonly<{ outcome: "stale" }>;

/**
 * Loads one hundred-row batch of a rescore's parent-run rows, evaluates
 * every non-redacted one against the pinned spec using only the already-
 * cached company facts, and persists the chunk. A redacted row's snapshot
 * (`{"redacted":true}`, S1's thirty-day scrub) is sent through with no
 * evaluation at all -- the door re-derives `redacted` from the snapshot
 * itself and ignores every scoring field on that row.
 */
export async function runSourcingChecklistRescoreBatch(
  port: Pick<
    SourcingChecklistRescorePort,
    "loadSourcingChecklistRescoreBatch" | "persistSourcingChecklistRescoreChunk"
  >,
  companyFacts: Pick<CompanyFactsStorePort, "loadCompanyFacts"> | undefined,
  jobId: string,
  claimToken: string,
  specJson: unknown,
  batchIndex: number,
  options: Readonly<{ asOfDateUtc: string }>,
): Promise<RunSourcingChecklistRescoreBatchOutcome> {
  const parsedSpec = sourcingSearchSpecSchema.safeParse(specJson);
  if (!parsedSpec.success || !isSourcingChecklistAnySpec(parsedSpec.data)) {
    throw new Error("Sourcing checklist rescore batch spec is invalid.");
  }
  const spec = parsedSpec.data;

  const rows = await port.loadSourcingChecklistRescoreBatch({
    batchIndex,
    claimToken,
    jobId,
  });
  if (rows.length === 0) {
    return Object.freeze({ outcome: "empty" as const });
  }

  const toEvaluate = rows.filter((row) => !row.redacted);
  const redactedRows = rows.filter((row) => row.redacted);

  let companyFactsView: ReadonlyMap<string, CompanyFactsView> | undefined;
  if (
    companyFacts !== undefined &&
    toEvaluate.length > 0 &&
    sourcingChecklistSpecNeedsCompanyFacts(spec)
  ) {
    const companyIds = collectEmployerCompanyIds(
      toEvaluate.map((row) => ({ profileJson: row.profileJson })),
    );
    companyFactsView =
      companyIds.length === 0
        ? new Map()
        : await companyFacts.loadCompanyFacts(
            readProfile(toEvaluate[0]!.profileJson).provider === "exa"
              ? "exa"
              : "crust",
            companyIds,
          );
  }

  const inputRows: readonly SourcingChecklistEvaluatorInputRow[] =
    toEvaluate.map((row) => ({
      profileJson: row.profileJson,
      providerRank: row.providerRank ?? 0,
    }));
  // `evaluateSourcingChecklist` returns one output row per input row in the
  // same order (a pure `rows.map`), so a direct index zip is exact -- unlike
  // the scan worker, which correlates by `providerRank` because provider
  // normalization can drop or reorder rows between the search call and here.
  const evaluated =
    toEvaluate.length === 0
      ? []
      : evaluateSourcingChecklist(spec, inputRows, {
          asOfDateUtc: options.asOfDateUtc,
          ...(companyFactsView === undefined
            ? {}
            : { companyFacts: companyFactsView }),
        });

  const evaluatedChunkRows: readonly SourcingChecklistRescoreChunkRow[] =
    toEvaluate.map((row, index) => {
      const score = evaluated[index];
      if (score === undefined) {
        throw new Error(
          "Sourcing checklist rescore batch evaluator dropped a row.",
        );
      }
      return Object.freeze({
        band: score.band,
        checklistEvidence: score.checklistEvidence,
        matchScore: score.matchScore,
        signalScores: score.signalScores,
        sourcingRunResultId: row.sourcingRunResultId,
      });
    });
  const redactedChunkRows: readonly SourcingChecklistRescoreChunkRow[] =
    redactedRows.map((row) =>
      Object.freeze({
        band: null,
        checklistEvidence: null,
        matchScore: null,
        signalScores: null,
        sourcingRunResultId: row.sourcingRunResultId,
      }),
    );

  const requirementPassCounts = requirementPassCountsForPage(
    spec.requirements.map((requirement) => requirement.id),
    evaluated,
  );

  const result = await port.persistSourcingChecklistRescoreChunk({
    batchIndex,
    claimToken,
    jobId,
    requirementPassCounts,
    rows: [...evaluatedChunkRows, ...redactedChunkRows],
  });

  if (result.outcome === "stale") {
    return Object.freeze({ outcome: "stale" as const });
  }
  if (
    result.persistedCount === null ||
    result.notRecheckedCount === null ||
    !Number.isInteger(result.persistedCount) ||
    !Number.isInteger(result.notRecheckedCount)
  ) {
    throw new Error(
      "Sourcing checklist rescore batch persist result is invalid.",
    );
  }
  return Object.freeze({
    notRecheckedCount: result.notRecheckedCount,
    outcome: result.outcome,
    persistedCount: result.persistedCount,
  });
}
