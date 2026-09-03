import type {
  ProviderIdempotencyClaim,
  ProviderIdempotencyPort,
} from "@provena/application";

export type ProviderEffectQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/**
 * `invalid_input` is refused before any query runs, `invalid_result` means the
 * database answered with a shape the adapter will not trust, and
 * `query_failed` is the query itself failing. A caller that retries an outage
 * must not retry a rejected input, so the three are kept apart.
 */
export type ProviderEffectRepositoryErrorCode =
  "invalid_input" | "invalid_result" | "query_failed";

export class ProviderEffectRepositoryError extends Error {
  readonly code: ProviderEffectRepositoryErrorCode;

  constructor(code: ProviderEffectRepositoryErrorCode) {
    super(`Provider effect repository failure: ${code}.`);
    this.name = "ProviderEffectRepositoryError";
    this.code = code;
  }
}

type ErrorFactory = (code: ProviderEffectRepositoryErrorCode) => Error;

const defaultErrorFactory: ErrorFactory = (code) =>
  new ProviderEffectRepositoryError(code);

/**
 * The port's `claim` collides with `OutboxDispatchPort.claim` on the runtime
 * `Database` handle, so the store is exposed there under these names and
 * `providerIdempotencyFor` maps them back onto the port for the executor.
 */
export interface ProviderEffectStore {
  readonly claimProviderEffect: ProviderIdempotencyPort["claim"];
  readonly completeProviderEffect: ProviderIdempotencyPort["complete"];
  readonly failProviderEffect: ProviderIdempotencyPort["fail"];
  readonly markProviderEffectAmbiguous: ProviderIdempotencyPort["markAmbiguous"];
  readonly releaseProviderEffect: ProviderIdempotencyPort["release"];
}

/**
 * The rules `private.claim_provider_effect` and its siblings enforce, applied
 * here first so a bad input is refused as `invalid_input` instead of
 * surfacing as a SQL `22023` that looks like an outage.
 */
const scopePattern = /^provider_effect:[a-z]+$/u;
const idempotencyKeyPattern =
  /^v1\|[a-z][a-z0-9_]{2,47}\|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const resourceTypePattern = /^[a-z][a-z0-9_]{0,63}$/u;
const codePattern = /^[a-z0-9][a-z0-9_]{0,63}$/u;
const maximumFingerprintLength = 512;
const maximumExternalIdLength = 200;
const minimumLeaseSeconds = 30;
const maximumLeaseSeconds = 3600;
/**
 * A failed row whose stored error code is missing still failed permanently;
 * the executor must not treat it as anything else, so the code is coalesced
 * rather than the row being rejected.
 */
const missingFailureCode = "provider_effect_failed";
const claimKeys = ["errorCode", "externalId", "outcome"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function validIdentity(scope: string, idempotencyKey: string): boolean {
  return scopePattern.test(scope) && idempotencyKeyPattern.test(idempotencyKey);
}

function validFingerprint(value: string): boolean {
  return (
    typeof value === "string" &&
    value.trim() !== "" &&
    value.length <= maximumFingerprintLength
  );
}

function validLease(value: number): boolean {
  return (
    Number.isInteger(value) &&
    value >= minimumLeaseSeconds &&
    value <= maximumLeaseSeconds
  );
}

function validExternalId(value: string | null): boolean {
  return (
    value === null ||
    (typeof value === "string" &&
      value.trim() !== "" &&
      value.length <= maximumExternalIdLength)
  );
}

async function runQuery(
  createError: ErrorFactory,
  query: () => Promise<unknown>,
): Promise<unknown> {
  try {
    return await query();
  } catch {
    throw createError("query_failed");
  }
}

function singleRow(
  createError: ErrorFactory,
  rows: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    !isRecord(rows[0]) ||
    !hasExactKeys(rows[0], keys)
  ) {
    throw createError("invalid_result");
  }
  return rows[0];
}

function mapClaim(
  createError: ErrorFactory,
  rows: unknown,
): ProviderIdempotencyClaim {
  const row = singleRow(createError, rows, claimKeys);
  const externalId = row.externalId;
  const errorCode = row.errorCode;
  if (
    (externalId !== null && typeof externalId !== "string") ||
    (errorCode !== null && typeof errorCode !== "string")
  ) {
    throw createError("invalid_result");
  }

  switch (row.outcome) {
    case "claimed":
    case "expired_claim":
    case "fingerprint_conflict":
    case "in_flight":
      if (externalId !== null || errorCode !== null) {
        throw createError("invalid_result");
      }
      return Object.freeze({ outcome: row.outcome });
    case "completed":
      if (errorCode !== null || !validExternalId(externalId)) {
        throw createError("invalid_result");
      }
      return Object.freeze({ externalId, outcome: "completed" });
    case "failed_permanently":
      if (
        externalId !== null ||
        (errorCode !== null && !codePattern.test(errorCode))
      ) {
        throw createError("invalid_result");
      }
      return Object.freeze({
        errorCode: errorCode ?? missingFailureCode,
        outcome: "failed_permanently",
      });
    default:
      throw createError("invalid_result");
  }
}

