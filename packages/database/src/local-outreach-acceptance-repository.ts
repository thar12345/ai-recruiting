/**
 * Operator-only adapter for the provider-inert local acceptance ledger.
 * The migration grants none of these SQL functions to a runtime role. This
 * adapter is intentionally not composed into Database, web, or workflows.
 */
export type LocalOutreachAcceptanceQueryExecutor = (
  strings: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type LocalOutreachAcceptanceCapability =
  | "campaign_mutation"
  | "contact_enrichment"
  | "email_send"
  | "instantly_order"
  | "recipient_release";

/** Canonical non-negative decimal: no exponent, leading zero, or trailing fractional zero. */
export type LocalOutreachAcceptanceCreditDecimal = string;

export type LocalOutreachAcceptanceRecipient = Readonly<{
  ordinal: 1 | 2 | 3;
  candidacyId: string;
  personId: string;
  testRecipientHash: string;
}>;

export type LocalOutreachAcceptanceEffectSubject = Readonly<{
  candidacyId: string;
  personId: string;
  testRecipientHash: string;
}>;

export type LocalOutreachAcceptanceCampaignMutationBounds = Readonly<{
  activate: 0 | 1;
  configureDay: 0 | 1;
  create: 0 | 1;
  pause: 0 | 1;
  update: 0 | 1;
}>;

export type CreateLocalOutreachAcceptanceRunInput = Readonly<{
  databaseIdentity: string;
  runId: string;
  actorMemberId: string;
  companyId: string;
  roleId: string;
  campaignId: string;
  campaignMutationBounds: LocalOutreachAcceptanceCampaignMutationBounds | null;
  campaignVersionId: string | null;
  sendingInboxId: string | null;
  phase: "contact_enrichment" | "outreach_execution" | "sending_setup";
  sendingPlanDigest: string | null;
  recipients: readonly LocalOutreachAcceptanceRecipient[];
  capabilities: readonly LocalOutreachAcceptanceCapability[];
  maxOrders: number;
  maxContactEnrichmentCalls: number;
  maxContactEnrichmentCreditedLiability: bigint;
  maxCampaignMutations: number;
  maxRecipients: number;
  maxSends: number;
  issuedAt: Date;
  expiresAt: Date;
}>;

export type LocalOutreachAcceptanceRunResult = Readonly<{
  schemaVersion: 1;
  outcome: "conflict" | "created" | "refused" | "replayed" | "scope_not_ready";
  runId?: string;
}>;

export type ReserveLocalOutreachAcceptanceEffectInput = Readonly<{
  databaseIdentity: string;
  runId: string;
  capability: LocalOutreachAcceptanceCapability;
  operation:
    | "email_send_liability"
    | "enrich_personal_email"
    | "instantly_campaign_activate"
    | "instantly_campaign_configure_day"
    | "instantly_campaign_create"
    | "instantly_campaign_pause"
    | "instantly_campaign_update"
    | "instantly_domain_order"
    | "instantly_leads_add";
  idempotencyKey: string;
  requestHash: string;
  subject: LocalOutreachAcceptanceEffectSubject | null;
  reservedCreditedLiability: bigint;
  reservedSendLiability: number;
  claimToken: string;
}>;

export type LocalOutreachAcceptanceReservationResult =
  | Readonly<{
      schemaVersion: 1;
      outcome: "reserved";
      effectId: string;
    }>
  | Readonly<{
      schemaVersion: 1;
      outcome: "replayed";
      effectId: string;
      state: "ambiguous" | "calling" | "failed" | "reserved" | "succeeded";
    }>
  | Readonly<{ schemaVersion: 1; outcome: "refused"; reason: string }>;

export type LocalOutreachAcceptanceSettlementResult =
  | Readonly<{ outcome: "refused" }>
  | Readonly<{
      creditOverage: "none";
      actualCreditedLiability: LocalOutreachAcceptanceCreditDecimal;
      outcome: "replayed" | "settled";
      runState: "active";
    }>
  | Readonly<{
      creditOverage: "cumulative" | "none" | "per_effect" | "unknown";
      actualCreditedLiability: LocalOutreachAcceptanceCreditDecimal | null;
      haltCode: string;
      outcome: "replayed" | "settled";
      runState: "halted";
    }>;

export type LocalOutreachAcceptanceRepository = Readonly<{
  configureDatabase(
    input: Readonly<{
      databaseIdentity: string;
      confirmation: "CONFIGURE_DISPOSABLE_LOCAL_ACCEPTANCE_DATABASE";
    }>,
  ): Promise<"configured" | "refused" | "replayed">;
  createRun(
    input: CreateLocalOutreachAcceptanceRunInput,
  ): Promise<LocalOutreachAcceptanceRunResult>;
  bindInbox(
    input: Readonly<{
      databaseIdentity: string;
      runId: string;
      sendingInboxId: string;
    }>,
  ): Promise<"refused">;
  reserve(
    input: ReserveLocalOutreachAcceptanceEffectInput,
  ): Promise<LocalOutreachAcceptanceReservationResult>;
  markCallingAfterSafetyRecheck(
    input: Readonly<{
      databaseIdentity: string;
      runId: string;
      effectId: string;
      claimToken: string;
    }>,
  ): Promise<
    | Readonly<{ outcome: "calling" }>
    | Readonly<{ outcome: "refused"; reason: string }>
  >;
  settleEffectAndHaltOnDispute(
    input: Readonly<{
      databaseIdentity: string;
      runId: string;
      effectId: string;
      claimToken: string;
      state: "ambiguous" | "failed" | "succeeded";
      resolutionCode: string;
      actualCreditedLiability: LocalOutreachAcceptanceCreditDecimal | null;
    }>,
  ): Promise<LocalOutreachAcceptanceSettlementResult>;
  haltRun(
    input: Readonly<{
      databaseIdentity: string;
      runId: string;
      haltCode: string;
    }>,
  ): Promise<"halted" | "refused" | "replayed">;
  reconcileEffect(
    input: Readonly<{
      databaseIdentity: string;
      runId: string;
      effectId: string;
      reconciliationId: string;
      claimToken: string;
      observedState: "failed" | "succeeded" | "unknown";
      resolutionCode: string;
      actualCreditedLiability: LocalOutreachAcceptanceCreditDecimal | null;
    }>,
  ): Promise<"conflict" | "reconciled" | "refused" | "replayed">;
}>;

export class LocalOutreachAcceptanceRepositoryError extends Error {
  readonly code: "invalid_input" | "invalid_result" | "query_failed";

  constructor(code: LocalOutreachAcceptanceRepositoryError["code"]) {
    super(`local_outreach_acceptance_${code}`);
    this.name = "LocalOutreachAcceptanceRepositoryError";
    this.code = code;
  }
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const hashPattern = /^[0-9a-f]{64}$/u;
const sha256DigestPattern = /^sha256:[0-9a-f]{64}$/u;
const recipientDigestPattern = /^hmac-sha256:[0-9a-f]{64}$/u;
const codePattern = /^[a-z][a-z0-9_]{2,63}$/u;
const identityPattern = /^sha256:[0-9a-f]{64}$/u;
const idempotencyPattern =
  /^v1\|[a-z][a-z0-9_]{2,63}\|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const capabilities = new Set<LocalOutreachAcceptanceCapability>([
  "campaign_mutation",
  "contact_enrichment",
  "email_send",
  "instantly_order",
  "recipient_release",
]);
const operations = new Set<
  ReserveLocalOutreachAcceptanceEffectInput["operation"]
>([
  "email_send_liability",
  "enrich_personal_email",
  "instantly_campaign_activate",
  "instantly_campaign_configure_day",
  "instantly_campaign_create",
  "instantly_campaign_pause",
  "instantly_campaign_update",
  "instantly_domain_order",
  "instantly_leads_add",
]);
const operationCapabilities: Readonly<
  Record<
    ReserveLocalOutreachAcceptanceEffectInput["operation"],
    LocalOutreachAcceptanceCapability
  >
> = Object.freeze({
  email_send_liability: "email_send",
  enrich_personal_email: "contact_enrichment",
  instantly_campaign_activate: "campaign_mutation",
  instantly_campaign_configure_day: "campaign_mutation",
  instantly_campaign_create: "campaign_mutation",
  instantly_campaign_pause: "campaign_mutation",
  instantly_campaign_update: "campaign_mutation",
  instantly_domain_order: "instantly_order",
  instantly_leads_add: "recipient_release",
});
const zeroBigInt = BigInt(0);
const twoBigInt = BigInt(2);
const sixBigInt = BigInt(6);

function uuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function databaseIdentity(value: unknown): value is string {
  return typeof value === "string" && identityPattern.test(value);
}

function creditDecimal(
  value: unknown,
): value is LocalOutreachAcceptanceCreditDecimal {
  if (typeof value !== "string") return false;
  const match = /^(0|[1-9][0-9]{0,9})(?:\.([0-9]{0,8}[1-9]))?$/u.exec(value);
  if (match === null || match[1] === undefined) return false;
  const whole = BigInt(match[1]);
  return (
    whole < BigInt(1_000_000_000) ||
    (whole === BigInt(1_000_000_000) && match[2] === undefined)
  );
}

function boundedInteger(value: unknown, maximum: number): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= maximum
  );
}

function exactObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function singleValue(value: unknown): unknown {
  if (
    !Array.isArray(value) ||
    value.length !== 1 ||
    !exactObject(value[0]) ||
    Object.keys(value[0]).length !== 1 ||
    !("value" in value[0])
  )
    throw new LocalOutreachAcceptanceRepositoryError("invalid_result");
  return value[0].value;
}

async function query(
  execute: LocalOutreachAcceptanceQueryExecutor,
  operation: () => Promise<unknown>,
): Promise<unknown> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof LocalOutreachAcceptanceRepositoryError) throw error;
    throw new LocalOutreachAcceptanceRepositoryError("query_failed");
  }
}

function textOutcome<const T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  const result = singleValue(value);
  if (typeof result !== "string" || !allowed.includes(result as T))
    throw new LocalOutreachAcceptanceRepositoryError("invalid_result");
  return result as T;
}

function runResult(value: unknown): LocalOutreachAcceptanceRunResult {
  const result = singleValue(value);
  if (!exactObject(result) || result.schemaVersion !== 1)
    throw new LocalOutreachAcceptanceRepositoryError("invalid_result");
  const outcome = result.outcome;
  if (
    outcome !== "conflict" &&
    outcome !== "created" &&
    outcome !== "refused" &&
    outcome !== "replayed" &&
    outcome !== "scope_not_ready"
  )
    throw new LocalOutreachAcceptanceRepositoryError("invalid_result");
  if (
    (outcome === "created" ||
      outcome === "replayed" ||
      outcome === "conflict") !== uuid(result.runId)
  )
    throw new LocalOutreachAcceptanceRepositoryError("invalid_result");
  const expectedKeys = uuid(result.runId)
    ? ["outcome", "runId", "schemaVersion"]
    : ["outcome", "schemaVersion"];
  if (Object.keys(result).sort().join("|") !== expectedKeys.sort().join("|"))
    throw new LocalOutreachAcceptanceRepositoryError("invalid_result");
  return Object.freeze({
    schemaVersion: 1,
    outcome,
    ...(uuid(result.runId) ? { runId: result.runId } : {}),
  });
}

