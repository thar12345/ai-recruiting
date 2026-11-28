import type {
  HeyReachConversationDiscovery,
  HeyReachConversationScope,
  HeyReachDiscoveryResult,
  HeyReachInboxPort,
  HeyReachThreadResult,
  ProviderCallContext,
} from "@provena/application";

export class FakeHeyReachInbox implements HeyReachInboxPort {
  readonly discoveryRequests: Readonly<{
    request: HeyReachConversationDiscovery;
    context: ProviderCallContext;
  }>[] = [];
  readonly threadRequests: Readonly<{
    request: HeyReachConversationScope & Readonly<{ conversationId: string }>;
    context: ProviderCallContext;
  }>[] = [];
  discoveryResult: HeyReachDiscoveryResult = {
    outcome: "unavailable",
    errorCode: "configuration_unavailable",
  };
  threadResult: HeyReachThreadResult = {
    outcome: "unavailable",
    errorCode: "configuration_unavailable",
  };
  async discover(
    request: HeyReachConversationDiscovery,
    context: ProviderCallContext,
  ) {
    this.discoveryRequests.push({ request, context });
    return this.discoveryResult;
  }
  async readThread(
    request: HeyReachConversationScope & Readonly<{ conversationId: string }>,
    context: ProviderCallContext,
  ) {
    this.threadRequests.push({ request, context });
    return this.threadResult;
  }
}
