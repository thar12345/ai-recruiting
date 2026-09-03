import type {
  ContactEnrichmentOutcome,
  ContactEnrichmentPort,
  ContactEnrichmentRequest,
  OutreachSendPort,
  OutreachSendRequest,
  OutreachStopRequest,
  ProviderCallContext,
  ProviderCallOutcome,
  ProviderHealth,
  ProviderIdempotencyClaim,
  ProviderIdempotencyPort,
  ReplyObservation,
  ReplySyncPage,
  ReplySyncPageRequest,
  ReplySyncPort,
} from "@provena/application";
import type {
  OutreachProvider,
  ProviderReconciliationOutcome,
} from "@provena/domain";

/**
 * Fakes for the provider boundary, built so the failure modes the real providers
 * have can be reproduced deterministically: an accepted request whose response
 * is lost, an empty success body with no resource ID, and a provider that cannot
 * answer a reconciliation question at all.
 */

export type IdempotencyAmbiguity = Readonly<{
  observedAt: Date;
  reasonCode: string;
}>;

type IdempotencyRecord = {
  /**
   * Set while a held claim could not be reconciled, mirroring the
   * `{state: "ambiguous"}` response the database store keeps for an operator
   * query. Cleared when a later attempt takes the lapsed claim over.
   */
  ambiguity: IdempotencyAmbiguity | null;
  completedAt: Date | null;
  errorCode: string | null;
  expiresAt: Date;
  externalId: string | null;
  requestFingerprint: string;
  startedAt: Date;
  status: "completed" | "failed" | "processing";
};

export class InMemoryProviderIdempotency implements ProviderIdempotencyPort {
  readonly records = new Map<string, IdempotencyRecord>();

  /** The recorded ambiguity of one effect, or null when it has none. */
  ambiguityOf(
    scope: string,
    idempotencyKey: string,
  ): IdempotencyAmbiguity | null {
    return (
      this.records.get(this.#key(scope, idempotencyKey))?.ambiguity ?? null
    );
  }

  /**
   * True only while this fake is inside its own write. A provider fake asserts
   * it is false when it is called, which is how "a provider network call never
   * runs inside a database transaction" is checked rather than asserted in prose.
   */
  transactionOpen = false;

  #key(scope: string, idempotencyKey: string): string {
    return `${scope} ${idempotencyKey}`;
  }

  async #inTransaction<T>(run: () => T): Promise<T> {
    this.transactionOpen = true;
    try {
      return run();
    } finally {
      this.transactionOpen = false;
    }
  }

  claim = async (request: {
    idempotencyKey: string;
    leaseSeconds: number;
    now: Date;
    requestFingerprint: string;
    scope: string;
  }): Promise<ProviderIdempotencyClaim> =>
    this.#inTransaction(() => {
      const key = this.#key(request.scope, request.idempotencyKey);
      const existing = this.records.get(key);

      if (existing === undefined) {
        this.records.set(key, {
          ambiguity: null,
          completedAt: null,
          errorCode: null,
          expiresAt: new Date(
            request.now.getTime() + request.leaseSeconds * 1_000,
          ),
          externalId: null,
          requestFingerprint: request.requestFingerprint,
          startedAt: request.now,
          status: "processing",
        });
        return Object.freeze({ outcome: "claimed" as const });
      }

      if (existing.requestFingerprint !== request.requestFingerprint) {
        return Object.freeze({ outcome: "fingerprint_conflict" as const });
      }
      if (existing.status === "completed") {
        return Object.freeze({
          externalId: existing.externalId,
          outcome: "completed" as const,
        });
      }
      if (existing.status === "failed") {
        return Object.freeze({
          errorCode: existing.errorCode ?? "provider_effect_failed",
          outcome: "failed_permanently" as const,
        });
      }
      if (existing.expiresAt.getTime() > request.now.getTime()) {
        return Object.freeze({ outcome: "in_flight" as const });
      }

      existing.ambiguity = null;
      existing.expiresAt = new Date(
        request.now.getTime() + request.leaseSeconds * 1_000,
      );
      return Object.freeze({ outcome: "expired_claim" as const });
    });

  complete = async (request: {
    externalId: string | null;
    idempotencyKey: string;
    now: Date;
    resourceType: string;
    scope: string;
  }): Promise<void> =>
    this.#inTransaction(() => {
      const record = this.records.get(
        this.#key(request.scope, request.idempotencyKey),
      );
      if (record === undefined) {
        return;
      }
      record.completedAt = request.now;
      record.externalId = request.externalId;
      record.status = "completed";
    });

  fail = async (request: {
    errorCode: string;
    idempotencyKey: string;
    now: Date;
    scope: string;
  }): Promise<void> =>
    this.#inTransaction(() => {
      const record = this.records.get(
        this.#key(request.scope, request.idempotencyKey),
      );
      if (record === undefined) {
        return;
      }
      record.completedAt = request.now;
      record.errorCode = request.errorCode;
      record.status = "failed";
    });

  markAmbiguous = async (request: {
    idempotencyKey: string;
    now: Date;
    reasonCode: string;
    scope: string;
  }): Promise<void> =>
    this.#inTransaction(() => {
      const record = this.records.get(
        this.#key(request.scope, request.idempotencyKey),
      );
      if (record === undefined || record.status !== "processing") {
        return;
      }
      record.ambiguity = Object.freeze({
        observedAt: request.now,
        reasonCode: request.reasonCode,
      });
    });

  release = async (request: {
    idempotencyKey: string;
    scope: string;
  }): Promise<void> =>
    this.#inTransaction(() => {
      this.records.delete(this.#key(request.scope, request.idempotencyKey));
    });
}

