import {
  isValidRoleSendingIntentQuery,
  isValidRoleSendingMailboxIntentQuery,
  isValidSendingDomainFailure,
  isValidSendingDomainOrder,
  isValidSendingInboxOrderFailure,
  type ProvisioningStore,
  type RoleSendingIntent,
  type RoleSendingIntentMailbox,
  type RoleSendingMailboxIntent,
  type SendingDomainFailure,
  type SendingDomainOrder,
  type SendingDomainOrderRecord,
  type SendingDomainStatus,
  type SendingInboxOrderFailure,
} from "@provena/application";
import type { InboxWarmupStatus } from "@provena/domain";

/**
 * An in-memory provisioning store with the database's rules, so a use case
 * that writes what `private.record_sending_domain_ordered` and its siblings
 * would refuse fails in a unit test rather than in the worker lane. The rules
 * mirror the functions: an order is recorded from `requested`, or from
 * `provisioning` when no mapping exists yet, under the domain's own name and
 * only once a connection has been probed; a domain fails from `requested` or
 * `provisioning`; a mailbox order fails only while the mailbox is live and
 * `not_started`; and every repeat with the same answer is a no-op.
 */

export type ProvisioningStoreErrorCode = "invalid_input" | "query_failed";

export type ProvisioningRefusal =
  | "connection_not_probed"
  | "domain_not_failable"
  | "domain_not_found"
  | "domain_not_orderable"
  | "inbox_not_failable"
  | "inbox_not_found"
  | "invalid_input"
  | "mapping_conflict"
  | "name_mismatch";

export class InMemoryProvisioningStoreError extends Error {
  readonly code: ProvisioningStoreErrorCode;
  readonly reason: ProvisioningRefusal;

  constructor(code: ProvisioningStoreErrorCode, reason: ProvisioningRefusal) {
    super(`In-memory provisioning store refused: ${reason}.`);
    this.name = "InMemoryProvisioningStoreError";
    this.code = code;
    this.reason = reason;
  }
}

export type ProvisioningDomainRow = {
  companyId: string;
  domainName: string;
  forwardingDomain: string | null;
  failureCode: string | null;
  providerConnectionId: string | null;
  providerMappingId: string | null;
  provisioningStartedAt: Date | null;
  roleArchived: boolean;
  roleId: string;
  sendingDomainId: string;
  status: SendingDomainStatus;
};

export type ProvisioningInboxRow = {
  email: string;
  firstName: string;
  healthStatus: string;
  lastName: string;
  localPart: string;
  providerConnectionId: string | null;
  released: boolean;
  retiredAt: Date | null;
  sendingDomainId: string;
  sendingInboxId: string;
  warmupStatus: InboxWarmupStatus;
};

export type ProvisioningMappingRow = {
  externalId: string;
  providerMappingId: string;
  sendingDomainId: string;
};

export type ProvisioningDomainSeed = Readonly<{
  companyId?: string;
  domainName: string;
  forwardingDomain?: string | null;
  failureCode?: string | null;
  roleArchived?: boolean;
  roleId?: string;
  sendingDomainId: string;
  status?: SendingDomainStatus;
}>;

export type ProvisioningInboxSeed = Readonly<{
  firstName?: string;
  lastName?: string;
  localPart: string;
  released?: boolean;
  retiredAt?: Date | null;
  sendingDomainId: string;
  sendingInboxId: string;
  warmupStatus?: InboxWarmupStatus;
}>;

export type InMemoryProvisioningStoreOptions = Readonly<{
  /**
   * Whether the global connection row exists. True by default, because the
   * sync probes the provider long before a domain is ordered; a test of the
   * refusal turns it off.
   */
  connectionProbed?: boolean;
  domains: readonly ProvisioningDomainSeed[];
  inboxes: readonly ProvisioningInboxSeed[];
  /** The store's own clock, standing in for `transaction_timestamp()`. */
  now?: () => Date;
}>;

const fakeConnectionId = "0000c0de-c0de-4000-8000-0000000c0de0";
const fakeCompanyId = "0000c0de-c0de-4000-8000-0000000c0de1";
const fakeRoleId = "0000c0de-c0de-4000-8000-0000000c0de2";
const orderableStatuses: ReadonlySet<SendingDomainStatus> = new Set([
  "requested",
  "provisioning",
]);
const mappedStatuses: ReadonlySet<SendingDomainStatus> = new Set([
  "provisioning",
  "warming",
  "ready",
]);

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

