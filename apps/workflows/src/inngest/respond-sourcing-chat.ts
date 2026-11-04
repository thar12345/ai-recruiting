import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  runSourcingChatTurn,
  sourcingChatTurnFailureTelemetry,
  sourcingChatTurnRepairTelemetry,
  type SourcingChatAgentPort,
  type SourcingChatExaAdmission,
  type SourcingChatTurnEnvelopeStore,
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

/**
 * PRO-253. One attempt to answer a chat message.
 *
 * Two retries give a transient provider timeout or unavailable response a
 * fresh, fenced database claim without asking the Member to resend. Each
 * attempt has its own 180-second lease; `fail_sourcing_chat_turn` returns a
 * retryable attempt to pending before Inngest schedules the next one. A job
 * that never reaches this function is still recovered lazily by the next
 * Member request, and `onFailure` dead-letters only after the retry budget.
 *
 * The whole answer sits in one `step.run` because it is a single sensitive
 * operation: the claim carries both Brains and the member's message, and
 * Inngest persists step inputs and outputs. The per-job concurrency key
 * (the event's `recordId`, the job id) is what keeps a duplicate delivery from
 * racing itself while turns on different threads of one Role run side by side;
 * the one-active-turn-per-thread index is the database's own rule.
 */
export function createRespondSourcingChat(
  inngest: Inngest,
  database: SourcingChatTurnPort &
    SourcingChatTurnEnvelopeStore &
    SourcingChatExaAdmission,
  agent: SourcingChatAgentPort,
  tools: SourcingChatTurnTools,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.recordId", limit: 1 }],
      id: "respond-sourcing-chat-v1",
      name: "Respond to a Role's sourcing message",
      onFailure: async ({ event, step }) => {
        // A duplicate delivery may exhaust its retries while another claim
        // still owns the turn. Leave that live claim alone; the request door
        // can recover an abandoned lease if it never finishes.
        return step.run("dead-letter-sourcing-chat-turn", () =>
          deadLetterSourcingChatTurn(database, event.data.event.data),
        );
      },
      retries: 2,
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
          // The failure was recorded under this claim. Throwing makes Inngest
          // retry with a fresh claim, or run `onFailure` after the final try.
          if (attempt.outcome === "retryable_failure") {
            if (attempt.retryAt !== null) {
              throw new RetryAfterError(
                "sourcing_chat_turn_busy",
                new Date(Date.parse(attempt.retryAt) + 1_000),
              );
            }
            workflowsLogger.info(
              sourcingChatTurnFailureTelemetry(
                event.data.correlationId,
                attempt,
                Date.now() - startedAt,
              ),
              "sourcing_chat_turn_retrying",
            );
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
