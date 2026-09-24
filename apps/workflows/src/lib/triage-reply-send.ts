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
  | "triageReplyDrill"
> &
  Partial<Pick<WorkflowsConfig, "appEnv">>;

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
  options: Readonly<{ fetchApi: InstantlyFetch; now?: () => number }>,
): SendingReplyPort {
  const apiKey = isTriageReplySendAvailable(config)
    ? config.instantlyApiKey
    : undefined;
  if (apiKey === undefined) return unavailableSendingReply;
  const create = (fetchApi: InstantlyFetch) =>
    createInstantlySendingReply({
      apiKey,
      fetchApi,
      telemetry: {
        record: (event) =>
          workflowsLogger.info(event, "triage_reply_send_call"),
      },
    });
  const ordinary = create(options.fetchApi);
  const drill = config.triageReplyDrill;
  if (drill === undefined) return ordinary;
  if (config.appEnv !== "staging" && config.appEnv !== "local")
    throw new Error("triage_reply_drill_requires_staging_or_local");
  const now = options.now ?? Date.now;
  const canDispatch = (sendId: string) =>
    sendId === drill.sendId && now() < Date.parse(drill.expiresAt);
  const evidence = (stage: string) =>
    workflowsLogger.info(
      {
        send_id: drill.sendId,
        expires_at: drill.expiresAt,
        stage,
      },
      "triage_reply_drill",
    );
  return Object.freeze({
    canDispatch,
    // Reads stay ordinary even after expiry: reconciliation must settle the held effect.
    listSentReplies: ordinary.listSentReplies,
    replyToEmail: async (request, context) => {
      if (context === undefined || !canDispatch(context.sendId)) {
        // The application normally withholds before claiming. If the clock crosses
        // expiry while claiming the effect, retain it conservatively; no POST and
        // no response-loss evidence. Never reopen an effect on a timing race.
        evidence("dispatch_withheld");
        return Object.freeze({
          outcome: "ambiguous",
          code: "provider_unavailable",
        });
      }
      let attempted = false;
      const lossFetch: InstantlyFetch = async (input, init) => {
        const outgoing = new Request(input, init);
        if (
          attempted ||
          !canDispatch(context.sendId) ||
          outgoing.method !== "POST" ||
          outgoing.url !== "https://api.instantly.ai/api/v2/emails/reply"
        ) {
          evidence("dispatch_withheld");
          throw new Error("triage_reply_drill_dispatch_withheld");
        }
        attempted = true;
        evidence("post_started");
        const response = await options.fetchApi(outgoing);
        if (!response.ok) return response;
        // The provider's actual 2xx is deliberately lost before SDK decoding.
        // The adapter's unchanged ten-second deadline decides ambiguity.
        evidence("accepted_response_withheld");
        void response.body?.cancel().catch(() => undefined);
        return new Promise<Response>((_resolve, reject) => {
          const abort = () =>
            reject(outgoing.signal.reason ?? new Error("aborted"));
          if (outgoing.signal.aborted) abort();
          else outgoing.signal.addEventListener("abort", abort, { once: true });
        });
      };
      return create(lossFetch).replyToEmail(request);
    },
  } satisfies SendingReplyPort);
}
