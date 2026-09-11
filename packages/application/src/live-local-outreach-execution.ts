import {
  parseLiveLocalOutreachPermitClaimsV1,
  type LiveLocalOutreachCapability,
  type LiveLocalOutreachPermitClaimsV1,
  type LiveLocalOutreachPermitSubject,
} from "@provena/domain";

/**
 * Framework-free execution boundary for the deliberately bounded live-local
 * acceptance run. This module owns no database handle, provider adapter,
 * credential, environment gate, or runtime registration. A local-only
 * composition must verify the signed envelope before passing its closed claims
 * here and must implement every ledger transition with committed PostgreSQL
 * calls.
 */

export type LiveLocalOutreachEffectState =
  "ambiguous" | "calling" | "failed" | "reserved" | "succeeded";

export type LiveLocalOutreachEffectSubject = Readonly<{
  candidacyId: string;
  personId: string;
  testRecipientHash: string;
}>;

/** Closed v1 operation vocabulary; callers cannot mint an effect prefix. */
export const liveLocalOutreachOperationCapabilities = Object.freeze({
  email_send_liability: "email_send",
  enrich_personal_email: "contact_enrichment",
  instantly_campaign_activate: "campaign_mutation",
  instantly_campaign_configure_day: "campaign_mutation",
  instantly_campaign_create: "campaign_mutation",
  instantly_campaign_pause: "campaign_mutation",
  instantly_campaign_update: "campaign_mutation",
  instantly_domain_order: "instantly_order",
  instantly_leads_add: "recipient_release",
} satisfies Readonly<Record<string, LiveLocalOutreachCapability>>);

export type LiveLocalOutreachOperation =
  keyof typeof liveLocalOutreachOperationCapabilities;

export type LiveLocalOutreachProviderOperation = Exclude<
  LiveLocalOutreachOperation,
  "email_send_liability"
>;

/** Canonical provider credit evidence; never a JavaScript floating point value. */
export type LiveLocalOutreachCreditDecimal = string;

/** Exact signed campaign-mutation vocabulary carried by permit v1 claims. */
export const liveLocalOutreachCampaignMutationForOperation = Object.freeze({
  instantly_campaign_activate: "activate",
  instantly_campaign_configure_day: "configureDay",
  instantly_campaign_create: "create",
  instantly_campaign_pause: "pause",
  instantly_campaign_update: "update",
} as const);

type LiveLocalOutreachCampaignProviderOperation =
  keyof typeof liveLocalOutreachCampaignMutationForOperation;
type LiveLocalOutreachCampaignMutation =
  (typeof liveLocalOutreachCampaignMutationForOperation)[LiveLocalOutreachCampaignProviderOperation];

export type LiveLocalOutreachEffectRequest = Readonly<{
  claimToken: string;
  operation: LiveLocalOutreachOperation;
  operationId: string;
  requestHash: string;
  reservedCreditedLiability: bigint;
  reservedSendLiability: number;
  subject: LiveLocalOutreachEffectSubject | null;
}>;

export type LiveLocalOutreachReservationResult =
  | Readonly<{ effectId: string; outcome: "reserved" }>
  | Readonly<{
      effectId: string;
      outcome: "replayed";
      state: LiveLocalOutreachEffectState;
    }>
  | Readonly<{ outcome: "refused"; reason: string }>;

export type LiveLocalOutreachEffectOutcome<T> =
  | Readonly<{
      actualCreditedLiability: LiveLocalOutreachCreditDecimal;
      resolutionCode: string;
      state: "succeeded";
      value: T;
    }>
  | Readonly<{
      actualCreditedLiability: LiveLocalOutreachCreditDecimal | null;
      resolutionCode: string;
      state: "ambiguous" | "failed";
    }>;

export type LiveLocalOutreachSettlementResult =
  | Readonly<{ outcome: "refused" }>
  | Readonly<{
      creditOverage: "none";
      actualCreditedLiability: LiveLocalOutreachCreditDecimal;
      outcome: "replayed" | "settled";
      runState: "active";
    }>
  | Readonly<{
      creditOverage: "cumulative" | "none" | "per_effect" | "unknown";
      actualCreditedLiability: LiveLocalOutreachCreditDecimal | null;
      haltCode: string;
      outcome: "replayed" | "settled";
      runState: "halted";
    }>;