export type SendBehavior =
  | Readonly<{ kind: "accept"; externalId: string | null }>
  | Readonly<{
      /**
       * The provider executed the request and the response never arrived. The
       * message reached a real person; the caller cannot know it.
       */
      kind: "accept_then_lose_response";
    }>
  | Readonly<{
      /**
       * The request never reached the provider, but the caller cannot tell that
       * from the transport. Reconciliation is what proves it absent.
       */
      kind: "ambiguous_without_effect";
    }>
  | Readonly<{ errorCode: string; kind: "reject"; retryable: boolean }>;

export type ReconcileBehavior =
  | Readonly<{ kind: "search_tagged_resources" }>
  | Readonly<{
      /** HeyReach's expected shape: no queryable resource to search at all. */
      kind: "indeterminate";
      reasonCode: string;
    }>;

/**
 * A sending provider with a visible ledger. `deliveries` is the count of real
 * side effects; a test that ends with two entries for one intent has reproduced
 * the double-contact this foundation exists to prevent.
 */
export class FakeOutreachSendProvider implements OutreachSendPort {
  readonly deliveries: {
    reconciliationTag: string;
    request: OutreachSendRequest;
  }[] = [];
  readonly stops: OutreachStopRequest[] = [];
  /** Set by the caller so a provider call can assert it is not in a transaction. */
  observedTransactionOpen: boolean[] = [];

  #send: SendBehavior = Object.freeze({
    kind: "accept",
    externalId: "external-1",
  });
  #reconcile: ReconcileBehavior = Object.freeze({
    kind: "search_tagged_resources",
  });

  constructor(
    readonly provider: OutreachProvider,
    private readonly isTransactionOpen: () => boolean = () => false,
  ) {}

  behaveOnSend(behavior: SendBehavior): void {
    this.#send = behavior;
  }

  behaveOnReconcile(behavior: ReconcileBehavior): void {
    this.#reconcile = behavior;
  }

  send = async (
    request: OutreachSendRequest,
    context: ProviderCallContext,
  ): Promise<ProviderCallOutcome> => {
    this.observedTransactionOpen.push(this.isTransactionOpen());
    const behavior = this.#send;

    if (behavior.kind === "reject") {
      return Object.freeze({
        errorCode: behavior.errorCode,
        kind: behavior.retryable ? "transient" : "permanent",
        outcome: "rejected",
        retryable: behavior.retryable,
      });
    }

    if (behavior.kind === "ambiguous_without_effect") {
      return Object.freeze({
        outcome: "ambiguous",
        reasonCode: "provider_call_deadline_exceeded",
      });
    }

    this.deliveries.push({
      reconciliationTag: context.reconciliationTag,
      request,
    });

    return behavior.kind === "accept"
      ? Object.freeze({ externalId: behavior.externalId, outcome: "accepted" })
      : Object.freeze({
          outcome: "ambiguous",
          reasonCode: "provider_call_deadline_exceeded",
        });
  };

  stop = async (request: OutreachStopRequest): Promise<ProviderCallOutcome> => {
    this.stops.push(request);
    return Object.freeze({ externalId: null, outcome: "accepted" });
  };

  reconcile = async (
    context: ProviderCallContext,
  ): Promise<ProviderReconciliationOutcome> => {
    const behavior = this.#reconcile;
    if (behavior.kind === "indeterminate") {
      return Object.freeze({
        reasonCode: behavior.reasonCode,
        state: "indeterminate",
      });
    }

    const found = this.deliveries.some(
      ({ reconciliationTag }) =>
        reconciliationTag === context.reconciliationTag,
    );
    return found
      ? Object.freeze({
          externalId: `reconciled-${this.deliveries.length}`,
          observedAt: context.deadline,
          state: "confirmed",
        })
      : Object.freeze({ observedAt: context.deadline, state: "absent" });
  };

  probe = async (context: ProviderCallContext): Promise<ProviderHealth> =>
    Object.freeze({
      capabilities: Object.freeze(["send", "stop", "reconcile"]),
      observedAt: context.deadline,
      reachable: true,
    });
}

/**
 * A reply-sync provider whose stream can drop deliveries. Polling with an
 * overlap window still returns them, which is the property that makes a webhook
 * gap recoverable.
 */
export class FakeReplySyncProvider implements ReplySyncPort {
  readonly observations: ReplyObservation[] = [];

  constructor(readonly provider: OutreachProvider) {}

  record(observation: ReplyObservation): void {
    this.observations.push(observation);
  }

  fetchPage = async (request: ReplySyncPageRequest): Promise<ReplySyncPage> => {
    const page = this.observations
      .filter(
        ({ occurredAt }) =>
          occurredAt.getTime() >= request.overlapFrom.getTime(),
      )
      .sort(
        (left, right) => left.occurredAt.getTime() - right.occurredAt.getTime(),
      )
      .slice(0, request.limit);

    const last = page.at(-1);
    return Object.freeze({
      nextCursor: last?.externalMessageId ?? null,
      observations: Object.freeze(page),
      watermarkAt: last?.occurredAt ?? null,
    });
  };
}

export class FakeContactEnrichmentProvider implements ContactEnrichmentPort {
  readonly requests: {
    context: ProviderCallContext;
    request: ContactEnrichmentRequest;
  }[] = [];
  #outcome: ContactEnrichmentOutcome = Object.freeze({
    outcome: "no_contact_found",
  });

  constructor(readonly provider: "clay" | "crust") {}

  respondWith(outcome: ContactEnrichmentOutcome): void {
    this.#outcome = outcome;
  }

  enrich = async (
    request: ContactEnrichmentRequest,
    context: ProviderCallContext,
  ): Promise<ContactEnrichmentOutcome> => {
    this.requests.push({ context, request });
    return this.#outcome;
  };
}
