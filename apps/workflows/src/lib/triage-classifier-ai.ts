import "server-only";

import {
  requestClassificationForArrivedContent,
  type MessageDrafterPort,
  type ReplyClassificationDuePort,
  type ReplyClassificationJobStorePort,
  type ReplyClassifierPort,
  type RequestClassificationForArrivedContentResult,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createOpenAIMessageDrafter,
  unavailableMessageDrafter,
} from "@provena/integrations/triage/openai-message-drafter";
import {
  createOpenAIReplyClassifier,
  unavailableReplyClassifier,
} from "@provena/integrations/triage/openai-reply-classifier";

type TriageClassifierAiConfig = Pick<
  WorkflowsConfig,
  "openAiApiKey" | "triageClassifierEnabled"
>;

/**
 * Whether classification can actually run: the exact gate AND the shared
 * workflows key. Every caller that tells the database the classifier is on
 * uses this, so gate-on without a key never turns a `not_enabled` reply into a
 * job that can only fail closed.
 */
export function isTriageClassifierAvailable(
  config: TriageClassifierAiConfig,
): boolean {
  return config.triageClassifierEnabled && config.openAiApiKey !== undefined;
}

/**
 * Anything short of an available classifier holds the adapter that fails every
 * job closed as `configuration_unavailable`, while intake still completes.
 */
export function createTriageClassifierAiPort(
  config: TriageClassifierAiConfig,
): ReplyClassifierPort {
  const apiKey = isTriageClassifierAvailable(config)
    ? config.openAiApiKey
    : undefined;
  return apiKey === undefined
    ? unavailableReplyClassifier
    : createOpenAIReplyClassifier(apiKey);
}

/**
 * The drafting agent shares the classifier's gate (architecture §3.10): one
 * exact-`1` switch enables both Triage agents, so there is no second value to
 * keep aligned. The web requests drafts without reading it; with the gate off a
 * job is still written and fails closed as `configuration_unavailable`, which
 * the Submit dialog names.
 */
export function createTriageMessageDrafterAiPort(
  config: TriageClassifierAiConfig,
): MessageDrafterPort {
  const apiKey = isTriageClassifierAvailable(config)
    ? config.openAiApiKey
    : undefined;
  return apiKey === undefined
    ? unavailableMessageDrafter
    : createOpenAIMessageDrafter(apiKey);
}

/**
 * The content-arrived hook bound to the same availability predicate, for
 * Sending's reconcile step (SND-T2a) to call.
 */
export function requestTriageClassificationForArrivedContent(
  config: TriageClassifierAiConfig,
  port: ReplyClassificationDuePort &
    Pick<ReplyClassificationJobStorePort, "requestReplyClassification">,
  correlationId: string,
  shouldContinue?: () => boolean,
): Promise<RequestClassificationForArrivedContentResult> {
  return requestClassificationForArrivedContent(port, {
    classifierEnabled: isTriageClassifierAvailable(config),
    correlationId,
    ...(shouldContinue === undefined ? {} : { shouldContinue }),
  });
}
