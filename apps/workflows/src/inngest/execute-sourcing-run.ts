import { eventType, type Inngest } from "inngest";

import {
  runSourcingRun,
  type SourcingRunPort,
  type SourcingRunSearchPort,
} from "@provena/application";
import { sourcingRunRequestedEnvelopeSchema } from "@provena/contracts";

export const sourcingRunRequestedEvent = eventType(
  "provena/sourcing-run.requested.v1",
  { schema: sourcingRunRequestedEnvelopeSchema, version: "1" },
);

/**
 * The sole writer of `workflow_retries_exhausted` for this job type, as a
 * named function following `deadLetterSourcingChatTurn`.
 *
 * An envelope that no longer parses is `not_found`: the run it belonged to
 * cannot be identified, and guessing at a record id would dead-letter
 * somebody else's run.
 */
export async function deadLetterSourcingRun(
  database: Pick<SourcingRunPort, "deadLetterSourcingRun">,
  eventData: unknown,
): Promise<
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
> {
  const original = sourcingRunRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return database.deadLetterSourcingRun(original.data.recordId);
}

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * A failure handler has one attempt. If its job still has a live claim, wait
 * through each authoritative lease before trying to terminalize it, exactly
 * as `settleSourcingChatTurnFailure` does.
 */
export async function settleSourcingRunFailure(
  deadLetter: (attempt: number) => ReturnType<typeof deadLetterSourcingRun>,
  sleepUntil: (date: Date, attempt: number) => Promise<unknown>,
) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await deadLetter(attempt);
    if (result.outcome !== "busy") return result;
    await sleepUntil(afterLease(result.retryAt), attempt);
  }
}

/**
 * PRO-256. One attempt to run one bounded provider search.
 *
 * `retries: 0`: the paid `POST /person/search` call must never be issued
 * twice for the same run, so there is no Inngest retry budget. A job that
 * never reaches this function (the outbox publish failed, or the worker was
 * down) is recovered lazily the next time a Member requests a run, by
 * `request_sourcing_run` itself. A job that DOES reach this function and
 * throws (an `incomplete` outcome: the search ran but a chunk write or the
 * completion call found a stale or expired lease) is dead-lettered
 * immediately by `onFailure`.
 *
 * The whole attempt sits in one `step.run`: the claim, the compiled filter
 * tree and every profile row are sensitive, and Inngest persists step inputs
 * and outputs, so nothing sensitive may cross a step boundary. The per-Role
 * concurrency key is what keeps a duplicate delivery from racing the
 * one-active-run index; the global limit of two keeps two Roles' searches
 * from starving the token-pace gate at once.
 */
export function createExecuteSourcingRun(
  inngest: Inngest,
  database: SourcingRunPort,
  search: SourcingRunSearchPort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      id: "execute-sourcing-run-v1",
      name: "Run one Role's bounded sourcing search",
      onFailure: async ({ event, step }) => {
        return settleSourcingRunFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(`dead-letter-sourcing-run${suffix}`, () =>
              deadLetterSourcingRun(database, event.data.event.data),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-sourcing-run-lease"
                : `wait-for-sourcing-run-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 0,
      triggers: [sourcingRunRequestedEvent],
    },
    async ({ event, step }) => {
      const result = await step.run(
        "search-and-persist-sourcing-run",
        async () => {
          const attempt = await runSourcingRun(
            database,
            search,
            event.data.recordId,
            { now: () => new Date() },
          );
          // `incomplete` means the paid call already ran but neither the run
          // nor its job has been settled; throwing is only how `onFailure`
          // is invoked, since this function has no retry budget of its own.
          // Every other outcome -- completed, a named failure, or one the
          // claim itself already settled -- returns normally.
          if (attempt.outcome === "incomplete") {
            throw new Error("sourcing_run_incomplete");
          }
          return attempt;
        },
      );
      return result;
    },
  );
}