function reservationResult(
  value: unknown,
): LocalOutreachAcceptanceReservationResult {
  const result = singleValue(value);
  if (!exactObject(result) || result.schemaVersion !== 1)
    throw new LocalOutreachAcceptanceRepositoryError("invalid_result");
  if (
    result.outcome === "reserved" &&
    uuid(result.effectId) &&
    Object.keys(result).sort().join("|") === "effectId|outcome|schemaVersion"
  )
    return Object.freeze({
      schemaVersion: 1,
      outcome: "reserved",
      effectId: result.effectId,
    });
  if (
    result.outcome === "replayed" &&
    uuid(result.effectId) &&
    ["ambiguous", "calling", "failed", "reserved", "succeeded"].includes(
      String(result.state),
    ) &&
    Object.keys(result).sort().join("|") ===
      "effectId|outcome|schemaVersion|state"
  )
    return Object.freeze({
      schemaVersion: 1,
      outcome: "replayed",
      effectId: result.effectId,
      state: result.state as
        "ambiguous" | "calling" | "failed" | "reserved" | "succeeded",
    });
  if (
    result.outcome === "refused" &&
    typeof result.reason === "string" &&
    codePattern.test(result.reason) &&
    Object.keys(result).sort().join("|") === "outcome|reason|schemaVersion"
  )
    return Object.freeze({
      schemaVersion: 1,
      outcome: "refused",
      reason: result.reason,
    });
  throw new LocalOutreachAcceptanceRepositoryError("invalid_result");
}

