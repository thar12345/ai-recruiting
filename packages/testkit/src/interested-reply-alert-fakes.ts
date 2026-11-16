import type {
  DeadLetterInterestedReplyAlertResult,
  InterestedReplyAlertClaim,
  InterestedReplyAlertContent,
  InterestedReplyAlertSettlement,
  InterestedReplyAlertStorePort,
} from "@provena/application";

export type FakeInterestedReplyAlertRow = {
  id: string;
  status: "pending" | "posted" | "skipped" | "refused" | "dead_lettered";
  attemptCount: number;
  claimToken: string | null;
  leaseExpiresAt: Date | null;
  nextAttemptAt: Date;
  createdAt: Date;
  lastErrorCode: string | null;
  slackMessageTs: string | null;
  content: InterestedReplyAlertContent;
};

/**
 * The `private.*_interested_reply_notification` doors in memory, with the same
 * fences: the client-channel refusal, the unset channel, the ten-attempt cap,
 * the lease and the exact-token settlement.
 */
export class FakeInterestedReplyAlertStore implements InterestedReplyAlertStorePort {
  readonly rows = new Map<string, FakeInterestedReplyAlertRow>();
  readonly clientChannelIds = new Set<string>();
  readonly settlements: InterestedReplyAlertSettlement[] = [];
  now: Date;

  constructor(now: Date) {
    this.now = now;
  }

  add(id: string, content: InterestedReplyAlertContent): void {
    this.rows.set(id, {
      id,
      status: "pending",
      attemptCount: 0,
      claimToken: null,
      leaseExpiresAt: null,
      nextAttemptAt: this.now,
      createdAt: this.now,
      lastErrorCode: null,
      slackMessageTs: null,
      content,
    });
  }

  row(id: string): FakeInterestedReplyAlertRow {
    const row = this.rows.get(id);
    if (row === undefined) throw new Error("fake_row_missing");
    return row;
  }

  async claimInterestedReplyAlert(
    input: Parameters<
      InterestedReplyAlertStorePort["claimInterestedReplyAlert"]
    >[0],
  ): Promise<InterestedReplyAlertClaim> {
    const row = this.rows.get(input.notificationId);
    if (row === undefined) return { outcome: "not_found" };
    if (row.status !== "pending") return { outcome: "settled" };
    if (row.leaseExpiresAt !== null && row.leaseExpiresAt > this.now)
      return { outcome: "busy", retryAt: row.leaseExpiresAt.toISOString() };
    const settled =
      input.channelId === null
        ? (["skipped", "channel_not_configured"] as const)
        : this.clientChannelIds.has(input.channelId)
          ? (["refused", "client_channel_refused"] as const)
          : row.attemptCount >= 10
            ? (["dead_lettered", "attempts_exhausted"] as const)
            : null;
    if (settled !== null) {
      row.status = settled[0];
      row.lastErrorCode = settled[1];
      row.claimToken = null;
      row.leaseExpiresAt = null;
      return { outcome: settled[0], reasonCode: settled[1] };
    }
    row.attemptCount += 1;
    row.claimToken = input.claimToken;
    row.leaseExpiresAt = new Date(
      this.now.getTime() + input.leaseSeconds * 1000,
    );
    return {
      outcome: "claimed",
      attemptNumber: row.attemptCount,
      content: row.content,
    };
  }

  async settleInterestedReplyAlert(
    input: InterestedReplyAlertSettlement,
  ): Promise<Readonly<{ outcome: "settled" | "stale" | "not_found" }>> {
    this.settlements.push(input);
    const row = this.rows.get(input.notificationId);
    if (row === undefined) return { outcome: "not_found" };
    if (row.claimToken !== input.claimToken) return { outcome: "stale" };
    row.status = input.outcome === "retry" ? "pending" : input.outcome;
    row.lastErrorCode = input.errorCode;
    row.slackMessageTs = input.slackMessageTs;
    row.claimToken = null;
    row.leaseExpiresAt = null;
    if (input.outcome === "retry")
      row.nextAttemptAt = new Date(
        this.now.getTime() + (input.retryAfterSeconds ?? 60) * 1000,
      );
    return { outcome: "settled" };
  }

  async deadLetterInterestedReplyAlert(
    notificationId: string,
  ): Promise<DeadLetterInterestedReplyAlertResult> {
    const row = this.rows.get(notificationId);
    if (row === undefined) return { outcome: "not_found" };
    if (row.status !== "pending") return { outcome: "already_settled" };
    if (row.leaseExpiresAt !== null && row.leaseExpiresAt > this.now)
      return { outcome: "busy", retryAt: row.leaseExpiresAt.toISOString() };
    row.status = "dead_lettered";
    row.lastErrorCode ??= "workflow_retries_exhausted";
    row.claimToken = null;
    row.leaseExpiresAt = null;
    return { outcome: "dead_lettered" };
  }

  async listInterestedReplyAlertsToResume(
    limit: number,
  ): Promise<readonly string[]> {
    const fiveMinutesAgo = this.now.getTime() - 5 * 60 * 1000;
    return [...this.rows.values()]
      .filter(
        (row) =>
          row.status === "pending" &&
          row.nextAttemptAt <= this.now &&
          row.createdAt.getTime() <= fiveMinutesAgo &&
          (row.leaseExpiresAt === null || row.leaseExpiresAt <= this.now),
      )
      .slice(0, limit)
      .map((row) => row.id);
  }
}
