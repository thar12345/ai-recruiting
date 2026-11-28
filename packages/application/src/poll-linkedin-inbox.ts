import type { HeyReachInboxPort } from "./heyreach-inbox-port.ts";
import type {
  LinkedInInboxFence,
  LinkedInInboxSettlement,
  LinkedInInboxStore,
} from "./linkedin-inbox.ts";

export type LinkedInInboxPollResult = Readonly<{
  outcome: "idle" | "persisted" | "held" | "stale" | "unavailable";
  observationsCreated: number;
  messagesCreated: number;
}>;

/** Each durable claim admits one HTTP read. Claims and protected provider
 * content stay inside the caller's private step, never in its result. */
export async function pollLinkedInInboxOnce(
  ports: Readonly<{ store: LinkedInInboxStore; provider: HeyReachInboxPort }>,
  command: Readonly<{ workspaceId: string; correlationId: string }>,
  dependencies: Readonly<{ now: () => Date; deadline: Date }>,
): Promise<LinkedInInboxPollResult> {
  const empty = { observationsCreated: 0, messagesCreated: 0 };
  if (dependencies.now().getTime() >= dependencies.deadline.getTime())
    return { outcome: "idle", ...empty };
  const claim = await ports.store.claimLinkedInInboxPoll({
    providerWorkspaceId: command.workspaceId,
  });
  if (claim.outcome !== "claimed") return { outcome: "idle", ...empty };
  const fence: LinkedInInboxFence = {
    pollId: claim.pollId,
    claimToken: claim.claimToken,
    generation: claim.generation,
  };
  const fail = async (
    errorCode: Parameters<
      LinkedInInboxStore["failLinkedInInboxPoll"]
    >[0]["errorCode"],
  ) => {
    const outcome = await ports.store.failLinkedInInboxPoll({
      ...fence,
      errorCode,
    });
    return {
      outcome:
        outcome === "stale" ? ("stale" as const) : ("unavailable" as const),
      ...empty,
    };
  };
  const now = dependencies.now().getTime();
  const leaseEnd = Date.parse(claim.leaseExpiresAt);
  const boundary = Date.parse(claim.historyStartAt);
  if (
    claim.workspaceId !== command.workspaceId ||
    !Number.isFinite(leaseEnd) ||
    !Number.isFinite(boundary)
  )
    return fail("scope_mismatch");
  const deadline = Math.min(
    dependencies.deadline.getTime(),
    leaseEnd,
    now + 20_000,
  );
  if (deadline <= now) return fail("deadline_expired");
  const context = {
    correlationId: command.correlationId,
    deadline: new Date(deadline),
    idempotencyKey: claim.claimToken,
    reconciliationTag: claim.pollId,
    providerConnectionId: claim.providerConnectionId,
  };
  const scope = {
    workspaceId: claim.workspaceId,
    senderAccountId: claim.providerAccountId,
    profileUrl: claim.profileUrl,
  };
  let settlement: LinkedInInboxSettlement;
  if (claim.mode === "discovery") {
    let result;
    try {
      result = await ports.provider.discover(
        {
          ...scope,
          from: null,
          to: claim.discoveryTo,
          limit: claim.pageSize,
          cursor: claim.cursor,
        },
        context,
      );
    } catch {
      return fail("read_failed");
    }
    if (result.outcome !== "observed") return fail(result.errorCode);
    settlement = await ports.store.settleLinkedInInboxDiscovery({
      ...fence,
      result,
    });
  } else {
    if (claim.externalThreadId === null) return fail("scope_mismatch");
    let result;
    try {
      result = await ports.provider.readThread(
        { ...scope, conversationId: claim.externalThreadId },
        context,
      );
    } catch {
      return fail("read_failed");
    }
    if (result.outcome !== "observed") return fail(result.errorCode);
    if (
      result.conversation.conversationId !== claim.externalThreadId ||
      result.conversation.senderAccountId !== scope.senderAccountId ||
      result.conversation.profileUrl !== scope.profileUrl
    )
      return fail("scope_mismatch");
    if (
      result.messages.some(
        (message) => !Number.isFinite(Date.parse(message.occurredAt)),
      )
    )
      return fail("response_invalid");
    const messages = result.messages.filter(
      (message) => Date.parse(message.occurredAt) > boundary,
    );
    settlement = await ports.store.settleLinkedInInboxThread({
      ...fence,
      conversation: result.conversation,
      messages,
      sourceMessageCount: result.messages.length,
      excludedBeforeBoundaryCount: result.messages.filter(
        (message) => Date.parse(message.occurredAt) < boundary,
      ).length,
      boundaryAmbiguousCount: result.messages.filter(
        (message) => Date.parse(message.occurredAt) === boundary,
      ).length,
      historyCoverage: result.historyCoverage,
    });
  }
  return {
    outcome:
      settlement.outcome === "invalid_request" ? "held" : settlement.outcome,
    observationsCreated: settlement.observationsCreated,
    messagesCreated: settlement.messagesCreated,
  };
}
