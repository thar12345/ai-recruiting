import type {
  AdmitAutonomousSourcingStageCrustCallPortResult,
  AutonomousSourcingActor,
  AutonomousSourcingStagePendingLookup,
  AutonomousSourcingStageScope,
  AutonomousSourcingStageWorkerPort,
  BeginAutonomousSourcingStageLookupCommand,
  BeginAutonomousSourcingStageLookupPortResult,
  BeginClientCompanyStageLookupCommand,
  BeginClientCompanyStageLookupPortResult,
  ClaimAutonomousSourcingStageLookupsPortResult,
  ClientCompanyStagePort,
  ClientCompanyStageView,
  LoadClientCompanyStagePortResult,
  RecordAutonomousSourcingStageFactsCommand,
  RecordAutonomousSourcingStageFactsPortResult,
  RecordAutonomousSourcingStageLookupCommand,
  RecordAutonomousSourcingStageLookupPortResult,
  SetClientCompanyStageCommand,
  SetClientCompanyStageResult,
} from "@provena/application";

import {
  normalizeUuidInput,
  readBoolean,
  readDate,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableInteger,
  readNullableString,
  readNullableTimestampText,
  readRecord,
  readSingleRow,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingCompanyStageQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query, and nothing here logs or echoes a
 * row, because a company name is free text a Member typed.
 */

function fail(): never {
  throw new Error("Invalid autonomous sourcing company stage database result.");
}

const lookupKinds = ["exa_company", "crust_growth"] as const;
const scopes = ["targets", "employers"] as const;
const crustEndpoints = ["identify", "company_search"] as const;
const recordedOutcomes = [
  "found",
  "not_returned",
  "failed",
  "ambiguous",
  "not_sent",
] as const;
const lookupErrorCodes = [
  "provider_not_configured",
  "provider_invalid_request",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
  "provider_response_malformed",
  "provider_response_oversized",
  "provider_response_over_cardinality",
] as const;
const claimOutcomes = ["claimed", "busy", "stale", "not_found"] as const;
const beginOutcomes = [
  "admitted",
  "already_resolved",
  "stale",
  "not_found",
  "invalid_request",
  "not_enabled",
  "role_inactive",
  "cycle_cap_reached",
  "monthly_cap_reached",
] as const;
const beginClientOutcomes = [
  "admitted",
  "already_dispatched",
  "member_entered",
  "not_needed",
  "company_inactive",
  "not_found",
  "invalid_request",
] as const;
const admitOutcomes = [
  "admitted",
  "waiting",
  "not_dispatching",
  "not_found",
  "invalid_request",
] as const;
const recordOutcomes = [
  "recorded",
  "late_cost_recorded",
  "unchanged",
  "invalid_request",
  "not_found",
] as const;
const factsOutcomes = ["recorded", "not_found", "invalid_request"] as const;
const captureStatuses = [
  "dispatching",
  "found",
  "not_returned",
  "failed",
  "ambiguous",
  "interrupted",
  "not_sent",
] as const;
const sourceValues = ["provider", "member"] as const;
const setOutcomes = [
  "saved",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "company_not_found",
  "state_conflict",
  "idempotency_conflict",
] as const;

const maximumQueryLength = 200;
const maximumDomainLength = 253;
const maximumProviderCompanyIdLength = 64;
const maximumCostMicroUsd = 1_000_000_000;
const maximumHeadcount = 10_000_000;
const minimumGrowthBasisPoints = -10_000;
const maximumGrowthBasisPoints = 100_000_000;
const maximumFundingUsd = Number.MAX_SAFE_INTEGER;
const maximumCreditPriceMicroUsd = 1_000_000_000;
const maximumPending = 500;
const roundTokenPattern = /^[a-z0-9][a-z0-9_]{0,79}$/u;
const datePattern = /^\d{4}-\d{2}-\d{2}$/u;

const claimKeys = [
  "outcome",
  "claimToken",
  "leaseExpiresAt",
  "pendingJson",
] as const;
const pendingKeys = [
  "kind",
  "providerCompanyId",
  "queryText",
  "domain",
] as const;
const beginKeys = [
  "outcome",
  "lookupId",
  "queryText",
  "domain",
  "creditPriceMicroUsd",
] as const;
const admitKeys = ["outcome", "nextEligibleAt"] as const;
const loadKeys = ["outcome", "stageJson"] as const;
const viewKeys = ["lockVersion", "stage", "capture"] as const;
const stageKeys = [
  "headcount",
  "growthBasisPoints",
  "latestRound",
  "latestRoundOn",
  "fundingTotalUsd",
  "source",
  "observedAt",
] as const;
const captureKeys = ["status", "settledAt"] as const;
const setKeys = ["outcome", "lockVersion", "wasReplayed"] as const;

function requireUuid(value: string): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

function requireMember<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  if (
    typeof value !== "string" ||
    !(allowed as readonly string[]).includes(value)
  ) {
    throw new Error();
  }
  return value as T;
}

