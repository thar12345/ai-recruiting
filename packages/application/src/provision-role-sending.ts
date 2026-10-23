import type {
  ProviderEffectFingerprint,
  ProviderEffectIdentity,
  ProviderReconciliationOutcome,
} from "@provena/domain";
import {
  normalizeSendingForwardingDomain,
  isSendingForwardingDomainSelfReference,
} from "@provena/domain";

import type { OperatorAlertPort } from "./operator-alerts.ts";
import type {
  ProviderCallContext,
  ProviderCallOutcome,
} from "./outreach-ports.ts";
import { maximumRoleInboxes } from "./outreach-sending.ts";
import {
  executeProviderEffect,
  raiseProviderEffectAlert,
  type ExecuteProviderEffectResult,
  type ProviderIdempotencyPort,
} from "./provider-effects.ts";
import {
  isSendingOrderFailureCode,
  type ProvisioningStore,
  type RoleSendingIntentMailbox,
  type SendingOrderFailureCode,
} from "./provisioning-store.ts";
import type {
  DomainOrderRequest,
  OrderRejection,
  SendingInfrastructureCallFailure,
  SendingInfrastructurePort,
} from "./sending-infrastructure-port.ts";
import type { SendingDomainStatus } from "./sending-sync-store.ts";
import { providerEffectTelemetry, type TelemetryRecord } from "./telemetry.ts";

/**
 * Ordering a Role's sending estate at the provider: the done-for-you domain
 * with its mailboxes when sending is set up, and one extra mailbox when one
 * is added later. Both are paid, irreversible provider effects, so both run
 * through the durable effect executor keyed on the outbox event that asked
 * for them: a retried dispatch replays the completed effect instead of
 * ordering twice, and a lost response is reconciled against the provider's
 * own order list rather than retried.
 *
 * The availability check and the simulation run inside the effect, after the
 * claim. They are side-effect-free, but they are not free of consequence: a
 * domain Provena has already bought reads as taken, so a preflight outside
 * the claim would fail a replay of an order that succeeded.
 */

export type RoleSendingProvisionTelemetryEventName =
  "role_sending_provision_completed" | "role_sending_provision_effect";

/**
 * Where the run's projections go. Every record is identifiers, control
 * tokens, and counts; the intent's addresses and names never reach this port
 * because nothing here builds a record from them, and the effect's external
 * id is withheld because for a domain order it is the domain name.
 */
export interface RoleSendingProvisionTelemetryPort {
  readonly record: (
    name: RoleSendingProvisionTelemetryEventName,
    fields: TelemetryRecord,
  ) => void;
}

export type ProvisionRoleSendingPorts = Readonly<{
  alerts: OperatorAlertPort;
  idempotency: ProviderIdempotencyPort;
  /** Null when no credential is configured; the order then fails closed. */
  provider: SendingInfrastructurePort | null;
  store: ProvisioningStore;
  telemetry: RoleSendingProvisionTelemetryPort;
}>;

export type ProvisionRoleSendingCommand = Readonly<{
  correlationId: string;
  now: () => Date;
  /** The setup event's id: the effect's subject and its idempotency. */
  outboxEventId: string;
  sendingDomainId: string;
}>;

export type ProvisionRoleSendingMailboxCommand = Readonly<{
  correlationId: string;
  now: () => Date;
  /** The add-mailbox event's id: the effect's subject and its idempotency. */
  outboxEventId: string;
  sendingInboxId: string;
}>;

export type ProvisionRoleSendingResult =
  | Readonly<{
      mailboxCount: number;
      outcome: "ordered";
      /** Null for a mailbox order, which records nothing until the sync observes it. */
      providerMappingId: string | null;
      /** True when the effect had already completed and no order was placed this run. */
      replayed: boolean;
    }>
  | Readonly<{
      domainStatus: SendingDomainStatus;
      mailboxCount: number;
      outcome: "already_handled";
    }>
  | Readonly<{
      failureCode: SendingOrderFailureCode;
      mailboxCount: number;
      outcome: "failed";
    }>
  | Readonly<{ mailboxCount: number; outcome: "retry"; reasonCode: string }>
  | Readonly<{
      /** The claim stays held and an operator task exists; nothing retries. */
      mailboxCount: number;
      outcome: "ambiguous";
      reasonCode: string;
    }>
  | Readonly<{
      /** Nothing was written or ordered; an operator task names why. */
      mailboxCount: number;
      outcome: "blocked";
      reasonCode: string;
    }>
  | Readonly<{ mailboxCount: 0; outcome: "not_found" }>;