function objectOutcome(value: unknown): Record<string, unknown> {
  const result = singleValue(value);
  if (!exactObject(result))
    throw new LocalOutreachAcceptanceRepositoryError("invalid_result");
  return result;
}

function callingResult(
  value: unknown,
): { outcome: "calling" } | { outcome: "refused"; reason: string } {
  const result = objectOutcome(value);
  if (result.schemaVersion !== 1)
    throw new LocalOutreachAcceptanceRepositoryError("invalid_result");
  if (
    result.outcome === "calling" &&
    Object.keys(result).sort().join("|") === "outcome|schemaVersion"
  )
    return Object.freeze({ outcome: "calling" });
  if (
    result.outcome === "refused" &&
    typeof result.reason === "string" &&
    codePattern.test(result.reason) &&
    Object.keys(result).sort().join("|") === "outcome|reason|schemaVersion"
  )
    return Object.freeze({ outcome: "refused", reason: result.reason });
  throw new LocalOutreachAcceptanceRepositoryError("invalid_result");
}

function settlementResult(
  value: unknown,
): LocalOutreachAcceptanceSettlementResult {
  const result = objectOutcome(value);
  if (
    result.outcome === "refused" &&
    Object.keys(result).join("|") === "outcome"
  )
    return { outcome: "refused" };
  if (
    !["replayed", "settled"].includes(String(result.outcome)) ||
    !["active", "halted"].includes(String(result.runState)) ||
    !["none", "per_effect", "cumulative", "unknown"].includes(
      String(result.creditOverage),
    ) ||
    !(
      result.actualCreditedLiability === null ||
      creditDecimal(result.actualCreditedLiability)
    )
  )
    throw new LocalOutreachAcceptanceRepositoryError("invalid_result");
  if (
    result.runState === "active" &&
    result.creditOverage === "none" &&
    creditDecimal(result.actualCreditedLiability) &&
    result.haltCode === undefined
  )
    return Object.freeze({
      outcome: result.outcome as "replayed" | "settled",
      runState: "active",
      creditOverage: "none",
      actualCreditedLiability: result.actualCreditedLiability,
    });
  if (
    result.runState === "halted" &&
    typeof result.haltCode === "string" &&
    codePattern.test(result.haltCode)
  )
    return Object.freeze({
      outcome: result.outcome as "replayed" | "settled",
      runState: "halted",
      creditOverage: result.creditOverage as
        "none" | "per_effect" | "cumulative" | "unknown",
      actualCreditedLiability: result.actualCreditedLiability,
      haltCode: result.haltCode,
    });
  throw new LocalOutreachAcceptanceRepositoryError("invalid_result");
}

