import type { TriageActor, TriageConflictResult } from "@provena/application";

/**
 * Result readers shared by the Triage repositories. Every reader throws on a
 * value the SQL contract could not have produced, and each repository turns
 * that into its runtime error, so an unknown outcome or a drifted shape fails
 * closed instead of being partly believed.
 */

export type TriageQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type TriageErrorFactory = () => Error;

const uuidInputPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export function fail(): never {
  throw new Error("Invalid Triage database result.");
}

export function isRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function hasExactKeys(
  value: Readonly<Record<string, unknown>>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

export function readRecord(
  value: unknown,
  keys: readonly string[],
): Readonly<Record<string, unknown>> {
  if (!isRecord(value) || !hasExactKeys(value, keys)) fail();
  return value;
}

export function readRows(
  value: unknown,
  keys: readonly string[],
): readonly Readonly<Record<string, unknown>>[] {
  if (!Array.isArray(value)) fail();
  return value.map((row) => readRecord(row, keys));
}

export function readSingleRow(
  value: unknown,
  keys: readonly string[],
): Readonly<Record<string, unknown>> {
  const rows = readRows(value, keys);
  if (rows.length !== 1) fail();
  return rows[0]!;
}

/** A caller's identifier, accepted in any case and sent lowercase. */
export function normalizeUuidInput(value: unknown): string | null {
  return typeof value === "string" && uuidInputPattern.test(value)
    ? value.toLowerCase()
    : null;
}

export function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value)) fail();
  return value;
}

export function readNullableUuid(value: unknown): string | null {
  return value === null ? null : readUuid(value);
}

export function readString(value: unknown): string {
  if (typeof value !== "string") fail();
  return value;
}

export function readNonEmptyString(value: unknown): string {
  if (typeof value !== "string" || value === "") fail();
  return value;
}

export function readNullableString(value: unknown): string | null {
  return value === null ? null : readString(value);
}

export function readBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") fail();
  return value;
}

export function readNull(value: unknown): null {
  if (value !== null) fail();
  return null;
}

export function readMember<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  if (
    typeof value !== "string" ||
    !(allowed as readonly string[]).includes(value)
  ) {
    fail();
  }
  return value as T;
}

export function readNullableMember<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T | null {
  return value === null ? null : readMember(value, allowed);
}

/**
 * An integer column or document number, including a Prisma `bigint`, as a
 * safe JavaScript integer within the bounds.
 */
export function readInteger(
  value: unknown,
  minimum: number,
  maximum: number = Number.MAX_SAFE_INTEGER,
): number {
  const number =
    typeof value === "bigint" &&
    value >= BigInt(Number.MIN_SAFE_INTEGER) &&
    value <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(value)
      : value;
  if (
    typeof number !== "number" ||
    !Number.isSafeInteger(number) ||
    number < minimum ||
    number > maximum
  ) {
    fail();
  }
  return number;
}

export function readNullableInteger(
  value: unknown,
  minimum: number,
  maximum?: number,
): number | null {
  return value === null ? null : readInteger(value, minimum, maximum);
}

/** A `timestamptz` column, which the driver hands over as a `Date`. */
export function readDate(value: unknown): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) fail();
  return value;
}

/**
 * A timestamp inside a `jsonb` document. It is kept as the database wrote it,
 * because a cursor must round-trip microseconds a `Date` would drop.
 */
export function readTimestampText(value: unknown): string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) fail();
  return value;
}

export function readNullableTimestampText(value: unknown): string | null {
  return value === null ? null : readTimestampText(value);
}

/** `triage_lock_version` is a non-negative `bigint`. */
export function isLockVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function readActor(actor: TriageActor) {
  const actorMemberId = normalizeUuidInput(actor.actorMemberId);
  const actorAuthUserId = normalizeUuidInput(actor.actorAuthUserId);
  return actorMemberId === null || actorAuthUserId === null
    ? null
    : { actorAuthUserId, actorMemberId };
}

export function readConflict(
  row: Readonly<Record<string, unknown>>,
): TriageConflictResult {
  if (row.wasReplayed !== false) fail();
  return Object.freeze({
    lastActorDisplayName: readNullableString(row.lastActorDisplayName),
    outcome: "triage_conflict",
    triageLockVersion: readInteger(row.triageLockVersion, 0),
  });
}

/**
 * A refusal writes nothing, so it carries no identifier, actor name or replay
 * flag. Refusals decided after the thread was read echo its version, which the
 * port does not expose because only a conflict is resolved against it.
 */
export function assertBareRefusal(
  row: Readonly<Record<string, unknown>>,
  idKey: string,
): void {
  readNullableInteger(row.triageLockVersion, 0);
  if (
    row[idKey] !== null ||
    row.lastActorDisplayName !== null ||
    row.wasReplayed !== false
  ) {
    fail();
  }
}

/**
 * An IANA time zone name the runtime can format with. A name the database holds but a browser or
 * Node cannot use would break the page that shows a date in it, so it is refused here.
 */
export function readTimeZone(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) {
    fail();
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
  } catch {
    fail();
  }
  return value;
}
