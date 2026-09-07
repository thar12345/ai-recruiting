/** Closed runtime parsing shared only by the protected publication adapters. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function publicationRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new TypeError("Invalid publication result.");
  return value;
}
export function publicationKeys(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  const record = publicationRecord(value);
  if (Object.keys(record).sort().join("\n") !== [...keys].sort().join("\n"))
    throw new TypeError("Invalid publication result fields.");
  return record;
}
export function publicationRows(
  value: unknown,
): readonly Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new TypeError("Invalid publication rows.");
  return value.map(publicationRecord);
}
export function publicationUuid(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      value,
    )
  )
    throw new TypeError("Invalid publication identifier.");
  return value;
}
export function publicationCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new TypeError("Invalid publication count.");
  return value;
}
export function publicationString(value: unknown): string {
  if (typeof value !== "string")
    throw new TypeError("Invalid publication text.");
  return value;
}
export function publicationBoolean(value: unknown): boolean {
  if (typeof value !== "boolean")
    throw new TypeError("Invalid publication flag.");
  return value;
}
export function publicationDate(value: unknown): Date {
  if (!(value instanceof Date) && typeof value !== "string")
    throw new TypeError("Invalid publication timestamp.");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()))
    throw new TypeError("Invalid publication timestamp.");
  return date;
}
export function publicationNullable<T>(
  value: unknown,
  parse: (value: unknown) => T,
): T | null {
  return value === null ? null : parse(value);
}

/** PostgreSQL explicitly aborted serialization/deadlock victims; never retry a lost/unknown commit. */
export function isPublicationSerializationFailure(error: unknown): boolean {
  if (!isRecord(error)) return false;
  const aborted = (code: unknown) => code === "40001" || code === "40P01";
  if (aborted(error.code)) return true;
  if (error.code !== "P2010" || !isRecord(error.meta)) return false;
  if (aborted(error.meta.code)) return true;
  const adapter = error.meta.driverAdapterError;
  return (
    isRecord(adapter) &&
    isRecord(adapter.cause) &&
    aborted(adapter.cause.originalCode)
  );
}
export async function retryPublicationSerialization<T>(
  operation: () => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= 2 || !isPublicationSerializationFailure(error))
        throw error;
    }
  }
}
