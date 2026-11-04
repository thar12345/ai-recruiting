import { z } from "zod";

/**
 * What `GET /api/roles/{roleId}/sourcing/status` answers, and the comparisons
 * the Sourcing tab's poller makes on it. Each fact falls in one of three
 * groups by what its change means for the page: a transition the rendered
 * route must show at once, a count the route shows but can wait a few seconds
 * for, or a live figure the page updates in place. Nothing here is a person's
 * data. The server and the browser both import this file, so it carries no
 * server-only code.
 */
const uuid = z.uuid();
const timestamp = z.iso.datetime({ offset: true });
const count = z.number().int().min(0);
const runSource = z.enum(["crust_search", "exa_search"]);

export const sourcingStatusResponseSchema = z.strictObject({
  /** PRO-462. The Role's one LinkedIn import in flight, with how many of its
   * URLs have settled. A search is separate: an import never counts as one. */
  activeImport: z
    .strictObject({
      id: uuid,
      rowCount: count,
      runId: uuid,
      settledRowCount: count,
      status: z.string().min(1),
    })
    .nullable(),
  activeRun: z
    .strictObject({ id: uuid, source: runSource, status: z.string().min(1) })
    .nullable(),
  otherThreadTurnActive: z.boolean(),
  run: z
    .strictObject({
      completedAt: timestamp.nullable(),
      evaluationJobId: uuid.nullable(),
      id: uuid,
      pendingJudgementCount: count,
      persistedRescoreBatches: count,
      scoring: z
        .strictObject({
          eligibleCount: count,
          hiddenCount: count,
          matchCount: count,
          nearMissCount: count,
          scoredCount: count,
        })
        .nullable(),
      status: z.string().min(1),
    })
    .nullable(),
  threadRun: z
    .strictObject({
      id: uuid,
      matchCount: count.nullable(),
      nearMissCount: count.nullable(),
      notRecheckedCount: count.nullable(),
      pendingJudgementCount: count,
      persistedPages: count,
      poolTotalCount: count.nullable(),
      recheckedCount: count.nullable(),
      scannedCount: count.nullable(),
      status: z.string().min(1),
    })
    .nullable(),
  viewedThreadCurrentVersionId: uuid.nullable(),
  /** PRO-481. The viewed chat's newest search run: which provider ran it and
   * what it has spent, in millionths of a dollar, against its cap. The chat's
   * run status shows the spend from the poller's live figures, so spend moving
   * does not refresh the page. */
  viewedThreadRun: z
    .strictObject({
      /** PRO-489. How many candidate cards the run shows: its matches and
       * near misses together, null until the run has banded its rows. */
      cardCount: count.nullable(),
      costCapMicroUsd: count.nullable(),
      costMicroUsd: count,
      id: uuid,
      source: runSource,
      status: z.string().min(1),
    })
    .nullable(),
  viewedTurn: z
    .strictObject({
      id: uuid,
      progressDetail: z.string().min(1).nullable(),
      progressLabel: z.string().min(1),
      status: z.enum(["pending", "processing"]),
      updatedAt: timestamp,
    })
    .nullable(),
});

export type SourcingStatusResponse = z.infer<
  typeof sourcingStatusResponseSchema
>;

/**
 * The figures the page updates in place from the answer, with no refresh. The
 * ids say which run and turn they belong to, so a figure for one is never shown
 * on another.
 */
export type SourcingStatusLive = Readonly<{
  viewedThreadRun: Readonly<{
    costCapMicroUsd: number | null;
    costMicroUsd: number;
    id: string;
  }> | null;
  viewedTurn: Readonly<{
    id: string;
    progressDetail: string | null;
    progressLabel: string;
    updatedAt: string;
  }> | null;
}>;