function mappingId(seed: number): string {
  const hex = seed.toString(16).padStart(12, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4000-8000-${hex.padStart(12, "0")}`;
}

export class InMemoryProvisioningStore implements ProvisioningStore {
  readonly domains = new Map<string, ProvisioningDomainRow>();
  readonly inboxes = new Map<string, ProvisioningInboxRow>();
  readonly mappings = new Map<string, ProvisioningMappingRow>();
  connectionProbed: boolean;

  readonly #now: () => Date;
  #nextMappingSeed = 0x7100;

  constructor(options: InMemoryProvisioningStoreOptions) {
    this.#now = options.now ?? (() => new Date());
    this.connectionProbed = options.connectionProbed ?? true;
    for (const seed of options.domains) {
      this.domains.set(seed.sendingDomainId, {
        companyId: seed.companyId ?? fakeCompanyId,
        domainName: seed.domainName,
        forwardingDomain:
          seed.forwardingDomain === undefined
            ? "company.example.test"
            : seed.forwardingDomain,
        failureCode: seed.failureCode ?? null,
        providerConnectionId: null,
        providerMappingId: null,
        provisioningStartedAt: null,
        roleArchived: seed.roleArchived ?? false,
        roleId: seed.roleId ?? fakeRoleId,
        sendingDomainId: seed.sendingDomainId,
        status: seed.status ?? "requested",
      });
    }
    for (const seed of options.inboxes) {
      const domain = this.domains.get(seed.sendingDomainId);
      if (domain === undefined) {
        throw new Error("An inbox seed names a domain that was not seeded.");
      }
      this.inboxes.set(seed.sendingInboxId, {
        email: `${seed.localPart}@${domain.domainName}`,
        firstName: seed.firstName ?? "Sample",
        healthStatus: "unknown",
        lastName: seed.lastName ?? "Mailbox",
        localPart: seed.localPart,
        providerConnectionId: null,
        released: seed.released ?? false,
        retiredAt: seed.retiredAt ?? null,
        sendingDomainId: seed.sendingDomainId,
        sendingInboxId: seed.sendingInboxId,
        warmupStatus: seed.warmupStatus ?? "not_started",
      });
    }
  }

  #refuse(
    code: ProvisioningStoreErrorCode,
    reason: ProvisioningRefusal,
  ): never {
    throw new InMemoryProvisioningStoreError(code, reason);
  }

  #domainOf(inbox: ProvisioningInboxRow): ProvisioningDomainRow {
    const domain = this.domains.get(inbox.sendingDomainId);
    if (domain === undefined) throw new Error("An inbox row lost its domain.");
    return domain;
  }

  #mailbox(inbox: ProvisioningInboxRow): RoleSendingIntentMailbox {
    return Object.freeze({
      email: inbox.email,
      firstName: inbox.firstName,
      lastName: inbox.lastName,
      localPart: inbox.localPart,
      released: inbox.released,
      sendingInboxId: inbox.sendingInboxId,
      warmupStatus: inbox.warmupStatus,
    });
  }

  loadIntent = async (query: {
    sendingDomainId: string;
  }): Promise<RoleSendingIntent | null> => {
    if (!isValidRoleSendingIntentQuery(query)) {
      this.#refuse("invalid_input", "invalid_input");
    }
    const domain = this.domains.get(query.sendingDomainId);
    if (domain === undefined) return null;
    const mailboxes = [...this.inboxes.values()]
      .filter(
        (inbox) =>
          inbox.sendingDomainId === domain.sendingDomainId &&
          inbox.retiredAt === null,
      )
      .sort((left, right) =>
        left.localPart === right.localPart
          ? left.sendingInboxId < right.sendingInboxId
            ? -1
            : 1
          : left.localPart < right.localPart
            ? -1
            : 1,
      )
      .map((inbox) => this.#mailbox(inbox));
    return Object.freeze({
      companyId: domain.companyId,
      domainName: domain.domainName,
      forwardingDomain: domain.forwardingDomain,
      domainStatus: domain.status,
      failureCode: domain.failureCode,
      mailboxes: Object.freeze(mailboxes),
      roleArchived: domain.roleArchived,
      roleId: domain.roleId,
      sendingDomainId: domain.sendingDomainId,
    });
  };

  loadMailboxIntent = async (query: {
    sendingInboxId: string;
  }): Promise<RoleSendingMailboxIntent | null> => {
    if (!isValidRoleSendingMailboxIntentQuery(query)) {
      this.#refuse("invalid_input", "invalid_input");
    }
    const inbox = this.inboxes.get(query.sendingInboxId);
    if (inbox === undefined) return null;
    const domain = this.#domainOf(inbox);
    return Object.freeze({
      companyId: domain.companyId,
      domainName: domain.domainName,
      domainStatus: domain.status,
      failureCode: domain.failureCode,
      mailbox: this.#mailbox(inbox),
      roleArchived: domain.roleArchived,
      roleId: domain.roleId,
      sendingDomainId: domain.sendingDomainId,
    });
  };

  recordDomainOrdered = async (
    order: SendingDomainOrder,
  ): Promise<SendingDomainOrderRecord> => {
    if (!isValidSendingDomainOrder(order)) {
      this.#refuse("invalid_input", "invalid_input");
    }
    const domain = this.domains.get(order.sendingDomainId);
    if (domain === undefined) this.#refuse("query_failed", "domain_not_found");
    const wanted = normalize(order.externalId);

    if (domain.providerMappingId !== null) {
      const existing = [...this.mappings.values()].find(
        ({ providerMappingId }) =>
          providerMappingId === domain.providerMappingId,
      );
      if (
        existing !== undefined &&
        normalize(existing.externalId) === wanted &&
        mappedStatuses.has(domain.status)
      ) {
        return Object.freeze({ providerMappingId: existing.providerMappingId });
      }
      this.#refuse("query_failed", "mapping_conflict");
    }
    if (
      !orderableStatuses.has(domain.status) &&
      !mappedStatuses.has(domain.status)
    ) {
      this.#refuse("query_failed", "domain_not_orderable");
    }
    if (normalize(domain.domainName) !== wanted) {
      this.#refuse("query_failed", "name_mismatch");
    }
    if (!this.connectionProbed) {
      this.#refuse("query_failed", "connection_not_probed");
    }
    // The mapping is keyed on the name as the domain spells it, the way the
    // unique key on `app.provider_object_mappings` is.
    const clash = this.mappings.get(domain.domainName);
    if (
      clash !== undefined &&
      clash.sendingDomainId !== domain.sendingDomainId
    ) {
      this.#refuse("query_failed", "mapping_conflict");
    }
    const providerMappingId = mappingId(this.#nextMappingSeed);
    this.#nextMappingSeed += 1;
    this.mappings.set(domain.domainName, {
      externalId: domain.domainName,
      providerMappingId,
      sendingDomainId: domain.sendingDomainId,
    });
    if (domain.status === "requested") domain.status = "provisioning";
    domain.provisioningStartedAt ??= this.#now();
    domain.providerConnectionId = fakeConnectionId;
    domain.providerMappingId = providerMappingId;
    for (const inbox of this.inboxes.values()) {
      if (
        inbox.sendingDomainId === domain.sendingDomainId &&
        inbox.retiredAt === null
      ) {
        inbox.providerConnectionId ??= fakeConnectionId;
      }
    }
    return Object.freeze({ providerMappingId });
  };

  recordDomainFailed = async (failure: SendingDomainFailure): Promise<void> => {
    if (!isValidSendingDomainFailure(failure)) {
      this.#refuse("invalid_input", "invalid_input");
    }
    const domain = this.domains.get(failure.sendingDomainId);
    if (domain === undefined) this.#refuse("query_failed", "domain_not_found");
    if (
      domain.status === "failed" &&
      domain.failureCode === failure.failureCode
    ) {
      return;
    }
    if (!orderableStatuses.has(domain.status)) {
      this.#refuse("query_failed", "domain_not_failable");
    }
    domain.status = "failed";
    domain.failureCode = failure.failureCode;
  };

  recordInboxOrderFailed = async (
    failure: SendingInboxOrderFailure,
  ): Promise<void> => {
    if (!isValidSendingInboxOrderFailure(failure)) {
      this.#refuse("invalid_input", "invalid_input");
    }
    const inbox = this.inboxes.get(failure.sendingInboxId);
    if (inbox === undefined) this.#refuse("query_failed", "inbox_not_found");
    if (
      inbox.retiredAt === null &&
      inbox.warmupStatus === "failed" &&
      inbox.healthStatus === failure.failureCode
    ) {
      return;
    }
    if (inbox.retiredAt !== null || inbox.warmupStatus !== "not_started") {
      this.#refuse("query_failed", "inbox_not_failable");
    }
    inbox.warmupStatus = "failed";
    inbox.healthStatus = failure.failureCode;
  };
}
