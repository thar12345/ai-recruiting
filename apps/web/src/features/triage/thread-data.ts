import "server-only";

import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";

import { toTriageMessageBodies } from "./message-body-data";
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
    const result = await database.loadTriageThread({ actor, conversationId });
    switch (result.outcome) {
      case "loaded": {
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
        return Object.freeze({
          status: "ready" as const,
          view: Object.freeze({
            ...toTriageThreadView(result.thread, result.generatedAt, {
              replySendEnabled: triageReplySendEnabled(),
              clientDelivery,
            }),
            messageBodies: toTriageMessageBodies(result.thread.messages ?? []),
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
