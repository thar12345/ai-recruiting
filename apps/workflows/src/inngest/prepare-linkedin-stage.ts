import { randomUUID } from "node:crypto";
import { cron, eventType, NonRetriableError, type Inngest } from "inngest";
import {
  prepareLinkedInStage,
  type HeyReachCampaignPort,
  type LinkedInStagePreparationPort,
  type LinkedInStagePreparationResult,
  type ProviderIdempotencyPort,
} from "@provena/application";
import {
  linkedInStagePrepareRequestedEnvelopeSchema,
  linkedInStagePrepareRequestedEventName,
} from "@provena/contracts";

const stagePrepareRequested = eventType(
  linkedInStagePrepareRequestedEventName,
  {
    schema: linkedInStagePrepareRequestedEnvelopeSchema,
    version: "1",
  },
);
const preparationBudgetMilliseconds = 180_000;

/** One private step keeps reviewed copy and provider responses out of history.
 * Each application call fences its durable stage and provider effects. Zero
 * retries preserve ambiguous outcomes for the next bounded recovery sweep. */
export function createPrepareLinkedInStage(
  inngest: Inngest,
  ports: Readonly<{
    repository: LinkedInStagePreparationPort;
    idempotency: ProviderIdempotencyPort;
    provider: HeyReachCampaignPort | null;
    workspaceId: string | null;
  }>,
  dependencies: Readonly<{ now: () => Date }> = { now: () => new Date() },
) {
  return inngest.createFunction(
    {
      id: "prepare-linkedin-stage-v1",
      name: "Prepare inactive LinkedIn stages",
      retries: 0,
      concurrency: 1,
      throttle: { limit: 5, period: "1m" },
      triggers: [stagePrepareRequested, cron("* * * * *")],
    },
    async ({ event, step }) => {
      let requestedStageId: string | null = null;
      let correlationId: string | null = null;
      if (event.name === linkedInStagePrepareRequestedEventName) {
        const parsed = linkedInStagePrepareRequestedEnvelopeSchema.safeParse(
          event.data,
        );
        if (!parsed.success)
          throw new NonRetriableError("linkedin_stage_event_invalid");
        requestedStageId = parsed.data.stageId;
        correlationId = parsed.data.correlationId;
      }
      return step.run("prepare-inactive-linkedin-stages", async () => {
        if (ports.provider === null || ports.workspaceId === null)
          return { outcome: "disabled" as const, stages: [] };
        try {
          const deadline = new Date(
            dependencies.now().getTime() + preparationBudgetMilliseconds,
          );
          const correlation = correlationId ?? randomUUID();
          const stages =
            requestedStageId === null
              ? (
                  await ports.repository.recoverLinkedInStagePreparations({
                    limit: 2,
                  })
                )
                  .slice(0, 2)
                  .map((stage) => stage.stageId)
              : [requestedStageId];
          const outcomes: LinkedInStagePreparationResult[] = [];
          for (const stageId of stages) {
            if (dependencies.now().getTime() >= deadline.getTime()) break;
            const result = await prepareLinkedInStage(
              {
                ...ports,
                provider: ports.provider,
                workspaceId: ports.workspaceId,
              },
              {
                stageId,
                correlationId: correlation,
              },
              { now: dependencies.now, deadline },
            );
            outcomes.push({ stageId: result.stageId, outcome: result.outcome });
          }
          return { outcome: "processed" as const, stages: outcomes };
        } catch {
          throw new Error("linkedin_stage_preparation_failed");
        }
      });
    },
  );
}
