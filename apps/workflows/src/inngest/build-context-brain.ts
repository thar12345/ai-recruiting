import { eventType, type Inngest } from "inngest";

import {
  claimContextBrainBuild,
  composeContextBrain,
  deadLetterContextBrainBuild,
  planContextFollowUp,
  queueContextBrainBuildForTrigger,
  type ClientContextFollowUpPort,
  type ContextBrainBuildPort,
  type ContextBrainComposerPort,
  type DeadLetterContextBrainBuildPortResult,
  type QueueContextBrainBuildTrigger,
} from "@provena/application";
import {
  contextBrainBuildRequestedEnvelopeSchema,
  contextBrainBuildRequestedEventName,
  contextBrainComposeRequestedEnvelopeSchema,
  contextBrainComposeRequestedEventName,
  contextItemRemovedEnvelopeSchema,
  contextItemRemovedEventName,
} from "@provena/contracts";
import {
  contextBrainBuildClaimAttemptsMaximum,
  contextBrainBuildDebounceSeconds,
} from "@provena/domain";

export const contextBrainBuildRequestedEvent = eventType(
  contextBrainBuildRequestedEventName,
  { schema: contextBrainBuildRequestedEnvelopeSchema, version: "1" },
);
export const contextItemRemovedEvent = eventType(contextItemRemovedEventName, {
  schema: contextItemRemovedEnvelopeSchema,
  version: "1",
});
export const contextBrainComposeRequestedEvent = eventType(
  contextBrainComposeRequestedEventName,
  { schema: contextBrainComposeRequestedEnvelopeSchema, version: "1" },
);

type BuildDatabase = Pick<
  ContextBrainBuildPort,
  | "beginContextBrainComposition"
  | "claimContextBrainBuild"
  | "deadLetterContextBrainBuild"
  | "queueContextBrainBuildForTrigger"
  | "settleContextBrainBuild"
> &
  Pick<
    ClientContextFollowUpPort,
    "loadContextFollowUpPlan" | "requestContextFollowUp"
  >;

/** What the function returns: outcome names, ids and counts, never a fact, a quote or any text. */
export type BuildContextBrainResult = Readonly<{
  outcome: string;
  /** Which Brain the event asked for: the Company Brain, or the Brain of the Role it names. */
  scope: "company" | "role";
  buildId: string | null;
  versionNumber: number | null;
  path: string | null;
  callCount: number;
  factCount: number;
  webItemCount: number;
  keptItemCount: number;
  droppedItemCount: number;
  refusedItemCount: number;
  conflictCount: number;
  /** For a Role build that composed: whether its version carries a seniority band. Else null. */
  seniorityBandProposed: boolean | null;
  /** What the follow-up plan did after a published or unchanged build; null when it did not run. */
  followUpOutcome: string | null;
  /** Asks the follow-up request holds; 0 unless one was queued. */
  followUpAskCount: number;
  errorCode: string | null;
}>;

function summary(
  outcome: string,
  scope: BuildContextBrainResult["scope"],
  values: Partial<Omit<BuildContextBrainResult, "outcome" | "scope">> = {},
): BuildContextBrainResult {
  return Object.freeze({
    outcome,
    scope,
    buildId: values.buildId ?? null,
    versionNumber: values.versionNumber ?? null,
    path: values.path ?? null,
    callCount: values.callCount ?? 0,
    factCount: values.factCount ?? 0,
    webItemCount: values.webItemCount ?? 0,
    keptItemCount: values.keptItemCount ?? 0,
    droppedItemCount: values.droppedItemCount ?? 0,
    refusedItemCount: values.refusedItemCount ?? 0,
    conflictCount: values.conflictCount ?? 0,
    seniorityBandProposed: values.seniorityBandProposed ?? null,
    followUpOutcome: values.followUpOutcome ?? null,
    followUpAskCount: values.followUpAskCount ?? 0,
    errorCode: values.errorCode ?? null,
  });
}

function triggerOf(name: string): QueueContextBrainBuildTrigger | null {
  switch (name) {
    case contextBrainBuildRequestedEventName:
      return "extraction_finished";
    case contextItemRemovedEventName:
      return "item_removed";
    case contextBrainComposeRequestedEventName:
      return "compose_requested";
    default:
      return null;
  }
}

/**
 * The retries-exhausted state as a named function, so a test can reach it; the SDK does not
 * expose the derived failure function to a test engine. An envelope that no longer parses is
 * `not_eligible`: guessing at an event id would dead-letter somebody else's build. The failed run's
 * id and the event that drove it find the build, so a build another run holds is left alone.
 */
export async function deadLetterContextBrainBuildAfterRetries(
  database: Pick<BuildDatabase, "deadLetterContextBrainBuild">,
  eventData: unknown,
  workflowRunId: unknown,
): Promise<DeadLetterContextBrainBuildPortResult> {
  const original =
    contextBrainBuildRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success)
    return Object.freeze({ outcome: "not_eligible" as const });
  return deadLetterContextBrainBuild(database, {
    outboxEventId: original.data.outboxEventId,
    workflowRunId,
  });
}

