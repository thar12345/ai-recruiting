import type {
  ProviderCallContext,
  ProviderCallOutcome,
  ProviderHealth,
} from "./outreach-ports.ts";

/**
 * The provider-neutral contract for ordering a sending domain, provisioning
 * mailboxes on it, and observing their warm-up. It sits beside the outreach
 * ports rather than inside them because nothing here contacts a person: every
 * call reads or changes Provena's own sending estate.
 *
 * Every value that crosses this port is already mapped into a closed union.
 * Provider status integers, plan identifiers with pricing attached, and SDK
 * response types stay behind the adapter, so a provider change is an adapter
 * change and the application never learns that `-2` once meant "spam folder".
 */

export type SendingInfrastructureProvider = "instantly";

export type SendingInfrastructureCallFailure = Extract<
  ProviderCallOutcome,
  { outcome: "ambiguous" | "rejected" }
>;

/**
 * The outcome of one call. Accepted calls carry a typed value instead of the
 * outreach port's external ID because most of these calls are reads, and an
 * order response names no order at all: reconciliation keys on the domain name
 * and mailbox addresses the caller already holds. Rejected and ambiguous share
 * the outreach taxonomy so one executor and one alert policy cover both ports.
 */
export type SendingInfrastructureCallOutcome<T> =
  | Readonly<{ outcome: "accepted"; value: T }>
  | SendingInfrastructureCallFailure;

export type SendingInfrastructureHealth = ProviderHealth &
  Readonly<{
    /** The provider's plan identifier, when the probe can read one. */
    planCode: string | null;
  }>;

export type DomainLookup = Readonly<{ domainName: string }>;

export type MailboxSelection = Readonly<{ emails: readonly string[] }>;

export type BackgroundJobLookup = Readonly<{ jobId: string }>;

export type DomainAvailability =
  | Readonly<{ available: true; domainName: string }>
  | Readonly<{
      available: false;
      domainName: string;
      /** `restricted` is a trademark or keyword block; `taken` is registered. */
      reason: "restricted" | "taken";
    }>;

export type MailboxProduct = "airmail" | "google";

export type DomainOrderType = "dfy" | "extra_accounts";

/**
 * One mailbox to create. Both names are required: the provider composes the
 * From name from them and rejects the whole order when either is blank.
 */
export type MailboxOrderLine = Readonly<{
  firstName: string;
  lastName: string;
  localPart: string;
}>;

/**
 * The only request on this port that carries personal data: the names the
 * mailboxes will send as. It exists between an application command and an
 * adapter, both server-side, and is never serialized into an event payload, a
 * log record, a trace attribute, or an Inngest step result;
 * `describeSendingInfrastructureCall` is the projection those surfaces see.
 */
export type DomainOrderRequest = Readonly<{
  domainName: string;
  mailboxes: readonly MailboxOrderLine[];
  orderType: DomainOrderType;
  product: MailboxProduct;
}>;

/**
 * Why an order cannot be placed, decided from the provider's enumerated
 * error rather than its prose. Only `provider_unavailable` is worth retrying.
 */
export type OrderRejection =
  | "domain_invalid"
  | "domain_restricted"
  | "domain_unavailable"
  | "mailbox_invalid"
  | "payment_failed"
  | "provider_unavailable"
  | "unsupported";

export type MailboxRejection =
  "first_name_required" | "last_name_required" | "other" | "prefix_invalid";

export type MailboxOrderRejection = Readonly<{
  localPart: string;
  reason: MailboxRejection;
}>;

export type OrderRejected = Readonly<{
  mailboxReasons: readonly MailboxOrderRejection[];
  reason: OrderRejection;
}>;

/**
 * A validated, unpaid order. The provider's quote is deliberately absent: no
 * price crosses this port, so the application cannot display, compare, or
 * store one by accident.
 */
export type OrderSimulation =
  | Readonly<{
      accountsOrdered: number;
      domainsOrdered: number;
      valid: true;
    }>
  | (OrderRejected & Readonly<{ valid: false }>);

/**
 * A placed order. The provider names no order resource, so a placement is
 * confirmed later by listing ordered domains and accounts, keyed on the
 * request's own domain name and mailbox addresses.
 */
export type OrderPlacement =
  | Readonly<{
      accountsOrdered: number;
      domainsOrdered: number;
      placed: true;
    }>
  | (OrderRejected & Readonly<{ placed: false }>);

export type OrderedDomain = Readonly<{
  cancelledAt: Date | null;
  createdAt: Date;
  domainName: string;
  forwardingDomain: string | null;
  preWarmedUp: boolean;
}>;

