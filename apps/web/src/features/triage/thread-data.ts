import "server-only";

import type { SubmissionClientState } from "@provena/application";

import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";

import { loadLinkedInReplyPanel } from "./linkedin-reply-data";
import { toTriageMessageBodies } from "./message-body-data";
import type { HistoricalReplyReviewsState } from "./triage-action-state";
import type { SubmissionDeliveryState } from "./submission-delivery-state";

import { runTriageRead, triageReadRefused } from "./triage-read";
import { triageReplySendEnabled } from "./triage-runtime-availability.server";
import {
  toTriageThreadView,
  type TriageRegionData,
  type TriageThreadViewModel,
} from "./view-model";

export type TriageThreadData = TriageRegionData<TriageThreadViewModel>;

/**
 * TS54 covers a thread that does not exist and one the Member cannot see, so
 * a malformed deep-link id is `not_found` too.
 */
export async function loadTriageThreadData(
  conversationId: string,
): Promise<TriageThreadData> {
  return runTriageRead("thread", async (database, actor) => {
    let result:
      | Awaited<ReturnType<typeof database.loadTriageThreadWithClientState>>
      | Awaited<ReturnType<typeof database.loadTriageThread>>;
    if (slackClientApprovalEnabled()) {
      try {
        result = await database.loadTriageThreadWithClientState({
          ...actor,
          conversationId,
        });
      } catch {
        // Client detail is optional. A broken projection must not hide the
        // protected email thread that Triage can still load independently.
        result = await database.loadTriageThread({ actor, conversationId });
      }
    } else {
      result = await database.loadTriageThread({ actor, conversationId });
    }
    switch (result.outcome) {
      case "loaded": {
        const triage = "triage" in result ? result.triage : result;
        const clientState: SubmissionClientState | null =
          "clientState" in result ? result.clientState : null;
        let clientDelivery: SubmissionDeliveryState = { status: "disabled" };
        if (slackClientApprovalEnabled()) {
          try {
            const loaded = await database.loadSubmissionDeliveryState({
              ...actor,
              conversationId,
            });
            clientDelivery =
              loaded.outcome === "loaded"
                ? { status: "ready", delivery: loaded.delivery }
                : { status: "unavailable" };
          } catch {
            clientDelivery = { status: "unavailable" };
          }
        }
        let historicalReviews: HistoricalReplyReviewsState = {
          status: "unavailable",
        };
        try {
          const loaded = await database.loadHistoricalReplyReviews({
            actor,
            conversationId,
          });
          if (loaded.outcome === "loaded")
            historicalReviews = {
              status: "ready",
              triageLockVersion: loaded.triageLockVersion,
              replies: loaded.replies,
            };
        } catch {
          // Keep the thread readable while making unavailable review controls explicit.
        }
        const linkedInReply =
          triage.thread.channel === "linkedin"
            ? await loadLinkedInReplyPanel(database, actor, conversationId)
            : null;
        return Object.freeze({
          status: "ready" as const,
          view: Object.freeze({
            ...toTriageThreadView(triage.thread, triage.generatedAt, {
              replySendEnabled: triageReplySendEnabled(),
              clientDelivery,
              clientState,
              linkedInReply,
            }),
            historicalReviews,
            messageBodies: toTriageMessageBodies(triage.thread.messages ?? []),
          }),
        });
      }
      case "not_found":
      case "invalid_request":
        return Object.freeze({ status: "not_found" as const });
      default:
        return triageReadRefused("thread", result.outcome);
    }
  });
}