const afterRetryAt = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * Builds a new version of a Company Brain from what the client's own material says and what public
 * web research found, or of a Role Brain from what the Role's own material says, and publishes it.
 * Three events start it: an extraction that kept a fact, a Member removing an item, and the compose
 * request of a build the sweep or a Member queued. The event's `roleId` names the Brain: null for
 * the Company Brain, a Role for that Role's Brain. A Role build reads the Role's facts, treats the
 * Company Brain's selling points as background that is never evidence, may propose a seniority
 * band (a Role without one is the gap `seniorityBandProposed: false` reports), and ends
 * `nothing_to_build` for a Role with no fact.
 *
 * The first step queues a build or joins the one already queued, so triggers that arrive close
 * together share one; a run that joined returns at once. The run that queued it sleeps thirty seconds
 * before it claims, so a burst of triggers is one build. Claiming waits, a step each, while an
 * extraction of an item the build reads is still running (for at most ten minutes; a Role build waits
 * for its Role's items as well) or another build or run holds the Brain, rechecking at the time the database names, and gives up after twenty
 * checks. One build per Brain composes at a time, and the claim fences the run that holds it.
 *
 * Composing is one step, with the doors that read the input and settle the build and the model calls
 * between them, because the facts, web text and live version the begin door returns must not become
 * a step output: Inngest keeps step outputs in run history. Every step returns outcome names, ids
 * and counts, and no event, return value or thrown message carries a fact, a quote or any text. The
 * paid calls are safe to repeat: a retried step begins again, the call of the failed attempt is
 * settled, a build begins at most four times and a Company is held to a daily number of calls. A
 * failure that can be retried is recorded before the step throws; every terminal outcome returns,
 * and the build records its own failure. A newer build queued meanwhile supersedes the one composing.
 *
 * A build that published or ended unchanged then runs one more step, `plan-context-follow-up`: the
 * rules in the domain package (not a model, project decision D7) map the Brain's empty sections to
 * catalogue asks and queue one follow-up request for those the 14-day and waiting rules allow, at
 * most one open per scope, and nothing at all for a Company without an active connection. The step
 * is its own so that a database failure retries it without composing again; the plan is idempotent
 * per build, so a retry answers `already_queued`. If its retries run out the build stays settled,
 * because the dead-letter door answers `replayed` for a build that ended.
 *
 * Retries are 3. Concurrency is four runs and one per Company, because a Company's builds are
 * serial by design and each holds model calls for minutes; its Role Brains share that key and the
 * Company's daily ceiling of model calls. With MCP Connect off the function returns `disabled`
 * before any step, so nothing is read, no model is called and no money is spent.
 */
export function createBuildContextBrain(
  inngest: Inngest,
  database: BuildDatabase,
  composer: ContextBrainComposerPort,
  enabled: boolean,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.companyId", limit: 1 }],
      id: "build-context-brain-v1",
      name: "Build a Company or Role Brain from client context",
      onFailure: async ({ event, step }) =>
        step.run("dead-letter-context-brain-build", () =>
          deadLetterContextBrainBuildAfterRetries(
            database,
            event.data.event.data,
            event.data.run_id,
          ),
        ),
      retries: 3,
      triggers: [
        contextBrainBuildRequestedEvent,
        contextItemRemovedEvent,
        contextBrainComposeRequestedEvent,
      ],
    },
    async ({ event, runId, step }) => {
      const scope = event.data.roleId === null ? "company" : "role";
      if (!enabled) return summary("disabled", scope);
      const trigger = triggerOf(event.name);
      if (trigger === null) return summary("not_found", scope);

      const queued = await step.run("queue-context-brain-build", () =>
        queueContextBrainBuildForTrigger(database, {
          companyId: event.data.companyId,
          roleId: event.data.roleId,
          trigger,
          recordId: event.data.recordId,
          outboxEventId: event.data.outboxEventId,
          correlationId: event.data.correlationId,
        }),
      );
      if (queued.outcome !== "queued")
        return summary(
          queued.outcome,
          scope,
          "buildId" in queued ? { buildId: queued.buildId } : {},
        );
      const { buildId } = queued;

      await step.sleep(
        "debounce-context-brain-build",
        `${contextBrainBuildDebounceSeconds}s`,
      );

      let claimedBuild = false;
      for (
        let attempt = 1;
        attempt <= contextBrainBuildClaimAttemptsMaximum;
        attempt += 1
      ) {
        const claim = await step.run(
          `claim-context-brain-build-${attempt}`,
          () =>
            claimContextBrainBuild(database, {
              buildId,
              workflowRunId: runId,
            }),
        );
        if (claim.outcome === "claimed") {
          claimedBuild = true;
          break;
        }
        if (claim.outcome === "waiting" || claim.outcome === "busy") {
          await step.sleepUntil(
            `wait-context-brain-build-${attempt}`,
            afterRetryAt(claim.retryAt),
          );
          continue;
        }
        return summary(claim.outcome, scope, {
          buildId,
          errorCode:
            claim.outcome === "company_unavailable" ||
            claim.outcome === "role_unavailable"
              ? claim.outcome
              : null,
        });
      }
      if (!claimedBuild) throw new Error("context_brain_build_wait_exhausted");

      const composed = await step.run("compose-context-brain", async () => {
        const result = await composeContextBrain(database, composer, {
          buildId,
          workflowRunId: runId,
          correlationId: event.data.correlationId,
        });
        if (result.outcome === "retryable_failure")
          throw new Error("context_brain_build_retryable");
        return result;
      });
      if (composed.outcome !== "published" && composed.outcome !== "unchanged")
        return summary(composed.outcome, scope, { ...composed, buildId });

      const followUp = await step.run("plan-context-follow-up", () =>
        planContextFollowUp(database, {
          buildId,
          correlationId: event.data.correlationId,
        }),
      );
      return summary(composed.outcome, scope, {
        ...composed,
        buildId,
        followUpOutcome: followUp.outcome,
        followUpAskCount: followUp.askCount,
      });
    },
  );
}
