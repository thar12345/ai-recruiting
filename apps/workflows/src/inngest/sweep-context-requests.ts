import {
  importRoleInputsAsContext,
  queueDueContextBrainBuilds,
  requeueContextItemExtractions,
  sweepContextRequests,
  type ClientContextManualPort,
  type ClientContextRequestPort,
  type ContextBrainBuildPort,
  type ContextItemExtractionPort,
} from "@provena/application";
import {
  contextBrainBuildSweepBatchMaximum,
  contextExtractionRequeueBatchMaximum,
} from "@provena/domain";
import { randomUUID } from "node:crypto";
import { cron, type Inngest } from "inngest";

export const contextRequestSweepSchedule = "*/5 * * * *";
export const contextRequestSweepBatchSize = 200;
export const roleInputImportBatchSize = 25;
export const contextItemExtractionRequeueBatchSize =
  contextExtractionRequeueBatchMaximum;
export const contextBrainBuildQueueBatchSize =
  contextBrainBuildSweepBatchMaximum;

/**
 * Records expired and cancelled context requests and queues the first request of every connected
 * Company and Role that has none, which catches Roles made by the current screens or by chat. Then
 * it mirrors up to 25 job descriptions and intake transcripts that have no context item yet, which
 * is how Roles made before and outside the connector get the same items a connector would send, and
 * each source is recorded so it is handled once. One run happens at a time, and a failed run
 * retries: each door re-reads its own rows, so the next tick covers whatever a run left, and the
 * import is a second step so a failure there never repeats the sweep. A third step catches context
 * items whose extraction never ran or stalled: it queues the first attempt of an item that has
 * none, asks again for an attempt stuck past its grace, and queues the next attempt of one that hit
 * the daily ceiling on an earlier day, up to 100 items a pass, in a step of its own so a failure
 * there repeats neither of the others. A fourth step queues the Company Brain builds that are due,
 * up to 25 a pass: a Company whose research changed since its last build, whose extracted facts
 * that build did not read, or whose build used an item that is gone, and it wakes a queued build
 * whose driver was lost. It leaves a Company alone for an hour after a failed build, for the day
 * after it hit its call ceiling, and for a day after three failures in a row. The step outputs hold
 * counts and a flag, never an identifier. It runs only while MCP Connect is on. The copied text is
 * personal data, so the import starts only when an owner turns MCP Connect on, and the extraction
 * and the Brain builds are what consume it. The sweep needs the switch too, because no connection
 * can be served otherwise.
 */
export function createSweepContextRequests(
  inngest: Inngest,
  database: Pick<ClientContextRequestPort, "sweepContextRequests"> &
    Pick<ClientContextManualPort, "importRoleInputsAsContext"> &
    Pick<ContextItemExtractionPort, "requeueContextItemExtractions"> &
    Pick<ContextBrainBuildPort, "queueDueContextBrainBuilds">,
  enabled: boolean,
  newCorrelationId: () => string = randomUUID,
) {
  return inngest.createFunction(
    {
      id: "sweep-context-requests-v1",
      name: "Sweep context requests",
      concurrency: 1,
      retries: 3,
      triggers: [cron(contextRequestSweepSchedule)],
    },
    async ({ step }) => {
      if (!enabled) {
        return {
          outcome: "disabled" as const,
          queuedCount: 0,
          expiredCount: 0,
          cancelledCount: 0,
          roleInputs: {
            importedCount: 0,
            duplicateCount: 0,
            refusedCount: 0,
            hasMore: false,
          },
          extractions: {
            queuedCount: 0,
            redispatchedCount: 0,
            hasMore: false,
          },
          brainBuilds: {
            queuedCount: 0,
            redispatchedCount: 0,
            expiredCount: 0,
            hasMore: false,
          },
        };
      }
      const swept = await step.run("sweep-context-requests", async () => {
        const result = await sweepContextRequests(database, {
          limit: contextRequestSweepBatchSize,
          correlationId: newCorrelationId(),
        });
        if (result.outcome !== "swept")
          throw new Error("The context request sweep was refused.");
        return {
          outcome: "swept" as const,
          queuedCount: result.queuedCount,
          expiredCount: result.expiredCount,
          cancelledCount: result.cancelledCount,
          hasMore: result.hasMore,
        };
      });
      const roleInputs = await step.run("import-role-inputs", async () => {
        const result = await importRoleInputsAsContext(database, {
          limit: roleInputImportBatchSize,
          correlationId: newCorrelationId(),
        });
        if (result.outcome !== "imported")
          throw new Error("The role input import was refused.");
        return {
          importedCount: result.importedCount,
          duplicateCount: result.duplicateCount,
          refusedCount: result.refusedCount,
          hasMore: result.hasMore,
        };
      });
      const extractions = await step.run(
        "requeue-context-item-extractions",
        async () => {
          const result = await requeueContextItemExtractions(database, {
            limit: contextItemExtractionRequeueBatchSize,
            correlationId: newCorrelationId(),
          });
          if (result.outcome !== "requeued")
            throw new Error("The context item extraction sweep was refused.");
          return {
            queuedCount: result.queuedCount,
            redispatchedCount: result.redispatchedCount,
            hasMore: result.hasMore,
          };
        },
      );
      const brainBuilds = await step.run(
        "queue-due-context-brain-builds",
        async () => {
          const result = await queueDueContextBrainBuilds(database, {
            limit: contextBrainBuildQueueBatchSize,
            correlationId: newCorrelationId(),
          });
          if (result.outcome !== "queued")
            throw new Error("The context brain build sweep was refused.");
          return {
            queuedCount: result.queuedCount,
            redispatchedCount: result.redispatchedCount,
            expiredCount: result.expiredCount,
            hasMore: result.hasMore,
          };
        },
      );
      return { ...swept, roleInputs, extractions, brainBuilds };
    },
  );
}
