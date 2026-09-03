import type {
  ClaimedOutboxEvent,
  OperatorAlert,
  OperatorAlertPort,
  OutboxDispatchPort,
  OutboxEventPublisherPort,
  OutboxFinalizationOutcome,
  OutboxHealthPort,
  PublishOutcome,
} from "@provena/application";
import {
  checkOutboxFinalization,
  type OutboxFailurePlan,
  type OutboxHealthSnapshot,
  type OutboxWorkStatus,
} from "@provena/domain";

/**
 * In-memory stand-ins for the durable outbox. They mirror the parts of
 * `app.outbox_events` the dispatcher actually depends on — the lease, the claim
 * token, the attempt count, and the terminal-status rules — so a test can prove
 * the dispatcher's behavior without a database.
 *
 * The claim honors the lease the way `FOR UPDATE SKIP LOCKED` plus a lease
 * column does, which is what makes the concurrent-dispatch test meaningful
 * rather than decorative.
 */

export type OutboxRow = {
  attemptCount: number;
  availableAt: Date;
  claimToken: string | null;
  claimedBy: string | null;
  eventType: string;
  externalEventId: string | null;
  firstEligibleAt: Date;
  id: string;
  lastErrorCode: string | null;
  leaseExpiresAt: Date | null;
  payload: unknown;
  payloadSchemaVersion: number;
  publishedAt: Date | null;
  status: OutboxWorkStatus;
};

export type AppendOutboxRow = Readonly<{
  availableAt?: Date;
  attemptCount?: number;
  eventType: string;
  firstEligibleAt?: Date;
  id: string;
  payload: unknown;
  payloadSchemaVersion?: number;
}>;

export class InMemoryOutbox implements OutboxDispatchPort {
  readonly rows = new Map<string, OutboxRow>();
  #loseNextAcknowledgment = false;

  /**
   * Make the next publication mark fail the way a lost database acknowledgment
   * does: the event was sent, and the row never learns it. ADR 0005 accepts the
   * resulting duplicate send rather than risking a lost intent, so the row must
   * stay eligible.
   */
  loseNextAcknowledgment(): void {
    this.#loseNextAcknowledgment = true;
  }

  append(row: AppendOutboxRow, now: Date): OutboxRow {
    const stored: OutboxRow = {
      attemptCount: row.attemptCount ?? 0,
      availableAt: row.availableAt ?? now,
      claimToken: null,
      claimedBy: null,
      eventType: row.eventType,
      externalEventId: null,
      firstEligibleAt: row.firstEligibleAt ?? now,
      id: row.id,
      lastErrorCode: null,
      leaseExpiresAt: null,
      payload: row.payload,
      payloadSchemaVersion: row.payloadSchemaVersion ?? 1,
      publishedAt: null,
      status: "pending",
    };
    this.rows.set(stored.id, stored);
    return stored;
  }

  claim = async (request: {
    batchSize: number;
    claimToken: string;
    eventTypes: readonly string[];
    leaseSeconds: number;
    now: Date;
    workerId: string;
  }): Promise<readonly ClaimedOutboxEvent[]> => {
    const claimed: ClaimedOutboxEvent[] = [];
    const leaseExpiresAt = new Date(
      request.now.getTime() + request.leaseSeconds * 1_000,
    );

    for (const row of this.rows.values()) {
      if (claimed.length >= request.batchSize) {
        break;
      }
      const eligible =
        request.eventTypes.includes(row.eventType) &&
        (row.status === "pending" || row.status === "processing") &&
        row.availableAt.getTime() <= request.now.getTime() &&
        (row.leaseExpiresAt === null ||
          row.leaseExpiresAt.getTime() <= request.now.getTime());
      if (!eligible) {
        continue;
      }

      row.claimToken = request.claimToken;
      row.claimedBy = request.workerId;
      row.leaseExpiresAt = leaseExpiresAt;
      row.status = "processing";
      claimed.push(
        Object.freeze({
          attemptCount: row.attemptCount,
          claimToken: request.claimToken,
          eventType: row.eventType,
          firstEligibleAt: row.firstEligibleAt,
          id: row.id,
          leaseExpiresAt,
          payload: row.payload,
          payloadSchemaVersion: row.payloadSchemaVersion,
        }),
      );
    }

    return claimed;
  };