export const domainOrderEffectName = "instantly_dfy_order";
export const mailboxOrderEffectName = "instantly_extra_accounts_order";
/** The reason a blocked result carries when the stored rows break the ceiling. */
export const mailboxCeilingReasonCode = "invariant_violation";
/**
 * The reason a blocked result carries when the Role was archived, or the
 * mailbox released, after the order was queued. Checked before any provider
 * call, so an archive stops a paid order the Role no longer wants.
 */
export const roleArchivedReasonCode = "role_archived";

const domainResourceType = "dfy_domain";
const mailboxResourceType = "email_account";
const providerConnectionId = "instantly-workspace";
const providerCallDeadlineMs = 30_000;
const effectLeaseSeconds = 300;
const labelPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const orderableDomainStatuses: ReadonlySet<SendingDomainStatus> = new Set([
  "provisioning",
  "warming",
  "ready",
]);

type OrderKind = "domain" | "mailbox";

type Run = Readonly<{
  correlationId: string;
  kind: OrderKind;
  now: () => Date;
  outboxEventId: string;
  ports: ProvisionRoleSendingPorts;
  sendingDomainId: string | null;
  sendingInboxId: string | null;
}>;

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

function isBlank(value: string): boolean {
  return value.trim() === "";
}

function callContext(
  run: Run,
  identity: ProviderEffectIdentity,
): ProviderCallContext {
  return Object.freeze({
    correlationId: run.correlationId,
    deadline: new Date(run.now().getTime() + providerCallDeadlineMs),
    idempotencyKey: identity.idempotencyKey,
    providerConnectionId,
    reconciliationTag: identity.reconciliationTag,
  });
}

/** A code fit for a row or a log: the adapter's labels pass, prose does not. */
function safeCode(code: string, fallback: string): string {
  return labelPattern.test(code) ? code : fallback;
}

function failureCode(failure: SendingInfrastructureCallFailure): string {
  return failure.outcome === "rejected"
    ? safeCode(failure.errorCode, failure.kind)
    : safeCode(failure.reasonCode, "provider_call_ambiguous");
}

/**
 * A definite order-level rejection, read from the provider's answer rather
 * than its transport. Only a temporarily unavailable provider is worth
 * another attempt; every other reason is final for this event.
 */
function orderRejection(reason: OrderRejection): ProviderCallOutcome {
  const retryable = reason === "provider_unavailable";
  return Object.freeze({
    errorCode: reason,
    kind: retryable ? "transient" : "permanent",
    outcome: "rejected",
    retryable,
  });
}

/**
 * A failed call that changed nothing at the provider. A rejection keeps its
 * own classification; an undecidable answer to a read or a simulation is
 * safe to ask again, so it becomes a retryable rejection rather than an
 * ambiguity the executor would have to reconcile.
 */
function sideEffectFreeFailure(
  failure: SendingInfrastructureCallFailure,
): ProviderCallOutcome {
  if (failure.outcome === "rejected") return failure;
  return Object.freeze({
    errorCode: failureCode(failure),
    kind: "transient",
    outcome: "rejected",
    retryable: true,
  });
}

function indeterminate(
  failure: SendingInfrastructureCallFailure,
): ProviderReconciliationOutcome {
  return Object.freeze({
    reasonCode: failureCode(failure),
    state: "indeterminate",
  });
}

function orderRequest(
  domainName: string,
  mailboxes: readonly RoleSendingIntentMailbox[],
): Pick<DomainOrderRequest, "domainName" | "mailboxes" | "product"> {
  return Object.freeze({
    domainName,
    mailboxes: Object.freeze(
      mailboxes.map(({ firstName, lastName, localPart }) =>
        Object.freeze({ firstName, lastName, localPart }),
      ),
    ),
    product: "google",
  });
}