export interface LiveLocalOutreachEffectLedgerPort {
  /**
   * Atomically lock the run, reject halted/expired scope and prior disputed or
   * in-flight effects, enforce both run-wide counters, every signed
   * campaign-mutation operation ceiling, and the one-enrichment / one-release
   * per-subject ceilings, then persist one exact fence. The application
   * preflight is defense in depth, not durable enforcement.
   *
   * The ledger shared with the future asynchronous send-admission boundary
   * must additionally reject every send liability unless the exact subject has
   * a durably authorized recipient release under this run. That transaction
   * must enforce at most three sends per subject and count the distinct union
   * of release and send-liable subjects against `bounds.recipients`.
   * This immediate-provider port must reject `email_send`: asynchronous send
   * liability needs a separate atomic admission tied to an already-authorized
   * recipient release, which this provider-inert slice does not yet expose.
   */
  readonly reserve: (
    request: LiveLocalOutreachEffectRequest &
      Readonly<{
        capability: LiveLocalOutreachCapability;
        databaseIdentity: string;
        idempotencyKey: string;
        runId: string;
      }>,
  ) => Promise<LiveLocalOutreachReservationResult>;
  /**
   * Atomically reload all database-owned resource/provider safety operands and
   * recheck the database clock against the signed issuance/expiry window, then
   * move this exact reserved fence to `calling`. Implementations must perform
   * all of that in one transaction; a prior application read is not sufficient.
   */
  readonly markCallingAfterSafetyRecheck: (
    request: Readonly<{
      claimToken: string;
      databaseIdentity: string;
      effectId: string;
      runId: string;
    }>,
  ) => Promise<
    | Readonly<{ outcome: "calling" }>
    | Readonly<{ outcome: "refused"; reason: string }>
  >;
  /**
   * Settle the exact effect and return its explicit credit-overage class and
   * resulting durable run state. In the same transaction, retain the
   * provider's actual-credit evidence and monotonically halt for `failed`,
   * `ambiguous`, actual credits above this effect's stored reservation, or
   * cumulative actual credits above the signed run ceiling. Non-enrichment
   * effects must reject non-zero actual credits.
   * `replayed` is authoritative only when every terminal parameter exactly
   * matches the already-stored settlement; any mismatch must be `refused`.
   * A separate `haltRun` remains the recovery door when this call's commit
   * result is unknown or violates this contract.
   */
  readonly settleEffectAndHaltOnDispute: (
    request: Readonly<{
      actualCreditedLiability: LiveLocalOutreachCreditDecimal | null;
      claimToken: string;
      databaseIdentity: string;
      effectId: string;
      resolutionCode: string;
      runId: string;
      state: "ambiguous" | "failed" | "succeeded";
    }>,
  ) => Promise<LiveLocalOutreachSettlementResult>;
  readonly haltRun: (
    request: Readonly<{
      databaseIdentity: string;
      haltCode: string;
      runId: string;
    }>,
  ) => Promise<"halted" | "refused" | "replayed">;
}

export type RunLiveLocalOutreachEffectResult<T> =
  | Readonly<{ outcome: "invalid_scope" }>
  | Readonly<{ outcome: "refused"; reason: string }>
  | Readonly<{
      effectId: string;
      outcome: "reconciliation_required";
      state: LiveLocalOutreachEffectState;
    }>
  | Readonly<{
      effectId: string;
      outcome: "refused_before_call";
      reason: string;
    }>
  | Readonly<{
      effectId: string;
      outcome: "settlement_required";
      state: "ambiguous" | "failed" | "succeeded";
    }>
  | Readonly<{
      effectId: string;
      outcome: "halt_required";
      state: "ambiguous" | "failed" | "succeeded";
    }>
  | Readonly<{
      creditOverage: "cumulative" | "none" | "per_effect" | "unknown";
      effectId: string;
      outcome: "settled_and_halted";
      reason: string;
      state: "ambiguous" | "failed" | "succeeded";
    }>
  | Readonly<{
      effectId: string;
      outcome: "settled";
      state: "ambiguous" | "failed";
    }>
  | Readonly<{
      effectId: string;
      outcome: "settled";
      state: "succeeded";
      value: T;
    }>;

export type LiveLocalOutreachPrivateRecheckResult<T> =
  | Readonly<{ outcome: "clear"; value: T }>
  | Readonly<{ outcome: "refused"; reason: string }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const hashPattern = /^[0-9a-f]{64}$/u;
