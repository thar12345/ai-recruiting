import {
  isValidConnectionProbe,
  isValidConnectionQuery,
  isValidInboxWarmupWrite,
  isValidProvisionedMailbox,
  isValidSyncBatchQuery,
  sendingDomainStatuses,
  type ConnectionState,
  type ConnectionStatus,
  type InboxWarmupWrite,
  type ObservationResult,
  type SendingDomainStatus,
  type SendingSyncStore,
  type SyncMailboxCandidate,
} from "@provena/application";
import {
  evaluateInboxWarmupGate,
  projectSafeToSendAt,
  type InboxWarmupStatus,
  type SendingInboxOrigin,
  type SendingPolicy,
} from "@provena/domain";

/**
 * An in-memory sync store with the database's rules, so a use case that
 * writes an observation the database would refuse fails in a unit test rather
 * than in the worker lane. The rules mirror `private.record_sending_inbox_observation`
 * and its siblings: the warm-up clock rule, Provena's readiness gate applied in
 * both directions, the domain's forward-only lifecycle, provisioning keyed on
 * the mailbox's own address, a connection row the first probe creates, and a
 * probe that observes but never revokes.
 */

export type SendingSyncStoreErrorCode = "invalid_input" | "query_failed";

/**
 * Why the store refused. `invalid_input` is what the adapter throws before a
 * query; `query_failed` is how a function's own refusal reaches the adapter,
 * so the fake uses the same code and names the reason beside it.
 */
export type SendingSyncRefusal =
  | "address_mismatch"
  | "connection_not_probed"
  | "connection_revoked"
  | "domain_not_observed"
  | "inbox_not_found"
  | "inbox_retired"
  | "invalid_input"
  | "mapping_conflict";

export class InMemorySendingSyncStoreError extends Error {
  readonly code: SendingSyncStoreErrorCode;
  readonly reason: SendingSyncRefusal;

  constructor(code: SendingSyncStoreErrorCode, reason: SendingSyncRefusal) {
    super(`In-memory sending sync store refused: ${reason}.`);
    this.name = "InMemorySendingSyncStoreError";
    this.code = code;
    this.reason = reason;
  }
}

export type SendingDomainRow = {
  provisioningStartedAt: Date | null;
  retiredAt: Date | null;
  sendingDomainId: string;
  status: SendingDomainStatus;
};

export type SendingInboxRow = {
  origin: SendingInboxOrigin;
  email: string;
  firstName: string;
  hasSent: boolean;
  healthStatus: string;
  lastHealthSyncAt: Date | null;
  lastName: string;
  providerMappingId: string | null;
  providerReportedDailyCap: number | null;
  retiredAt: Date | null;
  safeToSendAt: Date | null;
  sendingDomainId: string | null;
  sendingInboxId: string;
  slowRampEnabled: boolean;
  title: string;
  warmupHealthScore: number | null;
  warmupInboxCount: number | null;
  warmupSentCount: number | null;
  warmupStartedAt: Date | null;
  warmupStatus: InboxWarmupStatus;
};

export type ProviderMappingRow = {
  externalId: string;
  firstSeenAt: Date;
  lastSyncedAt: Date;
  providerMappingId: string;
  sendingInboxId: string;
};

export type ProviderConnectionRow = {
  connectedAt: Date | null;
  lastErrorCode: string | null;
  lastHealthCheckAt: Date | null;
  status: ConnectionStatus;
};

export type SendingDomainSeed = Readonly<{
  retiredAt?: Date | null;
  sendingDomainId: string;
  status?: SendingDomainStatus;
}>;

export type SendingInboxSeed = Readonly<{
  origin?: SendingInboxOrigin;
  email: string;
  firstName?: string;
  hasSent?: boolean;
  lastHealthSyncAt?: Date | null;
  lastName?: string;
  retiredAt?: Date | null;
  sendingDomainId: string | null;
  sendingInboxId: string;
  title?: string;
  warmupStartedAt?: Date | null;
  warmupStatus?: InboxWarmupStatus;
}>;

