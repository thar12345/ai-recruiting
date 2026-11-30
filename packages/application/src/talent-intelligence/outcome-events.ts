/**
 * The outcome record: the worker's walk over the tables that hold a decision or a result of a search. Each
 * window is one database call that reads the next rows of one table by primary key, copies the eligible ones
 * that have no event yet, links the corrections and keeps its place in the database, so a run that stops and
 * is retried resumes where the last stopped and never projects a row twice. Two more walks stamp events
 * again: the employer, once a person's career facts exist, and the client's training-use flag, which a policy
 * with an earlier effective date can change.
 *
 * The mapping runs in SQL, so nothing about a person passes through here. A window's result is counts and
 * whether it reached the end of its table, and nothing else.
 */

import {
  outcomeProjectionScanLimit,
  outcomeRestampScanLimit,
  type OutcomeEventSourceKind,
  type OutcomeRestampKind,
} from "@provena/domain";

export type ProjectOutcomeEventsCommand = Readonly<{
  scanLimit: number;
  sourceKind: OutcomeEventSourceKind;
}>;

export type ProjectOutcomeEventsPortResult =
  | Readonly<{
      droppedCodeCount: number;
      lapDone: boolean;
      outcome: "projected";
      projectedCount: number;
      scannedCount: number;
      supersededCount: number;
    }>
  | Readonly<{ outcome: "busy" }>
  | Readonly<{ outcome: "invalid_request" }>;

export type RestampOutcomeEventsCommand = Readonly<{
  kind: OutcomeRestampKind;
  scanLimit: number;
}>;

export type RestampOutcomeEventsPortResult =
  | Readonly<{
      lapDone: boolean;
      outcome: "restamped";
      restampedCount: number;
      scannedCount: number;
      skippedCount: number;
    }>
  | Readonly<{ outcome: "busy" }>
  | Readonly<{ outcome: "invalid_request" }>;

export interface OutcomeProjectionWorkerPort {
  projectOutcomeEvents(
    command: ProjectOutcomeEventsCommand,
  ): Promise<ProjectOutcomeEventsPortResult>;
  restampOutcomeEvents(
    command: RestampOutcomeEventsCommand,
  ): Promise<RestampOutcomeEventsPortResult>;
}

type Doors<Method extends keyof OutcomeProjectionWorkerPort> = Readonly<{
  doors: Pick<OutcomeProjectionWorkerPort, Method>;
}>;

/**
 * One window of one source. A busy walk (another run holds its cursor) and a refused request are answered
 * as they are, so the caller stops that walk and goes on to the next.
 */
export function projectOutcomeSourceWindow(
  dependencies: Doors<"projectOutcomeEvents">,
  request: Readonly<{ sourceKind: OutcomeEventSourceKind }>,
): Promise<ProjectOutcomeEventsPortResult> {
  return dependencies.doors.projectOutcomeEvents({
    scanLimit: outcomeProjectionScanLimit,
    sourceKind: request.sourceKind,
  });
}

/** One window of one restamp walk, with the same busy and refusal answers. */
export function restampOutcomeEventWindow(
  dependencies: Doors<"restampOutcomeEvents">,
  request: Readonly<{ kind: OutcomeRestampKind }>,
): Promise<RestampOutcomeEventsPortResult> {
  return dependencies.doors.restampOutcomeEvents({
    kind: request.kind,
    scanLimit: outcomeRestampScanLimit,
  });
}