/** Validate without charging, then charge. The simulation is the provider's own preflight. */
async function performOrder(
  run: Run,
  provider: SendingInfrastructurePort,
  request: DomainOrderRequest,
  identity: ProviderEffectIdentity,
  externalId: string,
): Promise<ProviderCallOutcome> {
  const simulated = await provider.simulateDomainOrder(
    request,
    callContext(run, identity),
  );
  if (simulated.outcome !== "accepted") return sideEffectFreeFailure(simulated);
  if (!simulated.value.valid) return orderRejection(simulated.value.reason);

  const placed = await provider.placeDomainOrder(
    request,
    callContext(run, identity),
  );
  if (placed.outcome !== "accepted") return placed;
  if (!placed.value.placed) return orderRejection(placed.value.reason);
  return Object.freeze({ externalId, outcome: "accepted" });
}

async function performDomainOrder(
  run: Run,
  provider: SendingInfrastructurePort,
  request: DomainOrderRequest,
  identity: ProviderEffectIdentity,
): Promise<ProviderCallOutcome> {
  const availability = await provider.checkDomainAvailability(
    { domainName: request.domainName },
    callContext(run, identity),
  );
  if (availability.outcome !== "accepted") {
    return sideEffectFreeFailure(availability);
  }
  if (!availability.value.available) {
    return orderRejection(
      availability.value.reason === "taken"
        ? "domain_unavailable"
        : "domain_restricted",
    );
  }
  return performOrder(run, provider, request, identity, request.domainName);
}

function forwardingDestinationIdentity(value: unknown): string | null {
  const destination = normalizeSendingForwardingDomain(value);
  if (destination === null) return null;
  // A bare hostname denotes the HTTPS root; explicit URL components stay exact.
  return destination.includes("://") ? destination : `https://${destination}/`;
}

/** The provider names no order; a placed domain order is the domain in its list. */
async function reconcileDomainOrder(
  run: Run,
  provider: SendingInfrastructurePort,
  domainName: string,
  forwardingDomain: string,
  identity: ProviderEffectIdentity,
): Promise<ProviderReconciliationOutcome> {
  const listed = await provider.listOrderedDomains(callContext(run, identity));
  if (listed.outcome !== "accepted") return indeterminate(listed);
  const wanted = normalize(domainName);
  const observedAt = run.now();
  const present = listed.value.find(
    (domain) =>
      normalize(domain.domainName) === wanted && domain.cancelledAt === null,
  );
  if (present === undefined)
    return Object.freeze({ observedAt, state: "absent" });
  const observedDestination = forwardingDestinationIdentity(
    present.forwardingDomain,
  );
  if (
    observedDestination === null ||
    observedDestination !== forwardingDestinationIdentity(forwardingDomain)
  ) {
    return Object.freeze({
      reasonCode: "forwarding_domain_mismatch",
      state: "indeterminate",
    });
  }
  return Object.freeze({
    externalId: domainName,
    observedAt,
    state: "confirmed",
  });
}

/** A placed extra-accounts order is the mailbox in the domain's account list. */
async function reconcileMailboxOrder(
  run: Run,
  provider: SendingInfrastructurePort,
  domainName: string,
  email: string,
  identity: ProviderEffectIdentity,
): Promise<ProviderReconciliationOutcome> {
  const listed = await provider.listOrderedAccounts(
    { domainName },
    callContext(run, identity),
  );
  if (listed.outcome !== "accepted") return indeterminate(listed);
  const wanted = normalize(email);
  const observedAt = run.now();
  const present = listed.value.some(
    (account) =>
      normalize(account.email) === wanted && account.cancelledAt === null,
  );
  return present
    ? Object.freeze({ externalId: email, observedAt, state: "confirmed" })
    : Object.freeze({ observedAt, state: "absent" });
}

function alertReason(result: ExecuteProviderEffectResult): string {
  switch (result.outcome) {
    case "ambiguous":
      return result.reasonCode;
    case "blocked":
      return result.reason;
    case "failed":
      return result.errorCode;
    case "accepted":
    case "confirmed":
    case "in_flight":
    case "reconciled_absent":
      return result.outcome;
  }
}

async function alert(
  run: Run,
  fingerprint: ProviderEffectFingerprint,
  reasonCode: string,
): Promise<void> {
  await raiseProviderEffectAlert(
    { alerts: run.ports.alerts },
    {
      effectName: fingerprint.effectName,
      reasonCode,
      subjectId: fingerprint.subjectId,
      subjectType: "outbox_event",
    },
  );
}

