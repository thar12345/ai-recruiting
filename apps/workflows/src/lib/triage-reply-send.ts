import "server-only";

import type { SendingReplyPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createInstantlySendingReply,
  unavailableSendingReply,
  type InstantlyFetch,
} from "@provena/integrations/outreach/instantly";

import { workflowsLogger } from "../observability";

export type TriageReplySendConfig = Pick<
  WorkflowsConfig,
  | "instantlyApiKey"
  | "instantlyProviderExecutionEnabled"
  | "triageReplySendEnabled"
>;

/**
 * Whether a Triage reply can actually be sent: the exact reply-send gate, the
 * global Instantly execution gate and the key, all three (architecture §3.10).
 * The worker and the settlement step read this one predicate, so no partial
 * configuration claims a send it cannot deliver or reads provider history.
 */
export function isTriageReplySendAvailable(
  config: TriageReplySendConfig,
): boolean {
  return (
    config.triageReplySendEnabled === true &&
    config.instantlyProviderExecutionEnabled === true &&
    config.instantlyApiKey !== undefined
  );
}

export function createTriageReplySendPort(
  config: TriageReplySendConfig,
  options: Readonly<{ fetchApi: InstantlyFetch }>,
): SendingReplyPort {
  const apiKey = isTriageReplySendAvailable(config)
    ? config.instantlyApiKey
    : undefined;
  return apiKey === undefined
    ? unavailableSendingReply
    : createInstantlySendingReply({
        apiKey,
        fetchApi: options.fetchApi,
        telemetry: {
          record: (event) =>
            workflowsLogger.info(event, "triage_reply_send_call"),
        },
      });
}