const recipientDigestPattern = /^hmac-sha256:[0-9a-f]{64}$/u;
const codePattern = /^[a-z][a-z0-9_]{2,63}$/u;
const creditDecimalPattern = /^(0|[1-9][0-9]{0,9})(?:\.([0-9]{0,8}[1-9]))?$/u;
const zeroBigInt = BigInt(0);
const twoBigInt = BigInt(2);
const maximumCreditBigInt = BigInt(1_000_000_000);

function isCreditDecimal(
  value: unknown,
): value is LiveLocalOutreachCreditDecimal {
  if (typeof value !== "string") return false;
  const match = creditDecimalPattern.exec(value);
  if (match === null || match[1] === undefined) return false;
  const whole = BigInt(match[1]);
  return (
    whole < maximumCreditBigInt ||
    (whole === maximumCreditBigInt && match[2] === undefined)
  );
}

function exceedsReservedCredits(
  actual: LiveLocalOutreachCreditDecimal | null,
  reserved: bigint,
): boolean {
  if (actual === null) return true;
  const [whole = "0", fraction] = actual.split(".");
  const wholeCredits = BigInt(whole);
  return (
    wholeCredits > reserved ||
    (wholeCredits === reserved && fraction !== undefined)
  );
}

function capabilityForOperation(
  operation: unknown,
): LiveLocalOutreachCapability | null {
  return typeof operation === "string" &&
    Object.hasOwn(liveLocalOutreachOperationCapabilities, operation)
    ? liveLocalOutreachOperationCapabilities[
        operation as LiveLocalOutreachOperation
      ]
    : null;
}

function campaignMutationForOperation(
  operation: unknown,
): LiveLocalOutreachCampaignMutation | null {
  return typeof operation === "string" &&
    Object.hasOwn(liveLocalOutreachCampaignMutationForOperation, operation)
    ? liveLocalOutreachCampaignMutationForOperation[
        operation as LiveLocalOutreachCampaignProviderOperation
      ]
    : null;
}

function campaignMutationMatchesClaims(
  claims: LiveLocalOutreachPermitClaimsV1,
  operation: unknown,
): boolean {
  if (capabilityForOperation(operation) !== "campaign_mutation") return true;
  const mutation = campaignMutationForOperation(operation);
  return (
    claims.phase === "outreach_execution" &&
    mutation !== null &&
    uuidPattern.test(claims.campaignVersionId) &&
    claims.campaignMutationBounds?.[mutation] === 1
  );
}

function effectIdentity(request: LiveLocalOutreachEffectRequest): Readonly<{
  capability: LiveLocalOutreachCapability;
  idempotencyKey: string;
}> | null {
  const capability = capabilityForOperation(request.operation);
  return capability === null || !uuidPattern.test(request.operationId)
    ? null
    : {
        capability,
        idempotencyKey: `v1|${request.operation}|${request.operationId}`,
      };
}

function subjectMatches(
  expected: LiveLocalOutreachPermitSubject,
  actual: LiveLocalOutreachEffectSubject,
): boolean {
  return (
    expected.candidacyId === actual.candidacyId &&
    expected.personId === actual.personId &&
    expected.testRecipient.digest === actual.testRecipientHash
  );
}

function requestMatchesClaims(
  claims: LiveLocalOutreachPermitClaimsV1,
  request: LiveLocalOutreachEffectRequest,
): boolean {
  const identity = effectIdentity(request);
  if (identity === null) return false;
  const recipientBound =
    identity.capability === "contact_enrichment" ||
    identity.capability === "email_send" ||
    identity.capability === "recipient_release";
  if (
    !claims.capabilities.includes(identity.capability) ||
    !campaignMutationMatchesClaims(claims, request.operation) ||
    !uuidPattern.test(request.claimToken) ||
    !hashPattern.test(request.requestHash) ||
    request.reservedCreditedLiability < zeroBigInt ||
    request.reservedCreditedLiability >
      BigInt(claims.bounds.contactEnrichmentCredits) ||
    (identity.capability === "contact_enrichment" &&
      request.reservedCreditedLiability > twoBigInt) ||
    !Number.isSafeInteger(request.reservedSendLiability) ||
    request.reservedSendLiability < 0 ||
    request.reservedSendLiability > 3 ||
    (identity.capability === "contact_enrichment") !==
      request.reservedCreditedLiability > zeroBigInt ||
    (identity.capability === "email_send") !==
      request.reservedSendLiability > 0 ||
    recipientBound !== (request.subject !== null)
  )
    return false;
  if (request.subject === null) return true;
  if (
    !uuidPattern.test(request.subject.candidacyId) ||
    !uuidPattern.test(request.subject.personId) ||
    !recipientDigestPattern.test(request.subject.testRecipientHash)
  )
    return false;
  return claims.subjects.some((subject) =>
    subjectMatches(subject, request.subject as LiveLocalOutreachEffectSubject),
  );
}

