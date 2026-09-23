/** Internal readers shared by the exact phase-2 Slack wire documents. */
const invalid = new Error("slack_client_document_invalid");
export type Reader<T> = (value: unknown) => T;
export function parse<T>(value: unknown, read: Reader<T>): T | null {
  try {
    return read(value);
  } catch (error) {
    if (error !== invalid) throw error;
    return null;
  }
}
export function reject(): never {
  throw invalid;
}
export function object(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    return reject();
  return Object.fromEntries(Object.entries(value));
}
export function text(value: unknown, maximum = 400, empty = false): string {
  return typeof value === "string" &&
    value.length <= maximum &&
    (empty || value.trim().length > 0)
    ? value
    : reject();
}
export function uuid(value: unknown): string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      value,
    )
    ? value
    : reject();
}
export function slackId(value: unknown): string {
  return typeof value === "string" && /^[A-Z][A-Z0-9]{1,63}$/u.test(value)
    ? value
    : reject();
}
export function slackTs(value: unknown): string {
  return typeof value === "string" && /^[0-9]{1,20}\.[0-9]{1,9}$/u.test(value)
    ? value
    : reject();
}
export function timestamp(value: unknown): string {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T/u.test(value) &&
    Number.isFinite(Date.parse(value))
    ? value
    : reject();
}
export function date(value: unknown): Date {
  return value instanceof Date && Number.isFinite(value.getTime())
    ? value
    : reject();
}
export function natural(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : reject();
}
export function limit(value: unknown): number {
  const parsed = natural(value);
  return parsed >= 1 && parsed <= 100 ? parsed : reject();
}
export function boolean(value: unknown): boolean {
  return typeof value === "boolean" ? value : reject();
}
export function oneOf<T extends string>(
  value: unknown,
  choices: readonly T[],
): T {
  return typeof value === "string" && choices.some((choice) => choice === value)
    ? (value as T)
    : reject();
}
export function nullable<T>(value: unknown, read: Reader<T>): T | null {
  return value === null ? null : read(value);
}
export function array<T>(
  value: unknown,
  read: Reader<T>,
  maximum: number,
): readonly T[] {
  if (!Array.isArray(value) || value.length > maximum) return reject();
  return Object.freeze(value.map(read));
}
export function httpsUrl(value: unknown): string {
  const parsed = text(value, 2048);
  let url: URL;
  try {
    url = new URL(parsed);
  } catch {
    return reject();
  }
  return url.protocol === "https:" && url.username === "" && url.password === ""
    ? parsed
    : reject();
}
export function cardUrl(value: unknown): string {
  const parsed = httpsUrl(value),
    url = new URL(parsed);
  return url.port === "" &&
    (url.hostname === "slack.com" || url.hostname.endsWith(".slack.com"))
    ? parsed
    : reject();
}
export function versioned(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return reject();
  const row = Object.fromEntries(Object.entries(value));
  if (row.schemaVersion !== 1) return reject();
  return row;
}
export function refusal<T extends string>(
  value: unknown,
  choices: readonly T[],
) {
  const row = object(value, ["schemaVersion", "outcome"]);
  if (row.schemaVersion !== 1) return reject();
  return Object.freeze({
    schemaVersion: 1 as const,
    outcome: oneOf(row.outcome, choices),
  });
}
export const actorKeys = ["actorMemberId", "actorAuthUserId"] as const;
export function actor(row: Record<string, unknown>) {
  return {
    actorMemberId: uuid(row.actorMemberId),
    actorAuthUserId: uuid(row.actorAuthUserId),
  };
}