/**
 * The code stored for a terminal rejection. The provider's enumerated order
 * errors have names on the closed list; anything else — an unsupported
 * request, a refused credential, a malformed answer — is the provider being
 * unavailable to Provena, and an operator task carries the exact code.
 */
function storedFailureCode(errorCode: string): SendingOrderFailureCode {
  return isSendingOrderFailureCode(errorCode) &&
    errorCode !== "provider_not_configured"
    ? errorCode
    : "provider_unavailable";
}

function finish(
  run: Run,
  result: ProvisionRoleSendingResult,
): ProvisionRoleSendingResult {
  run.ports.telemetry.record(
    "role_sending_provision_completed",
    Object.freeze({
      correlation_id: run.correlationId,
      failure_code: result.outcome === "failed" ? result.failureCode : null,
      mailbox_count: result.mailboxCount,
      order_kind: run.kind,
      outbox_event_id: run.outboxEventId,
      outcome: result.outcome,
      reason_code:
        result.outcome === "retry" ||
        result.outcome === "ambiguous" ||
        result.outcome === "blocked"
          ? result.reasonCode
          : null,
      sending_domain_id: run.sendingDomainId,
      sending_inbox_id: run.sendingInboxId,
    }),
  );
  return result;
}

type OrderEffect = Readonly<{
  fingerprint: ProviderEffectFingerprint;
  mailboxCount: number;
  perform: (identity: ProviderEffectIdentity) => Promise<ProviderCallOutcome>;
  reconcile: (
    identity: ProviderEffectIdentity,
  ) => Promise<ProviderReconciliationOutcome>;
  recordFailed: (failureCode: SendingOrderFailureCode) => Promise<void>;
  recordOrdered: (replayed: boolean) => Promise<string | null>;
  resourceType: string;
}>;

/**
 * Run the order as one effect and settle its result: a completed effect is
 * recorded, a final rejection is recorded under its stored code, a retryable
 * one comes back as `retry` for the caller to schedule, and an outcome only a
 * person can settle raises a task and stops.
 */
async function runOrderEffect(
  run: Run,
  effect: OrderEffect,
): Promise<ProvisionRoleSendingResult> {
  const result = await executeProviderEffect(
    { idempotency: run.ports.idempotency },
    {
      fingerprint: effect.fingerprint,
      perform: effect.perform,
      reconcile: effect.reconcile,
      resourceType: effect.resourceType,
    },
    { leaseSeconds: effectLeaseSeconds, now: run.now() },
  );
  run.ports.telemetry.record(
    "role_sending_provision_effect",
    Object.freeze({
      ...providerEffectTelemetry(effect.fingerprint, result),
      external_resource_id: null,
      sending_domain_id: run.sendingDomainId,
      sending_inbox_id: run.sendingInboxId,
    }),
  );
  const mailboxCount = effect.mailboxCount;

  switch (result.outcome) {
    case "accepted":
    case "confirmed": {
      const providerMappingId = await effect.recordOrdered(result.replayed);
      return finish(run, {
        mailboxCount,
        outcome: "ordered",
        providerMappingId,
        replayed: result.replayed,
      });
    }
    case "failed": {
      if (result.retryable) {
        return finish(run, {
          mailboxCount,
          outcome: "retry",
          reasonCode: safeCode(result.errorCode, result.kind),
        });
      }
      const stored = storedFailureCode(result.errorCode);
      if (stored !== result.errorCode) {
        await alert(
          run,
          effect.fingerprint,
          safeCode(result.errorCode, result.kind),
        );
      }
      await effect.recordFailed(stored);
      return finish(run, {
        failureCode: stored,
        mailboxCount,
        outcome: "failed",
      });
    }
    case "in_flight":
    case "reconciled_absent":
      return finish(run, {
        mailboxCount,
        outcome: "retry",
        reasonCode: `effect_${result.outcome}`,
      });
    case "ambiguous":
    case "blocked":
      await alert(run, effect.fingerprint, alertReason(result));
      return finish(run, {
        mailboxCount,
        outcome: result.outcome,
        reasonCode: alertReason(result),
      });
  }
}

