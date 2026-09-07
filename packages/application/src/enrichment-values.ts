/** Private runtime primitives for the enrichment command boundary. */
export function enrichmentRecord<const T extends readonly string[]>(
  input: unknown,
  keys: T,
): input is Readonly<Record<T[number], unknown>> {
  return (
    typeof input === "object" &&
    input !== null &&
    !Array.isArray(input) &&
    Object.keys(input).length === keys.length &&
    keys.every((key) => Object.hasOwn(input, key))
  );
}

export function enrichmentUuid(input: unknown): input is string {
  return (
    typeof input === "string" &&
    // Match PostgreSQL's canonical UUID output before identity/keyset comparisons.
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      input,
    )
  );
}

export function enrichmentNatural(input: unknown): input is number {
  return typeof input === "number" && Number.isSafeInteger(input) && input >= 0;
}

export function enrichmentTimestamp(input: unknown): input is string {
  if (typeof input !== "string") return false;
  // One canonical UTC representation; Date.parse alone accepts invalid dates.
  const value = new Date(input);
  return Number.isFinite(value.valueOf()) && value.toISOString() === input;
}

export function enrichmentEnum<const T extends readonly string[]>(
  input: unknown,
  values: T,
): input is T[number] {
  return typeof input === "string" && values.some((value) => value === input);
}
