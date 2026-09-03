import type {
  BackgroundJobStatus,
  DomainAvailability,
  MailboxAccountStatus,
  MailboxProduct,
  MailboxRejection,
  MailboxWarmupStatus,
  OrderRejection,
} from "@provena/application";

import type { UnknownEnumTally } from "./telemetry.ts";

/**
 * Provider enums to the port's closed unions.
 *
 * The port's unions have no `unknown` member, and this adapter does not widen
 * them: a value Instantly adds tomorrow must not become a state the
 * application has to handle today. An unrecognized value is folded to the
 * variant that fails closed — "not active", "not finished", the product
 * Provena orders by default — and counted on the call's telemetry so the
 * fold is visible rather than silent. Nothing here throws.
 */

/** DFY `email_provider` request codes. Microsoft (3) is never ordered. */
export const mailboxProductCodes = Object.freeze({
  airmail: 2,
  google: 1,
} as const satisfies Record<MailboxProduct, number>);

export function mapMailboxProduct(
  code: number,
  tally: UnknownEnumTally,
): MailboxProduct {
  switch (code) {
    case mailboxProductCodes.google:
      return "google";
    case mailboxProductCodes.airmail:
      return "airmail";
    default:
      tally.noteUnknown();
      return "google";
  }
}

export function mapAccountStatus(
  status: number,
  tally: UnknownEnumTally,
): MailboxAccountStatus {
  switch (status) {
    case 1:
      return "active";
    case 2:
      return "paused";
    case 3:
      return "maintenance";
    case -1:
      return "connection_error";
    case -2:
      return "soft_bounce_error";
    case -3:
      return "sending_error";
    default:
      tally.noteUnknown();
      return "paused";
  }
}

export function mapWarmupStatus(
  status: number,
  tally: UnknownEnumTally,
): MailboxWarmupStatus {
  switch (status) {
    case 0:
      return "paused";
    case 1:
      return "active";
    case -1:
      return "banned";
    case -2:
      return "spam_folder_unknown";
    case -3:
      return "suspended";
    default:
      tally.noteUnknown();
      return "paused";
  }
}

export function mapBackgroundJobStatus(
  status: string,
  tally: UnknownEnumTally,
): BackgroundJobStatus {
  switch (status) {
    case "pending":
      return "pending";
    case "in-progress":
      return "in_progress";
    case "success":
      return "succeeded";
    case "failed":
      return "failed";
    case "draining":
      return "draining";
    case "paused":
      return "paused";
    case "cancelled":
      return "cancelled";
    default:
      tally.noteUnknown();
      return "pending";
  }
}

/**
 * The order-level error enum. Only `provider_unavailable` is worth a retry;
 * the extra-account codes describe orders Provena never composes and fold to
 * `unsupported`, as does a value the enum did not document.
 */
export function mapOrderError(
  error: string,
  tally: UnknownEnumTally,
): OrderRejection {
  switch (error) {
    case "unavailable_domains":
      return "domain_unavailable";
    case "blacklist_domains":
      return "domain_restricted";
    case "invalid_domains":
    case "invalid_forwarding_domains":
      return "domain_invalid";
    case "invalid_accounts":
      return "mailbox_invalid";
    case "payment_failed":
      return "payment_failed";
    case "provider_unavailable":
      return "provider_unavailable";
    case "missing_domain_orders":
    case "domains_without_accounts":
    case "provider_mismatch":
    case "unsupported_provider":
      return "unsupported";
    default:
      tally.noteUnknown();
      return "unsupported";
  }
}

/**
 * Instantly explains an invalid account in prose. "Last name is required" was
 * observed on 2026-09-02; the first-name form is its documented twin and is
 * matched by symmetry. Anything else is `other`, never a guess.
 */
export function mapMailboxRejectionReason(reason: string): MailboxRejection {
  switch (reason.trim().toLowerCase()) {
    case "last name is required":
      return "last_name_required";
    case "first name is required":
      return "first_name_required";
    default:
      return "other";
  }
}

export function mapDomainAvailability(
  domainName: string,
  result: Readonly<{
    available: boolean;
    unavailable_reason?: string | null | undefined;
  }>,
  tally: UnknownEnumTally,
): DomainAvailability {
  if (result.available) {
    return Object.freeze({ available: true as const, domainName });
  }
  const reason = result.unavailable_reason ?? null;
  if (reason === "restricted") {
    return Object.freeze({
      available: false as const,
      domainName,
      reason: "restricted" as const,
    });
  }
  if (reason !== null) {
    tally.noteUnknown();
  }
  return Object.freeze({
    available: false as const,
    domainName,
    reason: "taken" as const,
  });
}

export function localPartOf(email: string): string {
  const at = email.indexOf("@");
  return at === -1 ? email : email.slice(0, at);
}

export function sameDomain(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}