export type OrderedAccount = Readonly<{
  cancelledAt: Date | null;
  createdAt: Date;
  domainName: string;
  email: string;
  firstName: string;
  lastName: string;
  preWarmedUp: boolean;
  product: MailboxProduct;
}>;

export type MailboxAccountStatus =
  | "active"
  | "connection_error"
  | "maintenance"
  | "paused"
  | "sending_error"
  | "soft_bounce_error";

export type MailboxWarmupStatus =
  "active" | "banned" | "paused" | "spam_folder_unknown" | "suspended";

/**
 * One mailbox as the provider currently sees it. `dailyLimit` is read for
 * display only; Provena's per-mailbox cap is a stored policy row and is never
 * written to the provider through this port.
 */
export type MailboxObservation = Readonly<{
  accountStatus: MailboxAccountStatus;
  /** Null while the provider has not reported a sending limit. */
  dailyLimit: number | null;
  email: string;
  firstName: string;
  lastName: string;
  setupPending: boolean;
  /** Null when the provider has not recorded the setting either way. */
  slowRampEnabled: boolean | null;
  warmupScore: number | null;
  warmupStartedAt: Date | null;
  warmupStatus: MailboxWarmupStatus;
}>;

/** Aggregate warm-up traffic for one mailbox over the provider's window. */
export type WarmupAnalytics = Readonly<{
  email: string;
  healthScore: number | null;
  landedInbox: number;
  landedSpam: number;
  received: number;
  sent: number;
}>;

/**
 * A partial update. An omitted field is left as the provider has it; the daily
 * limit is not settable here by design, and neither is the account signature:
 * Provena composes the closing into the message, so the provider's signature is
 * left at the null it starts as.
 */
export type MailboxConfiguration = Readonly<{
  email: string;
  firstName?: string;
  lastName?: string;
  slowRamp?: boolean;
}>;

export type WarmupEnablement = Readonly<{ jobId: string }>;

export type BackgroundJobStatus =
  | "cancelled"
  | "draining"
  | "failed"
  | "in_progress"
  | "paused"
  | "pending"
  | "succeeded";

export type BackgroundJobState = Readonly<{
  jobId: string;
  /** Whole percent, 0 to 100. */
  progress: number;
  status: BackgroundJobStatus;
}>;

/**
 * An adapter answers every call with an outcome. The one exception it may
 * raise inside its transport is `ProviderCallError`, which the shared executor
 * turns into `rejected`; a schema parse failure is raised that way with
 * `invalid_request`, so a malformed provider response is a rejection rather
 * than an ambiguity. Nothing propagates past the port.
 */
export interface SendingInfrastructurePort {
  readonly provider: SendingInfrastructureProvider;
  /** Side-effect-free reachability and plan probe used by connection sync. */
  readonly probe: (
    context: ProviderCallContext,
  ) => Promise<SendingInfrastructureCallOutcome<SendingInfrastructureHealth>>;
  readonly checkDomainAvailability: (
    input: DomainLookup,
    context: ProviderCallContext,
  ) => Promise<SendingInfrastructureCallOutcome<DomainAvailability>>;
  readonly suggestSimilarDomains: (
    input: DomainLookup,
    context: ProviderCallContext,
  ) => Promise<SendingInfrastructureCallOutcome<readonly string[]>>;
  /** Validate and quote without charging; the preflight for every real order. */
  readonly simulateDomainOrder: (
    input: DomainOrderRequest,
    context: ProviderCallContext,
  ) => Promise<SendingInfrastructureCallOutcome<OrderSimulation>>;
  /**
   * Charge the workspace and order. The provider has no idempotency key, so
   * the durable provider-effect claim is the only duplicate-order protection.
   */
  readonly placeDomainOrder: (
    input: DomainOrderRequest,
    context: ProviderCallContext,
  ) => Promise<SendingInfrastructureCallOutcome<OrderPlacement>>;
  readonly listOrderedDomains: (
    context: ProviderCallContext,
  ) => Promise<SendingInfrastructureCallOutcome<readonly OrderedDomain[]>>;
  readonly listOrderedAccounts: (
    input: DomainLookup,
    context: ProviderCallContext,
  ) => Promise<SendingInfrastructureCallOutcome<readonly OrderedAccount[]>>;
  /** Missing accounts are omitted; other provider failures reject the read. */
  readonly readMailboxes: (
    input: MailboxSelection,
    context: ProviderCallContext,
  ) => Promise<SendingInfrastructureCallOutcome<readonly MailboxObservation[]>>;
  readonly readWarmupAnalytics: (
    input: MailboxSelection,
    context: ProviderCallContext,
  ) => Promise<SendingInfrastructureCallOutcome<readonly WarmupAnalytics[]>>;
  readonly configureMailbox: (
    input: MailboxConfiguration,
    context: ProviderCallContext,
  ) => Promise<SendingInfrastructureCallOutcome<null>>;
  /** Enabling warm-up is a polled job, not a fire-and-forget. */
  readonly enableWarmup: (
    input: MailboxSelection,
    context: ProviderCallContext,
  ) => Promise<SendingInfrastructureCallOutcome<WarmupEnablement>>;
  readonly readBackgroundJob: (
    input: BackgroundJobLookup,
    context: ProviderCallContext,
  ) => Promise<SendingInfrastructureCallOutcome<BackgroundJobState>>;
}