function validOutcome<T>(
  value: unknown,
  capability: LiveLocalOutreachCapability,
): value is LiveLocalOutreachEffectOutcome<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    "state" in value &&
    (value.state === "ambiguous" ||
      value.state === "failed" ||
      value.state === "succeeded") &&
    "resolutionCode" in value &&
    typeof value.resolutionCode === "string" &&
    codePattern.test(value.resolutionCode) &&
    "actualCreditedLiability" in value &&
    (value.actualCreditedLiability === null ||
      isCreditDecimal(value.actualCreditedLiability)) &&
    (capability === "contact_enrichment"
      ? value.state !== "succeeded" || value.actualCreditedLiability !== null
      : value.actualCreditedLiability === "0") &&
    (value.state !== "succeeded" || "value" in value)
  );
}

function validSettlement(
  value: unknown,
): value is LiveLocalOutreachSettlementResult {
  if (
    typeof value !== "object" ||
    value === null ||
    !("outcome" in value) ||
    (value.outcome !== "refused" &&
      value.outcome !== "replayed" &&
      value.outcome !== "settled")
  )
    return false;
  if (value.outcome === "refused") return Object.keys(value).length === 1;
  if (
    !("runState" in value) ||
    !("creditOverage" in value) ||
    (value.creditOverage !== "none" &&
      value.creditOverage !== "per_effect" &&
      value.creditOverage !== "cumulative" &&
      value.creditOverage !== "unknown") ||
    !("actualCreditedLiability" in value) ||
    (value.actualCreditedLiability !== null &&
      !isCreditDecimal(value.actualCreditedLiability))
  )
    return false;
  const keys = Object.keys(value);
  if (value.runState === "active")
    return (
      value.creditOverage === "none" &&
      value.actualCreditedLiability !== null &&
      keys.length === 4 &&
      keys.every((key) =>
        [
          "actualCreditedLiability",
          "creditOverage",
          "outcome",
          "runState",
        ].includes(key),
      )
    );
  return (
    value.runState === "halted" &&
    (value.creditOverage === "unknown") ===
      (value.actualCreditedLiability === null) &&
    keys.length === 5 &&
    keys.every((key) =>
      [
        "actualCreditedLiability",
        "creditOverage",
        "haltCode",
        "outcome",
        "runState",
      ].includes(key),
    ) &&
    "haltCode" in value &&
    typeof value.haltCode === "string" &&
    codePattern.test(value.haltCode)
  );
}

async function settleRefusalBeforeCall<T>(
  ledger: LiveLocalOutreachEffectLedgerPort,
  fence: Readonly<{
    claimToken: string;
    databaseIdentity: string;
    effectId: string;
    runId: string;
  }>,
  reason: string,
): Promise<RunLiveLocalOutreachEffectResult<T>> {
  const resolutionCode = codePattern.test(reason)
    ? reason
    : "boundary_recheck_refused";
  let settlement: LiveLocalOutreachSettlementResult = { outcome: "refused" };
  try {
    const raw: unknown = await ledger.settleEffectAndHaltOnDispute({
      ...fence,
      actualCreditedLiability: "0",
      resolutionCode,
      state: "failed",
    });
    if (validSettlement(raw)) settlement = raw;
  } catch {
    // The terminal write may have committed before the connection failed.
    // Continue to the independent monotonic halt instead of retrying it.
  }
  const halt = await haltAfterDispute(ledger, fence, resolutionCode);
  return settlement.outcome !== "refused" && halt !== "refused"
    ? {
        effectId: fence.effectId,
        outcome: "refused_before_call",
        reason: resolutionCode,
      }
    : settlement.outcome === "refused"
      ? {
          effectId: fence.effectId,
          outcome: "settlement_required",
          state: "failed",
        }
      : {
          effectId: fence.effectId,
          outcome: "halt_required",
          state: "failed",
        };
}

