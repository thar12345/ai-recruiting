import type {
  OutcomeProjectionWorkerPort,
  ProjectOutcomeEventsCommand,
  ProjectOutcomeEventsPortResult,
  RestampOutcomeEventsCommand,
  RestampOutcomeEventsPortResult,
} from "@provena/application";
import {
  outcomeEventSourceKinds,
  outcomeProjectionScanLimitMaximum,
  outcomeProjectOutcomes,
  outcomeRestampKinds,
  outcomeRestampOutcomes,
  outcomeRestampScanLimitMaximum,
} from "@provena/domain";

import {
  readBoolean,
  readInteger,
  readMember,
  readNull,
  readSingleRow,
} from "../triage-repository-values.ts";

export type OutcomeEventsQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every result is read with exact keys and closed vocabularies, so a database revision this adapter was not
 * written for is refused instead of half-read. A window answers counts and whether it reached the end of its
 * table, and the counts must be ones the request could have produced: no more rows read than asked for, no
 * more events written than rows read, and the end of the table reached exactly when the window was short.
 * Nothing here logs or echoes a row.
 */

function fail(): never {
  throw new Error("Invalid outcome events database result.");
}

const projectKeys = [
  "outcome",
  "scannedCount",
  "projectedCount",
  "supersededCount",
  "droppedCodeCount",
  "lapDone",
] as const;
const restampKeys = [
  "outcome",
  "scannedCount",
  "restampedCount",
  "skippedCount",
  "lapDone",
] as const;

/** A row's JSON can hold at most 200 codes the door reads, so a row drops at most that many. */
const droppedCodesPerRowMaximum = 200;

function readProjected(
  value: unknown,
  scanLimit: number,
): ProjectOutcomeEventsPortResult {
  const row = readSingleRow(value, projectKeys);
  const outcome = readMember(row.outcome, outcomeProjectOutcomes);
  if (outcome !== "projected") {
    readNull(row.scannedCount);
    readNull(row.projectedCount);
    readNull(row.supersededCount);
    readNull(row.droppedCodeCount);
    readNull(row.lapDone);
    return Object.freeze({ outcome });
  }
  const scannedCount = readInteger(row.scannedCount, 0, scanLimit);
  const projectedCount = readInteger(row.projectedCount, 0, scannedCount);
  const supersededCount = readInteger(
    row.supersededCount,
    0,
    2 * projectedCount,
  );
  const droppedCodeCount = readInteger(
    row.droppedCodeCount,
    0,
    droppedCodesPerRowMaximum * projectedCount,
  );
  const lapDone = readBoolean(row.lapDone);
  if (lapDone !== scannedCount < scanLimit) fail();
  return Object.freeze({
    droppedCodeCount,
    lapDone,
    outcome,
    projectedCount,
    scannedCount,
    supersededCount,
  });
}

function readRestamped(
  value: unknown,
  scanLimit: number,
): RestampOutcomeEventsPortResult {
  const row = readSingleRow(value, restampKeys);
  const outcome = readMember(row.outcome, outcomeRestampOutcomes);
  if (outcome !== "restamped") {
    readNull(row.scannedCount);
    readNull(row.restampedCount);
    readNull(row.skippedCount);
    readNull(row.lapDone);
    return Object.freeze({ outcome });
  }
  const scannedCount = readInteger(row.scannedCount, 0, scanLimit);
  const restampedCount = readInteger(row.restampedCount, 0, scannedCount);
  const skippedCount = readInteger(
    row.skippedCount,
    0,
    scannedCount - restampedCount,
  );
  const lapDone = readBoolean(row.lapDone);
  if (lapDone !== scannedCount < scanLimit) fail();
  return Object.freeze({
    lapDone,
    outcome,
    restampedCount,
    scannedCount,
    skippedCount,
  });
}

export function createOutcomeEventsRepository(
  execute: OutcomeEventsQueryExecutor,
  createError: () => Error,
): OutcomeProjectionWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    projectOutcomeEvents: (command: ProjectOutcomeEventsCommand) =>
      run(async () => {
        const sourceKind = readMember(
          command.sourceKind,
          outcomeEventSourceKinds,
        );
        const scanLimit = readInteger(
          command.scanLimit,
          1,
          outcomeProjectionScanLimitMaximum,
        );
        const rows = await execute`
          select projected.outcome, projected.scanned_count as "scannedCount",
            projected.projected_count as "projectedCount",
            projected.superseded_count as "supersededCount",
            projected.dropped_code_count as "droppedCodeCount",
            projected.lap_done as "lapDone"
          from private.project_outcome_events(
            ${sourceKind}::pg_catalog.text, ${scanLimit}::pg_catalog.int4) as projected
        `;
        return readProjected(rows, scanLimit);
      }),

    restampOutcomeEvents: (command: RestampOutcomeEventsCommand) =>
      run(async () => {
        const kind = readMember(command.kind, outcomeRestampKinds);
        const scanLimit = readInteger(
          command.scanLimit,
          1,
          outcomeRestampScanLimitMaximum,
        );
        const rows = await execute`
          select restamped.outcome, restamped.scanned_count as "scannedCount",
            restamped.restamped_count as "restampedCount",
            restamped.skipped_count as "skippedCount",
            restamped.lap_done as "lapDone"
          from private.restamp_outcome_events(
            ${kind}::pg_catalog.text, ${scanLimit}::pg_catalog.int4) as restamped
        `;
        return readRestamped(rows, scanLimit);
      }),
  });
}