export type SendingInfrastructureCallInputs = Readonly<{
  checkDomainAvailability: DomainLookup;
  configureMailbox: MailboxConfiguration;
  enableWarmup: MailboxSelection;
  listOrderedAccounts: DomainLookup;
  listOrderedDomains: null;
  placeDomainOrder: DomainOrderRequest;
  probe: null;
  readBackgroundJob: BackgroundJobLookup;
  readMailboxes: MailboxSelection;
  readWarmupAnalytics: MailboxSelection;
  simulateDomainOrder: DomainOrderRequest;
  suggestSimilarDomains: DomainLookup;
}>;

export type SendingInfrastructureMethod = keyof SendingInfrastructureCallInputs;

/**
 * The telemetry name of each method: a lowercase control token on the same
 * terms as an effect name, because a camel-case identifier fails the payload
 * allowlist that every logged description is checked against.
 */
export const sendingInfrastructureCallNames = Object.freeze({
  checkDomainAvailability: "check_domain_availability",
  configureMailbox: "configure_mailbox",
  enableWarmup: "enable_warmup",
  listOrderedAccounts: "list_ordered_accounts",
  listOrderedDomains: "list_ordered_domains",
  placeDomainOrder: "place_domain_order",
  probe: "probe",
  readBackgroundJob: "read_background_job",
  readMailboxes: "read_mailboxes",
  readWarmupAnalytics: "read_warmup_analytics",
  simulateDomainOrder: "simulate_domain_order",
  suggestSimilarDomains: "suggest_similar_domains",
} as const satisfies Record<SendingInfrastructureMethod, string>);

export type SendingInfrastructureCallName =
  (typeof sendingInfrastructureCallNames)[SendingInfrastructureMethod];

type SendingInfrastructureCall = {
  [M in SendingInfrastructureMethod]: Readonly<{
    input: SendingInfrastructureCallInputs[M];
    method: M;
  }>;
}[SendingInfrastructureMethod];

/**
 * The loggable projection of a call. Contains no address, name, or domain
 * name: a domain name identifies the client it was bought for, so only its
 * length crosses, on the same terms as an outreach body.
 */
export type SendingInfrastructureCallDescription = Readonly<{
  call: SendingInfrastructureCallName;
  domainNameLength: number | null;
  mailboxCount: number | null;
}>;

function describeCall(
  call: SendingInfrastructureCall,
): SendingInfrastructureCallDescription {
  switch (call.method) {
    case "probe":
    case "listOrderedDomains":
    case "readBackgroundJob":
      return Object.freeze({
        call: sendingInfrastructureCallNames[call.method],
        domainNameLength: null,
        mailboxCount: null,
      });
    case "checkDomainAvailability":
    case "suggestSimilarDomains":
    case "listOrderedAccounts":
      return Object.freeze({
        call: sendingInfrastructureCallNames[call.method],
        domainNameLength: call.input.domainName.length,
        mailboxCount: null,
      });
    case "simulateDomainOrder":
    case "placeDomainOrder":
      return Object.freeze({
        call: sendingInfrastructureCallNames[call.method],
        domainNameLength: call.input.domainName.length,
        mailboxCount: call.input.mailboxes.length,
      });
    case "readMailboxes":
    case "readWarmupAnalytics":
    case "enableWarmup":
      return Object.freeze({
        call: sendingInfrastructureCallNames[call.method],
        domainNameLength: null,
        mailboxCount: call.input.emails.length,
      });
    case "configureMailbox":
      return Object.freeze({
        call: sendingInfrastructureCallNames[call.method],
        domainNameLength: null,
        mailboxCount: 1,
      });
  }
}

export function describeSendingInfrastructureCall<
  M extends SendingInfrastructureMethod,
>(
  method: M,
  input: SendingInfrastructureCallInputs[M],
): SendingInfrastructureCallDescription {
  // A generic method/input pair always satisfies the discriminated union but
  // TypeScript cannot distribute a type parameter to prove it; this is the one
  // place the two shapes meet.
  return describeCall({ input, method } as SendingInfrastructureCall);
}