function validCreate(input: CreateLocalOutreachAcceptanceRunInput): boolean {
  const ordinals = input.recipients.map(({ ordinal }) => ordinal);
  const capabilitySet = new Set(input.capabilities);
  const campaignMutationBounds = input.campaignMutationBounds;
  const campaignMutationTotal =
    campaignMutationBounds === null
      ? 0
      : campaignMutationBounds.activate +
        campaignMutationBounds.configureDay +
        campaignMutationBounds.create +
        campaignMutationBounds.pause +
        campaignMutationBounds.update;
  const campaignMutationBoundsValid =
    campaignMutationBounds === null ||
    (Object.keys(campaignMutationBounds).sort().join("|") ===
      "activate|configureDay|create|pause|update" &&
      Object.values(campaignMutationBounds).every(
        (value) => value === 0 || value === 1,
      ));
  return (
    databaseIdentity(input.databaseIdentity) &&
    [
      input.runId,
      input.actorMemberId,
      input.companyId,
      input.roleId,
      input.campaignId,
    ].every(uuid) &&
    (input.campaignVersionId === null || uuid(input.campaignVersionId)) &&
    campaignMutationBoundsValid &&
    (input.sendingInboxId === null || uuid(input.sendingInboxId)) &&
    ["contact_enrichment", "outreach_execution", "sending_setup"].includes(
      input.phase,
    ) &&
    ((input.phase === "sending_setup" &&
      input.campaignVersionId === null &&
      input.campaignMutationBounds === null &&
      input.sendingInboxId === null &&
      typeof input.sendingPlanDigest === "string" &&
      sha256DigestPattern.test(input.sendingPlanDigest)) ||
      (input.phase === "contact_enrichment" &&
        input.campaignVersionId === null &&
        input.campaignMutationBounds === null &&
        input.sendingInboxId === null &&
        input.sendingPlanDigest === null) ||
      (input.phase === "outreach_execution" &&
        uuid(input.campaignVersionId) &&
        uuid(input.sendingInboxId) &&
        input.sendingPlanDigest === null)) &&
    input.recipients.length === 3 &&
    new Set(ordinals).size === 3 &&
    [1, 2, 3].every((ordinal) => ordinals.includes(ordinal as 1 | 2 | 3)) &&
    new Set(input.recipients.map(({ candidacyId }) => candidacyId)).size ===
      3 &&
    new Set(input.recipients.map(({ personId }) => personId)).size === 3 &&
    new Set(input.recipients.map(({ testRecipientHash }) => testRecipientHash))
      .size === 3 &&
    input.recipients.every(
      ({ candidacyId, personId, testRecipientHash }) =>
        uuid(candidacyId) &&
        uuid(personId) &&
        recipientDigestPattern.test(testRecipientHash),
    ) &&
    capabilitySet.size === input.capabilities.length &&
    input.capabilities.length > 0 &&
    input.capabilities.every((capability) => capabilities.has(capability)) &&
    (input.phase === "sending_setup"
      ? capabilitySet.size === 1 &&
        capabilitySet.has("instantly_order") &&
        input.maxOrders === 1 &&
        input.maxContactEnrichmentCalls === 0 &&
        input.maxContactEnrichmentCreditedLiability === zeroBigInt &&
        input.maxCampaignMutations === 0 &&
        input.maxRecipients === 0 &&
        input.maxSends === 0
      : input.phase === "contact_enrichment"
        ? capabilitySet.size === 1 &&
          capabilitySet.has("contact_enrichment") &&
          input.maxOrders === 0 &&
          input.maxContactEnrichmentCalls >= 1 &&
          input.maxCampaignMutations === 0 &&
          input.maxRecipients === 0 &&
          input.maxSends === 0
        : !capabilitySet.has("instantly_order") &&
          !capabilitySet.has("contact_enrichment") &&
          input.maxOrders === 0 &&
          input.maxContactEnrichmentCalls === 0 &&
          input.maxContactEnrichmentCreditedLiability === zeroBigInt) &&
    capabilitySet.has("contact_enrichment") ===
      input.maxContactEnrichmentCalls > 0 &&
    capabilitySet.has("contact_enrichment") ===
      input.maxContactEnrichmentCreditedLiability > zeroBigInt &&
    input.maxContactEnrichmentCreditedLiability >=
      BigInt(input.maxContactEnrichmentCalls) &&
    capabilitySet.has("campaign_mutation") === input.maxCampaignMutations > 0 &&
    capabilitySet.has("campaign_mutation") ===
      (input.campaignMutationBounds !== null) &&
    input.maxCampaignMutations === campaignMutationTotal &&
    capabilitySet.has("email_send") === input.maxSends > 0 &&
    capabilitySet.has("recipient_release") === input.maxRecipients > 0 &&
    boundedInteger(input.maxOrders, 1) &&
    boundedInteger(input.maxContactEnrichmentCalls, 3) &&
    input.maxContactEnrichmentCreditedLiability >= zeroBigInt &&
    input.maxContactEnrichmentCreditedLiability <= sixBigInt &&
    boundedInteger(input.maxCampaignMutations, 5) &&
    boundedInteger(input.maxRecipients, 3) &&
    boundedInteger(input.maxSends, 9) &&
    input.maxSends <= input.maxRecipients * 3 &&
    Number.isFinite(input.issuedAt.valueOf()) &&
    Number.isFinite(input.expiresAt.valueOf()) &&
    input.expiresAt.valueOf() > input.issuedAt.valueOf() &&
    input.expiresAt.valueOf() - input.issuedAt.valueOf() <= 15 * 60 * 1_000
  );
}