async function haltAfterDispute(
  ledger: LiveLocalOutreachEffectLedgerPort,
  fence: Readonly<{
    databaseIdentity: string;
    effectId: string;
    runId: string;
  }>,
  haltCode: string,
): Promise<"halted" | "refused" | "replayed"> {
  try {
    return await ledger.haltRun({
      databaseIdentity: fence.databaseIdentity,
      haltCode: codePattern.test(haltCode) ? haltCode : "effect_disputed",
      runId: fence.runId,
    });
  } catch {
    return "refused";
  }
}

/**
 * Run one explicitly named effect once. Reservation and the `calling` marker
 * must each commit before `call` starts. Anything already at `calling` or a
 * terminal state is reconciliation work and can never dispatch here.
 */
export async function runLiveLocalOutreachEffect<T, TChecked>(
  ports: Readonly<{ ledger: LiveLocalOutreachEffectLedgerPort }>,
  input: Readonly<{
    claims: LiveLocalOutreachPermitClaimsV1;
    request: LiveLocalOutreachEffectRequest &
      Readonly<{ operation: LiveLocalOutreachProviderOperation }>;
    /**
     * Reload and compare private inputs that cannot enter the durable ledger,
     * such as the actual recipient address or setup plan behind their digest.
     * Database-owned resource/provider truth is separately rechecked atomically
     * by `markCallingAfterSafetyRecheck` below. No raw input is returned.
     */
    recheckPrivateRequest: () => Promise<
      LiveLocalOutreachPrivateRecheckResult<TChecked>
    >;
    call: (checked: TChecked) => Promise<LiveLocalOutreachEffectOutcome<T>>;
  }>,
  clock: Readonly<{ now: () => Date }>,
): Promise<RunLiveLocalOutreachEffectResult<T>> {
  const claims = parseLiveLocalOutreachPermitClaimsV1(input.claims);
  const nowBeforeReserve = clock.now().valueOf();
  if (
    claims === null ||
    capabilityForOperation(input.request.operation) === "email_send" ||
    !Number.isFinite(nowBeforeReserve) ||
    nowBeforeReserve < Date.parse(claims.issuedAt) ||
    nowBeforeReserve >= Date.parse(claims.expiresAt) ||
    !requestMatchesClaims(claims, input.request)
  )
    return { outcome: "invalid_scope" };

  const identity = effectIdentity(input.request);
  if (identity === null) return { outcome: "invalid_scope" };
  const reservation = await ports.ledger.reserve({
    ...input.request,
    ...identity,
    databaseIdentity: claims.databaseIdentity,
    runId: claims.runId,
  });
  if (reservation.outcome === "refused") return reservation;
  if (!uuidPattern.test(reservation.effectId))
    return { outcome: "refused", reason: "ledger_result_invalid" };
  const fence = {
    claimToken: input.request.claimToken,
    databaseIdentity: claims.databaseIdentity,
    effectId: reservation.effectId,
    runId: claims.runId,
  };
  if (reservation.outcome === "replayed" && reservation.state !== "reserved") {
    if (reservation.state !== "succeeded")
      await haltAfterDispute(ports.ledger, fence, "replayed_effect_disputed");
    return {
      effectId: reservation.effectId,
      outcome: "reconciliation_required",
      state: reservation.state,
    };
  }
  const nowBeforeCalling = clock.now().valueOf();
  if (
    !Number.isFinite(nowBeforeCalling) ||
    nowBeforeCalling < Date.parse(claims.issuedAt) ||
    nowBeforeCalling >= Date.parse(claims.expiresAt)
  )
    return settleRefusalBeforeCall(
      ports.ledger,
      fence,
      "permit_expired_before_call",
    );
  let recheck: LiveLocalOutreachPrivateRecheckResult<TChecked>;
  try {
    const raw: unknown = await input.recheckPrivateRequest();
    if (
      typeof raw !== "object" ||
      raw === null ||
      !("outcome" in raw) ||
      (raw.outcome === "clear" && !Object.hasOwn(raw, "value")) ||
      (raw.outcome === "refused" &&
        (!("reason" in raw) || typeof raw.reason !== "string")) ||
      (raw.outcome !== "clear" && raw.outcome !== "refused")
    )
      recheck = { outcome: "refused", reason: "boundary_recheck_invalid" };
    else recheck = raw as LiveLocalOutreachPrivateRecheckResult<TChecked>;
  } catch {
    recheck = { outcome: "refused", reason: "boundary_recheck_failed" };
  }
  if (recheck.outcome === "refused")
    return settleRefusalBeforeCall(ports.ledger, fence, recheck.reason);
  const nowAfterRecheck = clock.now().valueOf();
  if (
    !Number.isFinite(nowAfterRecheck) ||
    nowAfterRecheck < Date.parse(claims.issuedAt) ||
    nowAfterRecheck >= Date.parse(claims.expiresAt)
  )
    return settleRefusalBeforeCall(
      ports.ledger,
      fence,
      "permit_expired_during_recheck",
    );
  let calling:
    | Readonly<{ outcome: "calling" }>
    | Readonly<{ outcome: "refused"; reason: string }>;
  try {
    calling = await ports.ledger.markCallingAfterSafetyRecheck(fence);
  } catch {
    await haltAfterDispute(ports.ledger, fence, "calling_transition_unknown");
    return {
      effectId: reservation.effectId,
      outcome: "reconciliation_required",
      state: "calling",
    };
  }
  if (calling.outcome !== "calling")
    return settleRefusalBeforeCall(ports.ledger, fence, calling.reason);

  let effectOutcome: LiveLocalOutreachEffectOutcome<T>;
  try {
    const raw: unknown = await input.call(recheck.value);
    effectOutcome = validOutcome<T>(raw, identity.capability)
      ? raw
      : {
          actualCreditedLiability:
            identity.capability === "contact_enrichment" ? null : "0",
          resolutionCode: "provider_result_invalid",
          state: "ambiguous",
        };
  } catch {
    effectOutcome = {
      actualCreditedLiability:
        identity.capability === "contact_enrichment" ? null : "0",
      resolutionCode: "provider_call_threw",
      state: "ambiguous",
    };
  }

  let settlement: LiveLocalOutreachSettlementResult = { outcome: "refused" };
  try {
    const raw: unknown = await ports.ledger.settleEffectAndHaltOnDispute({
      ...fence,
      actualCreditedLiability: effectOutcome.actualCreditedLiability,
      resolutionCode: effectOutcome.resolutionCode,
      state: effectOutcome.state,
    });
    if (validSettlement(raw)) settlement = raw;
  } catch {
    // Settlement is uncertain and must not be issued twice. The independent
    // run halt below prevents any fresh reservations under these claims.
  }
  if (
    settlement.outcome === "refused" ||
    settlement.actualCreditedLiability !== effectOutcome.actualCreditedLiability
  ) {
    await haltAfterDispute(ports.ledger, fence, "effect_settlement_required");
    return {
      effectId: reservation.effectId,
      outcome: "settlement_required",
      state: effectOutcome.state,
    };
  }
  const perEffectCreditOverage = exceedsReservedCredits(
    effectOutcome.actualCreditedLiability,
    input.request.reservedCreditedLiability,
  );
  if (perEffectCreditOverage && settlement.runState !== "halted") {
    await haltAfterDispute(ports.ledger, fence, "credited_liability_overage");
    return {
      effectId: reservation.effectId,
      outcome: "settlement_required",
      state: effectOutcome.state,
    };
  }
  if (settlement.runState === "halted")
    return {
      effectId: reservation.effectId,
      creditOverage: settlement.creditOverage,
      outcome: "settled_and_halted",
      reason: settlement.haltCode,
      state: effectOutcome.state,
    };
  if (effectOutcome.state !== "succeeded") {
    const halt = await haltAfterDispute(
      ports.ledger,
      fence,
      effectOutcome.resolutionCode,
    );
    if (halt === "refused")
      return {
        effectId: reservation.effectId,
        outcome: "halt_required",
        state: effectOutcome.state,
      };
  }
  if (effectOutcome.state === "succeeded")
    return {
      effectId: reservation.effectId,
      outcome: "settled",
      state: "succeeded",
      value: effectOutcome.value,
    };
  return {
    effectId: reservation.effectId,
    outcome: "settled",
    state: effectOutcome.state,
  };
}

