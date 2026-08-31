import type {
  AcceptWebhookDeliveryCommand,
  ClaimedWebhookDelivery,
  WebhookAcceptPortResult,
  WebhookApplyOutcome,
  WebhookEventRouterPort,
  WebhookFinalizationOutcome,
  WebhookInboxPort,
  WebhookInspection,
} from "@provena/application";
import type { OutboxWorkStatus, WebhookFailurePlan } from "@provena/domain";

/**
 * An in-memory webhook inbox that enforces the identity rules the DDL enforces:
 * a delivery is identified by exactly one of the provider's own event ID or a
 * derived dedupe key, and a second delivery under an identity already accepted
 * returns the original row instead of creating a new one.
 */

export type WebhookRow = {
  attemptCount: number;
  claimToken: string | null;
  dedupeKey: string | null;
  eventType: string;
  externalEventId: string | null;
  id: string;
  lastErrorCode: string | null;
  leaseExpiresAt: Date | null;
  outboxEventId: string;
  payload: unknown;
  processedAt: Date | null;
  provider: string;
  providerConnectionId: string;
  status: OutboxWorkStatus;
};

export class InMemoryWebhookInbox implements WebhookInboxPort {
  readonly rows = new Map<string, WebhookRow>();
  /** Outbox rows the accept command committed alongside the inbox row. */
  readonly enqueuedOutboxEventIds: string[] = [];
  #nextId = 0;

  #identity(command: AcceptWebhookDeliveryCommand): string {
    return `${command.providerConnectionId}:${command.externalEventId ?? command.dedupeKey ?? ""}`;
  }

  accept = async (
    command: AcceptWebhookDeliveryCommand,
  ): Promise<WebhookAcceptPortResult> => {
    const identity = this.#identity(command);
    const existing = this.rows.get(identity);
    if (existing !== undefined) {
      return Object.freeze({
        outcome: "duplicate",
        webhookInboxId: existing.id,
      });
    }

    this.#nextId += 1;
    const id = `inbox-${this.#nextId}`;
    const outboxEventId = `outbox-${this.#nextId}`;

    this.rows.set(identity, {
      attemptCount: 0,
      claimToken: null,
      dedupeKey: command.dedupeKey,
      eventType: command.eventType,
      externalEventId: command.externalEventId,
      id,
      lastErrorCode: null,
      leaseExpiresAt: null,
      outboxEventId,
      payload: command.payload,
      processedAt: null,
      provider: command.provider,
      providerConnectionId: command.providerConnectionId,
      status: "pending",
    });
    this.enqueuedOutboxEventIds.push(outboxEventId);

    return Object.freeze({
      outboxEventId,
      outcome: "accepted",
      webhookInboxId: id,
    });
  };

  #find(id: string): WebhookRow | undefined {
    for (const row of this.rows.values()) {
      if (row.id === id) {
        return row;
      }
    }
    return undefined;
  }

  claim = async (request: {
    batchSize: number;
    claimToken: string;
    leaseSeconds: number;
    now: Date;
    workerId: string;
  }): Promise<readonly ClaimedWebhookDelivery[]> => {
    const claimed: ClaimedWebhookDelivery[] = [];
    for (const row of this.rows.values()) {
      if (claimed.length >= request.batchSize) {
        break;
      }
      const eligible =
        (row.status === "pending" || row.status === "processing") &&
        (row.leaseExpiresAt === null ||
          row.leaseExpiresAt.getTime() <= request.now.getTime());
      if (!eligible) {
        continue;
      }
      row.claimToken = request.claimToken;
      row.leaseExpiresAt = new Date(
        request.now.getTime() + request.leaseSeconds * 1_000,
      );
      row.status = "processing";
      claimed.push(
        Object.freeze({
          attemptCount: row.attemptCount,
          claimToken: request.claimToken,
          eventType: row.eventType,
          id: row.id,
          payload: row.payload,
          provider: row.provider,
          providerConnectionId: row.providerConnectionId,
        }),
      );
    }
    return claimed;
  };

  markProcessed = async (request: {
    claimToken: string;
    id: string;
    now: Date;
  }): Promise<WebhookFinalizationOutcome> => {
    const row = this.#find(request.id);
    if (row === undefined || row.claimToken !== request.claimToken) {
      return "claim_lost";
    }
    row.claimToken = null;
    row.leaseExpiresAt = null;
    row.processedAt = request.now;
    row.status = "succeeded";
    return "finalized";
  };

  recordFailure = async (request: {
    claimToken: string;
    errorCode: string;
    id: string;
    now: Date;
    plan: WebhookFailurePlan;
  }): Promise<WebhookFinalizationOutcome> => {
    const row = this.#find(request.id);
    if (row === undefined || row.claimToken !== request.claimToken) {
      return "claim_lost";
    }
    row.attemptCount = request.plan.attemptCount;
    row.claimToken = null;
    row.lastErrorCode = request.errorCode;
    row.leaseExpiresAt = null;
    row.status =
      request.plan.decision === "dead_letter" ? "dead_lettered" : "pending";
    return "finalized";
  };
}

export type RoutedObservation = Readonly<{
  observedAt: Date;
  resourceId: string;
}>;

/**
 * A router that knows one event type and records what it applied. It keeps a
 * watermark per resource so out-of-order and duplicate deliveries can be shown
 * to converge on the newest observation rather than the last one to arrive.
 */
export class FakeWebhookRouter implements WebhookEventRouterPort {
  readonly applied: RoutedObservation[] = [];
  readonly watermarks = new Map<string, Date>();
  #applyOutcome: WebhookApplyOutcome = Object.freeze({ outcome: "applied" });
  #throwOnApply = false;

  constructor(
    private readonly knownEventTypes: ReadonlySet<string>,
    private readonly parse: (
      payload: unknown,
    ) => RoutedObservation | "invalid_payload",
  ) {}

  failApplyWith(outcome: WebhookApplyOutcome): void {
    this.#applyOutcome = outcome;
  }

  throwOnApply(): void {
    this.#throwOnApply = true;
  }

  inspect = async (
    delivery: ClaimedWebhookDelivery,
  ): Promise<WebhookInspection> => {
    if (!this.knownEventTypes.has(delivery.eventType)) {
      return Object.freeze({ kind: "unknown_event_type" });
    }
    const parsed = this.parse(delivery.payload);
    if (parsed === "invalid_payload") {
      return Object.freeze({
        errorCode: "webhook_payload_schema_rejected",
        kind: "invalid_payload",
      });
    }
    return Object.freeze({
      appliedWatermarkAt: this.watermarks.get(parsed.resourceId) ?? null,
      kind: "known",
      observedAt: parsed.observedAt,
    });
  };

  apply = async (
    delivery: ClaimedWebhookDelivery,
  ): Promise<WebhookApplyOutcome> => {
    if (this.#throwOnApply) {
      throw new Error("handler exploded");
    }
    if (this.#applyOutcome.outcome === "rejected") {
      return this.#applyOutcome;
    }
    const parsed = this.parse(delivery.payload);
    if (parsed === "invalid_payload") {
      return Object.freeze({
        errorCode: "webhook_payload_schema_rejected",
        outcome: "rejected",
        permanent: true,
      });
    }
    this.applied.push(parsed);
    this.watermarks.set(parsed.resourceId, parsed.observedAt);
    return Object.freeze({ outcome: "applied" });
  };
}