function requireDone(
  createError: ErrorFactory,
  rows: unknown,
  key: string,
): void {
  const row = singleRow(createError, rows, [key]);
  if (row[key] !== true) {
    throw createError("invalid_result");
  }
}

/**
 * The worker-only provider-effect store over `app.idempotency_records`. The
 * caller's `now` is accepted for the port's shape and not sent: the store
 * anchors every lease on `transaction_timestamp()`, so two workers with
 * drifting clocks cannot disagree about whether a claim is live.
 */
export function createProviderEffectRepository(
  execute: ProviderEffectQueryExecutor,
  createError: ErrorFactory = defaultErrorFactory,
): ProviderEffectStore {
  return Object.freeze({
    async claimProviderEffect(
      request: Parameters<ProviderIdempotencyPort["claim"]>[0],
    ) {
      if (
        !validIdentity(request.scope, request.idempotencyKey) ||
        !validFingerprint(request.requestFingerprint) ||
        !validLease(request.leaseSeconds)
      ) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select
            claimed.outcome as "outcome",
            claimed.external_id as "externalId",
            claimed.error_code as "errorCode"
          from private.claim_provider_effect(
            ${request.scope}::pg_catalog.text,
            ${request.idempotencyKey}::pg_catalog.text,
            ${request.requestFingerprint}::pg_catalog.text,
            ${request.leaseSeconds}::pg_catalog.int4
          ) as claimed
        `,
      );
      return mapClaim(createError, rows);
    },
    async completeProviderEffect(
      request: Parameters<ProviderIdempotencyPort["complete"]>[0],
    ) {
      if (
        !validIdentity(request.scope, request.idempotencyKey) ||
        !validExternalId(request.externalId) ||
        !resourceTypePattern.test(request.resourceType)
      ) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select true as "completed"
          from private.complete_provider_effect(
            ${request.scope}::pg_catalog.text,
            ${request.idempotencyKey}::pg_catalog.text,
            ${request.externalId}::pg_catalog.text,
            ${request.resourceType}::pg_catalog.text
          ) as completed
        `,
      );
      requireDone(createError, rows, "completed");
    },
    async failProviderEffect(
      request: Parameters<ProviderIdempotencyPort["fail"]>[0],
    ) {
      if (
        !validIdentity(request.scope, request.idempotencyKey) ||
        !codePattern.test(request.errorCode)
      ) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select true as "failed"
          from private.fail_provider_effect(
            ${request.scope}::pg_catalog.text,
            ${request.idempotencyKey}::pg_catalog.text,
            ${request.errorCode}::pg_catalog.text
          ) as failed
        `,
      );
      requireDone(createError, rows, "failed");
    },
    async markProviderEffectAmbiguous(
      request: Parameters<ProviderIdempotencyPort["markAmbiguous"]>[0],
    ) {
      if (
        !validIdentity(request.scope, request.idempotencyKey) ||
        !codePattern.test(request.reasonCode)
      ) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select true as "marked"
          from private.mark_provider_effect_ambiguous(
            ${request.scope}::pg_catalog.text,
            ${request.idempotencyKey}::pg_catalog.text,
            ${request.reasonCode}::pg_catalog.text
          ) as marked
        `,
      );
      requireDone(createError, rows, "marked");
    },
    async releaseProviderEffect(
      request: Parameters<ProviderIdempotencyPort["release"]>[0],
    ) {
      if (!validIdentity(request.scope, request.idempotencyKey)) {
        throw createError("invalid_input");
      }
      const rows = await runQuery(
        createError,
        () => execute`
          select private.release_provider_effect(
            ${request.scope}::pg_catalog.text,
            ${request.idempotencyKey}::pg_catalog.text
          ) as "released"
        `,
      );
      // False means no held claim existed to drop, which the port treats the
      // same as a successful release; only a non-boolean answer is distrusted.
      const row = singleRow(createError, rows, ["released"]);
      if (typeof row.released !== "boolean") {
        throw createError("invalid_result");
      }
    },
  });
}

/** The port `executeProviderEffect` takes, over a store's flat members. */
export function providerIdempotencyFor(
  store: ProviderEffectStore,
): ProviderIdempotencyPort {
  const port: ProviderIdempotencyPort = {
    claim: (request) => store.claimProviderEffect(request),
    complete: (request) => store.completeProviderEffect(request),
    fail: (request) => store.failProviderEffect(request),
    markAmbiguous: (request) => store.markProviderEffectAmbiguous(request),
    release: (request) => store.releaseProviderEffect(request),
  };
  return Object.freeze(port);
}