export type LiveLocalOutreachOneShotWork<T, TChecked> = Readonly<{
  call: (checked: TChecked) => Promise<LiveLocalOutreachEffectOutcome<T>>;
  recheckPrivateRequest: () => Promise<
    LiveLocalOutreachPrivateRecheckResult<TChecked>
  >;
  request: LiveLocalOutreachEffectRequest &
    Readonly<{ operation: LiveLocalOutreachProviderOperation }>;
}>;

function oneShotFitsClaims<T, TChecked>(
  claims: LiveLocalOutreachPermitClaimsV1,
  work: readonly LiveLocalOutreachOneShotWork<T, TChecked>[],
): boolean {
  const count = (capability: LiveLocalOutreachCapability) =>
    work.filter(
      (item) => capabilityForOperation(item.request.operation) === capability,
    ).length;
  const creditedLiability = work.reduce(
    (sum, item) => sum + item.request.reservedCreditedLiability,
    zeroBigInt,
  );
  const sendLiability = work.reduce(
    (sum, item) => sum + item.request.reservedSendLiability,
    0,
  );
  const subjectKey = (item: LiveLocalOutreachOneShotWork<T, TChecked>) => {
    const subject = item.request.subject;
    return subject === null
      ? null
      : `${subject.candidacyId}|${subject.personId}|${subject.testRecipientHash}`;
  };
  const subjectKeysFor = (capability: LiveLocalOutreachCapability) =>
    work
      .filter(
        (item) => capabilityForOperation(item.request.operation) === capability,
      )
      .map(subjectKey);
  const enrichmentSubjects = subjectKeysFor("contact_enrichment");
  const releaseSubjects = subjectKeysFor("recipient_release");
  const campaignOperations = work
    .filter(
      (item) =>
        capabilityForOperation(item.request.operation) === "campaign_mutation",
    )
    .map((item) => item.request.operation);
  const sendLiabilityBySubject = new Map<string, number>();
  for (const item of work) {
    if (capabilityForOperation(item.request.operation) !== "email_send")
      continue;
    const key = subjectKey(item);
    if (key === null) return false;
    sendLiabilityBySubject.set(
      key,
      (sendLiabilityBySubject.get(key) ?? 0) +
        item.request.reservedSendLiability,
    );
  }
  return (
    work.every((item) => requestMatchesClaims(claims, item.request)) &&
    work.every(
      (item) => capabilityForOperation(item.request.operation) !== "email_send",
    ) &&
    count("instantly_order") <= claims.bounds.orders &&
    count("contact_enrichment") <= claims.bounds.contactEnrichmentCalls &&
    creditedLiability <= BigInt(claims.bounds.contactEnrichmentCredits) &&
    new Set(enrichmentSubjects).size === enrichmentSubjects.length &&
    count("campaign_mutation") <= claims.bounds.campaignMutations &&
    new Set(campaignOperations).size === campaignOperations.length &&
    count("recipient_release") <= claims.bounds.recipients &&
    new Set(releaseSubjects).size === releaseSubjects.length &&
    sendLiability <= claims.bounds.sends &&
    [...sendLiabilityBySubject.values()].every(
      (subjectLiability) => subjectLiability <= 3,
    ) &&
    new Set([...releaseSubjects, ...sendLiabilityBySubject.keys()]).size <=
      claims.bounds.recipients
  );
}

