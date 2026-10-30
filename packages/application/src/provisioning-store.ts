import type { InboxWarmupStatus } from "@provena/domain";

import type { SendingDomainStatus } from "./sending-sync-store.ts";

/**
 * The provisioning consumer's side of Provena's own state: what a
 * done-for-you order must contain, and where the provider's answer lands.
 * It is the database's contract as the worker sees it, and the in-memory
 * store in the testkit keeps the same rules so a use case fails in a test the
 * way it would against PostgreSQL.
 */

/**
 * The reasons an order can end for good, as `private.record_sending_domain_failed`
 * and `private.record_sending_inbox_order_failed` accept them: Provena's names
 * for the provider's enumerated order errors plus the two states in which no
 * order was attempted.
 */
export const sendingOrderFailureCodes = Object.freeze([
  "domain_unavailable",
  "domain_restricted",
  "domain_invalid",
  "mailbox_invalid",
  "payment_failed",
  "provider_not_configured",
  "provider_unavailable",
] as const);

export type SendingOrderFailureCode = (typeof sendingOrderFailureCodes)[number];

/**
 * One live mailbox as the order must create it. The person is here because
 * the order is the one provider request that carries names; nothing built
 * from this type may reach an event, a step result, or a log.
 */
export type RoleSendingIntentMailbox = Readonly<{
  email: string;
  firstName: string;
  lastName: string;
  localPart: string;
  /** Archiving the Role released it; nothing may be ordered for it. */
  released: boolean;
  sendingInboxId: string;
  warmupStatus: InboxWarmupStatus;
}>;

export type RoleSendingIntent = Readonly<{
  companyId: string;
  domainName: string;
  /** Frozen at order creation; null for orders placed before forwarding existed. */
  forwardingDomain: string | null;
  domainStatus: SendingDomainStatus;
  failureCode: string | null;
  /** Live mailboxes only, in local-part order; never more than the ceiling. */
  mailboxes: readonly RoleSendingIntentMailbox[];
  /** An archived Role orders nothing, whatever was queued before it was archived. */
  roleArchived: boolean;
  roleId: string;
  sendingDomainId: string;
}>;

/**
 * The same facts for one mailbox and its domain. A retired mailbox is
 * returned with `retired` as its status rather than hidden, so a caller
 * refuses for the stated reason instead of reporting it missing.
 */
export type RoleSendingMailboxIntent = Readonly<{
  companyId: string;
  domainName: string;
  domainStatus: SendingDomainStatus;
  failureCode: string | null;
  mailbox: RoleSendingIntentMailbox;
  roleArchived: boolean;
  roleId: string;
  sendingDomainId: string;
}>;

export type RoleSendingIntentQuery = Readonly<{ sendingDomainId: string }>;

export type RoleSendingMailboxIntentQuery = Readonly<{
  sendingInboxId: string;
}>;

export type SendingDomainOrder = Readonly<{
  /** The provider's identity for the domain: its name, as the provider echoed it. */
  externalId: string;
  sendingDomainId: string;
}>;

export type SendingDomainOrderRecord = Readonly<{ providerMappingId: string }>;

export type SendingDomainFailure = Readonly<{
  failureCode: SendingOrderFailureCode;
  sendingDomainId: string;
}>;

export type SendingInboxOrderFailure = Readonly<{
  failureCode: SendingOrderFailureCode;
  sendingInboxId: string;
}>;

export interface ProvisioningStore {
  /** Null when no such domain exists; a domain in any status is returned. */
  readonly loadIntent: (
    query: RoleSendingIntentQuery,
  ) => Promise<RoleSendingIntent | null>;
  readonly loadMailboxIntent: (
    query: RoleSendingMailboxIntentQuery,
  ) => Promise<RoleSendingMailboxIntent | null>;
  /**
   * The provider accepted the domain order. Allowed from `requested`, and
   * from `provisioning` when the domain has no mapping yet; the same name
   * recorded again is a no-op that returns the same mapping.
   */
  readonly recordDomainOrdered: (
    order: SendingDomainOrder,
  ) => Promise<SendingDomainOrderRecord>;
  /** Allowed from `requested` or `provisioning`; the same code again is a no-op. */
  readonly recordDomainFailed: (failure: SendingDomainFailure) => Promise<void>;
  /** Allowed for a live `not_started` mailbox only; the same code again is a no-op. */
  readonly recordInboxOrderFailed: (
    failure: SendingInboxOrderFailure,
  ) => Promise<void>;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

export function isSendingOrderFailureCode(
  value: unknown,
): value is SendingOrderFailureCode {
  return (
    typeof value === "string" &&
    (sendingOrderFailureCodes as readonly string[]).includes(value)
  );
}

export function isValidRoleSendingIntentQuery(
  query: RoleSendingIntentQuery,
): boolean {
  return isUuid(query.sendingDomainId);
}

export function isValidRoleSendingMailboxIntentQuery(
  query: RoleSendingMailboxIntentQuery,
): boolean {
  return isUuid(query.sendingInboxId);
}

export function isValidSendingDomainOrder(order: SendingDomainOrder): boolean {
  return (
    isUuid(order.sendingDomainId) &&
    typeof order.externalId === "string" &&
    order.externalId.trim() !== ""
  );
}

export function isValidSendingDomainFailure(
  failure: SendingDomainFailure,
): boolean {
  return (
    isUuid(failure.sendingDomainId) &&
    isSendingOrderFailureCode(failure.failureCode)
  );
}

export function isValidSendingInboxOrderFailure(
  failure: SendingInboxOrderFailure,
): boolean {
  return (
    isUuid(failure.sendingInboxId) &&
    isSendingOrderFailureCode(failure.failureCode)
  );
}
