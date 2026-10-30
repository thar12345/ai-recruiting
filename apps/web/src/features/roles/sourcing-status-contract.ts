import { z } from "zod";

/**
 * What `GET /api/roles/{roleId}/sourcing/status` answers, and the one
 * comparison the Sourcing tab's poller makes on it. It holds the facts whose
 * change means the rendered route is out of date; nothing here is a person's
 * data. The server and the browser both import this file, so it carries no
 * server-only code.
 */
const uuid = z.uuid();
const timestamp = z.iso.datetime({ offset: true });
const count = z.number().int().min(0);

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
  activeRun: z.strictObject({ id: uuid, status: z.string().min(1) }).nullable(),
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
 * A string that is equal for two responses exactly when they describe the same
 * state. Every field is listed, in a fixed order, so a field added to the
 * schema without being added here fails the contract test.
 */
export function sourcingStatusSignature(status: SourcingStatusResponse) {
  return JSON.stringify([
    status.activeImport === null
      ? null
      : [
          status.activeImport.id,
          status.activeImport.runId,
          status.activeImport.status,
          status.activeImport.settledRowCount,
          status.activeImport.rowCount,
        ],
    status.activeRun === null
      ? null
      : [status.activeRun.id, status.activeRun.status],
    status.otherThreadTurnActive,
    status.viewedThreadCurrentVersionId,
    status.viewedTurn === null
      ? null
      : [
          status.viewedTurn.id,
          status.viewedTurn.status,
          status.viewedTurn.progressLabel,
          status.viewedTurn.progressDetail,
          status.viewedTurn.updatedAt,
        ],
    status.run === null
      ? null
      : [
          status.run.id,
          status.run.status,
          status.run.completedAt,
          status.run.evaluationJobId,
          status.run.pendingJudgementCount,
          status.run.persistedRescoreBatches,
          status.run.scoring === null
            ? null
            : [
                status.run.scoring.eligibleCount,
                status.run.scoring.scoredCount,
                status.run.scoring.matchCount,
                status.run.scoring.nearMissCount,
                status.run.scoring.hiddenCount,
              ],
        ],
    status.threadRun === null
      ? null
      : [
          status.threadRun.id,
          status.threadRun.status,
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