async function blocked(
  run: Run,
  fingerprint: ProviderEffectFingerprint,
  mailboxCount: number,
  reasonCode: string,
): Promise<ProvisionRoleSendingResult> {
  await alert(run, fingerprint, reasonCode);
  return finish(run, { mailboxCount, outcome: "blocked", reasonCode });
}

function hasBlankName(mailboxes: readonly RoleSendingIntentMailbox[]): boolean {
  return mailboxes.some(
    ({ firstName, lastName }) => isBlank(firstName) || isBlank(lastName),
  );
}

export async function provisionRoleSending(
  ports: ProvisionRoleSendingPorts,
  command: ProvisionRoleSendingCommand,
): Promise<ProvisionRoleSendingResult> {
  const run: Run = {
    correlationId: command.correlationId,
    kind: "domain",
    now: command.now,
    outboxEventId: command.outboxEventId,
    ports,
    sendingDomainId: command.sendingDomainId,
    sendingInboxId: null,
  };
  const intent = await ports.store.loadIntent({
    sendingDomainId: command.sendingDomainId,
  });
  if (intent === null) {
    return finish(run, { mailboxCount: 0, outcome: "not_found" });
  }
  const mailboxCount = intent.mailboxes.length;
  const alreadyHandled = (): ProvisionRoleSendingResult =>
    finish(run, {
      domainStatus: intent.domainStatus,
      mailboxCount,
      outcome: "already_handled",
    });

  if (
    intent.domainStatus === "provisioning" &&
    intent.forwardingDomain === null
  ) {
    // The sync lists requested domains and moves one to provisioning on the
    // first account it observes at the provider, which can land between the
    // provider accepting the order and the run recording it. A provisioning
    // domain therefore exists at the provider already; it is recorded under
    // its own name — a no-op when it already carries the mapping — and never
    // ordered again.
    await ports.store.recordDomainOrdered({
      externalId: intent.domainName,
      sendingDomainId: intent.sendingDomainId,
    });
    return alreadyHandled();
  }
  const observedBeforeSettlement = orderableDomainStatuses.has(
    intent.domainStatus,
  );
  if (
    intent.domainStatus !== "requested" &&
    !(observedBeforeSettlement && intent.forwardingDomain !== null)
  )
    return alreadyHandled();

  const fingerprint: ProviderEffectFingerprint = Object.freeze({
    effectName: domainOrderEffectName,
    provider: "instantly",
    subjectId: command.outboxEventId,
  });
  const recordFailed = (failureCode: SendingOrderFailureCode) =>
    ports.store.recordDomainFailed({
      failureCode,
      sendingDomainId: intent.sendingDomainId,
    });
  const failed = async (
    failureCode: SendingOrderFailureCode,
  ): Promise<ProvisionRoleSendingResult> => {
    if (observedBeforeSettlement)
      return blocked(run, fingerprint, mailboxCount, failureCode);
    await recordFailed(failureCode);
    return finish(run, { failureCode, mailboxCount, outcome: "failed" });
  };

  if (
    intent.roleArchived ||
    intent.mailboxes.some(({ released }) => released)
  ) {
    return blocked(run, fingerprint, mailboxCount, roleArchivedReasonCode);
  }
  // The rows have passed the table's ceiling trigger; a count outside it is
  // a broken invariant, not an order to place.
  if (mailboxCount < 1 || mailboxCount > maximumRoleInboxes) {
    return blocked(run, fingerprint, mailboxCount, mailboxCeilingReasonCode);
  }
  // A blank name invalidates the whole order at the provider.
  if (hasBlankName(intent.mailboxes)) return failed("mailbox_invalid");

  const forwardingDomain = normalizeSendingForwardingDomain(
    intent.forwardingDomain,
  );
  if (
    forwardingDomain === null ||
    forwardingDomain !== intent.forwardingDomain ||
    isSendingForwardingDomainSelfReference(forwardingDomain, intent.domainName)
  ) {
    return blocked(run, fingerprint, mailboxCount, "forwarding_domain_invalid");
  }

  const provider = ports.provider;
  if (provider === null) return failed("provider_not_configured");

  const request: DomainOrderRequest = Object.freeze({
    ...orderRequest(intent.domainName, intent.mailboxes),
    forwardingDomain,
    orderType: "dfy",
  });
  const reconcile = async (
    identity: ProviderEffectIdentity,
  ): Promise<ProviderReconciliationOutcome> => {
    const result = await reconcileDomainOrder(
      run,
      provider,
      intent.domainName,
      forwardingDomain,
      identity,
    );
    return observedBeforeSettlement && result.state === "absent"
      ? Object.freeze({
          reasonCode: "ordered_domain_unobserved",
          state: "indeterminate",
        })
      : result;
  };
  return runOrderEffect(run, {
    fingerprint,
    mailboxCount,
    perform: async (identity) => {
      if (!observedBeforeSettlement)
        return performDomainOrder(run, provider, request, identity);
      const observed = await reconcile(identity);
      return observed.state === "confirmed"
        ? Object.freeze({ outcome: "accepted", externalId: intent.domainName })
        : Object.freeze({
            outcome: "ambiguous",
            reasonCode:
              observed.state === "indeterminate"
                ? observed.reasonCode
                : "ordered_domain_unobserved",
          });
    },
    reconcile,
    recordFailed,
    recordOrdered: async () => {
      const recorded = await ports.store.recordDomainOrdered({
        externalId: intent.domainName,
        sendingDomainId: intent.sendingDomainId,
      });
      return recorded.providerMappingId;
    },
    resourceType: domainResourceType,
  });
}

