import { cron, type Inngest } from "inngest";

import type { AgentTranscriptRedactionStore } from "@provena/database";

import { workflowsLogger } from "../observability";

const redactionBatchSize = 250;
const maximumRedactionBatches = 120;
const redactionDeadlineMilliseconds = 120_000;

export interface AgentTranscriptRedactionTelemetry {
  readonly record: (fields: Readonly<Record<string, unknown>>) => void;
}

const productionTelemetry: AgentTranscriptRedactionTelemetry = Object.freeze({
  record: (fields: Readonly<Record<string, unknown>>) =>
    workflowsLogger.info(fields, "agent_transcript_redaction"),
});

/**
 * PRO-577: sweeps agent chat for tool calls whose personal data is past its
 * 12 months. Each batch is one worker-door call that redacts up to 250 calls
 * and clears up to 250 provider states; a batch that fills neither means the
 * backlog is drained. The cap of 120 batches and the 120 s deadline keep one
 * run under the 240 s checkpoint, and `safetyCapReached` reports a backlog that
 * the next day's run continues. Only counts leave the database.
 */
export async function drainExpiredAgentTranscripts(
  database: AgentTranscriptRedactionStore,
  now: Date,
  telemetry: AgentTranscriptRedactionTelemetry,
  monotonicNow: () => number = () => performance.now(),
) {
  const startedAt = monotonicNow();
  let batches = 0;
  let toolCallsRedacted = 0;
  let providerStatesCleared = 0;
  let drained = false;
  try {
    while (
      batches < maximumRedactionBatches &&
      monotonicNow() - startedAt < redactionDeadlineMilliseconds
    ) {
      const batch = await database.redactExpiredAgentTranscripts({
        batchSize: redactionBatchSize,
        now,
      });
      batches += 1;
      toolCallsRedacted += batch.toolCallsRedacted;
      providerStatesCleared += batch.providerStatesCleared;
      if (
        batch.toolCallsRedacted < redactionBatchSize &&
        batch.providerStatesCleared < redactionBatchSize
      ) {
        drained = true;
        break;
      }
    }
  } catch (cause) {
    throw new Error("agent_transcript_redaction_failed", { cause });
  }
  telemetry.record({
    batches,
    drained,
    event: "agent_transcript_redaction",
    providerStatesCleared,
    safetyCapReached: !drained,
    toolCallsRedacted,
  });
  return Object.freeze({
    batches,
    drained,
    providerStatesCleared,
    toolCallsRedacted,
  });
}

/**
 * Daily at 04:37 UTC, clear of the other crons' minutes. `concurrency: 1`
 * because it is a sweep; `retries: 5` because the door only re-claims rows that
 * are still due, so a repeat redacts nothing twice. The step is one boundary and
 * reads the clock inside it, so a retry measures its own 12 months.
 */
export function createRedactAgentTranscripts(
  inngest: Inngest,
  database: AgentTranscriptRedactionStore,
  now: () => Date = () => new Date(),
  telemetry: AgentTranscriptRedactionTelemetry = productionTelemetry,
  monotonicNow: () => number = () => performance.now(),
) {
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "redact-agent-transcripts-v1",
      name: "Redact expired agent chat tool results",
      retries: 5,
      triggers: [cron("37 4 * * *")],
    },
    async ({ step }) =>
      step.run("redact-expired-agent-transcripts", () =>
        drainExpiredAgentTranscripts(database, now(), telemetry, monotonicNow),
      ),
  );
}
