import { eventType, type Inngest } from "inngest";

import {
  runSourcingChatTurn,
  sourcingChatTurnFailureTelemetry,
  sourcingChatTurnRepairTelemetry,
  type SourcingChatAgentPort,
  type SourcingChatTurnPort,
  type SourcingChatTurnTools,
} from "@provena/application";
import { sourcingChatTurnRequestedEnvelopeSchema } from "@provena/contracts";

import { workflowsLogger } from "../observability";

export const sourcingChatTurnRequestedEvent = eventType(
  "provena/sourcing-chat.turn.requested.v1",
  { schema: sourcingChatTurnRequestedEnvelopeSchema, version: "1" },
);

/**
 * The sole writer of `workflow_retries_exhausted` for this job type, as a
 * named function rather than an inline handler, following
 * `deadLetterCampaignCopyDraft`.
 *
 * An envelope that no longer parses is `not_found`: the run it belonged to
 * cannot be identified, and guessing at a record id would dead-letter
 * somebody else's turn.
 */
export async function deadLetterSourcingChatTurn(
  database: Pick<SourcingChatTurnPort, "deadLetterSourcingChatTurn">,
  eventData: unknown,
): Promise<
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
> {
  const original = sourcingChatTurnRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return database.deadLetterSourcingChatTurn(original.data.recordId);
}

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * A failure handler has one attempt. If its job still has a live claim, wait
 * through each authoritative lease before trying to terminalize it, exactly
 * as `settleCampaignCopyDraftFailure` does.
 */
export async function settleSourcingChatTurnFailure(
  deadLetter: (
    attempt: number,
  ) => ReturnType<typeof deadLetterSourcingChatTurn>,
  sleepUntil: (date: Date, attempt: number) => Promise<unknown>,
) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await deadLetter(attempt);
    if (result.outcome !== "busy") return result;
    await sleepUntil(afterLease(result.retryAt), attempt);
  }
}

/**
 * PRO-253. One attempt to answer a chat message.
 *
 * `retries: 0`: there is no scheduled recovery sweep for sourcing chat, so a
 * job that never reaches this function (the outbox publish failed, or the
 * worker was down) is recovered lazily the next time a Member sends a
 * message, by `request_sourcing_chat_turn` itself. A job that DOES reach this
 * function and fails is dead-lettered immediately by `onFailure` -- there is
 * no next attempt to ask for.
 *
 * The whole answer sits in one `step.run` because it is a single sensitive
 * operation: the claim carries both Brains and the member's message, and
 * Inngest persists step inputs and outputs. The per-Role concurrency key is
 * what keeps a duplicate delivery from racing the one-active-turn index.
 */
export function createRespondSourcingChat(
  inngest: Inngest,
  database: SourcingChatTurnPort,
  agent: SourcingChatAgentPort,
  tools: SourcingChatTurnTools,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "respond-sourcing-chat-v1",
      name: "Respond to a Role's sourcing message",
      onFailure: async ({ event, step }) => {
        return settleSourcingChatTurnFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(`dead-letter-sourcing-chat-turn${suffix}`, () =>
              deadLetterSourcingChatTurn(database, event.data.event.data),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-sourcing-chat-lease"
                : `wait-for-sourcing-chat-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 0,
      triggers: [sourcingChatTurnRequestedEvent],
    },
    async ({ event, step }) => {
      const startedAt = Date.now();
      const result = await step.run(
        "respond-and-persist-sourcing-turn",
        async () => {
          const attempt = await runSourcingChatTurn(
            database,
            agent,
            tools,
            event.data.recordId,
            { now: () => new Date() },
          );
          // A retryable failure has already been recorded; throwing is only
          // how `onFailure` is invoked, since this function has no retry
          // budget of its own. A terminal one returns, so nothing is thrown
          // for a refusal or invalid output.
          if (attempt.outcome === "retryable_failure") {
            throw new Error("sourcing_chat_turn_retryable");
          }
          return attempt;
        },
      );
      // One content-free line per terminal failure: identifiers, the closed
      // error code and reason, the tool call count and elapsed time -- never
      // the Member's message, a Brain line or the model's reply.
      if (result.outcome === "failed") {
        workflowsLogger.info(
          sourcingChatTurnFailureTelemetry(
            event.data.correlationId,
            result,
            Date.now() - startedAt,
          ),
          "sourcing_chat_turn_failed",
        );
      } else if (result.repairRoundUsed) {
        workflowsLogger.info(
          sourcingChatTurnRepairTelemetry(
            event.data.correlationId,
            result,
            Date.now() - startedAt,
          ),
          "sourcing_chat_turn_repaired",
        );
      }
      return result;
    },
  );
}
