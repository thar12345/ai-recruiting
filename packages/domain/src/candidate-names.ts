type CandidateNames = Readonly<{
  firstName: string | null;
  lastName: string | null;
}>;

function normalizedName(value: string): string {
  return value.normalize("NFKC").replace(/\s+/gu, " ").trim();
}

function usableName(value: string, limit: number): boolean {
  return (
    Array.from(value).length <= limit &&
    /\p{L}/u.test(value) &&
    !/[<>&{}\p{Cc}\p{Cf}]/u.test(value)
  );
}

/** Preserve structured names. For full-name-only sources use the first word
 * and remaining words, without guessing cultural surname order or dropping
 * middle names. A partial structured name must agree before filling its mate.
 * Keep in sync with private.resolve_candidate_names and its conformance tests. */
export function resolveCandidateNames(
  input: Readonly<{
    fullName: string | null;
    firstName?: string | null;
    lastName?: string | null;
  }>,
): CandidateNames {
  const firstName = input.firstName?.trim() ? input.firstName : null;
  const lastName = input.lastName?.trim() ? input.lastName : null;
  const original = { firstName, lastName };
  if (firstName !== null && lastName !== null) return original;
  if (input.fullName === null) return original;
  const full = normalizedName(input.fullName);
  if (!usableName(full, 300)) return original;
  let first: string;
  let last: string;
  if (firstName !== null) {
    const prefix = `${normalizedName(firstName)} `;
    if (!full.startsWith(prefix)) return original;
    first = firstName;
    last = full.slice(prefix.length);
  } else if (lastName !== null) {
    const suffix = ` ${normalizedName(lastName)}`;
    if (!full.endsWith(suffix)) return original;
    first = full.slice(0, -suffix.length);
    last = lastName;
  } else {
    const space = full.indexOf(" ");
    first = space === -1 ? full : full.slice(0, space);
    last = space === -1 ? "" : full.slice(space + 1);
  }
  if (
    !usableName(normalizedName(first), 150) ||
    Array.from(first).length > 150 ||
    Array.from(last).length > 150
  )
    return original;
  return { firstName: first, lastName: last || null };
}
