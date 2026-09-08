export const reviewedIanaTimeZoneMaximumCodePoints = 255 as const;

/** A Member-reviewed IANA time-zone identifier stored on an activated Role. */
export type ReviewedIanaTimeZone = string;

const ianaTimeZonePattern =
  /^[A-Za-z][A-Za-z0-9._+-]*(?:\/[A-Za-z0-9._+-]+)+$/u;

/**
 * Accept an IANA identifier and return the runtime's canonical spelling. This
 * keeps the browser/application value aligned with PostgreSQL's exact
 * `pg_timezone_names.name` check instead of accepting case variants that ICU
 * resolves but the protected command rejects.
 */
export function parseReviewedIanaTimeZone(
  input: unknown,
): ReviewedIanaTimeZone | null {
  if (typeof input !== "string") return null;
  if (
    input.length === 0 ||
    [...input].length > reviewedIanaTimeZoneMaximumCodePoints ||
    input !== input.trim().normalize("NFC") ||
    /[\p{Cc}\p{Cs}]/u.test(input)
  ) {
    return null;
  }
  if (input === "UTC") return input;
  if (!ianaTimeZonePattern.test(input)) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: input })
      .resolvedOptions()
      .timeZone.normalize("NFC");
  } catch {
    return null;
  }
}