export function sourcingStatusLive(
  status: SourcingStatusResponse,
): SourcingStatusLive {
  const { viewedThreadRun, viewedTurn } = status;
  return {
    viewedThreadRun:
      viewedThreadRun === null
        ? null
        : {
            costCapMicroUsd: viewedThreadRun.costCapMicroUsd,
            costMicroUsd: viewedThreadRun.costMicroUsd,
            id: viewedThreadRun.id,
          },
    viewedTurn:
      viewedTurn === null
        ? null
        : {
            id: viewedTurn.id,
            progressDetail: viewedTurn.progressDetail,
            progressLabel: viewedTurn.progressLabel,
            updatedAt: viewedTurn.updatedAt,
          },
  };
}

/**
 * Equal for two responses exactly when the live figures are equal. Together
 * with the two signatures below it names every field of the schema, so a field
 * added to the schema without being placed in a group fails the contract test.
 */
export function sourcingStatusLiveSignature(status: SourcingStatusResponse) {
  const { viewedThreadRun, viewedTurn } = sourcingStatusLive(status);
  return JSON.stringify([
    viewedThreadRun === null
      ? null
      : [
          viewedThreadRun.id,
          viewedThreadRun.costMicroUsd,
          viewedThreadRun.costCapMicroUsd,
        ],
    viewedTurn === null
      ? null
      : [
          viewedTurn.id,
          viewedTurn.progressLabel,
          viewedTurn.progressDetail,
          viewedTurn.updatedAt,
        ],
  ]);
}

/**
 * Equal for two responses exactly when nothing the page must show at once
 * moved: which work is in flight and how it stands (status, a new turn, a new
 * version, cards becoming available, a run finishing, its scoring job starting
 * or its last pending judgement settling, an import changing status). A change
 * here refreshes the route immediately.
 */
export function sourcingStatusTransitionSignature(
  status: SourcingStatusResponse,
) {
  return JSON.stringify([
    status.activeImport === null
      ? null
      : [
          status.activeImport.id,
          status.activeImport.runId,
          status.activeImport.status,
        ],
    status.activeRun === null
      ? null
      : [status.activeRun.id, status.activeRun.status, status.activeRun.source],
    status.otherThreadTurnActive,
    status.viewedThreadCurrentVersionId,
    status.viewedThreadRun === null
      ? null
      : [
          status.viewedThreadRun.id,
          status.viewedThreadRun.status,
          status.viewedThreadRun.source,
          status.viewedThreadRun.cardCount === null,
        ],
    status.viewedTurn === null
      ? null
      : [status.viewedTurn.id, status.viewedTurn.status],
    status.run === null
      ? null
      : [
          status.run.id,
          status.run.status,
          status.run.completedAt,
          status.run.evaluationJobId,
          status.run.pendingJudgementCount === 0,
          status.run.scoring === null,
        ],
    status.threadRun === null
      ? null
      : [status.threadRun.id, status.threadRun.status],
  ]);
}

/**
 * Equal for two responses exactly when the counts the page shows have not
 * moved: cards shown, scoring, scan and pending-judgement figures, rescore
 * batches and the rows an import has settled. They move on every search page,
 * judge batch and imported profile, so the poller refreshes for them at most
 * once in a while.
 */
export function sourcingStatusCountsSignature(status: SourcingStatusResponse) {
  const scoring = status.run?.scoring ?? null;
  return JSON.stringify([
    status.activeImport === null
      ? null
      : [status.activeImport.settledRowCount, status.activeImport.rowCount],
    status.run === null
      ? null
      : [status.run.pendingJudgementCount, status.run.persistedRescoreBatches],
    status.viewedThreadRun?.cardCount ?? null,
    scoring === null
      ? null
      : [
          scoring.eligibleCount,
          scoring.scoredCount,
          scoring.matchCount,
          scoring.nearMissCount,
          scoring.hiddenCount,
        ],
    status.threadRun === null
      ? null
      : [
          status.threadRun.scannedCount,
          status.threadRun.matchCount,
          status.threadRun.nearMissCount,
          status.threadRun.poolTotalCount,
          status.threadRun.persistedPages,
          status.threadRun.recheckedCount,
          status.threadRun.notRecheckedCount,
          status.threadRun.pendingJudgementCount,
        ],
  ]);
}
