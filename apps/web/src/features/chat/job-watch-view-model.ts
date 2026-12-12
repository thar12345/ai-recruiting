import type { Route } from "next";

import {
  isJobWatchSettled,
  type ChatJobWatch,
} from "@/features/chat/job-watch-contract";

export type JobStepKey = "judging" | "queued" | "reading" | "searching";
export type JobStepStatus = "current" | "done" | "waiting";

export type JobStep = Readonly<{
  /** Profiles read so far, on the reading step only. */
  count: number | null;
  key: JobStepKey;
  status: JobStepStatus;
}>;

/** How a settled job ended. Always drawn as words and an icon, never colour alone. */
export type JobEnd =
  | Readonly<{
      kind: "done";
      matchCount: number | null;
      nearMissCount: number | null;
    }>
  | Readonly<{ failureCode: string | null; kind: "failed" }>
  | Readonly<{ kind: "stopped" }>;

export type JobStatusModel = Readonly<{
  /** Set once the job has settled; the steps are then gone. */
  end: JobEnd | null;
  /** Opens the finished search's pack in the side panel; null until it is done. */
  opener: Readonly<{
    packId: string;
    roleId: string;
    toolCallId: string;
  }> | null;
  /** The Role's Candidates tab, where the people approved from the results are. */
  roleHref: Route | null;
  runNumber: number | null;
  /** Dollars the search has cost so far and its cap, when it has cost anything. */
  spend: Readonly<{ capMicroUsd: number | null; costMicroUsd: number }> | null;
  steps: readonly JobStep[];
}>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * The run a confirmed search started, when the proposal ended executed and its
 * result names one. Anything else has no job to follow.
 */
export function executedRunId(
  proposal: Readonly<{
    result: Readonly<Record<string, unknown>> | null;
    status: string;
  }>,
): string | null {
  const runId = proposal.result?.runId;
  return proposal.status === "executed" &&
    typeof runId === "string" &&
    uuidPattern.test(runId)
    ? runId
    : null;
}

export function candidatesTabHref(roleId: string): Route {
  return `/roles/${encodeURIComponent(roleId)}/candidates` as Route;
}

function stepsFor(watch: ChatJobWatch | null): readonly JobStep[] {
  const state = watch?.state ?? "queued";
  const scanned = watch?.scannedCount ?? 0;
  const reading = scanned > 0;
  const stage = (
    key: JobStepKey,
    status: JobStepStatus,
    count: number | null = null,
  ): JobStep => ({ count, key, status });

  if (state === "queued")
    return [
      stage("queued", "current"),
      stage("searching", "waiting"),
      stage("judging", "waiting"),
    ];
  if (state === "searching")
    return reading
      ? [
          stage("queued", "done"),
          stage("searching", "done"),
          stage("reading", "current", scanned),
          stage("judging", "waiting"),
        ]
      : [
          stage("queued", "done"),
          stage("searching", "current"),
          stage("judging", "waiting"),
        ];
  return reading
    ? [
        stage("queued", "done"),
        stage("searching", "done"),
        stage("reading", "done", scanned),
        stage("judging", "current"),
      ]
    : [
        stage("queued", "done"),
        stage("searching", "done"),
        stage("judging", "current"),
      ];
}

function endFor(watch: ChatJobWatch | null): JobEnd | null {
  if (watch === null || !isJobWatchSettled(watch.state)) return null;
  switch (watch.state) {
    case "done":
      return {
        kind: "done",
        matchCount: watch.matchCount,
        nearMissCount: watch.nearMissCount,
      };
    case "failed":
      return { failureCode: watch.failureCode, kind: "failed" };
    default:
      return { kind: "stopped" };
  }
}

/**
 * What the job status card draws. A null watch is a job just confirmed whose
 * watch has not been read yet: it starts at the first step. A settled job has
 * no steps, only how it ended.
 */
export function toJobStatusModel(watch: ChatJobWatch | null): JobStatusModel {
  const end = endFor(watch);
  const cost = watch?.costMicroUsd ?? 0;
  return {
    end,
    opener:
      watch !== null && watch.state === "done" && watch.roleId !== null
        ? {
            packId: watch.runId,
            roleId: watch.roleId,
            toolCallId: watch.toolCallId,
          }
        : null,
    roleHref:
      watch?.roleId === null || watch === null
        ? null
        : candidatesTabHref(watch.roleId),
    runNumber: watch?.runNumber ?? null,
    spend:
      cost > 0
        ? { capMicroUsd: watch?.costCapMicroUsd ?? null, costMicroUsd: cost }
        : null,
    steps: end === null ? stepsFor(watch) : [],
  };
}