export async function provisionRoleSendingMailbox(
  ports: ProvisionRoleSendingPorts,
  command: ProvisionRoleSendingMailboxCommand,
): Promise<ProvisionRoleSendingResult> {
  const intent = await ports.store.loadMailboxIntent({
    sendingInboxId: command.sendingInboxId,
  });
  const run: Run = {
    correlationId: command.correlationId,
    kind: "mailbox",
    now: command.now,
    outboxEventId: command.outboxEventId,
    ports,
    sendingDomainId: intent?.sendingDomainId ?? null,
    sendingInboxId: command.sendingInboxId,
  };
  if (intent === null) {
    return finish(run, { mailboxCount: 0, outcome: "not_found" });
  }
  const mailboxCount = 1;
  if (intent.mailbox.warmupStatus !== "not_started") {
    return finish(run, {
      domainStatus: intent.domainStatus,
      mailboxCount,
      outcome: "already_handled",
    });
  }

  const fingerprint: ProviderEffectFingerprint = Object.freeze({
    effectName: mailboxOrderEffectName,
    provider: "instantly",
    subjectId: command.outboxEventId,
  });
  if (intent.roleArchived || intent.mailbox.released) {
    return blocked(run, fingerprint, mailboxCount, roleArchivedReasonCode);
  }
  // An extra account joins a domain the provider already holds; a domain
  // still waiting for its order, or one that failed or retired, has no
  // account list for the mailbox to join.
  if (!orderableDomainStatuses.has(intent.domainStatus)) {
    return blocked(run, fingerprint, mailboxCount, "domain_not_orderable");
  }

  const recordFailed = (failureCode: SendingOrderFailureCode) =>
    ports.store.recordInboxOrderFailed({
      failureCode,
      sendingInboxId: intent.mailbox.sendingInboxId,
    });
  const failed = async (
    failureCode: SendingOrderFailureCode,
  ): Promise<ProvisionRoleSendingResult> => {
    await recordFailed(failureCode);
    return finish(run, { failureCode, mailboxCount, outcome: "failed" });
  };
  if (hasBlankName([intent.mailbox])) return failed("mailbox_invalid");

  const provider = ports.provider;
  if (provider === null) return failed("provider_not_configured");

  const request: DomainOrderRequest = Object.freeze({
    ...orderRequest(intent.domainName, [intent.mailbox]),
    orderType: "extra_accounts",
  });
  return runOrderEffect(run, {
    fingerprint,
    mailboxCount,
    perform: (identity) =>
      performOrder(run, provider, request, identity, intent.mailbox.email),
    reconcile: (identity) =>
      reconcileMailboxOrder(
        run,
        provider,
        intent.domainName,
        intent.mailbox.email,
        identity,
      ),
    recordFailed,
    // The sync observes the account when the provider creates it and
    // configures it then; nothing is recorded until it exists.
    recordOrdered: async () => null,
    resourceType: mailboxResourceType,
  });
}
