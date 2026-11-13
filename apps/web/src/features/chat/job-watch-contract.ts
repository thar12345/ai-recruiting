import type { AgentJobWatch } from "@provena/application";
import { sourcingRunFailureCodes } from "@provena/contracts";
import { z } from "zod";

/**
 * What the jobs route answers and the chat's job poller reads. The server and
 * the browser both import this file, so it carries only the schema: a watch is
 * identifiers, tokens, counts and times, never a name or a message.
 */

/** Mirrors `agentJobWatchStates` in the application; a test keeps them equal. */
export const jobWatchStates = [
  "queued",
  "searching",
  "judging",
  "done",
  "failed",
  "stopped",
] as const;
export type JobWatchState = (typeof jobWatchStates)[number];

export const settledJobWatchStates = ["done", "failed", "stopped"] as const;

export function isJobWatchSettled(state: JobWatchState): boolean {
  return settledJobWatchStates.some((settled) => settled === state);
}

const count = z.number().int().nonnegative();

export const chatJobWatchSchema = z.strictObject({
  costCapMicroUsd: count.nullable(),
  costMicroUsd: count.nullable(),
  failureCode: z.enum(sourcingRunFailureCodes).nullable(),
  matchCount: count.nullable(),
  nearMissCount: count.nullable(),
  roleId: z.uuid().nullable(),
  runId: z.uuid(),
  runNumber: z.number().int().positive().nullable(),
  scannedCount: count.nullable(),
  settledAt: z.iso.datetime().nullable(),
  state: z.enum(jobWatchStates),
  toolCallId: z.uuid(),
  watchId: z.uuid(),
});
export type ChatJobWatch = z.infer<typeof chatJobWatchSchema>;

export const chatJobWatchesResponseSchema = z.strictObject({
  status: z.literal("ok"),
  watches: z.array(chatJobWatchSchema).max(20),
});
export type ChatJobWatchesResponse = z.infer<
  typeof chatJobWatchesResponseSchema
>;

/** A watch as the route answers it and the page hands it to the poller. */
export function toChatJobWatch(watch: AgentJobWatch): ChatJobWatch {
  return {
    costCapMicroUsd: watch.costCapMicroUsd,
    costMicroUsd: watch.costMicroUsd,
    failureCode: watch.failureCode,
    matchCount: watch.matchCount,
    nearMissCount: watch.nearMissCount,
    roleId: watch.roleId,
    runId: watch.runId,
    runNumber: watch.runNumber,
    scannedCount: watch.scannedCount,
    settledAt: watch.settledAt?.toISOString() ?? null,
    state: watch.state,
    toolCallId: watch.toolCallId,
    watchId: watch.watchId,
  };
}