/**
 * Advance one operator-selected list sequentially. The first non-success stops
 * the run, so a disputed effect never cascades into more provider liability.
 */
export async function runLiveLocalOutreachOneShot<T, TChecked>(
  ports: Readonly<{ ledger: LiveLocalOutreachEffectLedgerPort }>,
  input: Readonly<{
    claims: LiveLocalOutreachPermitClaimsV1;
    work: readonly LiveLocalOutreachOneShotWork<T, TChecked>[];
  }>,
  clock: Readonly<{ now: () => Date }>,
): Promise<readonly RunLiveLocalOutreachEffectResult<T>[]> {
  const claims = parseLiveLocalOutreachPermitClaimsV1(input.claims);
  if (
    claims === null ||
    input.work.length === 0 ||
    new Set(
      input.work.map(
        ({ request }) => `${request.operation}|${request.operationId}`,
      ),
    ).size !== input.work.length ||
    new Set(input.work.map(({ request }) => request.claimToken)).size !==
      input.work.length ||
    !oneShotFitsClaims(claims, input.work)
  )
    return [{ outcome: "invalid_scope" }];
  const results: RunLiveLocalOutreachEffectResult<T>[] = [];
  for (const work of input.work) {
    const result = await runLiveLocalOutreachEffect(
      ports,
      { claims: input.claims, ...work },
      clock,
    );
    results.push(result);
    if (result.outcome !== "settled" || result.state !== "succeeded") break;
  }
  return Object.freeze(results);
}
