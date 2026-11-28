import type {
  HeyReachReplyPort,
  HeyReachReplyRequest,
  HeyReachReplyResult,
  ProviderCallContext,
} from "@provena/application";

/** Records every requested LinkedIn reply. Defaults to a configuration
 * refusal so a test must opt in to an acknowledgement. */
export class FakeHeyReachReplySender implements HeyReachReplyPort {
  readonly requests: Readonly<{
    request: HeyReachReplyRequest;
    context: ProviderCallContext;
  }>[] = [];
  result: HeyReachReplyResult = {
    outcome: "rejected",
    errorCode: "heyreach_reply_configuration_unavailable",
    kind: "permanent",
    retryable: false,
  };
  async sendMessage(
    request: HeyReachReplyRequest,
    context: ProviderCallContext,
  ): Promise<HeyReachReplyResult> {
    this.requests.push({ request, context });
    return this.result;
  }
}