function requireNullableInteger(
  value: number | null,
  minimum: number,
  maximum: number,
): number | null {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error();
  }
  return value;
}

function requireRound(value: string | null): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !roundTokenPattern.test(value)) {
    throw new Error();
  }
  return value;
}

function requireProviderCompanyId(value: string | null): string | null {
  if (value === null) return null;
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value.length > maximumProviderCompanyIdLength
  ) {
    throw new Error();
  }
  return value;
}

function requireRoundDate(value: string | null): string | null {
  if (value === null) return null;
  if (
    typeof value !== "string" ||
    !datePattern.test(value) ||
    Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  ) {
    throw new Error();
  }
  return value;
}

export function readClaim(
  value: unknown,
): ClaimAutonomousSourcingStageLookupsPortResult {
  const row = readSingleRow(value, claimKeys);
  const outcome = readMember(row.outcome, claimOutcomes);
  if (outcome === "claimed") {
    if (
      !Array.isArray(row.pendingJson) ||
      row.pendingJson.length > maximumPending
    ) {
      fail();
    }
    const pending = row.pendingJson.map(readPending);
    const identities = new Set(
      pending.map((lookup) => `${lookup.kind}:${lookup.providerCompanyId}`),
    );
    if (identities.size !== pending.length) fail();
    return Object.freeze({
      claimToken: readUuid(row.claimToken),
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      outcome,
      pending: Object.freeze(pending),
    });
  }
  if (row.claimToken !== null || row.pendingJson !== null) fail();
  if (outcome === "busy") {
    return Object.freeze({
      outcome,
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  if (row.leaseExpiresAt !== null) fail();
  return Object.freeze({ outcome });
}

function readPending(value: unknown): AutonomousSourcingStagePendingLookup {
  const record = readRecord(value, pendingKeys);
  const providerCompanyId = readNonEmptyString(record.providerCompanyId);
  const queryText = readNonEmptyString(record.queryText);
  const domain = readNullableString(record.domain);
  if (
    providerCompanyId.trim() === "" ||
    providerCompanyId.length > maximumProviderCompanyIdLength ||
    queryText.trim() === "" ||
    queryText.length > maximumQueryLength ||
    (domain !== null && (domain === "" || domain.length > maximumDomainLength))
  ) {
    fail();
  }
  return Object.freeze({
    domain,
    kind: readMember(record.kind, lookupKinds),
    providerCompanyId,
    queryText,
  });
}

/** The admitted row of either begin door: a growth read carries the credit price, an Exa lookup none. */
function readAdmitted(
  row: Readonly<Record<string, unknown>>,
  kind: (typeof lookupKinds)[number],
) {
  const queryText = readNonEmptyString(row.queryText);
  const domain = readNullableString(row.domain);
  if (
    queryText.trim() === "" ||
    queryText.length > maximumQueryLength ||
    (domain !== null && (domain === "" || domain.length > maximumDomainLength))
  ) {
    fail();
  }
  const price = readNullableInteger(
    row.creditPriceMicroUsd,
    1,
    maximumCreditPriceMicroUsd,
  );
  if ((kind === "crust_growth") !== (price !== null)) fail();
  return Object.freeze({
    creditPriceMicroUsd: price,
    domain,
    lookupId: readUuid(row.lookupId),
    outcome: "admitted" as const,
    queryText,
  });
}

function assertNoAdmission(row: Readonly<Record<string, unknown>>): void {
  if (
    row.lookupId !== null ||
    row.queryText !== null ||
    row.domain !== null ||
    row.creditPriceMicroUsd !== null
  ) {
    fail();
  }
}

function readBegin(
  value: unknown,
  kind: (typeof lookupKinds)[number],
): BeginAutonomousSourcingStageLookupPortResult {
  const row = readSingleRow(value, beginKeys);
  const outcome = readMember(row.outcome, beginOutcomes);
  if (outcome === "admitted") return readAdmitted(row, kind);
  assertNoAdmission(row);
  return Object.freeze({ outcome });
}

function readBeginClient(
  value: unknown,
  kind: (typeof lookupKinds)[number],
): BeginClientCompanyStageLookupPortResult {
  const row = readSingleRow(value, beginKeys);
  const outcome = readMember(row.outcome, beginClientOutcomes);
  if (outcome === "admitted") return readAdmitted(row, kind);
  assertNoAdmission(row);
  return Object.freeze({ outcome });
}

function readAdmit(
  value: unknown,
): AdmitAutonomousSourcingStageCrustCallPortResult {
  const row = readSingleRow(value, admitKeys);
  const outcome = readMember(row.outcome, admitOutcomes);
  if (outcome === "waiting") {
    return Object.freeze({
      nextEligibleAt: readDate(row.nextEligibleAt).toISOString(),
      outcome,
    });
  }
  if (row.nextEligibleAt !== null) fail();
  return Object.freeze({ outcome });
}

function readView(value: unknown): ClientCompanyStageView {
  const record = readRecord(value, viewKeys);
  let stage: ClientCompanyStageView["stage"] = null;
  if (record.stage !== null) {
    const figures = readRecord(record.stage, stageKeys);
    const latestRound = readNullableString(figures.latestRound);
    const latestRoundOn = readNullableString(figures.latestRoundOn);
    if (latestRound !== null && !roundTokenPattern.test(latestRound)) fail();
    if (latestRoundOn !== null && !datePattern.test(latestRoundOn)) fail();
    const observedAt = readNullableTimestampText(figures.observedAt);
    stage = Object.freeze({
      fundingTotalUsd: readNullableInteger(
        figures.fundingTotalUsd,
        0,
        maximumFundingUsd,
      ),
      growthBasisPoints: readNullableInteger(
        figures.growthBasisPoints,
        minimumGrowthBasisPoints,
        maximumGrowthBasisPoints,
      ),
      headcount: readNullableInteger(figures.headcount, 0, maximumHeadcount),
      latestRound,
      latestRoundOn,
      observedAt: observedAt === null ? null : new Date(observedAt),
      source: readMember(figures.source, sourceValues),
    });
  }
  let capture: ClientCompanyStageView["capture"] = null;
  if (record.capture !== null) {
    const settled = readRecord(record.capture, captureKeys);
    const settledAt = readNullableTimestampText(settled.settledAt);
    const status = readMember(settled.status, captureStatuses);
    // A lookup in flight has not settled, and every other one has.
    if ((status === "dispatching") !== (settledAt === null)) fail();
    capture = Object.freeze({
      settledAt: settledAt === null ? null : new Date(settledAt),
      status,
    });
  }
  // A row starts at lock version 1, so 0 means there is none.
  const lockVersion = readInteger(record.lockVersion, 0);
  if ((lockVersion === 0) !== (stage === null)) fail();
  return Object.freeze({ capture, lockVersion, stage });
}

function readLoad(value: unknown): LoadClientCompanyStagePortResult {
  const row = readSingleRow(value, loadKeys);
  const outcome = readMember(row.outcome, [
    "loaded",
    "actor_forbidden",
    "company_not_found",
  ] as const);
  if (outcome === "loaded") {
    return Object.freeze({ outcome, view: readView(row.stageJson) });
  }
  if (row.stageJson !== null) fail();
  return Object.freeze({ outcome });
}

function readSet(
  value: unknown,
  expectedLockVersion: number,
): SetClientCompanyStageResult {
  const row = readSingleRow(value, setKeys);
  const outcome = readMember(row.outcome, setOutcomes);
  const wasReplayed = readBoolean(row.wasReplayed);
  const lockVersion = readNullableInteger(row.lockVersion, 0);
  if (wasReplayed !== (outcome === "replayed")) fail();
  const hasLock =
    outcome === "saved" ||
    outcome === "replayed" ||
    outcome === "state_conflict" ||
    outcome === "idempotency_conflict";
  if (hasLock !== (lockVersion !== null)) fail();
  // A save moves the lock past the one the edit was made against.
  if (outcome === "saved" && lockVersion !== expectedLockVersion + 1) fail();
  if (outcome === "state_conflict" && lockVersion === expectedLockVersion) {
    fail();
  }
  return Object.freeze({ lockVersion, outcome, wasReplayed });
}

function readFacts(value: RecordAutonomousSourcingStageLookupCommand["facts"]) {
  if (value === null) {
    return {
      fundingTotalUsd: null,
      headcount: null,
      latestRound: null,
      latestRoundOn: null,
    };
  }
  return {
    fundingTotalUsd: requireNullableInteger(
      value.fundingTotalUsd,
      0,
      maximumFundingUsd,
    ),
    headcount: requireNullableInteger(value.headcount, 0, maximumHeadcount),
    latestRound: requireRound(value.latestRound),
    latestRoundOn: requireRoundDate(value.latestRoundOn),
  };
}

function readActorIds(actor: AutonomousSourcingActor) {
  const memberId = normalizeUuidInput(actor.actorMemberId);
  const authUserId = normalizeUuidInput(actor.actorAuthUserId);
  if (memberId === null || authUserId === null) throw new Error();
  return { authUserId, memberId };
}

/**
 * The worker doors of a company's stage lookups (a cycle's targets and employers, and the client
 * Company's capture) and the Company page's two web doors. The runtime guard in `client.ts` gives
 * each door to exactly one runtime.
 */
export function createAutonomousSourcingCompanyStageWorkerRepository(
  execute: AutonomousSourcingCompanyStageQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingStageWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    claimAutonomousSourcingStageLookups: (
      cycleId: string,
      scope: AutonomousSourcingStageScope,
    ) =>
      run(async () => {
        const id = requireUuid(cycleId);
        const checkedScope = requireMember(scope, scopes);
        const rows = await execute`
          select claimed.outcome, claimed.claim_token as "claimToken",
            claimed.lease_expires_at as "leaseExpiresAt",
            claimed.pending_json as "pendingJson"
          from private.claim_autonomous_sourcing_stage_lookups(
            ${id}::pg_catalog.uuid, ${checkedScope}::pg_catalog.text) as claimed
        `;
        return readClaim(rows);
      }),
    beginAutonomousSourcingStageLookup: (
      command: BeginAutonomousSourcingStageLookupCommand,
    ) =>
      run(async () => {
        const cycleId = requireUuid(command.cycleId);
        const claimToken = requireUuid(command.claimToken);
        const kind = requireMember(command.kind, lookupKinds);
        const providerCompanyId = requireProviderCompanyId(
          command.providerCompanyId,
        );
        if (providerCompanyId === null) throw new Error();
        const rows = await execute`
          select begun.outcome, begun.lookup_id as "lookupId",
            begun.query_text as "queryText", begun.domain as "domain",
            begun.credit_price_micro_usd as "creditPriceMicroUsd"
          from private.begin_autonomous_sourcing_stage_lookup(
            ${cycleId}::pg_catalog.uuid, ${claimToken}::pg_catalog.uuid,
            ${kind}::pg_catalog.text,
            ${providerCompanyId}::pg_catalog.text) as begun
        `;
        return readBegin(rows, kind);
      }),
    beginClientCompanyStageLookup: (
      command: BeginClientCompanyStageLookupCommand,
    ) =>
      run(async () => {
        const jobRunId = requireUuid(command.jobRunId);
        const kind = requireMember(command.kind, lookupKinds);
        const rows = await execute`
          select begun.outcome, begun.lookup_id as "lookupId",
            begun.query_text as "queryText", begun.domain as "domain",
            begun.credit_price_micro_usd as "creditPriceMicroUsd"
          from private.begin_client_company_stage_lookup(
            ${jobRunId}::pg_catalog.uuid, ${kind}::pg_catalog.text) as begun
        `;
        return readBeginClient(rows, kind);
      }),
    admitAutonomousSourcingStageCrustCall: (
      command: Parameters<
        AutonomousSourcingStageWorkerPort["admitAutonomousSourcingStageCrustCall"]
      >[0],
    ) =>
      run(async () => {
        const lookupId = requireUuid(command.lookupId);
        const endpoint = requireMember(command.endpoint, crustEndpoints);
        const rows = await execute`
          select admitted.outcome, admitted.next_eligible_at as "nextEligibleAt"
          from private.admit_autonomous_sourcing_stage_crust_call(
            ${lookupId}::pg_catalog.uuid,
            ${endpoint}::pg_catalog.text) as admitted
        `;
        return readAdmit(rows);
      }),
    recordAutonomousSourcingStageFacts: (
      command: RecordAutonomousSourcingStageFactsCommand,
    ) =>
      run(async (): Promise<RecordAutonomousSourcingStageFactsPortResult> => {
        const providerCompanyId = requireProviderCompanyId(
          command.providerCompanyId,
        );
        if (providerCompanyId === null) throw new Error();
        const facts = readFacts(command);
        const rows = await execute`
            select recorded.outcome
            from private.record_autonomous_sourcing_stage_facts(
              ${providerCompanyId}::pg_catalog.text,
              ${facts.headcount}::pg_catalog.int4,
              ${facts.fundingTotalUsd}::pg_catalog.int8,
              ${facts.latestRound}::pg_catalog.text,
              ${facts.latestRoundOn}::pg_catalog.date) as recorded
          `;
        const row = readSingleRow(rows, ["outcome"]);
        return Object.freeze({
          outcome: readMember(row.outcome, factsOutcomes),
        });
      }),
    recordAutonomousSourcingStageLookup: (
      command: RecordAutonomousSourcingStageLookupCommand,
    ) =>
      run(async (): Promise<RecordAutonomousSourcingStageLookupPortResult> => {
        const lookupId = requireUuid(command.lookupId);
        const outcome = requireMember(command.outcome, recordedOutcomes);
        const errorCode =
          command.errorCode === null
            ? null
            : requireMember(command.errorCode, lookupErrorCodes);
        if (
          !Number.isSafeInteger(command.costMicroUsd) ||
          command.costMicroUsd < 0 ||
          command.costMicroUsd > maximumCostMicroUsd ||
          typeof command.costReported !== "boolean"
        ) {
          throw new Error();
        }
        const facts = readFacts(command.facts);
        const providerCompanyId = requireProviderCompanyId(
          command.providerCompanyId,
        );
        const growthBasisPoints = requireNullableInteger(
          command.growthBasisPoints,
          minimumGrowthBasisPoints,
          maximumGrowthBasisPoints,
        );
        const crustCompanyId = requireNullableInteger(
          command.crustCompanyId,
          1,
          Number.MAX_SAFE_INTEGER,
        );
        const rows = await execute`
            select recorded.outcome
            from private.record_autonomous_sourcing_stage_lookup(
              ${lookupId}::pg_catalog.uuid, ${outcome}::pg_catalog.text,
              ${providerCompanyId}::pg_catalog.text,
              ${facts.headcount}::pg_catalog.int4,
              ${facts.fundingTotalUsd}::pg_catalog.int8,
              ${facts.latestRound}::pg_catalog.text,
              ${facts.latestRoundOn}::pg_catalog.date,
              ${growthBasisPoints}::pg_catalog.int4,
              ${crustCompanyId}::pg_catalog.int8,
              ${command.costMicroUsd}::pg_catalog.int8,
              ${command.costReported}::pg_catalog.bool,
              ${errorCode}::pg_catalog.text) as recorded
          `;
        const row = readSingleRow(rows, ["outcome"]);
        return Object.freeze({
          outcome: readMember(row.outcome, recordOutcomes),
        });
      }),
  });
}

/** The Company page's reads and writes of the client's stage. */
export function createClientCompanyStageRepository(
  execute: AutonomousSourcingCompanyStageQueryExecutor,
  createError: TriageErrorFactory,
): ClientCompanyStagePort {
  return Object.freeze({
    async loadClientCompanyStage(
      actor: AutonomousSourcingActor,
      companyId: string,
    ): Promise<LoadClientCompanyStagePortResult> {
      try {
        const ids = readActorIds(actor);
        const company = requireUuid(companyId);
        const rows = await execute`
          select loaded.outcome, loaded.stage_json as "stageJson"
          from private.load_client_company_stage(
            ${ids.memberId}::pg_catalog.uuid, ${ids.authUserId}::pg_catalog.uuid,
            ${company}::pg_catalog.uuid) as loaded
        `;
        return readLoad(rows);
      } catch {
        throw createError();
      }
    },
    async setClientCompanyStage(
      command: SetClientCompanyStageCommand,
    ): Promise<SetClientCompanyStageResult> {
      try {
        const ids = readActorIds(command);
        const company = requireUuid(command.companyId);
        const idempotencyKey = requireUuid(command.idempotencyKey);
        const correlationId = requireUuid(command.correlationId);
        if (
          !Number.isSafeInteger(command.expectedLockVersion) ||
          command.expectedLockVersion < 0
        ) {
          throw new Error();
        }
        const headcount = requireNullableInteger(
          command.headcount,
          0,
          maximumHeadcount,
        );
        const growthBasisPoints = requireNullableInteger(
          command.growthBasisPoints,
          minimumGrowthBasisPoints,
          maximumGrowthBasisPoints,
        );
        const latestRound = requireRound(command.latestRound);
        const fundingTotalUsd = requireNullableInteger(
          command.fundingTotalUsd,
          0,
          maximumFundingUsd,
        );
        const rows = await execute`
          select changed.outcome, changed.lock_version as "lockVersion",
            changed.was_replayed as "wasReplayed"
          from private.set_client_company_stage(
            ${ids.memberId}::pg_catalog.uuid, ${ids.authUserId}::pg_catalog.uuid,
            ${company}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid,
            ${headcount}::pg_catalog.int4,
            ${growthBasisPoints}::pg_catalog.int4,
            ${latestRound}::pg_catalog.text,
            ${fundingTotalUsd}::pg_catalog.int8) as changed
        `;
        return readSet(rows, command.expectedLockVersion);
      } catch {
        throw createError();
      }
    },
  });
}