export function createLocalOutreachAcceptanceRepository(
  execute: LocalOutreachAcceptanceQueryExecutor,
): LocalOutreachAcceptanceRepository {
  return Object.freeze({
    async configureDatabase(input) {
      if (
        !databaseIdentity(input.databaseIdentity) ||
        input.confirmation !== "CONFIGURE_DISPOSABLE_LOCAL_ACCEPTANCE_DATABASE"
      )
        throw new LocalOutreachAcceptanceRepositoryError("invalid_input");
      return textOutcome(
        await query(
          execute,
          () => execute`select private.configure_local_outreach_acceptance_database(
          ${input.databaseIdentity}::text,${input.confirmation}::text
        ) as value`,
        ),
        ["configured", "refused", "replayed"],
      );
    },
    async createRun(input) {
      if (!validCreate(input))
        throw new LocalOutreachAcceptanceRepositoryError("invalid_input");
      return runResult(
        await query(
          execute,
          () => execute`select private.create_local_outreach_acceptance_run(
          ${input.databaseIdentity}::text,${input.runId}::uuid,${input.companyId}::uuid,
          ${input.roleId}::uuid,${input.campaignId}::uuid,${input.sendingInboxId}::uuid,
          ${JSON.stringify(input.recipients)}::jsonb,${input.capabilities}::text[],
          ${input.maxOrders}::integer,${input.maxContactEnrichmentCalls}::integer,
          ${input.maxContactEnrichmentCreditedLiability}::bigint,${input.maxCampaignMutations}::integer,
          ${input.maxRecipients}::integer,${input.maxSends}::integer,${input.expiresAt}::timestamptz,
          ${input.actorMemberId}::uuid,${input.phase}::text,${input.sendingPlanDigest}::text,
          ${input.issuedAt}::timestamptz,${input.campaignVersionId}::uuid,
          ${JSON.stringify(input.campaignMutationBounds)}::jsonb
        ) as value`,
        ),
      );
    },
    async bindInbox(input) {
      if (
        !databaseIdentity(input.databaseIdentity) ||
        !uuid(input.runId) ||
        !uuid(input.sendingInboxId)
      )
        throw new LocalOutreachAcceptanceRepositoryError("invalid_input");
      return textOutcome(
        await query(
          execute,
          () => execute`select private.bind_local_outreach_acceptance_inbox(
          ${input.databaseIdentity}::text,${input.runId}::uuid,${input.sendingInboxId}::uuid
        ) as value`,
        ),
        ["refused"],
      );
    },
    async reserve(input) {
      const recipientBound =
        input.capability === "contact_enrichment" ||
        input.capability === "email_send" ||
        input.capability === "recipient_release";
      if (
        !databaseIdentity(input.databaseIdentity) ||
        !uuid(input.runId) ||
        !capabilities.has(input.capability) ||
        !operations.has(input.operation) ||
        operationCapabilities[input.operation] !== input.capability ||
        !idempotencyPattern.test(input.idempotencyKey) ||
        input.idempotencyKey.split("|")[1] !== input.operation ||
        !hashPattern.test(input.requestHash) ||
        !uuid(input.claimToken) ||
        input.reservedCreditedLiability < zeroBigInt ||
        input.reservedCreditedLiability >
          (input.capability === "contact_enrichment" ? twoBigInt : sixBigInt) ||
        !boundedInteger(input.reservedSendLiability, 3) ||
        (input.capability === "email_send" &&
          input.reservedSendLiability === 0) ||
        (input.capability !== "email_send" &&
          input.reservedSendLiability !== 0) ||
        (recipientBound &&
          (input.subject === null ||
            !uuid(input.subject.candidacyId) ||
            !uuid(input.subject.personId) ||
            !recipientDigestPattern.test(input.subject.testRecipientHash))) ||
        (!recipientBound && input.subject !== null) ||
        (input.capability !== "contact_enrichment" &&
          input.reservedCreditedLiability !== zeroBigInt) ||
        (input.capability === "contact_enrichment" &&
          input.reservedCreditedLiability === zeroBigInt)
      )
        throw new LocalOutreachAcceptanceRepositoryError("invalid_input");
      return reservationResult(
        await query(
          execute,
          () => execute`select private.reserve_local_outreach_acceptance_effect(
          ${input.databaseIdentity}::text,${input.runId}::uuid,${input.capability}::text,
          ${input.operation}::text,${input.idempotencyKey}::text,${input.requestHash}::text,${input.subject?.candidacyId ?? null}::uuid,
          ${input.subject?.personId ?? null}::uuid,${input.subject?.testRecipientHash ?? null}::text,
          ${input.reservedCreditedLiability}::bigint,${input.claimToken}::uuid,
          ${input.reservedSendLiability}::integer
        ) as value`,
        ),
      );
    },
    async markCallingAfterSafetyRecheck(input) {
      if (
        !databaseIdentity(input.databaseIdentity) ||
        !uuid(input.runId) ||
        !uuid(input.effectId) ||
        !uuid(input.claimToken)
      )
        throw new LocalOutreachAcceptanceRepositoryError("invalid_input");
      return callingResult(
        await query(
          execute,
          () => execute`select private.mark_local_outreach_acceptance_effect_calling(
          ${input.databaseIdentity}::text,${input.runId}::uuid,${input.effectId}::uuid,${input.claimToken}::uuid
        ) as value`,
        ),
      );
    },
    async settleEffectAndHaltOnDispute(input) {
      if (
        !databaseIdentity(input.databaseIdentity) ||
        !uuid(input.runId) ||
        !uuid(input.effectId) ||
        !uuid(input.claimToken) ||
        !["ambiguous", "failed", "succeeded"].includes(input.state) ||
        !codePattern.test(input.resolutionCode) ||
        (input.state === "succeeded" &&
          input.actualCreditedLiability === null) ||
        !(
          input.actualCreditedLiability === null ||
          creditDecimal(input.actualCreditedLiability)
        )
      )
        throw new LocalOutreachAcceptanceRepositoryError("invalid_input");
      return settlementResult(
        await query(
          execute,
          () => execute`select private.settle_local_outreach_acceptance_effect(
          ${input.databaseIdentity}::text,${input.runId}::uuid,${input.effectId}::uuid,
          ${input.claimToken}::uuid,${input.state}::text,${input.resolutionCode}::text,
          ${input.actualCreditedLiability}::numeric
        ) as value`,
        ),
      );
    },
    async haltRun(input) {
      if (
        !databaseIdentity(input.databaseIdentity) ||
        !uuid(input.runId) ||
        !codePattern.test(input.haltCode)
      )
        throw new LocalOutreachAcceptanceRepositoryError("invalid_input");
      return textOutcome(
        await query(
          execute,
          () => execute`select private.halt_local_outreach_acceptance_run(
          ${input.databaseIdentity}::text,${input.runId}::uuid,${input.haltCode}::text
        ) as value`,
        ),
        ["halted", "refused", "replayed"],
      );
    },
    async reconcileEffect(input) {
      if (
        !databaseIdentity(input.databaseIdentity) ||
        !uuid(input.runId) ||
        !uuid(input.effectId) ||
        !uuid(input.reconciliationId) ||
        !uuid(input.claimToken) ||
        !["failed", "succeeded", "unknown"].includes(input.observedState) ||
        !codePattern.test(input.resolutionCode) ||
        (input.observedState === "succeeded" &&
          input.actualCreditedLiability === null) ||
        !(
          input.actualCreditedLiability === null ||
          creditDecimal(input.actualCreditedLiability)
        )
      )
        throw new LocalOutreachAcceptanceRepositoryError("invalid_input");
      return textOutcome(
        await query(
          execute,
          () => execute`select private.reconcile_local_outreach_acceptance_effect(
        ${input.databaseIdentity}::text,${input.runId}::uuid,${input.effectId}::uuid,
        ${input.reconciliationId}::uuid,${input.claimToken}::uuid,${input.observedState}::text,
        ${input.resolutionCode}::text,${input.actualCreditedLiability}::numeric
      ) as value`,
        ),
        ["conflict", "reconciled", "refused", "replayed"],
      );
    },
  });
}
