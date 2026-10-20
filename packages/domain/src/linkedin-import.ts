import { normalizeSuppressionLinkedInUrl } from "./company-suppression.ts";

/** One import carries at most this many profiles; the database door refuses more. */
export const linkedInImportMaximumUrls = 50 as const;

export type LinkedInImportRejectionReason = "invalid_url" | "over_limit";

export type LinkedInImportAcceptedUrl = Readonly<{
  /** The canonical form a provider request and the identity lookup use. */
  canonical: string;
  /** What the Member typed, trimmed. */
  raw: string;
}>;

export type LinkedInImportRejectedUrl = Readonly<{
  /** One-based line of the pasted text the token sat on. */
  line: number;
  reason: LinkedInImportRejectionReason;
}>;

export type ParsedLinkedInImportUrls = Readonly<{
  accepted: readonly LinkedInImportAcceptedUrl[];
  /** Tokens that resolved to a profile already accepted earlier in the paste. */
  duplicateCount: number;
  rejected: readonly LinkedInImportRejectedUrl[];
}>;

const tokenSeparator = /[\s,;]+/u;

/**
 * Splits pasted text into LinkedIn profile URLs. Newlines, commas, semicolons
 * and spaces all separate tokens. Each token is normalized with the same rule
 * suppression uses, so `canonical` is exactly the `https://www.linkedin.com/in/<slug>`
 * form the normalizer and the Crust adapter produce. Repeated profiles collapse
 * to the first occurrence. A token that is not a profile URL, or that arrives
 * after the limit, is rejected with its line; nothing is guessed at.
 */
export function parseLinkedInImportUrls(
  text: string,
  options: Readonly<{ max?: number }> = {},
): ParsedLinkedInImportUrls {
  const max = options.max ?? linkedInImportMaximumUrls;
  const accepted: LinkedInImportAcceptedUrl[] = [];
  const rejected: LinkedInImportRejectedUrl[] = [];
  const seen = new Set<string>();
  let duplicateCount = 0;

  for (const [index, lineText] of text.split(/\r\n|\r|\n/u).entries()) {
    for (const token of lineText.split(tokenSeparator)) {
      if (token === "") continue;
      const normalized = normalizeSuppressionLinkedInUrl(token);
      if (!normalized.ok) {
        rejected.push(
          Object.freeze({ line: index + 1, reason: "invalid_url" }),
        );
        continue;
      }
      const canonical = `https://www.${normalized.value.normalizedValue}`;
      if (seen.has(canonical)) {
        duplicateCount += 1;
        continue;
      }
      if (accepted.length >= max) {
        rejected.push(Object.freeze({ line: index + 1, reason: "over_limit" }));
        continue;
      }
      seen.add(canonical);
      accepted.push(Object.freeze({ canonical, raw: token }));
    }
  }

  return Object.freeze({
    accepted: Object.freeze(accepted),
    duplicateCount,
    rejected: Object.freeze(rejected),
  });
}
