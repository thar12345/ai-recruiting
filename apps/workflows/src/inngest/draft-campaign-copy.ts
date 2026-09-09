import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  runCampaignCopyDraft,
  type CampaignBodySanitizerPort,
  type CampaignCopyDraftPort,
  type CampaignCopyDrafterPort,
} from "@provena/application";
import { campaignCopyDraftRequestedEnvelopeSchema } from "@provena/contracts";

export const campaignCopyDraftRequestedEvent = eventType(
  "provena/campaign-copy.draft.requested.v1",
  { schema: campaignCopyDraftRequestedEnvelopeSchema, version: "1" },
);

/**
 * The sixth visible state, as a named function rather than an inline handler.
 *
 * The SDK derives the failure handler's own function from `onFailure` and does
 * not expose it to a test engine, so the behaviour lives here where a test can
 * reach it and `onFailure` is one line of wiring.
 *
 * An envelope that no longer parses is `not_found`: the run it belonged to
 * cannot be identified, and guessing at a record id would dead-letter somebody
 * else's draft. Inngest gives `onFailure` the original IDs-only event, not the
 * claim token returned inside the failed step, so the database job-row lock and
 * live-lease check are the recovery fence. Putting a token in the event would
 * pin the first claim and still could not authorize a delayed failure handler
 * after a later claim recovered the job.
 */
export async function deadLetterCampaignCopyDraft(
  database: Pick<CampaignCopyDraftPort, "deadLetterCampaignCopyDraft">,
  eventData: unknown,
): Promise<
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
> {
  const original =
    campaignCopyDraftRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return database.deadLetterCampaignCopyDraft(original.data.recordId);
}

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * A failure handler has one SDK attempt. If its job still has a live claim,
 * wait through each authoritative lease before trying to terminalize it. A
 * claimant that succeeds during a wait wins; an abandoned final claim becomes
 * visible as retries exhausted instead of remaining processing forever.
 */
export async function settleCampaignCopyDraftFailure(
  deadLetter: (
    attempt: number,
  ) => ReturnType<typeof deadLetterCampaignCopyDraft>,
  sleepUntil: (date: Date, attempt: number) => Promise<unknown>,
) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await deadLetter(attempt);
    if (result.outcome !== "busy") return result;
    await sleepUntil(afterLease(result.retryAt), attempt);
  }
}

/**
 * PRD V1-OUT-33/36. One drafting attempt per delivery.
 *
 * The whole attempt sits in one `step.run` because it is a single sensitive
 * operation: the prompt it builds carries both Brains and the job description,
 * and Inngest persists step inputs and outputs. Splitting it would put source
 * text and drafted copy into the run history.
 *
 * The per-Role concurrency key is what makes a CPL's second press a no-op
 * rather than a second version: with the one-active unique index admitting
 * one active draft per campaign, a displaced delivery finds nothing to claim.
 */
export function createDraftCampaignCopy(
  inngest: Inngest,
  database: CampaignCopyDraftPort,
  drafter: CampaignCopyDrafterPort,
  sanitizer: CampaignBodySanitizerPort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "draft-campaign-copy-v1",
      name: "Draft a Role's campaign sequence",
      onFailure: async ({ event, step }) => {
        return settleCampaignCopyDraftFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(`dead-letter-campaign-copy-draft${suffix}`, () =>
              deadLetterCampaignCopyDraft(database, event.data.event.data),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-campaign-copy-lease"
                : `wait-for-campaign-copy-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 5,
      triggers: [campaignCopyDraftRequestedEvent],
    },
    async ({ event, step }) => {
      const result = await step.run(
        "draft-and-persist-campaign-copy",
        async () => {
          const attempt = await runCampaignCopyDraft(
            database,
            drafter,
            sanitizer,
            event.data.recordId,
          );
          // A retryable failure has already been recorded; throwing is only how
          // the next attempt is asked for. A terminal one returns, so no retry
          // is spent on a refusal, invalid output or failed grounding.
          if (attempt.outcome === "retryable_failure") {
            if (attempt.retryAt !== null) {
              throw new RetryAfterError(
                "campaign_copy_draft_claim_busy",
                afterLease(attempt.retryAt),
              );
            }
            throw new Error("campaign_copy_draft_retryable");
          }
          return attempt;
        },
      );
      return result;
    },
  );
}