  markPublished = async (request: {
    claimToken: string;
    externalEventId: string;
    id: string;
    now: Date;
  }): Promise<OutboxFinalizationOutcome> => {
    if (this.#loseNextAcknowledgment) {
      this.#loseNextAcknowledgment = false;
      return "claim_lost";
    }
    const row = this.rows.get(request.id);
    if (row === undefined) {
      return "claim_lost";
    }
    const check = checkOutboxFinalization(row, request.claimToken, request.now);
    if (!check.ok) {
      return "claim_lost";
    }

    row.claimToken = null;
    row.claimedBy = null;
    row.externalEventId = request.externalEventId;
    row.leaseExpiresAt = null;
    row.publishedAt = request.now;
    row.status = "succeeded";
    return "finalized";
  };

  recordFailure = async (request: {
    claimToken: string;
    errorCode: string;
    id: string;
    now: Date;
    plan: OutboxFailurePlan;
  }): Promise<OutboxFinalizationOutcome> => {
    const row = this.rows.get(request.id);
    if (row === undefined) {
      return "claim_lost";
    }
    const check = checkOutboxFinalization(row, request.claimToken, request.now);
    if (!check.ok) {
      return "claim_lost";
    }

    row.attemptCount = request.plan.attemptCount;
    row.lastErrorCode = request.errorCode;
    row.claimToken = null;
    row.claimedBy = null;
    row.leaseExpiresAt = null;

    if (request.plan.decision === "dead_letter") {
      row.status = "dead_lettered";
    } else {
      row.availableAt = request.plan.availableAt;
      row.status = "pending";
    }
    return "finalized";
  };
}

export type PublisherBehavior =
  | Readonly<{ kind: "accept" }>
  | Readonly<{ errorCode: string; kind: "reject"; permanent: boolean }>
  | Readonly<{ kind: "throw" }>;

export class RecordingEventPublisher implements OutboxEventPublisherPort {
  readonly published: {
    envelope: unknown;
    eventName: string;
    externalEventId: string;
  }[] = [];
  #behavior: PublisherBehavior = Object.freeze({ kind: "accept" });

  behave(behavior: PublisherBehavior): void {
    this.#behavior = behavior;
  }

  publish = async (request: {
    envelope: unknown;
    eventName: string;
    externalEventId: string;
  }): Promise<PublishOutcome> => {
    const behavior = this.#behavior;

    if (behavior.kind === "throw") {
      throw new Error("publisher unavailable");
    }

    if (behavior.kind === "reject") {
      return Object.freeze({
        errorCode: behavior.errorCode,
        outcome: "rejected",
        permanent: behavior.permanent,
      });
    }

    this.published.push({
      envelope: request.envelope,
      eventName: request.eventName,
      externalEventId: request.externalEventId,
    });

    return Object.freeze({
      externalEventId: request.externalEventId,
      outcome: "accepted",
    });
  };
}

export class RecordingOperatorAlerts implements OperatorAlertPort {
  readonly alerts: OperatorAlert[] = [];

  raise = async (alert: OperatorAlert): Promise<void> => {
    this.alerts.push(alert);
  };

  /** Open tasks after the database's one-open-task-per-dedupe-key index. */
  get openDedupeKeys(): readonly string[] {
    return [...new Set(this.alerts.map(({ dedupeKey }) => dedupeKey))];
  }
}

export class StubOutboxHealth implements OutboxHealthPort {
  #snapshot: OutboxHealthSnapshot;

  constructor(snapshot: OutboxHealthSnapshot) {
    this.#snapshot = snapshot;
  }

  set(snapshot: OutboxHealthSnapshot): void {
    this.#snapshot = snapshot;
  }

  snapshot = async (): Promise<OutboxHealthSnapshot> => this.#snapshot;
}