export type InMemorySendingSyncStoreOptions = Readonly<{
  /**
   * An existing global connection row. Absent by default: the database has
   * none until the first probe creates it, and provisioning refuses until then.
   */
  connection?: Pick<ProviderConnectionRow, "status">;
  domains: readonly SendingDomainSeed[];
  inboxes: readonly SendingInboxSeed[];
  /** The store's own clock, standing in for `transaction_timestamp()`. */
  now?: () => Date;
  policy?: SendingPolicy;
}>;

const defaultPolicy: SendingPolicy = Object.freeze({
  inboxDailySendCap: 15,
  minimumHealthScore: 70,
  minimumWarmupHours: 96,
});

const observableDomainStatuses: ReadonlySet<SendingDomainStatus> = new Set([
  "requested",
  "provisioning",
  "warming",
  "ready",
]);

function lifecyclePosition(status: SendingDomainStatus): number {
  return sendingDomainStatuses.indexOf(status);
}

function normalizeAddress(value: string): string {
  return value.trim().toLowerCase();
}

function mappingId(seed: number): string {
  const hex = seed.toString(16).padStart(12, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4000-8000-${hex.padStart(12, "0")}`;
}

export class InMemorySendingSyncStore implements SendingSyncStore {
  readonly domains = new Map<string, SendingDomainRow>();
  readonly inboxes = new Map<string, SendingInboxRow>();
  readonly mappings = new Map<string, ProviderMappingRow>();
  connection: ProviderConnectionRow | null;

  readonly #now: () => Date;
  readonly #policy: SendingPolicy;
  #nextMappingSeed = 0x7000;

  constructor(options: InMemorySendingSyncStoreOptions) {
    this.#now = options.now ?? (() => new Date());
    this.#policy = options.policy ?? defaultPolicy;
    this.connection =
      options.connection === undefined
        ? null
        : {
            connectedAt: null,
            lastErrorCode: null,
            lastHealthCheckAt: null,
            status: options.connection.status,
          };
    for (const seed of options.domains) {
      this.domains.set(seed.sendingDomainId, {
        provisioningStartedAt: null,
        retiredAt: seed.retiredAt ?? null,
        sendingDomainId: seed.sendingDomainId,
        status: seed.status ?? "requested",
      });
    }
    for (const seed of options.inboxes) {
      if (seed.origin === "client_connected" && seed.sendingDomainId !== null) {
        throw new Error(
          "A client mailbox seed cannot name a purchased domain.",
        );
      }
      if (
        (seed.origin ?? "provisioned") === "provisioned" &&
        (seed.sendingDomainId === null ||
          !this.domains.has(seed.sendingDomainId))
      ) {
        throw new Error("An inbox seed names a domain that was not seeded.");
      }
      this.inboxes.set(seed.sendingInboxId, {
        origin: seed.origin ?? "provisioned",
        email: seed.email,
        firstName: seed.firstName ?? "Sample",
        hasSent: seed.hasSent ?? false,
        healthStatus: "unknown",
        lastHealthSyncAt: seed.lastHealthSyncAt ?? null,
        lastName: seed.lastName ?? "Mailbox",
        providerMappingId: null,
        providerReportedDailyCap: null,
        retiredAt: seed.retiredAt ?? null,
        safeToSendAt: null,
        sendingDomainId: seed.sendingDomainId,
        sendingInboxId: seed.sendingInboxId,
        slowRampEnabled: true,
        title: seed.title ?? "Sample Title",
        warmupHealthScore: null,
        warmupInboxCount: null,
        warmupSentCount: null,
        warmupStartedAt: seed.warmupStartedAt ?? null,
        warmupStatus: seed.warmupStatus ?? "not_started",
      });
    }
  }

  #refuse(code: SendingSyncStoreErrorCode, reason: SendingSyncRefusal): never {
    throw new InMemorySendingSyncStoreError(code, reason);
  }

  #domainOf(inbox: SendingInboxRow): SendingDomainRow | null {
    if (inbox.origin === "client_connected") return null;
    const domain =
      inbox.sendingDomainId === null
        ? undefined
        : this.domains.get(inbox.sendingDomainId);
    if (domain === undefined) {
      throw new Error("An inbox row lost its domain.");
    }
    return domain;
  }

  listMailboxesForSync = async (query: {
    limit: number;
  }): Promise<readonly SyncMailboxCandidate[]> => {
    if (!isValidSyncBatchQuery(query)) {
      this.#refuse("invalid_input", "invalid_input");
    }
    const candidates = [...this.inboxes.values()]
      .filter((inbox) => {
        const domain = this.#domainOf(inbox);
        return (
          inbox.retiredAt === null &&
          (domain === null ||
            (domain.retiredAt === null &&
              observableDomainStatuses.has(domain.status)))
        );
      })
      .sort((left, right) => {
        const leftSync =
          left.lastHealthSyncAt?.getTime() ?? Number.NEGATIVE_INFINITY;
        const rightSync =
          right.lastHealthSyncAt?.getTime() ?? Number.NEGATIVE_INFINITY;
        if (leftSync !== rightSync) return leftSync - rightSync;
        return left.sendingInboxId < right.sendingInboxId ? -1 : 1;
      })
      .slice(0, query.limit)
      .map((inbox) =>
        Object.freeze({
          origin: inbox.origin,
          identityRevision: "1",
          email: inbox.email,
          firstName: inbox.firstName,
          hasSent: inbox.hasSent,
          lastHealthSyncAt: inbox.lastHealthSyncAt,
          lastName: inbox.lastName,
          providerMappingId: inbox.providerMappingId,
          sendingDomainId: inbox.sendingDomainId,
          sendingInboxId: inbox.sendingInboxId,
          title: inbox.title,
          warmupStatus: inbox.warmupStatus,
        }),
      );
    return Object.freeze(candidates);
  };

  recordIdentityObservation: SendingSyncStore["recordIdentityObservation"] =
    async (write) => {
      const inbox = this.inboxes.get(write.sendingInboxId);
      if (
        !inbox ||
        write.identityRevision !== "1" ||
        !write.providerMappingId ||
        write.providerMappingId !== inbox.providerMappingId ||
        write.email !== inbox.email
      )
        return "stale";
      return write.firstName.trim() === inbox.firstName.trim() &&
        write.lastName.trim() === inbox.lastName.trim()
        ? "verified"
        : "mismatch";
    };

  recordObservation = async (
    write: InboxWarmupWrite,
  ): Promise<ObservationResult> => {
    if (!isValidInboxWarmupWrite(write)) {
      this.#refuse("invalid_input", "invalid_input");
    }
    const inbox = this.inboxes.get(write.sendingInboxId);
    if (inbox === undefined) this.#refuse("query_failed", "inbox_not_found");
    const domain = this.#domainOf(inbox);
    if (write.origin !== inbox.origin)
      this.#refuse("query_failed", "invalid_input");
    if (inbox.retiredAt !== null || inbox.warmupStatus === "retired") {
      this.#refuse("query_failed", "inbox_retired");
    }
    if (
      domain !== null &&
      (domain.retiredAt !== null ||
        !observableDomainStatuses.has(domain.status))
    ) {
      this.#refuse("query_failed", "domain_not_observed");
    }

    const gateOpen =
      inbox.origin === "client_connected"
        ? write.healthStatus === "healthy" &&
          !write.setupPending &&
          !write.slowRampEnabled &&
          write.providerReportedDailyCap !== null
        : evaluateInboxWarmupGate(
            {
              healthScore: write.warmupHealthScore,
              warmupStartedAt: write.warmupStartedAt,
            },
            this.#policy,
            write.observedAt,
          ).ready;
    const storedStatus: InboxWarmupStatus =
      inbox.origin === "client_connected" && !gateOpen
        ? "failed"
        : write.warmupStatus === "warming" && gateOpen
          ? "ready"
          : write.warmupStatus === "ready" && !gateOpen
            ? "warming"
            : write.warmupStatus;

    inbox.warmupStatus = storedStatus;
    inbox.healthStatus = write.healthStatus;
    inbox.warmupStartedAt = write.warmupStartedAt;
    inbox.warmupHealthScore = write.warmupHealthScore;
    inbox.warmupSentCount = write.warmupSentCount;
    inbox.warmupInboxCount = write.warmupInboxCount;
    inbox.providerReportedDailyCap = write.providerReportedDailyCap;
    inbox.slowRampEnabled = write.slowRampEnabled;
    inbox.safeToSendAt = projectSafeToSendAt(
      write.warmupStartedAt,
      this.#policy,
    );
    inbox.lastHealthSyncAt = write.observedAt;

    const targetDomainStatus: SendingDomainStatus = write.setupPending
      ? "provisioning"
      : storedStatus === "ready"
        ? "ready"
        : storedStatus === "warming"
          ? "warming"
          : "provisioning";
    if (
      domain !== null &&
      lifecyclePosition(targetDomainStatus) > lifecyclePosition(domain.status)
    ) {
      domain.status = targetDomainStatus;
      domain.provisioningStartedAt ??= write.observedAt;
    }

    return Object.freeze({
      domainStatus: domain?.status ?? null,
      inboxStatus: storedStatus,
    });
  };

  recordProvisioned = async (mailbox: {
    externalId: string;
    sendingInboxId: string;
  }): Promise<{ providerMappingId: string }> => {
    if (!isValidProvisionedMailbox(mailbox)) {
      this.#refuse("invalid_input", "invalid_input");
    }
    const inbox = this.inboxes.get(mailbox.sendingInboxId);
    if (inbox === undefined) this.#refuse("query_failed", "inbox_not_found");
    if (
      normalizeAddress(inbox.email) !== normalizeAddress(mailbox.externalId)
    ) {
      this.#refuse("query_failed", "address_mismatch");
    }
    if (this.connection === null) {
      this.#refuse("query_failed", "connection_not_probed");
    }

    // The mapping is keyed on the address as the mailbox spells it, the way
    // the unique key on `app.provider_object_mappings` is.
    const existing = this.mappings.get(inbox.email);
    const now = this.#now();
    if (existing !== undefined) {
      if (existing.sendingInboxId !== inbox.sendingInboxId) {
        this.#refuse("query_failed", "mapping_conflict");
      }
      existing.lastSyncedAt = now;
      inbox.providerMappingId = existing.providerMappingId;
      return Object.freeze({ providerMappingId: existing.providerMappingId });
    }
    const providerMappingId = mappingId(this.#nextMappingSeed);
    this.#nextMappingSeed += 1;
    this.mappings.set(inbox.email, {
      externalId: inbox.email,
      firstSeenAt: now,
      lastSyncedAt: now,
      providerMappingId,
      sendingInboxId: inbox.sendingInboxId,
    });
    inbox.providerMappingId = providerMappingId;
    return Object.freeze({ providerMappingId });
  };

  recordConnectionProbe = async (probe: {
    errorCode: string | null;
    provider: "instantly";
    status: "connected" | "degraded" | "disconnected" | "pending";
  }): Promise<void> => {
    if (!isValidConnectionProbe(probe)) {
      this.#refuse("invalid_input", "invalid_input");
    }
    if (this.connection?.status === "revoked") {
      this.#refuse("query_failed", "connection_revoked");
    }
    // The first probe creates the row; every later one updates it.
    const now = this.#now();
    const connection = (this.connection ??= {
      connectedAt: null,
      lastErrorCode: null,
      lastHealthCheckAt: null,
      status: probe.status,
    });
    connection.status = probe.status;
    if (probe.status === "connected") {
      connection.connectedAt ??= now;
    }
    connection.lastHealthCheckAt = now;
    connection.lastErrorCode = probe.errorCode;
  };

  loadConnectionStatus = async (query: {
    provider: "instantly";
  }): Promise<ConnectionState | null> => {
    if (!isValidConnectionQuery(query)) {
      this.#refuse("invalid_input", "invalid_input");
    }
    if (this.connection === null) return null;
    return Object.freeze({
      lastErrorCode: this.connection.lastErrorCode,
      lastHealthCheckAt: this.connection.lastHealthCheckAt,
      status: this.connection.status,
    });
  };
}
